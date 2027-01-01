import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import MockAdapter from 'axios-mock-adapter';
import { api } from '../../../lib/api';
import { AUTH_CONFIG_PATH, AUTH_CONFIG_QUERY_KEY } from '../../../lib/auth-policy-query';
import { resolvePostAuthDestination } from '../../../lib/auth-destination';
import { STAFF_ROLES } from '../../../../../../packages/contracts/src/staff';
import { marketplaceEntry } from '../landing/app-entry';
import StaffPortal from './StaffPortal';

const user = vi.hoisted(() => ({ id: 'staff', roles: ['support_agent'], status: 'ACTIVE' }));
let signedIn = true;
vi.mock('../../../lib/auth-provider', async () => {
  const { login, verifyOtp, resendOtp } = await import('../../../lib/auth-api');
  return { useAuth: () => ({ user: signedIn ? user : null, login, verifyOtp, resendOtp }) };
});
const base = '/v1/staff/work';
const scope = {
  area: 'support',
  areas: ['support'],
  roles: ['support_agent'],
  permissions: ['support:read'],
  actions: ['availability'],
  nextCursor: null,
  available: false,
};
const ticket = {
  id: 'ticket',
  version: '8',
  title: 'SUP-001',
  subtitle: 'Need help',
  status: 'OPEN',
  updatedAt: '2026-01-01T10:00:00Z',
  fields: [],
  actions: ['reply'],
};
let mock: MockAdapter;
function show(path = '/staff', client = new QueryClient()) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <QueryClientProvider client={client}>
        <Routes>
          <Route path="/staff/*" element={<StaffPortal />} />
        </Routes>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}
beforeEach(() => {
  signedIn = true;
  user.roles = ['support_agent'];
  localStorage.setItem('hsm.lang', 'en');
  mock = new MockAdapter(api);
});
afterEach(() => {
  cleanup();
  mock.restore();
});
const emailPolicy = { otpChannel: 'email', whatsappAvailable: true };
const whatsappPolicy = { otpChannel: 'whatsapp', whatsappAvailable: true };
const challenge = {
  otpRequired: true,
  challengeId: 'staff-challenge',
  codeLength: 6,
  expiresInSeconds: 300,
};
it('uses only the selected work email and retires an open challenge after a policy change', async () => {
  signedIn = false;
  mock.onGet(AUTH_CONFIG_PATH).reply(200, emailPolicy);
  mock.onPost('/v1/auth/login').reply(202, { ...challenge, channel: 'email' });
  show();
  const email = await screen.findByLabelText('Email');
  expect(screen.queryByTestId('change-otp-channel')).toBeNull();
  expect(screen.queryByLabelText('WhatsApp phone number')).toBeNull();
  fireEvent.change(email, { target: { value: 'employee@example.test' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send verification code' }));
  const otp = await screen.findByTestId('otp-input');
  expect(JSON.parse(mock.history.post[0].data)).toEqual({ email: 'employee@example.test' });

  mock.onGet(AUTH_CONFIG_PATH).reply(200, whatsappPolicy);
  mock.onPost('/v1/auth/verify-otp').reply(400, { error: { code: 'AUTH_OTP_INVALID' } });
  fireEvent.change(otp, { target: { value: '123456' } });
  fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
  expect(await screen.findByLabelText('WhatsApp phone number')).toBeVisible();
  expect(screen.queryByTestId('otp-input')).toBeNull();
  expect(mock.history.post.map((request) => request.url)).toEqual([
    '/v1/auth/login',
    '/v1/auth/verify-otp',
  ]);
});
it('sends only the normalized WhatsApp number in Arabic with no channel switch or signup', async () => {
  signedIn = false;
  localStorage.setItem('hsm.lang', 'ar');
  mock.onGet(AUTH_CONFIG_PATH).reply(200, whatsappPolicy);
  mock.onPost('/v1/auth/login').reply(202, { ...challenge, channel: 'whatsapp' });
  show();
  const phone = await screen.findByLabelText('رقم الهاتف المسجل في واتساب');
  expect(screen.queryByTestId('change-otp-channel')).toBeNull();
  expect(document.querySelector('input[type="email"]')).toBeNull();
  expect(screen.getByTestId('dial-code-select')).toHaveValue('SY');
  fireEvent.change(phone, { target: { value: '٠٩١٢٣٤٥٦٧٨' } });
  fireEvent.click(screen.getByRole('button', { name: 'إرسال رمز التحقق' }));
  expect(await screen.findByText('تحقق من واتساب')).toBeVisible();
  expect(JSON.parse(mock.history.post[0].data)).toEqual({ phoneNumber: '+963912345678' });
  expect(screen.queryByTestId('otp-start-signup')).toBeNull();
});
it('never sends to a stale channel when the administrator changes it before submission', async () => {
  signedIn = false;
  mock.onGet(AUTH_CONFIG_PATH).replyOnce(200, emailPolicy);
  mock.onGet(AUTH_CONFIG_PATH).reply(200, whatsappPolicy);
  show();
  fireEvent.change(await screen.findByLabelText('Email'), {
    target: { value: 'work@example.test' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Send verification code' }));
  expect(await screen.findByLabelText('WhatsApp phone number')).toBeVisible();
  expect(mock.history.post).toHaveLength(0);
});
it('blocks cached policy and unavailable WhatsApp, with an explicit retry and no email fallback', async () => {
  signedIn = false;
  const client = new QueryClient();
  client.setQueryData(AUTH_CONFIG_QUERY_KEY, emailPolicy);
  mock.onGet(AUTH_CONFIG_PATH).replyOnce(503);
  mock.onGet(AUTH_CONFIG_PATH).replyOnce(200, { ...whatsappPolicy, whatsappAvailable: false });
  mock.onGet(AUTH_CONFIG_PATH).reply(200, whatsappPolicy);
  show('/staff', client);
  fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
  expect(await screen.findByText(/WhatsApp verification is temporarily unavailable/)).toBeVisible();
  expect(screen.queryByLabelText('Email')).toBeNull();
  expect(screen.queryByTestId('change-otp-channel')).toBeNull();
  const send = screen.getByRole('button', { name: 'Send verification code' });
  expect(send).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  await waitFor(() => expect(send).toBeEnabled());
  expect(mock.history.post).toHaveLength(0);
});
it('keeps specialist accounts out of the market, even for an old return link; regular identities retain their choices', () => {
  for (const role of STAFF_ROLES.filter((r) => !r.startsWith('dispute_'))) {
    expect(
      resolvePostAuthDestination({ userRoles: [role], returnTo: '/home', intentApp: 'admin' }),
    ).toBe('/staff');
    expect(marketplaceEntry({ roles: [role], status: 'ACTIVE' })).toEqual({
      professional: false,
      customer: false,
      canApply: false,
    });
  }
  expect(marketplaceEntry({ roles: ['customer', 'provider'], status: 'ACTIVE' })).toEqual({
    professional: true,
    customer: true,
    canApply: false,
  });
  expect(
    resolvePostAuthDestination({ userRoles: ['technical', 'admin'], returnTo: '/admin' }),
  ).toBe('/admin');
  expect(
    resolvePostAuthDestination({
      userRoles: ['admin', 'dispute_reader'],
      returnTo: '/admin/disputes',
    }),
  ).toBe('/admin/disputes');
});
it('does not load work data for other accounts or invalid staff combinations', () => {
  user.roles = ['customer'];
  show();
  expect(screen.getByText('Workspace unavailable')).toBeInTheDocument();
  cleanup();
  user.roles = ['accountant', 'finance_manager'];
  show();
  expect(mock.history.get).toHaveLength(0);
});
it('limits navigation to server areas, never opts in automatically and binds replies to the selected revision', async () => {
  mock.onGet(base).reply(200, { ...scope, items: [ticket] });
  mock.onPost(base).reply(200, { ok: true });
  show();
  expect(await screen.findByRole('heading', { name: 'Assigned tickets' })).toBeVisible();
  expect(screen.queryByRole('link', { name: 'Settlements' })).toBeNull();
  expect(screen.queryByText('Release ticket')).toBeNull();
  expect(mock.history.post).toHaveLength(0);
  fireEvent.click(screen.getByText('Reply to ticket'));
  fireEvent.change(await screen.findByLabelText('Reply message'), {
    target: { value: 'Support reply' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Review' }));
  expect(mock.history.post).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: 'Confirm action' }));
  await waitFor(() => expect(mock.history.post).toHaveLength(1));
  expect(JSON.parse(mock.history.post[0].data)).toEqual({
    id: 'ticket',
    version: '8',
    action: 'reply',
    data: { message: 'Support reply' },
  });
  expect(mock.history.get.every((r) => r.url === base)).toBe(true);
});
it('hides old queue contents after a refused refresh', async () => {
  mock
    .onGet(base)
    .replyOnce(200, { ...scope, items: [ticket] })
    .onGet(base)
    .reply(403);
  show('/staff/support');
  await screen.findByText(ticket.title);
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  await screen.findByRole('alert');
  expect(screen.queryByText(ticket.title)).toBeNull();
});
it('refuses an unauthorized deep link before mounting the dispute workflow', async () => {
  mock.onGet(base).reply(403);
  show('/staff/disputes/example-case');
  await screen.findByRole('alert');
  expect(mock.history.get.map((r) => r.url)).toEqual([base]);
  expect(mock.history.get[0].params.area).toBe('disputes');
});
it('discards temporary ticket data when a response has no valid expiry', async () => {
  mock.onGet(base).reply(200, { ...scope, items: [{ ...ticket, actions: ['ticket_context'] }] });
  mock
    .onPost(base)
    .reply(200, { ok: true, fields: [{ label: 'bookings', value: 'must stay hidden' }] });
  show();
  fireEvent.click(await screen.findByText('Request temporary access'));
  fireEvent.change(await screen.findByLabelText('Reason for action'), {
    target: { value: 'Confirm the ticket context' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Review' }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm action' }));
  await waitFor(() => expect(mock.history.post).toHaveLength(1));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(screen.queryByText('must stay hidden')).toBeNull();
});
it('does not let an independent reviewer approve an unavailable receipt', async () => {
  user.roles = ['finance_manager'];
  mock.onGet(base).reply(200, {
    area: 'finance',
    areas: ['finance'],
    roles: user.roles,
    permissions: ['staff:finance:approve', 'staff:finance:inspect', 'staff:finance:read'],
    actions: [],
    nextCursor: null,
    items: [{ ...ticket, id: 'proof', version: '1', actions: ['inspect', 'approve'] }],
  });
  mock.onGet(base + '/receipts/proof').reply(403);
  show('/staff/finance');
  fireEvent.click(await screen.findByText('Approve settlement'));
  expect(await screen.findByRole('alert')).toHaveTextContent('cannot be displayed safely');
  expect(screen.getByRole('button', { name: 'Review' })).toBeDisabled();
  expect(mock.history.post).toHaveLength(0);
});
it('sends a new article to the draft endpoint with a zero revision, never directly to publication', async () => {
  user.roles = ['content_manager'];
  mock.onGet(base).reply(200, {
    area: 'content',
    areas: ['content'],
    roles: user.roles,
    permissions: ['editorial:write', 'editorial:read'],
    actions: ['save_draft'],
    nextCursor: null,
    items: [],
  });
  mock.onPost(base).reply(200, { ok: true });
  show();
  fireEvent.click(await screen.findByText('New draft'));
  for (const [field, value] of [
    ['Article slug', 'home-care'],
    ['Title', 'Home care'],
    ['Summary', 'A quick guide'],
    ['Article body', 'Read the guide.'],
  ]) {
    fireEvent.change(await screen.findByLabelText(field), { target: { value } });
  }
  fireEvent.click(screen.getByRole('button', { name: 'Review' }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm action' }));
  await waitFor(() => expect(mock.history.post).toHaveLength(1));
  expect(JSON.parse(mock.history.post[0].data)).toEqual({
    id: 'home-care',
    version: '0',
    action: 'save_draft',
    data: {
      title: 'Home care',
      summary: 'A quick guide',
      category: 'maintenance',
      body: 'Read the guide.',
    },
  });
});
