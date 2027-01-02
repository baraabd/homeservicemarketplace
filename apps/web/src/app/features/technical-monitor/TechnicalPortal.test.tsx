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

const endpoint = '/v1/auth/login';
const credentials = { email: 'responder@example.test' };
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
  fireEvent.input(email, { target: { value: credentials.email } });
  fireEvent.click(screen.getByRole('button', { name: 'Sign in to technical portal' }));
  return { email };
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
      expect(await screen.findByLabelText('البريد الإلكتروني')).toHaveValue('');
      expect(mock.history.post).toHaveLength(0);
    },
  );

  it('uses the linked phone when email sign-in is disabled', async () => {
    mock.onGet('/v1/auth/config').reply(200, {
      loginMode: 'whatsapp',
      otpChannel: 'whatsapp',
      whatsappAvailable: true,
    });
    mock.onPost(endpoint).reply(200, {
      otpRequired: true,
      challengeId: 'team-phone',
      codeLength: 6,
      expiresInSeconds: 300,
      channel: 'whatsapp',
    });
    show('/technical/login');
    const phone = await screen.findByLabelText('WhatsApp phone number');
    expect(screen.queryByLabelText('Email')).toBeNull();
    expect(screen.queryByTestId('change-otp-channel')).toBeNull();
    fireEvent.change(phone, { target: { value: '+963944123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in to technical portal' }));
    expect(await screen.findByTestId('otp-input')).toBeInTheDocument();
    expect(JSON.parse(mock.history.post[0].data)).toEqual({ phoneNumber: '+963944123456' });
  });

  it('offers the alternate method to linked technical accounts only with both enabled', async () => {
    mock.onGet('/v1/auth/config').reply(200, {
      loginMode: 'both',
      otpChannel: 'whatsapp',
      whatsappAvailable: true,
    });
    show('/technical/login');
    expect(await screen.findByLabelText('Email')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Use WhatsApp' }));
    expect(screen.getByLabelText('WhatsApp phone number')).toBeVisible();
    expect(screen.queryByLabelText('Email')).toBeNull();
    expect(mock.history.post).toHaveLength(0);
  });

  it('takes a technician to incidents only after successful OTP verification', async () => {
    mock.onPost(endpoint).reply(202, {
      otpRequired: true,
      challengeId: 'team',
      codeLength: 6,
      expiresInSeconds: 300,
      channel: 'email',
    });
    mock.onPost('/v1/auth/verify-otp').reply(() => {
      signedIn = true;
      return [200, {}];
    });
    show('/admin');
    fireEvent.click(await screen.findByRole('link', { name: 'Technical team sign-in' }));
    await submitTeamLogin();
    fireEvent.change(await screen.findByTestId('otp-input'), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(await screen.findByText('Team incidents')).toBeVisible();
    expect(mock.history.post.map(({ url }) => url)).toEqual([endpoint, '/v1/auth/verify-otp']);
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

  it.each([400, 401, 403, 429, 503])('handles %i privately', async (status) => {
    mock.onPost(endpoint).reply(status, { message: 'internal failure detail' });
    show('/technical/login');
    const { email } = await submitTeamLogin();
    expect(await screen.findByRole('alert')).toBeVisible();
    expect(screen.queryByText(/internal failure detail/)).toBeNull();
    expect(email).toHaveValue(credentials.email);
    expect(mock.history.post.map(({ url }) => url)).toEqual([endpoint]);
    fireEvent.click(screen.getByRole('button', { name: /Switch language/ }));
    expect(screen.getByRole('alert')).toHaveTextContent(/[ء-ي]/u);
    fireEvent.change(email, { target: { value: 'retry@example.test' } });
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
