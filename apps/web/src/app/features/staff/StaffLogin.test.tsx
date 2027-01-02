import { afterEach, beforeEach, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import MockAdapter from 'axios-mock-adapter';
import { api } from '../../../lib/api';
import { AuthProvider, createAuthQueryClient } from '../../../lib/auth-provider';
import StaffPortal from './StaffPortal';

const config = '/v1/auth/config';
const whatsapp = { loginMode: 'whatsapp', otpChannel: 'whatsapp', whatsappAvailable: true };
let mock: MockAdapter;

function show(lang = 'en') {
  localStorage.setItem('hsm.lang', lang);
  render(
    <AuthProvider client={createAuthQueryClient()}>
      <MemoryRouter initialEntries={['/staff']}>
        <StaffPortal />
      </MemoryRouter>
    </AuthProvider>,
  );
}

beforeEach(() => {
  mock = new MockAdapter(api);
  mock.onGet('/v1/auth/session').reply(200, null);
});

afterEach(() => {
  cleanup();
  mock.restore();
  localStorage.clear();
  sessionStorage.clear();
});

it('explains why an email invitation is unavailable under WhatsApp-only policy', async () => {
  mock.onGet(config).reply(200, whatsapp);
  show('ar');
  expect(await screen.findByText(/دخول الموظفين غير متاح/)).toBeVisible();
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.queryByTestId('change-otp-channel')).toBeNull();
  expect(mock.history.post).toHaveLength(0);
});

it('keeps work email in dual mode and refreshes the policy after a server refusal', async () => {
  mock.onGet(config).replyOnce(200, { ...whatsapp, loginMode: 'both' });
  mock.onGet(config).reply(200, whatsapp);
  mock.onPost('/v1/auth/login').reply(409, { error: { code: 'AUTH_CHANNEL_CHANGED' } });
  show();
  const email = await screen.findByLabelText('Email');
  expect(screen.queryByTestId('change-otp-channel')).toBeNull();
  fireEvent.change(email, { target: { value: 'employee@example.test' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send verification code' }));
  expect(await screen.findByText(/Staff sign-in is unavailable/)).toBeVisible();
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(mock.history.post).toHaveLength(1);
  expect(JSON.parse(mock.history.post[0].data)).toEqual({ email: 'employee@example.test' });
});
