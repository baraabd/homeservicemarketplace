import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { MemoryRouter, Route, Routes } from 'react-router';
import { CURRENT_LEGAL_DOCUMENTS } from '@homeservicemarketplace/contracts';
import { api } from '../../../lib/api';
import { AuthProvider, createAuthQueryClient } from '../../../lib/auth-provider';
import { LanguageProvider } from '../../i18n/LanguageContext';
import { LoginPage, SignUpPage } from '../../pages/AuthPages';
import { AUTH_CONFIG_QUERY_KEY } from '../../../lib/auth-policy-query';

let mock: MockAdapter;
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  mock = new MockAdapter(api);
  mock.onGet('/v1/auth/session').reply(401);
  mock
    .onGet('/v1/legal/documents')
    .reply(200, { acceptanceOpen: true, documents: Object.values(CURRENT_LEGAL_DOCUMENTS) });
});
afterEach(() => {
  cleanup();
  mock.restore();
  vi.restoreAllMocks();
});
function open(
  path: string,
  app: 'seeker' | 'provider' | 'admin' = 'seeker',
  client = createAuthQueryClient(),
) {
  return render(
    <AuthProvider client={client}>
      <LanguageProvider>
        <MemoryRouter initialEntries={[{ pathname: path, state: { app } }]}>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/signup" element={<SignUpPage />} />
          </Routes>
        </MemoryRouter>
      </LanguageProvider>
    </AuthProvider>,
  );
}
function setInput(selector: string, value: string) {
  const input = document.querySelector(selector);
  expect(input).not.toBeNull();
  fireEvent.change(input!, { target: { value } });
}
const challenge = {
  otpRequired: true,
  challengeId: 'abc123',
  codeLength: 6,
  expiresInSeconds: 300,
  channel: 'whatsapp',
  maskedDestination: '+966 •••• 4567',
};
const unavailable = 'The sign-in service is temporarily unavailable. Please try again shortly.';
const providerUnavailable =
  'WhatsApp verification is temporarily unavailable. Please try again later.';

function expectNoMethod() {
  expect(screen.queryByTestId('auth-channel-email')).toBeNull();
  expect(screen.queryByTestId('auth-channel-whatsapp')).toBeNull();
  expect(screen.queryByTestId('change-otp-channel')).toBeNull();
  expect(document.querySelector('input[type="tel"],input[type="email"]')).toBeNull();
}

describe('server-selected authentication channel', () => {
  for (const app of ['seeker', 'provider', 'admin'] as const)
    it.each(['en', 'ar'] as const)(
      `waits for policy for ${app} in %s without flashing either method from cache or defaults`,
      async (lang) => {
        localStorage.setItem('hsm.lang', lang);
        const client = createAuthQueryClient();
        client.setQueryData(AUTH_CONFIG_QUERY_KEY, {
          otpChannel: 'email',
          whatsappAvailable: true,
        });
        let resolvePolicy!: (response: [number, unknown]) => void;
        mock.onGet('/v1/auth/config').reply(
          () =>
            new Promise<[number, unknown]>((resolve) => {
              resolvePolicy = resolve;
            }),
        );
        open('/login', app, client);
        const toggle = screen.getByTestId('lang-toggle');
        expect(screen.getByTestId(`auth-hero-${app}`)).toBeVisible();
        expectNoMethod();
        expect(
          screen.getByText(
            lang === 'ar' ? 'جارٍ تجهيز تسجيل الدخول…' : 'Preparing secure sign in…',
          ),
        ).toHaveAttribute('role', 'status');
        expect(mock.history.post).toHaveLength(0);
        await waitFor(() => expect(resolvePolicy).toBeDefined());
        await act(async () => {
          resolvePolicy([
            200,
            { loginMode: 'whatsapp', otpChannel: 'whatsapp', whatsappAvailable: true },
          ]);
        });
        expect(await screen.findByTestId('auth-channel-whatsapp')).toBeVisible();
        expect(
          screen.getByLabelText(
            lang === 'ar' ? 'رقم الهاتف المسجل في واتساب' : 'WhatsApp phone number',
          ),
        ).toBeEnabled();
        expect(screen.queryByTestId('change-otp-channel')).toBeNull();
        expect(document.querySelector('input[type="email"]')).toBeNull();
        expect(screen.getByTestId('lang-toggle')).toBe(toggle);
        expect(mock.history.post).toHaveLength(0);
      },
    );

  it('keeps both methods hidden through failure and explicit retry before accepting fresh email policy', async () => {
    const client = createAuthQueryClient();
    client.setQueryData(AUTH_CONFIG_QUERY_KEY, { otpChannel: 'email', whatsappAvailable: true });
    mock.onGet('/v1/auth/config').replyOnce(503, {});
    let resolvePolicy!: (response: [number, unknown]) => void;
    mock.onGet('/v1/auth/config').reply(
      () =>
        new Promise<[number, unknown]>((resolve) => {
          resolvePolicy = resolve;
        }),
    );
    open('/login', 'seeker', client);
    expect(await screen.findByRole('alert')).toHaveTextContent(unavailable);
    expectNoMethod();
    expect(screen.queryByText(providerUnavailable)).toBeNull();
    const retry = screen.getByRole('button', { name: 'Try again' });
    expect(retry).toHaveAttribute('data-tone', 'seeker');
    expect(retry).toHaveClass('h-12', 'bg-amber-700');
    fireEvent.click(retry);
    await screen.findByText('Preparing secure sign in…');
    expectNoMethod();
    expect(mock.history.post).toHaveLength(0);
    await act(async () => {
      resolvePolicy([200, { otpChannel: 'email', whatsappAvailable: false }]);
    });
    await screen.findByTestId('auth-channel-email');
    expect(document.querySelector('input[type="email"]')).not.toBeNull();
    expect(document.querySelector('input[type="tel"]')).toBeNull();
    expect(screen.getByRole('button', { name: 'Log In' })).toBeEnabled();
    expect(mock.history.post).toHaveLength(0);
  });

  it.each(['network failure', 'timeout', 'HTML response'] as const)(
    'keeps sending disabled after a policy %s and recovers from a fresh response',
    async (failure) => {
      const client = createAuthQueryClient();
      client.setQueryData(AUTH_CONFIG_QUERY_KEY, {
        otpChannel: 'whatsapp',
        whatsappAvailable: true,
      });
      const request = mock.onGet('/v1/auth/config');
      if (failure === 'network failure') request.networkErrorOnce();
      else if (failure === 'timeout') request.timeoutOnce();
      else request.replyOnce(200, '<!doctype html><html>Application shell</html>');
      mock.onGet('/v1/auth/config').reply(200, { otpChannel: 'email', whatsappAvailable: false });

      open('/login', 'provider', client);
      expect(await screen.findByRole('alert')).toHaveTextContent(unavailable);
      expectNoMethod();
      expect(screen.queryByText(providerUnavailable)).toBeNull();
      expect(mock.history.get.filter((item) => item.url === '/v1/auth/config')).toHaveLength(1);
      expect(mock.history.post).toHaveLength(0);

      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      await screen.findByTestId('auth-channel-email');
      expect(screen.getByTestId('auth-hero-provider')).toBeVisible();
      expect(document.querySelector('input[type="email"]')).not.toBeNull();
      expect(document.querySelector('input[type="tel"]')).toBeNull();
      expect(mock.history.get.filter((item) => item.url === '/v1/auth/config')).toHaveLength(2);
      expect(mock.history.post).toHaveLength(0);
    },
  );

  it('recovers in Arabic without changing the server-reported WhatsApp availability', async () => {
    localStorage.setItem('hsm.lang', 'ar');
    mock.onGet('/v1/auth/config').networkErrorOnce();
    mock.onGet('/v1/auth/config').reply(200, { otpChannel: 'whatsapp', whatsappAvailable: false });

    open('/login', 'admin');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'خدمة تسجيل الدخول غير متاحة مؤقتًا. يرجى إعادة المحاولة بعد قليل.',
    );
    expect(document.documentElement).toHaveAttribute('lang', 'ar');
    expect(document.documentElement).toHaveAttribute('dir', 'rtl');
    expectNoMethod();
    fireEvent.click(screen.getByTestId('lang-toggle'));
    expect(screen.getByRole('alert')).toHaveTextContent(
      'The sign-in service is temporarily unavailable. Please try again shortly.',
    );
    fireEvent.click(screen.getByTestId('lang-toggle'));
    expectNoMethod();
    expect(mock.history.get.filter((item) => item.url === '/v1/auth/config')).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: 'إعادة المحاولة' }));
    await screen.findByText('التحقق عبر واتساب غير متاح مؤقتًا. يرجى المحاولة لاحقًا.');
    expect(screen.getByTestId('auth-hero-admin')).toBeVisible();
    expect(document.documentElement).toHaveAttribute('dir', 'rtl');
    expect(document.querySelector('input[type="tel"]')).not.toBeNull();
    expect(screen.queryByTestId('change-otp-channel')).toBeNull();
    expect(document.querySelector('input[type="email"]')).toBeNull();
    expect(screen.getByRole('button', { name: 'إرسال رمز التحقق', exact: true })).toBeDisabled();
    expect(mock.history.get.filter((item) => item.url === '/v1/auth/config')).toHaveLength(2);
    expect(mock.history.post).toHaveLength(0);
  });

  it('keeps typed credentials mounted while a confirmed policy refreshes in the background', async () => {
    const client = createAuthQueryClient();
    mock.onGet('/v1/auth/config').replyOnce(200, { otpChannel: 'email', whatsappAvailable: true });
    let resolveRefresh!: (response: [number, unknown]) => void;
    mock.onGet('/v1/auth/config').reply(
      () =>
        new Promise<[number, unknown]>((resolve) => {
          resolveRefresh = resolve;
        }),
    );
    open('/login', 'seeker', client);
    await screen.findByTestId('auth-channel-email');
    setInput('input[type="email"]', 'draft@example.test');
    const field = document.querySelector('input[type="email"]');
    act(() => (field as HTMLInputElement).focus());
    const refresh = client.refetchQueries({ queryKey: AUTH_CONFIG_QUERY_KEY });
    await waitFor(() =>
      expect(mock.history.get.filter((r) => r.url === '/v1/auth/config')).toHaveLength(2),
    );
    expect(screen.getByDisplayValue('draft@example.test')).toBe(field);
    resolveRefresh([503, {}]);
    await refresh;
    expect(screen.getByDisplayValue('draft@example.test')).toBe(field);
    expect(field).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Log In' })).toBeEnabled();
    expect(screen.queryByText(unavailable)).toBeNull();
  });

  for (const app of ['seeker', 'provider', 'admin'] as const)
    it.each(['en', 'ar'] as const)(
      `preserves the ${app} signup draft in %s while policy failure blocks progression`,
      async (lang) => {
        localStorage.setItem('hsm.lang', lang);
        let resolvePolicy!: (response: [number, unknown]) => void;
        mock.onGet('/v1/auth/config').replyOnce(
          () =>
            new Promise<[number, unknown]>((resolve) => {
              resolvePolicy = resolve;
            }),
        );
        mock
          .onGet('/v1/auth/config')
          .reply(200, { otpChannel: 'whatsapp', whatsappAvailable: true });
        open('/signup', app);
        const name = await screen.findByLabelText(lang === 'ar' ? 'الاسم الكامل' : 'Full Name');
        fireEvent.change(name, { target: { value: 'Noura Ahmad' } });
        expectNoMethod();
        const next = screen.getByRole('button', { name: lang === 'ar' ? 'التالي' : 'Next' });
        expect(next).toBeDisabled();
        fireEvent.click(next);
        expect(mock.history.post).toHaveLength(0);
        await act(async () => resolvePolicy([503, {}]));
        await screen.findByRole('alert');
        expect(screen.getByDisplayValue('Noura Ahmad')).toBeInTheDocument();
        expectNoMethod();
        expect(next).toBeDisabled();
        const retry = screen.getByRole('button', {
          name: lang === 'ar' ? 'إعادة المحاولة' : 'Try again',
        });
        expect(retry).toHaveAttribute('data-tone', app);
        fireEvent.click(retry);
        act(() => name.focus());
        const phone = await screen.findByLabelText(
          lang === 'ar' ? 'رقم الهاتف المسجل في واتساب' : 'WhatsApp phone number',
        );
        expect(screen.getByDisplayValue('Noura Ahmad')).toBe(name);
        expect(name).toHaveFocus();
        fireEvent.change(phone, { target: { value: '+966501234567' } });
        await waitFor(() => expect(next).toBeEnabled());
        expect(mock.history.post).toHaveLength(0);
        fireEvent.click(next);
        await screen.findByRole('checkbox');
        expect(document.querySelector('input[type="email"]')).toBeNull();
        expect(screen.getByRole('checkbox')).not.toBeChecked();
        expect(
          screen.getByRole('button', {
            name: lang === 'ar' ? 'إنشاء الحساب' : 'Create Account',
            exact: true,
          }),
        ).toBeDisabled();
      },
    );

  for (const app of ['seeker', 'provider', 'admin'] as const)
    it.each(['en', 'ar'] as const)(`uses only phone and OTP for ${app} in %s`, async (lang) => {
      localStorage.setItem('hsm.lang', lang);
      mock.onGet('/v1/auth/config').reply(200, { otpChannel: 'whatsapp', whatsappAvailable: true });
      mock.onPost('/v1/auth/login').reply(202, challenge);
      open('/login', app);
      await screen.findByTestId('auth-channel-whatsapp');
      expect(screen.queryByTestId('change-otp-channel')).toBeNull();
      expect(document.querySelector('input[type="email"]')).toBeNull();
      setInput('input[type="tel"]', '+966501234567');
      await waitFor(() =>
        expect(
          screen.getByRole('button', {
            name: lang === 'ar' ? 'إرسال رمز التحقق' : 'Send verification code',
          }),
        ).toBeEnabled(),
      );
      fireEvent.click(
        screen.getByRole('button', {
          name: lang === 'ar' ? 'إرسال رمز التحقق' : 'Send verification code',
        }),
      );
      await screen.findByText(lang === 'ar' ? 'تحقق من واتساب' : 'Check WhatsApp');
      expect(JSON.parse(mock.history.post.find((r) => r.url === '/v1/auth/login')!.data)).toEqual({
        phoneNumber: '+966501234567',
      });
      expect(screen.queryByText('Verify your email')).toBeNull();
      expect(screen.queryByText('+966501234567')).toBeNull();
      expect(screen.getByTestId('otp-countdown')).toHaveTextContent('05:00');
    });

  it.each(['en', 'ar'] as const)(
    'shows a reversible alternative only in both mode (%s)',
    async (lang) => {
      localStorage.setItem('hsm.lang', lang);
      mock.onGet('/v1/auth/config').reply(200, {
        loginMode: 'both',
        otpChannel: 'whatsapp',
        whatsappAvailable: true,
      });
      open('/login');
      await screen.findByTestId('auth-channel-whatsapp');
      setInput('input[type="tel"]', '+966501234567');
      fireEvent.click(
        screen.getByRole('button', {
          name: lang === 'ar' ? 'استخدام البريد الإلكتروني' : 'Use email',
        }),
      );
      expect(document.querySelector('input[type="tel"]')).toBeNull();
      setInput('input[type="email"]', 'draft@example.test');
      fireEvent.click(
        screen.getByRole('button', { name: lang === 'ar' ? 'استخدام واتساب' : 'Use WhatsApp' }),
      );
      expect(screen.getByDisplayValue('+966501234567')).toBeVisible();
      expect(document.querySelector('input[type="email"]')).toBeNull();
      fireEvent.click(screen.getByTestId('change-otp-channel'));
      expect(screen.getByDisplayValue('draft@example.test')).toBeVisible();
      fireEvent.click(
        screen.getByRole('button', { name: lang === 'ar' ? 'إنشاء حساب' : 'Sign Up' }),
      );
      await screen.findByLabelText(lang === 'ar' ? 'الاسم الكامل' : 'Full Name');
      await screen.findByTestId('auth-channel-email');
      fireEvent.click(screen.getByTestId('change-otp-channel'));
      expect(screen.getByTestId('auth-channel-whatsapp')).toBeVisible();
      expect(mock.history.post).toHaveLength(0);
    },
  );

  it('carries the authorized WhatsApp contact into signup in dual mode without persisting it', async () => {
    mock
      .onGet('/v1/auth/config')
      .reply(200, { loginMode: 'both', otpChannel: 'whatsapp', whatsappAvailable: true });
    mock.onPost('/v1/auth/login').reply(202, challenge);
    open('/login');
    await screen.findByTestId('auth-channel-whatsapp');
    setInput('input[type="tel"]', '+966501234567');
    fireEvent.click(screen.getByRole('button', { name: 'Send verification code' }));
    fireEvent.click(await screen.findByTestId('otp-start-signup'));
    await screen.findByLabelText('Full Name');
    await screen.findByRole('button', { name: 'Use email' });
    expect(screen.getByLabelText('WhatsApp phone number')).toHaveValue('+966501234567');
    expect(JSON.stringify([sessionStorage, localStorage])).not.toContain('966501234567');
  });

  it.each(['email', 'whatsapp'] as const)(
    'ignores a stale choice when signup becomes %s only',
    async (mode) => {
      mock
        .onGet('/v1/auth/config')
        .replyOnce(200, { loginMode: 'both', otpChannel: 'whatsapp', whatsappAvailable: true });
      mock
        .onGet('/v1/auth/config')
        .reply(200, { loginMode: mode, otpChannel: mode, whatsappAvailable: true });
      open('/login');
      const toggle = await screen.findByTestId('change-otp-channel');
      if (mode === 'whatsapp') fireEvent.click(toggle);
      fireEvent.click(screen.getByRole('button', { name: 'Sign Up' }));
      await screen.findByLabelText('Full Name');
      await screen.findByTestId(`auth-channel-${mode}`);
      expect(screen.queryByTestId('change-otp-channel')).toBeNull();
      expect(mock.history.post).toHaveLength(0);
    },
  );

  it('does not silently enable email during a WhatsApp-only outage', async () => {
    mock
      .onGet('/v1/auth/config')
      .reply(200, { loginMode: 'whatsapp', otpChannel: 'whatsapp', whatsappAvailable: false });
    open('/login');
    await screen.findByText(providerUnavailable);
    expect(screen.getByRole('button', { name: 'Send verification code' })).toBeDisabled();
    expect(screen.queryByTestId('change-otp-channel')).toBeNull();
    expect(document.querySelector('input[type="email"]')).toBeNull();
  });

  it('uses only email when dual mode has no ready WhatsApp provider', async () => {
    mock
      .onGet('/v1/auth/config')
      .reply(200, { loginMode: 'both', otpChannel: 'email', whatsappAvailable: false });
    open('/login');
    expect(await screen.findByLabelText('Email Address')).toHaveAttribute(
      'autocomplete',
      'username webauthn',
    );
    expect(screen.queryByTestId('change-otp-channel')).toBeNull();
    expect(document.querySelector('input[type="tel"]')).toBeNull();
  });

  it.each(['sms', null, 'whatsapp'])(
    'rejects invalid or conflicting loginMode %s',
    async (loginMode) => {
      mock
        .onGet('/v1/auth/config')
        .reply(200, { loginMode, otpChannel: 'email', whatsappAvailable: true });
      open('/login');
      expect(await screen.findByRole('alert')).toHaveTextContent(unavailable);
      expectNoMethod();
    },
  );

  it.each(['seeker', 'provider', 'admin'] as const)(
    'uses email alone for %s under email policy',
    async (app) => {
      mock.onGet('/v1/auth/config').reply(200, { otpChannel: 'email', whatsappAvailable: true });
      mock
        .onPost('/v1/auth/login')
        .reply(202, { ...challenge, channel: 'email', maskedDestination: 'a•••@example.test' });
      open('/login', app);
      await screen.findByTestId('auth-channel-email');
      expect(screen.getByTestId(`auth-hero-${app}`)).toBeVisible();
      expect(document.querySelector('input[type="tel"]')).toBeNull();
      expect(screen.queryByTestId('change-otp-channel')).toBeNull();
      setInput('input[type="email"]', 'a@example.test');
      fireEvent.click(screen.getByRole('button', { name: 'Log In' }));
      await screen.findByText('Verify your email');
      expect(JSON.parse(mock.history.post.find((r) => r.url === '/v1/auth/login')!.data)).toEqual({
        email: 'a@example.test',
      });
    },
  );

  for (const app of ['seeker', 'provider', 'admin'] as const)
    it.each(['en', 'ar'] as const)(
      `keeps ${app} signup editable after a service failure and enters OTP only after a successful retry in %s`,
      async (lang) => {
        localStorage.setItem('hsm.lang', lang);
        mock
          .onGet('/v1/auth/config')
          .reply(200, { otpChannel: 'whatsapp', whatsappAvailable: true });
        mock.onPost('/v1/auth/register').replyOnce(503, {
          success: false,
          error: { code: 'DEPENDENCY_UNAVAILABLE', message: 'private-database-detail' },
        });
        mock.onPost('/v1/auth/register').reply(202, challenge);
        open('/signup', app);
        await screen.findByTestId('auth-channel-whatsapp');
        setInput('input[type="text"]', 'Noura Ahmad');
        setInput('input[type="tel"]', '+966501234567');
        const next = screen.getByRole('button', { name: lang === 'ar' ? 'التالي' : 'Next' });
        await waitFor(() => expect(next).toBeEnabled());
        fireEvent.click(next);
        fireEvent.click(await screen.findByRole('checkbox'));
        const submit = screen.getByRole('button', {
          name: lang === 'ar' ? 'إنشاء الحساب' : 'Create Account',
          exact: true,
        });
        await waitFor(() => expect(submit).toBeEnabled());
        fireEvent.click(submit);

        expect(await screen.findByRole('alert')).toHaveTextContent(
          lang === 'ar'
            ? 'خدمة إنشاء الحساب غير متاحة مؤقتًا. يرجى إعادة المحاولة بعد قليل.'
            : 'The registration service is temporarily unavailable. Please try again shortly.',
        );
        expect(screen.queryByText('private-database-detail')).toBeNull();
        expect(screen.queryByTestId('otp-input')).toBeNull();
        expect(screen.queryByTestId('otp-countdown')).toBeNull();
        expect(screen.getByRole('checkbox')).toBeChecked();
        expect(mock.history.post.map((request) => request.url)).toEqual(['/v1/auth/register']);
        const firstPayload = JSON.parse(mock.history.post[0].data);
        expect(firstPayload).toMatchObject({
          phoneNumber: '+966501234567',
          firstName: 'Noura',
          lastName: 'Ahmad',
        });
        expect(firstPayload).not.toHaveProperty('role');
        expect(firstPayload).not.toHaveProperty('roles');

        await waitFor(() => expect(submit).toBeEnabled());
        fireEvent.click(submit);
        await screen.findByText(lang === 'ar' ? 'تحقق من واتساب' : 'Check WhatsApp');
        expect(screen.queryByRole('alert')).toBeNull();
        expect(screen.getByTestId('otp-input')).toBeInTheDocument();
        expect(screen.getByTestId('otp-countdown')).toBeVisible();
        expect(mock.history.post.map((request) => request.url)).toEqual([
          '/v1/auth/register',
          '/v1/auth/register',
        ]);
        expect(JSON.parse(mock.history.post[1].data)).toEqual(firstPayload);
      },
    );

  it.each(['seeker', 'provider', 'admin'] as const)(
    'registers in the %s experience without requiring email or accepting a role from the UI',
    async (app) => {
      mock.onGet('/v1/auth/config').reply(200, { otpChannel: 'whatsapp', whatsappAvailable: true });
      mock.onPost('/v1/auth/register').reply(202, challenge);
      open('/signup', app);
      await screen.findByTestId('auth-channel-whatsapp');
      setInput('input[type="text"]', 'Noura Ahmad');
      setInput('input[type="tel"]', '+963912345678');
      await waitFor(() => expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled());
      fireEvent.click(screen.getByRole('button', { name: 'Next' }));
      expect(document.querySelector('input[type="email"]')).toBeNull();
      fireEvent.click(await screen.findByRole('checkbox'));
      fireEvent.click(screen.getByRole('button', { name: 'Create Account' }));
      await screen.findByText('Check WhatsApp');
      const payload = JSON.parse(
        mock.history.post.find((r) => r.url === '/v1/auth/register')!.data,
      );
      expect(payload.phoneNumber).toBe('+963912345678');
      expect(payload).not.toHaveProperty('email');
      expect(payload).not.toHaveProperty('role');
      expect(payload).not.toHaveProperty('roles');
    },
  );

  it.each(['seeker', 'provider', 'admin'] as const)(
    'honors saved email policy for %s signup without asking for an unused phone number',
    async (app) => {
      mock.onGet('/v1/auth/config').reply(200, { otpChannel: 'email', whatsappAvailable: false });
      mock.onPost('/v1/auth/register').reply(202, {
        ...challenge,
        channel: 'email',
        maskedDestination: 'n•••@example.test',
      });
      open('/signup', app);
      await screen.findByTestId('auth-channel-email');
      expect(document.querySelector('input[type="tel"]')).toBeNull();
      setInput('input[type="text"]', 'Noura Ahmad');
      fireEvent.click(screen.getByRole('button', { name: 'Next' }));
      setInput('input[type="email"]', 'noura@example.test');
      fireEvent.click(await screen.findByRole('checkbox'));
      fireEvent.click(screen.getByRole('button', { name: 'Create Account' }));
      await screen.findByText('Verify your email');
      const payload = JSON.parse(
        mock.history.post.find((r) => r.url === '/v1/auth/register')!.data,
      );
      expect(payload.email).toBe('noura@example.test');
      expect(payload).not.toHaveProperty('phoneNumber');
      expect(screen.getAllByText('Continue registration')[0]).toBeVisible();
    },
  );

  it('refreshes a changed policy after a rejected new login request', async () => {
    mock
      .onGet('/v1/auth/config')
      .replyOnce(200, { otpChannel: 'whatsapp', whatsappAvailable: true });
    mock.onGet('/v1/auth/config').reply(200, { otpChannel: 'email', whatsappAvailable: true });
    mock.onPost('/v1/auth/login').reply(409, { error: { code: 'AUTH_CHANNEL_CHANGED' } });
    open('/login');
    await screen.findByTestId('auth-channel-whatsapp');
    setInput('input[type="tel"]', '+966501234567');
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Send verification code' })).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Send verification code' }));
    await screen.findByTestId('auth-channel-email');
    expect(document.querySelector('input[type="tel"]')).toBeNull();
    expect(
      screen.getByText(
        'The selected sign-in method has changed. Continue with the method now shown.',
      ),
    ).toBeVisible();
    expect(mock.history.post).toHaveLength(1);
  });

  for (const app of ['seeker', 'provider', 'admin'] as const)
    it.each(['en', 'ar'] as const)(
      `keeps the ${app} OTP draft and deadline through connection failures and coalesced retries in %s`,
      async (lang) => {
        localStorage.setItem('hsm.lang', lang);
        const startedAt = Date.now();
        const clock = vi.spyOn(Date, 'now').mockReturnValue(startedAt);
        const client = createAuthQueryClient();
        mock
          .onGet('/v1/auth/config')
          .replyOnce(200, { otpChannel: 'whatsapp', whatsappAvailable: true });
        mock.onGet('/v1/auth/config').networkErrorOnce();
        let resolveRetry!: (response: [number, unknown]) => void;
        mock.onGet('/v1/auth/config').reply(
          () =>
            new Promise<[number, unknown]>((resolve) => {
              resolveRetry = resolve;
            }),
        );
        mock.onPost('/v1/auth/login').reply(202, challenge);
        mock.onPost('/v1/auth/verify-otp').reply(400, { error: { code: 'AUTH_OTP_INVALID' } });
        open('/login', app, client);
        await screen.findByTestId('auth-channel-whatsapp');
        setInput('input[type="tel"]', '+966501234567');
        const send = screen.getByRole('button', {
          name: lang === 'ar' ? 'إرسال رمز التحقق' : 'Send verification code',
        });
        await waitFor(() => expect(send).toBeEnabled());
        fireEvent.click(send);
        const codeInput = await screen.findByTestId('otp-input');
        fireEvent.change(codeInput, { target: { value: '123' } });
        act(() => codeInput.focus());
        clock.mockReturnValue(startedAt + 30_000);
        fireEvent(document, new Event('visibilitychange'));
        const timer = screen.getByTestId('otp-countdown');
        expect(timer).toHaveTextContent('04:30');

        await act(async () => {
          await client.refetchQueries({ queryKey: AUTH_CONFIG_QUERY_KEY });
        });
        const notice = await screen.findByRole('alert');
        expect(notice).toHaveTextContent(
          lang === 'ar'
            ? 'تعذّر الاتصال بخدمة تسجيل الدخول. أعد محاولة الاتصال دون مغادرة هذه الصفحة.'
            : 'Could not connect to the sign-in service. Retry the connection without leaving this page.',
        );
        expect(screen.getByTestId('otp-input')).toBe(codeInput);
        expect(codeInput).toHaveValue('123');
        expect(codeInput).toHaveFocus();
        const retry = screen.getByRole('button', {
          name: lang === 'ar' ? 'إعادة محاولة الاتصال' : 'Retry connection',
        });
        expect(retry).toHaveAttribute('data-tone', app);
        act(() => {
          fireEvent.click(retry);
          fireEvent.click(retry);
        });
        await waitFor(() => expect(resolveRetry).toBeDefined());
        expect(mock.history.get.filter((r) => r.url === '/v1/auth/config')).toHaveLength(3);
        expect(
          screen.getByRole('button', {
            name: lang === 'ar' ? 'جارٍ إعادة الاتصال…' : 'Reconnecting…',
          }),
        ).toBeDisabled();
        expect(notice).toBeVisible();
        expect(codeInput).toHaveValue('123');
        expect(codeInput).toHaveFocus();
        expect(screen.getByTestId('otp-countdown')).toBe(timer);
        expect(timer).toHaveTextContent('04:30');
        expect(mock.history.post.map((r) => r.url)).toEqual(['/v1/auth/login']);

        await act(async () => {
          resolveRetry([503, {}]);
        });
        await waitFor(() => expect(retry).toBeEnabled());
        expect(notice).toBeVisible();
        fireEvent.click(retry);
        await waitFor(() =>
          expect(mock.history.get.filter((r) => r.url === '/v1/auth/config')).toHaveLength(4),
        );
        await act(async () => {
          resolveRetry([200, { otpChannel: 'whatsapp', whatsappAvailable: true }]);
        });
        await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
        expect(screen.getByTestId('otp-input')).toBe(codeInput);
        expect(codeInput).toHaveValue('123');
        expect(codeInput).toHaveFocus();
        expect(timer).toHaveTextContent('04:30');
        fireEvent.change(codeInput, { target: { value: '123456' } });
        fireEvent.click(screen.getByRole('button', { name: lang === 'ar' ? 'تأكيد' : 'Confirm' }));
        await waitFor(() =>
          expect(mock.history.post.map((r) => r.url)).toEqual([
            '/v1/auth/login',
            '/v1/auth/verify-otp',
          ]),
        );
        expect(JSON.parse(mock.history.post[1].data)).toEqual({
          challengeId: challenge.challengeId,
          code: '123456',
        });
      },
    );

  it.each(['verify-otp', 'resend-otp'] as const)(
    'rejects cached settings after %s refuses a previously permitted OTP',
    async (endpoint) => {
      mock.onGet('/v1/auth/config').replyOnce(200, {
        loginMode: 'both',
        otpChannel: 'whatsapp',
        whatsappAvailable: true,
      });
      mock.onGet('/v1/auth/config').replyOnce(503, {});
      mock
        .onGet('/v1/auth/config')
        .reply(200, { loginMode: 'email', otpChannel: 'email', whatsappAvailable: true });
      mock.onPost('/v1/auth/login').reply(202, challenge);
      mock.onPost(`/v1/auth/${endpoint}`).reply(409, { error: { code: 'AUTH_CHANNEL_CHANGED' } });
      open('/login');
      fireEvent.change(await screen.findByLabelText('WhatsApp phone number'), {
        target: { value: '+966501234567' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Send verification code' }));
      const code = await screen.findByTestId('otp-input');
      if (endpoint === 'verify-otp') fireEvent.change(code, { target: { value: '123456' } });
      fireEvent.click(
        screen.getByRole('button', { name: endpoint === 'verify-otp' ? 'Confirm' : 'Resend code' }),
      );
      expect(await screen.findByRole('alert')).toHaveTextContent(unavailable);
      expect(screen.queryByTestId('otp-input')).toBeNull();
      expectNoMethod();
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      await screen.findByTestId('auth-channel-email');
      expect(screen.queryByTestId('change-otp-channel')).toBeNull();
      expect(mock.history.post.map((request) => request.url)).toEqual([
        '/v1/auth/login',
        `/v1/auth/${endpoint}`,
      ]);
    },
  );

  it.each(['/login', '/signup'] as const)(
    'keeps verification available but hides resend during a WhatsApp outage on %s',
    async (path) => {
      const client = createAuthQueryClient();
      const issuance = path === '/login' ? '/v1/auth/login' : '/v1/auth/register';
      mock
        .onGet('/v1/auth/config')
        .replyOnce(200, { loginMode: 'both', otpChannel: 'whatsapp', whatsappAvailable: true });
      mock
        .onGet('/v1/auth/config')
        .reply(200, { loginMode: 'both', otpChannel: 'email', whatsappAvailable: false });
      mock.onPost(issuance).reply(202, challenge);
      mock.onPost('/v1/auth/verify-otp').reply(400, { error: { code: 'AUTH_OTP_INVALID' } });
      open(path, 'seeker', client);
      fireEvent.change(await screen.findByLabelText('WhatsApp phone number'), {
        target: { value: '+966501234567' },
      });
      if (path === '/login') {
        fireEvent.click(screen.getByRole('button', { name: 'Send verification code' }));
      } else {
        setInput('input[type="text"]', 'Ada Lovelace');
        fireEvent.click(screen.getByRole('button', { name: 'Next' }));
        fireEvent.click(await screen.findByRole('checkbox'));
        fireEvent.click(screen.getByRole('button', { name: 'Create Account' }));
      }
      const code = await screen.findByTestId('otp-input');
      expect(screen.getByRole('button', { name: 'Resend code' })).toBeEnabled();
      fireEvent.change(code, { target: { value: '123' } });
      await act(async () => {
        await client.refetchQueries({ queryKey: AUTH_CONFIG_QUERY_KEY });
      });
      expect(await screen.findByText(/WhatsApp resend is temporarily unavailable/)).toBeVisible();
      expect(screen.queryByRole('button', { name: 'Resend code' })).toBeNull();
      expect(screen.queryByText(/reached the request limit/)).toBeNull();
      expect(screen.queryByTestId('otp-start-signup')).toBeNull();
      expect(screen.getByTestId('otp-input')).toBe(code);
      expect(code).toHaveValue('123');
      fireEvent.change(code, { target: { value: '123456' } });
      fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
      await screen.findByRole('alert');
      expect(mock.history.post.map((request) => request.url)).toEqual([
        issuance,
        '/v1/auth/verify-otp',
      ]);
      if (path === '/login') {
        fireEvent.click(screen.getByRole('button', { name: 'Start sign-in again' }));
        await screen.findByTestId('auth-channel-email');
        expect(screen.queryByTestId('change-otp-channel')).toBeNull();
      }
    },
  );

  it('discards an old signup proof when the server withdraws the selected channel', async () => {
    mock
      .onGet('/v1/auth/config')
      .replyOnce(200, { loginMode: 'whatsapp', otpChannel: 'whatsapp', whatsappAvailable: true });
    mock
      .onGet('/v1/auth/config')
      .reply(200, { loginMode: 'email', otpChannel: 'email', whatsappAvailable: true });
    mock.onPost('/v1/auth/register').reply(202, challenge);
    mock.onPost('/v1/auth/verify-otp').reply(409, { error: { code: 'AUTH_CHANNEL_CHANGED' } });
    open('/signup');
    await screen.findByTestId('auth-channel-whatsapp');
    setInput('input[type="text"]', 'Ada Lovelace');
    setInput('input[type="tel"]', '+966501234567');
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    fireEvent.click(await screen.findByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Create Account' }));
    fireEvent.change(await screen.findByTestId('otp-input'), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    await screen.findByTestId('auth-channel-email');
    expect(screen.queryByTestId('otp-input')).toBeNull();
    expect(screen.queryByTestId('change-otp-channel')).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(mock.history.post).toHaveLength(2);
  });

  it('drops the disallowed proof and partial code when a fresh policy restricts the form to email', async () => {
    const client = createAuthQueryClient();
    mock
      .onGet('/v1/auth/config')
      .replyOnce(200, { otpChannel: 'whatsapp', whatsappAvailable: true });
    mock.onGet('/v1/auth/config').replyOnce(503, {});
    mock.onGet('/v1/auth/config').reply(200, { otpChannel: 'email', whatsappAvailable: true });
    mock.onPost('/v1/auth/login').reply(202, challenge);
    mock.onPost('/v1/auth/verify-otp').reply(400, { error: { code: 'AUTH_OTP_INVALID' } });
    open('/login', 'admin', client);
    await screen.findByTestId('auth-channel-whatsapp');
    setInput('input[type="tel"]', '+966501234567');
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Send verification code' })).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Send verification code' }));
    const codeInput = await screen.findByTestId('otp-input');
    fireEvent.change(codeInput, { target: { value: '123' } });
    act(() => codeInput.focus());
    await act(async () => {
      await client.refetchQueries({ queryKey: AUTH_CONFIG_QUERY_KEY });
    });
    expect(screen.getByTestId('otp-input')).toBe(codeInput);
    expect(codeInput).toHaveValue('123');
    expect(codeInput).toHaveFocus();
    expect(screen.queryByText(unavailable)).toBeNull();
    await act(async () => {
      await client.refetchQueries({ queryKey: AUTH_CONFIG_QUERY_KEY });
    });
    await screen.findByTestId('auth-channel-email');
    expect(screen.queryByText('Check WhatsApp')).toBeNull();
    expect(screen.queryByTestId('otp-input')).toBeNull();
    expect(screen.queryByTestId('change-otp-channel')).toBeNull();
    expect(screen.getByLabelText('Email Address')).toHaveValue('');
    expect(mock.history.post.map((request) => request.url)).toEqual(['/v1/auth/login']);
  });
});
