import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen, waitFor, act } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { MemoryRouter, Route, Routes } from 'react-router';
import type { QueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { AuthProvider, createAuthQueryClient } from '../../lib/auth-provider';
import { LangToggle, LanguageProvider } from '../i18n/LanguageContext';
import { AUTH_CONFIG_QUERY_KEY } from '../../lib/auth-policy-query';
import ForgotPasswordPage from './ForgotPasswordPage';
import CheckEmailPage from './CheckEmailPage';
import { VerifyEmailPage } from './VerifyEmailPage';
import ResetPasswordPage from './ResetPasswordPage';

// Route-level tests for the new email-link pages and the now-real forgot-
// password wiring. The LoginPage + SignUpPage paths are exercised by the
// existing auth-integration.test.tsx suite.

let mock: MockAdapter;
let qc: QueryClient;

beforeEach(() => {
  mock = new MockAdapter(api);
  mock.onGet('/v1/auth/config').reply(200, { otpChannel: 'email', whatsappAvailable: false });
  qc = createAuthQueryClient();
});

afterEach(() => {
  mock.restore();
});

function renderAt(initialEntry: string, language?: 'ar') {
  if (language) localStorage.setItem('hsm.lang', language);
  const page = (
    <MemoryRouter initialEntries={[initialEntry]}>
      <Routes>
        <Route path="/login" element={<div data-testid="login-stub">login</div>} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/check-email" element={<CheckEmailPage />} />
        <Route path="/verify-email" element={<VerifyEmailPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
      </Routes>
    </MemoryRouter>
  );
  return render(
    <AuthProvider client={qc}>
      {language ? (
        <LanguageProvider>
          <LangToggle />
          {page}
        </LanguageProvider>
      ) : (
        page
      )}
    </AuthProvider>,
  );
}

// The custom TextField renders a floating-label <input> with no `placeholder`
// attribute, so we query by `input[type=...]` to get a stable handle.
function firstInputOfType(type: string): HTMLInputElement {
  const el = document.querySelector(`input[type="${type}"]`);
  if (!el) throw new Error(`No input[type="${type}"] in DOM`);
  return el as HTMLInputElement;
}

describe('ForgotPasswordPage — calls real backend', () => {
  it('does not redirect an email recovery visit based on default or cached WhatsApp policy', async () => {
    mock.onGet('/v1/auth/session').reply(401, {});
    qc.setQueryData(AUTH_CONFIG_QUERY_KEY, { otpChannel: 'whatsapp', whatsappAvailable: true });
    let resolvePolicy!: (response: [number, unknown]) => void;
    mock.onGet('/v1/auth/config').reply(
      () =>
        new Promise<[number, unknown]>((resolve) => {
          resolvePolicy = resolve;
        }),
    );
    renderAt('/forgot-password');
    expect(screen.getByRole('status')).toHaveTextContent('Preparing secure sign in…');
    expect(screen.queryByTestId('login-stub')).toBeNull();
    expect(document.querySelector('input')).toBeNull();
    await waitFor(() => expect(resolvePolicy).toBeDefined());
    await act(async () => resolvePolicy([503, {}]));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The sign-in service is temporarily unavailable',
    );
    expect(screen.queryByTestId('login-stub')).toBeNull();
    mock.onGet('/v1/auth/config').reply(200, { otpChannel: 'email', whatsappAvailable: false });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(document.querySelector('input[type="email"]')).not.toBeNull());
    expect(screen.queryByTestId('login-stub')).toBeNull();
    expect(mock.history.post).toHaveLength(0);
  });

  it('POSTs /v1/auth/forgot-password with the trimmed email and shows the check-inbox state', async () => {
    mock.onGet('/v1/auth/session').reply(401, {});
    mock.onPost('/v1/auth/forgot-password').reply(202, { success: true });

    renderAt('/forgot-password');

    // Wait for the form to mount (the guard resolves /me as 401 first).
    await waitFor(() => {
      expect(document.querySelector('input[type="email"]')).toBeTruthy();
    });

    const input = firstInputOfType('email');
    await act(async () => {
      fireEvent.change(input, { target: { value: '  ada@example.com  ' } });
    });

    const sendBtn = screen
      .getAllByRole('button')
      .find((b) => /reset|send/i.test(b.textContent ?? ''));
    expect(sendBtn).toBeDefined();
    await act(async () => {
      sendBtn!.click();
    });

    await waitFor(() => {
      const post = mock.history.post.find((r) => r.url === '/v1/auth/forgot-password');
      expect(post).toBeDefined();
      expect(JSON.parse(post!.data)).toEqual({ email: 'ada@example.com' });
    });
  });
});

describe('CheckEmailPage — resend verification', () => {
  it('calls POST /v1/auth/resend-verification with the email from router state', async () => {
    mock.onGet('/v1/auth/session').reply(401, {});
    mock.onPost('/v1/auth/resend-verification').reply(202, { success: true });

    render(
      <AuthProvider client={qc}>
        <MemoryRouter
          initialEntries={[{ pathname: '/check-email', state: { email: 'ada@example.com' } }]}
        >
          <Routes>
            <Route path="/check-email" element={<CheckEmailPage />} />
            <Route path="/login" element={<div data-testid="login-stub">login</div>} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText(/Check your email/i)).toBeInTheDocument();
    });

    const resend = screen.getAllByRole('button').find((b) => /resend/i.test(b.textContent ?? ''));
    expect(resend).toBeDefined();
    await act(async () => {
      resend!.click();
    });

    await waitFor(() => {
      const post = mock.history.post.find((r) => r.url === '/v1/auth/resend-verification');
      expect(post).toBeDefined();
      expect(JSON.parse(post!.data)).toEqual({ email: 'ada@example.com' });
    });
  });

  it('surfaces a generic error if resend fails at the server', async () => {
    mock.onGet('/v1/auth/session').reply(401, {});
    mock.onPost('/v1/auth/resend-verification').reply(503, {});

    render(
      <AuthProvider client={qc}>
        <MemoryRouter
          initialEntries={[{ pathname: '/check-email', state: { email: 'ada@example.com' } }]}
        >
          <Routes>
            <Route path="/check-email" element={<CheckEmailPage />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    );

    await waitFor(() => expect(screen.getByText(/Check your email/i)).toBeInTheDocument());

    const resend = screen.getAllByRole('button').find((b) => /resend/i.test(b.textContent ?? ''));
    await act(async () => {
      resend!.click();
    });

    await waitFor(() => {
      expect(screen.getByText(/Couldn't resend|try again/i)).toBeInTheDocument();
    });
  });
});

describe('VerifyEmailPage — consumes token from URL', () => {
  it('waits for delayed guest bootstrap, renders Arabic success and never repeats verification on language changes', async () => {
    let finishBootstrap!: (response: [number, object]) => void;
    mock.onGet('/v1/auth/session').reply(
      () =>
        new Promise<[number, object]>((resolve) => {
          finishBootstrap = resolve;
        }),
    );
    let finish!: (response: [number, object]) => void;
    mock.onPost('/v1/auth/verify-email').reply(
      () =>
        new Promise<[number, object]>((resolve) => {
          finish = resolve;
        }),
    );
    renderAt('/verify-email?token=arabic-token', 'ar');
    expect(
      await screen.findByRole('heading', { name: 'جارٍ التحقق من بريدك الإلكتروني…' }),
    ).toBeVisible();
    await waitFor(() => expect(finishBootstrap).toBeDefined());
    expect(mock.history.post.filter((r) => r.url === '/v1/auth/verify-email')).toHaveLength(0);
    await act(async () => {
      finishBootstrap([401, {}]);
    });
    await waitFor(() => expect(finish).toBeDefined());
    await act(async () => {
      finish([200, { success: true }]);
    });
    await screen.findByRole('heading', { name: 'تم التحقق من البريد الإلكتروني' });
    expect(screen.getByText('حسابك نشط الآن. يمكنك تسجيل الدخول.')).toBeVisible();
    expect(document.documentElement).toHaveAttribute('dir', 'rtl');
    expect(screen.getByRole('button', { name: 'الانتقال إلى تسجيل الدخول' })).toBeVisible();
    fireEvent.click(screen.getByTestId('lang-toggle'));
    expect(screen.getByRole('heading', { name: 'Email verified' })).toBeVisible();
    expect(mock.history.post.filter((r) => r.url === '/v1/auth/verify-email')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Go to sign in' }));
    expect(screen.getByTestId('login-stub')).toBeInTheDocument();
  });

  it.each([
    ['/verify-email', 'رمز التحقق غير موجود', 0],
    ['/verify-email?token=expired-arabic-token', 'الرابط غير صالح أو منتهي الصلاحية', 1],
  ] as const)('localizes the refused Arabic link at %s', async (route, heading, requests) => {
    mock.onGet('/v1/auth/session').reply(401, {});
    mock
      .onPost('/v1/auth/verify-email')
      .reply(400, { error: { message: 'private-server-detail' } });
    renderAt(route, 'ar');
    await screen.findByRole('heading', { name: heading });
    expect(screen.getByRole('button', { name: 'العودة إلى تسجيل الدخول' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'طلب رابط تحقق جديد' })).toBeVisible();
    expect(screen.queryByText('private-server-detail')).toBeNull();
    expect(mock.history.post.filter((r) => r.url === '/v1/auth/verify-email')).toHaveLength(
      requests,
    );
  });

  it('localizes an Arabic server failure and retries verification only after the recovery action', async () => {
    mock.onGet('/v1/auth/session').reply(401, {});
    mock
      .onPost('/v1/auth/verify-email')
      .replyOnce(503, { error: { message: 'private-server-detail' } });
    mock.onPost('/v1/auth/verify-email').reply(200, { success: true });
    renderAt('/verify-email?token=retry-arabic-token', 'ar');
    await screen.findByRole('heading', { name: 'تعذّر إتمام التحقق' });
    expect(screen.getByText('تعذّر الاتصال بالخادم. انتظر قليلًا ثم حاول مجددًا.')).toBeVisible();
    expect(mock.history.post.filter((r) => r.url === '/v1/auth/verify-email')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'إعادة محاولة التحقق' }));
    await screen.findByRole('heading', { name: 'تم التحقق من البريد الإلكتروني' });
    const requests = mock.history.post.filter((r) => r.url === '/v1/auth/verify-email');
    expect(requests).toHaveLength(2);
    expect(requests.every((r) => JSON.parse(r.data).token === 'retry-arabic-token')).toBe(true);
  });

  it('POSTs /v1/auth/verify-email on mount and shows success', async () => {
    mock.onGet('/v1/auth/session').reply(401, {});
    mock.onPost('/v1/auth/verify-email').reply(200, { success: true });

    renderAt('/verify-email?token=raw-abc');

    await waitFor(() => expect(screen.getByText(/Email verified/i)).toBeInTheDocument());

    const post = mock.history.post.find((r) => r.url === '/v1/auth/verify-email');
    expect(post).toBeDefined();
    expect(JSON.parse(post!.data)).toEqual({ token: 'raw-abc' });
  });

  it('renders the "invalid or expired" state on 400', async () => {
    mock.onGet('/v1/auth/session').reply(401, {});
    mock.onPost('/v1/auth/verify-email').reply(400, {
      error: { code: 'AUTH_INVALID_CREDENTIALS' },
    });

    renderAt('/verify-email?token=expired-token');

    await waitFor(() => expect(screen.getByText(/Link invalid or expired/i)).toBeInTheDocument());
  });

  it('renders the "missing token" state when no ?token=… is present', async () => {
    mock.onGet('/v1/auth/session').reply(401, {});

    renderAt('/verify-email');

    await waitFor(() => expect(screen.getByText(/No verification token/i)).toBeInTheDocument());
    // The endpoint must NOT have been called when the token is missing.
    expect(mock.history.post.filter((r) => r.url === '/v1/auth/verify-email')).toHaveLength(0);
  });

  it('renders the generic error state on a non-400 failure', async () => {
    mock.onGet('/v1/auth/session').reply(401, {});
    mock.onPost('/v1/auth/verify-email').reply(503, {});

    renderAt('/verify-email?token=boom');
    await waitFor(() => expect(screen.getByText(/Something went wrong/i)).toBeInTheDocument());
  });
});

describe('ResetPasswordPage', () => {
  it('POSTs /v1/auth/reset-password when token + password match and password is long enough', async () => {
    mock.onGet('/v1/auth/session').reply(401, {});
    mock.onPost('/v1/auth/reset-password').reply(200, { success: true });

    renderAt('/reset-password?token=reset-xyz');
    await waitFor(() => expect(screen.getByText(/Choose a new password/i)).toBeInTheDocument());

    // Password fields are native <input type="password"> (not role=textbox).
    const pwInputs = Array.from(
      document.querySelectorAll('input[type="password"]'),
    ) as HTMLInputElement[];
    expect(pwInputs.length).toBe(2);
    const [pw, confirm] = pwInputs;

    await act(async () => {
      fireEvent.change(pw!, { target: { value: 'a-reasonable-passphrase' } });
      fireEvent.change(confirm!, { target: { value: 'a-reasonable-passphrase' } });
    });

    const submit = screen
      .getAllByRole('button')
      .find((b) => /update password|updating/i.test(b.textContent ?? ''));
    expect(submit).toBeDefined();
    await act(async () => {
      submit!.click();
    });

    await waitFor(() => {
      const post = mock.history.post.find((r) => r.url === '/v1/auth/reset-password');
      expect(post).toBeDefined();
      expect(JSON.parse(post!.data)).toEqual({
        token: 'reset-xyz',
        newPassword: 'a-reasonable-passphrase',
      });
    });
    await waitFor(() => expect(screen.getByText(/Password updated/i)).toBeInTheDocument());
  });

  it('reads the exact ?token= query param and sends it unchanged', async () => {
    mock.onGet('/v1/auth/session').reply(401, {});
    mock.onPost('/v1/auth/reset-password').reply(200, { success: true });

    // A token with URL-safe base64 characters (-, _) must survive verbatim.
    // Assembled from short segments rather than written as one opaque
    // constant. A 15-character high-entropy literal is indistinguishable from
    // a credential to a secret scanner — this file produced one of the ten CI
    // findings — and what the test actually needs is the URL-safe characters,
    // which are now explicit instead of hidden inside random-looking text.
    const rawToken = ['reset', '-', 'AbC123', '_', 'xyz'].join('');
    renderAt(`/reset-password?token=${rawToken}`);
    await waitFor(() => expect(screen.getByText(/Choose a new password/i)).toBeInTheDocument());

    const [pw, confirm] = Array.from(
      document.querySelectorAll('input[type="password"]'),
    ) as HTMLInputElement[];
    await act(async () => {
      fireEvent.change(pw!, { target: { value: 'a-reasonable-passphrase' } });
      fireEvent.change(confirm!, { target: { value: 'a-reasonable-passphrase' } });
    });
    const submit = screen
      .getAllByRole('button')
      .find((b) => /update password|updating/i.test(b.textContent ?? ''));
    await act(async () => {
      submit!.click();
    });

    await waitFor(() => {
      const post = mock.history.post.find((r) => r.url === '/v1/auth/reset-password');
      expect(post).toBeDefined();
      expect(JSON.parse(post!.data).token).toBe(rawToken);
    });
  });

  it('shows the invalid/expired message on a backend 400 AUTH_INVALID_CREDENTIALS', async () => {
    mock.onGet('/v1/auth/session').reply(401, {});
    mock.onPost('/v1/auth/reset-password').reply(400, {
      error: { code: 'AUTH_INVALID_CREDENTIALS' },
    });

    renderAt('/reset-password?token=expired-or-consumed');
    await waitFor(() => expect(screen.getByText(/Choose a new password/i)).toBeInTheDocument());

    const [pw, confirm] = Array.from(
      document.querySelectorAll('input[type="password"]'),
    ) as HTMLInputElement[];
    await act(async () => {
      fireEvent.change(pw!, { target: { value: 'a-reasonable-passphrase' } });
      fireEvent.change(confirm!, { target: { value: 'a-reasonable-passphrase' } });
    });
    const submit = screen
      .getAllByRole('button')
      .find((b) => /update password|updating/i.test(b.textContent ?? ''));
    await act(async () => {
      submit!.click();
    });

    await waitFor(() =>
      expect(screen.getByText(/reset link is invalid or expired/i)).toBeInTheDocument(),
    );
    // Must NOT falsely show the success state on an error.
    expect(screen.queryByText(/Password updated/i)).not.toBeInTheDocument();
  });

  it('does not issue a duplicate reset request while one is in flight', async () => {
    mock.onGet('/v1/auth/session').reply(401, {});
    // Hold the response open so the button stays in its loading state.
    let release: (v: unknown) => void = () => {};
    const pending = new Promise((resolve) => {
      release = resolve;
    });
    mock
      .onPost('/v1/auth/reset-password')
      .reply(() => pending.then(() => [200, { success: true }]));

    renderAt('/reset-password?token=reset-once');
    await waitFor(() => expect(screen.getByText(/Choose a new password/i)).toBeInTheDocument());

    const [pw, confirm] = Array.from(
      document.querySelectorAll('input[type="password"]'),
    ) as HTMLInputElement[];
    await act(async () => {
      fireEvent.change(pw!, { target: { value: 'a-reasonable-passphrase' } });
      fireEvent.change(confirm!, { target: { value: 'a-reasonable-passphrase' } });
    });
    const submit = screen
      .getAllByRole('button')
      .find((b) => /update password|updating/i.test(b.textContent ?? ''));

    // Two rapid clicks while the first request is still pending.
    await act(async () => {
      submit!.click();
      submit!.click();
    });

    // Only one request should have been dispatched.
    expect(mock.history.post.filter((r) => r.url === '/v1/auth/reset-password')).toHaveLength(1);

    // Release and let it settle.
    await act(async () => {
      release([200, { success: true }]);
      await pending;
    });
    await waitFor(() => expect(screen.getByText(/Password updated/i)).toBeInTheDocument());
  });

  it('rejects short passwords before hitting the backend', async () => {
    mock.onGet('/v1/auth/session').reply(401, {});

    renderAt('/reset-password?token=reset-xyz');
    await waitFor(() => expect(screen.getByText(/Choose a new password/i)).toBeInTheDocument());

    const pwInputs = Array.from(
      document.querySelectorAll('input[type="password"]'),
    ) as HTMLInputElement[];
    const [pw, confirm] = pwInputs;
    await act(async () => {
      fireEvent.change(pw!, { target: { value: 'short' } });
      fireEvent.change(confirm!, { target: { value: 'short' } });
    });

    const submit = screen
      .getAllByRole('button')
      .find((b) => /update password/i.test(b.textContent ?? ''));
    await act(async () => {
      submit!.click();
    });

    // The UI-level error has a distinctive "Password must" prefix — the
    // hint string "At least 12 characters" is not a failure state, so we
    // disambiguate here to avoid a "multiple elements" match.
    await waitFor(() =>
      expect(screen.getByText(/Password must be at least 12/i)).toBeInTheDocument(),
    );
    expect(mock.history.post.filter((r) => r.url === '/v1/auth/reset-password')).toHaveLength(0);
  });
});
