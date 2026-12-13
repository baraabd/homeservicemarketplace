import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { MemoryRouter, Route, Routes } from 'react-router';
import { api } from '../../../lib/api';
import { AuthProvider, createAuthQueryClient } from '../../../lib/auth-provider';
import { GuestOnly, RequireAdmin, RequireTechnical } from '../../../lib/route-guards';
import { LanguageProvider } from '../../i18n/LanguageContext';
import { EcosystemProvider } from '../../context/EcosystemContext';
import { AppSelector } from '../../pages/AppSelector';
import { LoginPage } from '../../pages/AuthPages';
import { TechnicalLoginPage } from './TechnicalPortal';

vi.mock('./TechnicalMonitor', () => ({ TechnicalMonitor: () => null }));

const endpoint = '/v1/technical/auth/login';
const credentials = { email: 'responder@example.test', password: 'Team-test-password!' };
let mock: MockAdapter;
let signedIn: boolean;

beforeEach(() => {
  signedIn = false;
  mock = new MockAdapter(api);
  mock.onGet('/v1/auth/config').reply(200, { otpChannel: 'email', whatsappAvailable: false });
  mock
    .onGet('/v1/auth/session')
    .reply(() => [
      200,
      signedIn ? { id: 'responder', roles: ['technical'], status: 'ACTIVE' } : null,
    ]);
});

afterEach(() => {
  mock.restore();
  window.localStorage.clear();
  window.sessionStorage.clear();
});

function show(path: string, lang: 'en' | 'ar' = 'en') {
  window.localStorage.setItem('hsm.lang', lang);
  render(
    <AuthProvider client={createAuthQueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route element={<RequireAdmin />}>
            <Route path="/admin/*" element={<p>Admin area</p>} />
          </Route>
          <Route
            path="/select"
            element={
              <LanguageProvider>
                <AppSelector />
              </LanguageProvider>
            }
          />
          <Route element={<GuestOnly />}>
            <Route
              path="/login"
              element={
                <LanguageProvider>
                  <EcosystemProvider>
                    <LoginPage />
                  </EcosystemProvider>
                </LanguageProvider>
              }
            />
          </Route>
          <Route path="/technical/login" element={<TechnicalLoginPage />} />
          <Route element={<RequireTechnical />}>
            <Route path="/technical/incidents" element={<p>Team incidents</p>} />
          </Route>
        </Routes>
      </MemoryRouter>
    </AuthProvider>,
  );
}

async function submitTeamLogin() {
  const email = await screen.findByLabelText('Email');
  const password = screen.getByLabelText('Password');
  fireEvent.input(email, { target: { value: credentials.email } });
  fireEvent.input(password, { target: { value: credentials.password } });
  fireEvent.click(screen.getByRole('button', { name: 'Sign in to technical portal' }));
  return { email, password };
}

describe('technical team sign-in', () => {
  it.each(['/select', '/admin'])(
    'opens a dedicated sign-in from %s before any credentials',
    async (path) => {
      show(path, 'ar');
      const link = await screen.findByRole('link', { name: 'دخول الفريق التقني' });
      expect(link).toHaveAttribute('href', '/technical/login');
      fireEvent.click(link);
      expect(await screen.findByRole('heading', { name: 'بوابة مراقبة الأخطاء' })).toBeVisible();
      expect(screen.getByLabelText('البريد الإلكتروني')).toHaveValue('');
      expect(screen.getByLabelText('كلمة المرور')).toHaveValue('');
      expect(mock.history.post).toHaveLength(0);
    },
  );

  it('takes a technician from the admin login to incidents without an admin or OTP request', async () => {
    mock.onPost(endpoint).reply(() => {
      signedIn = true;
      return [200, {}];
    });
    show('/admin');
    fireEvent.click(await screen.findByRole('link', { name: 'Technical team sign-in' }));
    await submitTeamLogin();
    expect(await screen.findByText('Team incidents')).toBeVisible();
    expect(mock.history.post.map(({ url }) => url)).toEqual([endpoint]);
    expect(JSON.parse(mock.history.post[0].data)).toEqual(credentials);
    expect(screen.queryByText('Admin area')).toBeNull();
  });

  it('routes administrators back to the guarded sign-in with OTP', async () => {
    show('/technical/login');
    fireEvent.click(
      await screen.findByRole('link', { name: 'Admin sign-in with verification code' }),
    );
    expect(await screen.findByTestId('auth-hero-admin')).toBeVisible();
    expect(await screen.findByRole('button', { name: 'Log In' })).toBeEnabled();
    expect(screen.queryByText('Admin area')).toBeNull();
  });

  it('replaces email verification with a portal link after team password proof in admin login', async () => {
    mock.onPost('/v1/auth/login').reply(403, {
      error: { code: 'AUTH_TECHNICAL_LOGIN_REQUIRED', message: 'internal failure detail' },
    });
    show('/admin');
    const login = await screen.findByRole('button', { name: 'Log In' });
    const email = screen.getByLabelText('Email Address');
    const password = screen.getByLabelText('Password');
    fireEvent.change(email, { target: { value: credentials.email } });
    fireEvent.change(password, { target: { value: credentials.password } });
    fireEvent.click(login);
    expect(await screen.findByRole('alert')).toHaveTextContent('technical team portal');
    expect(password).toHaveValue('');
    expect(screen.queryByText(/internal failure detail|Request email verification/)).toBeNull();
    expect(screen.queryByTestId('otp-input')).toBeNull();
    fireEvent.click(screen.getByRole('link', { name: 'Technical team sign-in' }));
    expect(await screen.findByLabelText('Email')).toHaveValue('');
    expect(screen.getByLabelText('Password')).toHaveValue('');
    expect(mock.history.post.map(({ url }) => url)).toEqual(['/v1/auth/login']);
  });

  it.each([
    [400, 'Sign-in failed.', 'تعذر الدخول بهذه البيانات.'],
    [401, 'Sign-in failed.', 'تعذر الدخول بهذه البيانات.'],
    [403, 'Sign-in failed.', 'تعذر الدخول بهذه البيانات.'],
    [429, 'Too many attempts.', 'محاولات كثيرة.'],
    [503, 'Sign-in could not be confirmed.', 'تعذر تأكيد الدخول الآن.'],
  ] as const)('handles %i privately and clears only the password', async (status, en, ar) => {
    mock.onPost(endpoint).reply(status, { message: 'internal failure detail' });
    show('/technical/login');
    const { email, password } = await submitTeamLogin();
    expect(await screen.findByRole('alert')).toHaveTextContent(en);
    expect(screen.queryByText(/internal failure detail/)).toBeNull();
    expect(email).toHaveValue(credentials.email);
    expect(password).toHaveValue('');
    expect(password).toHaveFocus();
    expect(mock.history.post.map(({ url }) => url)).toEqual([endpoint]);
    fireEvent.click(screen.getByRole('button', { name: /Switch language/ }));
    expect(screen.getByRole('alert')).toHaveTextContent(ar);
    fireEvent.input(password, { target: { value: 'retry' } });
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
