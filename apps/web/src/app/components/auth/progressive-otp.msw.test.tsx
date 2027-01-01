import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { MemoryRouter, Route, Routes } from 'react-router';
import { CURRENT_LEGAL_DOCUMENTS } from '@homeservicemarketplace/contracts';
import { API_BASE_URL } from '../../../lib/api';
import { AuthProvider, createAuthQueryClient } from '../../../lib/auth-provider';
import { LanguageProvider } from '../../i18n/LanguageContext';
import { LoginPage } from '../../pages/AuthPages';

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

it('verifies a new identifier before asking for the name and current consent, with no contact or OTP in alerts or storage', async () => {
  const submitted: unknown[] = [];
  const email = 'new-user@example.test';
  const proof = { challengeId: 'private-challenge', code: '017423' };
  const sensitive = /private-challenge|017423|new-user@example\.test|private-id|SELECT|Bearer/;
  const unsafe = 'SELECT * FROM accounts Bearer secret';
  let verified = false;
  const base = API_BASE_URL + '/v1';
  server.use(
    http.get(base + '/auth/config', () =>
      HttpResponse.json({ otpChannel: 'email', whatsappAvailable: true }),
    ),
    http.get(base + '/auth/session', () =>
      HttpResponse.json(
        verified
          ? {
              id: 'private-id',
              email,
              firstName: 'Noura',
              lastName: 'Ali',
              status: 'ACTIVE',
              emailVerifiedAt: '2027-01-01T10:00:00Z',
              mfaEnabled: false,
              roles: ['customer'],
            }
          : null,
      ),
    ),
    http.get(base + '/legal/documents', () =>
      HttpResponse.json({
        documents: Object.values(CURRENT_LEGAL_DOCUMENTS),
        acceptanceOpen: true,
      }),
    ),
    http.post(base + '/auth/login', async ({ request }) => {
      submitted.push(await request.json());
      return HttpResponse.json(
        {
          otpRequired: true,
          challengeId: proof.challengeId,
          channel: 'email',
          codeLength: 6,
          expiresInSeconds: 300,
          maskedDestination: unsafe,
        },
        { status: 202 },
      );
    }),
    http.post(base + '/auth/verify-otp', async ({ request }) => {
      submitted.push(await request.json());
      if (submitted.length === 2) {
        return HttpResponse.json(
          { error: { code: 'AUTH_SIGNUP_REQUIRED', message: unsafe } },
          { status: 409 },
        );
      }
      verified = true;
      return HttpResponse.json({ success: true });
    }),
  );

  const client = createAuthQueryClient();
  const view = render(
    <AuthProvider client={client}>
      <LanguageProvider>
        <MemoryRouter initialEntries={['/login']}>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/home" element={<div>Signed in</div>} />
          </Routes>
        </MemoryRouter>
      </LanguageProvider>
    </AuthProvider>,
  );
  const checkPrivacy = () => {
    expect(document.body.textContent).not.toMatch(sensitive);
    expect(JSON.stringify([localStorage, sessionStorage])).not.toMatch(sensitive);
    const keys = client
      .getQueryCache()
      .getAll()
      .map((q) => q.queryKey);
    expect(JSON.stringify(keys)).not.toMatch(sensitive);
  };
  const identity = await screen.findByLabelText('Email Address');
  expect(identity).toHaveAttribute('autocomplete', 'username webauthn');
  expect(document.querySelectorAll('input')).toHaveLength(1);
  fireEvent.change(identity, { target: { value: email } });
  const start = screen.getByRole('button', { name: 'Log In' });
  fireEvent.click(start);
  expect(start).toBeDisabled();
  expect(start).toHaveAttribute('aria-busy', 'true');
  fireEvent.click(start);
  const otp = await screen.findByTestId('otp-input');
  expect(submitted).toEqual([{ email }]);
  fireEvent.change(otp, { target: { value: proof.code } });
  checkPrivacy();
  fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
  const name = await screen.findByLabelText('Full Name');
  expect(submitted).toEqual([{ email }, proof]);
  expect(verified).toBe(false);
  checkPrivacy();
  fireEvent.change(name, { target: { value: 'Noura Ali' } });
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  expect(document.querySelector('input[type=email]')).toBeNull();
  const consent = await screen.findByRole('checkbox');
  await waitFor(() => expect(consent).toBeEnabled());
  const create = screen.getByRole('button', { name: 'Create Account' });
  expect(create).toBeDisabled();
  fireEvent.click(consent);
  fireEvent.click(create);
  await screen.findByText('Signed in');
  expect(submitted).toEqual([
    { email },
    proof,
    {
      ...proof,
      signup: {
        firstName: 'Noura',
        lastName: 'Ali',
        legalAcceptance: expect.objectContaining({
          locale: 'en',
          termsVersion: CURRENT_LEGAL_DOCUMENTS.TERMS_OF_SERVICE.version,
          privacyVersion: CURRENT_LEGAL_DOCUMENTS.PRIVACY_NOTICE.version,
        }),
      },
    },
  ]);
  checkPrivacy();
  view.unmount();
  client.clear();
});
