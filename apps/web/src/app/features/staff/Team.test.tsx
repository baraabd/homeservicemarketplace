import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import MockAdapter from 'axios-mock-adapter';
import type { AuthOtpChannel, StaffMember } from '@homeservicemarketplace/contracts';
import { api } from '../../../lib/api';
import { LanguageProvider } from '../../i18n/LanguageContext';
import Team from './Team';

const actor = vi.hoisted(() => ({
  id: 'owner',
  email: 'owner@example.test',
  phoneNumber: '+963944111111',
  roles: ['admin'],
  status: 'ACTIVE',
  isPrimaryAdmin: true,
}));
vi.mock('../../../lib/auth-provider', () => ({ useAuth: () => ({ user: actor }) }));
const member: StaffMember = {
  id: 'worker',
  firstName: 'Sam',
  lastName: 'Staff',
  email: 'staff@example.test',
  phoneNumber: '+963944123456',
  roles: ['support_agent'],
  version: 7,
  status: 'ACTIVE',
  acceptedAt: '2026-01-01T10:00:00Z',
  invitationExpiresAt: '2026-01-03T10:00:00Z',
  expiresAt: null,
  activeSessions: 2,
};
let mock: MockAdapter;
const base = '/v1/admin/team';
function show(members: StaffMember[] = [member], otpChannel: AuthOtpChannel = 'email') {
  mock.onGet(base).reply(200, { members, audit: [], otpChannel });
  render(
    <MemoryRouter>
      <QueryClientProvider client={new QueryClient()}>
        <LanguageProvider>
          <Team />
        </LanguageProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}
const input = (name: string, value: string) =>
  fireEvent.change(screen.getByLabelText(name), { target: { value } });
async function draftInvite() {
  fireEvent.click(await screen.findByText('Invite employee'));
  input('First name', 'Sam');
  input('Last name', 'Staff');
  input('Work email', member.email);
  input('Reason', 'Support coverage');
  fireEvent.click(screen.getByLabelText('Support agent'));
}
beforeEach(() => {
  actor.isPrimaryAdmin = true;
  actor.roles = ['admin'];
  localStorage.setItem('hsm.lang', 'en');
  mock = new MockAdapter(api);
});
afterEach(() => {
  cleanup();
  mock.restore();
});
describe('owner-only team decisions', () => {
  it('does not request the directory for secondary administrators', () => {
    actor.isPrimaryAdmin = false;
    show();
    expect(screen.getByRole('alert')).toHaveTextContent('primary administrator');
    expect(mock.history.get).toHaveLength(0);
  });
  it('requires a current staff role selection, prevents conflicting powers and reviews the proposed account before posting', async () => {
    show([]);
    mock.onPost(base + '/invite').reply(201, { member });
    fireEvent.click(await screen.findByText('Invite employee'));
    input('First name', 'Sam');
    input('Last name', 'Staff');
    input('Work email', member.email);
    input('Mobile number', '   ');
    input('Reason', 'Support coverage');
    expect(screen.getByText('Review decision')).toBeDisabled();
    fireEvent.click(screen.getByLabelText('Accountant'));
    expect(screen.getByLabelText('Finance manager')).toBeDisabled();
    expect(screen.getByLabelText('Internal auditor')).toBeDisabled();
    fireEvent.click(screen.getByLabelText('Accountant'));
    fireEvent.click(screen.getByLabelText('Support agent'));
    fireEvent.change(screen.getByRole('combobox', { name: 'Dispute scope' }), {
      target: { value: 'dispute_reader' },
    });
    fireEvent.click(screen.getByLabelText('Dispute evidence viewer'));
    fireEvent.click(screen.getByText('Review decision'));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText(member.email)).toBeVisible();
    expect(dialog.getByText('dispute:evidence:view')).toBeVisible();
    expect(mock.history.post).toHaveLength(0);
    fireEvent.click(dialog.getByText('Confirm decision'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(JSON.parse(mock.history.post[0].data)).toEqual({
      firstName: 'Sam',
      lastName: 'Staff',
      email: member.email,
      expectedChannel: 'email',
      reason: 'Support coverage',
      roles: ['support_agent', 'dispute_reader', 'dispute_evidence'],
    });
  });
  it('requires a valid WhatsApp number, reviews Arabic digits as E.164 and binds the invitation to the current channel', async () => {
    show([], 'whatsapp');
    mock.onPost(base + '/invite').reply(201, { member });
    await draftInvite();
    const mobile = screen.getByLabelText('Mobile number');
    expect(mobile).toBeRequired();
    expect(screen.getByText('Sign in with WhatsApp')).toBeVisible();
    expect(screen.getByText('Review decision')).toBeDisabled();
    input('Mobile number', '09');
    fireEvent.blur(mobile);
    expect(mobile).toHaveAccessibleDescription(/valid WhatsApp number/);
    input('Mobile number', '٠٩٤٤ ١٢٣ ٤٥٦');
    expect(mobile).toHaveValue('0944 123 456');
    fireEvent.click(screen.getByText('Review decision'));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('WhatsApp sign-in')).toBeVisible();
    expect(dialog.getByText(member.email)).toBeVisible();
    expect(dialog.getByText('+963944123456')).toBeVisible();
    fireEvent.click(dialog.getByText('Confirm decision'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(JSON.parse(mock.history.post[0].data)).toMatchObject({
      email: member.email,
      phoneNumber: member.phoneNumber,
      expectedChannel: 'whatsapp',
    });
  });
  it('keeps grouped Arabic phone digits in reading order in the RTL form and review', async () => {
    localStorage.setItem('hsm.lang', 'ar');
    show([], 'whatsapp');
    fireEvent.click(await screen.findByText('دعوة موظف'));
    expect(screen.getByRole('dialog')).toHaveAttribute('dir', 'rtl');
    input('الاسم الأول', 'سامي');
    input('اسم العائلة', 'المنصور');
    input('بريد العمل', member.email);
    input('رقم الموبايل', '+٩٦٣ ۹۴۴ ١٢٣ ٤٥٦');
    const mobile = screen.getByLabelText('رقم الموبايل');
    expect(mobile).toHaveAttribute('dir', 'ltr');
    expect(mobile).toHaveValue('+963 944 123 456');
    input('سبب القرار', 'تغطية عمل الفريق');
    fireEvent.click(screen.getByLabelText('مساعد إداري'));
    fireEvent.click(screen.getByText('مراجعة القرار'));
    expect(screen.getByText('+963944123456')).toHaveAttribute('dir', 'ltr');
    expect(screen.getByText('الدخول بواتساب')).toBeVisible();
    expect(mock.history.post).toHaveLength(0);
  });
  it('flags the owner and existing staff contacts without a request, including in the optional field', async () => {
    show();
    await draftInvite();
    const email = screen.getByLabelText('Work email');
    const mobile = screen.getByLabelText('Mobile number');
    expect(mobile).not.toBeRequired();
    fireEvent.blur(email);
    expect(email).toHaveAccessibleDescription(/already in use/);
    input('Work email', actor.email.toUpperCase());
    expect(email).toHaveAccessibleDescription(/primary administrator email/);
    input('Work email', 'new@example.test');
    input('Mobile number', '00963 944 111111');
    fireEvent.blur(mobile);
    expect(mobile).toHaveAccessibleDescription(/primary administrator number/);
    input('Mobile number', '0944123456');
    expect(mobile).toHaveAccessibleDescription(/already in use/);
    expect(screen.getByText('Review decision')).toBeDisabled();
    input('Mobile number', '00963 944 000000');
    expect(screen.getByText('Review decision')).toBeEnabled();
    expect(mock.history.post).toHaveLength(0);
  });
  it.each([
    ['STAFF_EMAIL_IN_USE', 'Work email', 'new@example.test'],
    ['STAFF_PHONE_IN_USE', 'Mobile number', '+46701234567'],
  ])(
    'returns %s to the rejected field without losing roles, reason, or other contact',
    async (code, field, corrected) => {
      show([]);
      mock
        .onPost(base + '/invite')
        .replyOnce(409, { error: { code, message: 'do not expose this' } })
        .onPost(base + '/invite')
        .reply(201, { member });
      await draftInvite();
      input('Mobile number', '0944123456');
      fireEvent.click(screen.getByText('Review decision'));
      fireEvent.click(screen.getByText('Confirm decision'));
      expect(await screen.findByRole('alert')).toHaveTextContent('already in use');
      expect(screen.getByLabelText(field)).toHaveFocus();
      expect(screen.getByLabelText('Work email')).toHaveValue(member.email);
      expect(screen.getByLabelText('Mobile number')).toHaveValue('0944123456');
      expect(screen.getByLabelText('Reason')).toHaveValue('Support coverage');
      expect(screen.getByLabelText('Support agent')).toBeChecked();
      expect(screen.queryByText(/do not expose/)).toBeNull();
      expect(screen.getByText('Review decision')).toBeDisabled();
      expect(mock.history.post).toHaveLength(1);
      input(field, corrected);
      fireEvent.click(screen.getByText('Review decision'));
      expect(screen.getByText(corrected)).toBeVisible();
      fireEvent.click(screen.getByText('Confirm decision'));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(mock.history.post).toHaveLength(2);
      expect(JSON.parse(mock.history.post[1].data)).toMatchObject({
        email: field === 'Work email' ? corrected : member.email,
        phoneNumber: field === 'Mobile number' ? corrected : member.phoneNumber,
      });
    },
  );
  it('refreshes a changed channel and requires a new review with the original draft', async () => {
    show([]);
    await draftInvite();
    mock.onPost(base + '/invite').reply(409, { error: { code: 'AUTH_CHANNEL_CHANGED' } });
    mock.onGet(base).reply(200, { members: [], audit: [], otpChannel: 'whatsapp' });
    fireEvent.click(screen.getByText('Review decision'));
    fireEvent.click(screen.getByText('Confirm decision'));
    expect(await screen.findByText('Sign in with WhatsApp')).toBeVisible();
    expect(screen.getByRole('alert')).toHaveTextContent('sign-in method changed');
    expect(screen.getByLabelText('Work email')).toHaveValue(member.email);
    expect(screen.getByText('Review decision')).toBeDisabled();
    input('Mobile number', '+46701234567');
    fireEvent.click(screen.getByText('Review decision'));
    expect(screen.getByText('Confirm decision')).toBeEnabled();
    expect(mock.history.post).toHaveLength(1);
  });
  it('offers only a missing number and sends the versioned addition without altering roles or expiry', async () => {
    show([{ ...member, phoneNumber: null }], 'whatsapp');
    mock.onPost(base + '/worker').reply(200, { member });
    fireEvent.click(await screen.findByText('Add mobile number'));
    expect(screen.queryByLabelText('Work email')).toBeNull();
    input('Mobile number', '0944123456');
    input('Reason', 'Enable WhatsApp');
    fireEvent.click(screen.getByText('Review decision'));
    expect(screen.getByText(/cannot be replaced/)).toBeVisible();
    fireEvent.click(screen.getByText('Confirm decision'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(JSON.parse(mock.history.post[0].data)).toEqual({
      action: 'add_phone',
      expectedVersion: member.version,
      reason: 'Enable WhatsApp',
      phoneNumber: member.phoneNumber,
    });
  });
  it('identifies an unavailable role and never replays the invitation automatically', async () => {
    show([]);
    mock.onPost(base + '/invite').reply(409, { error: { code: 'STAFF_ROLE_UNAVAILABLE' } });
    await draftInvite();
    fireEvent.click(screen.getByText('Review decision'));
    fireEvent.click(screen.getByText('Confirm decision'));
    expect(await screen.findByRole('alert')).toHaveTextContent('role is unavailable');
    expect(screen.getByText('Confirm decision')).toBeDisabled();
    expect(mock.history.post).toHaveLength(1);
  });
  it('keeps the employee’s existing number read-only and lets the owner search Arabic digits', async () => {
    show();
    await screen.findByText(member.email);
    expect(screen.queryByText('Add mobile number')).toBeNull();
    input('Search', '٠٩٤٤ ١٢٣ ٤٥٦');
    expect(screen.getByText(member.email)).toBeVisible();
    input('Search', '٩٤٤١٢٣٤٥٧');
    expect(screen.queryByText(member.email)).toBeNull();
  });
  it('requires a new directory version before retrying a one-time phone addition', async () => {
    show([{ ...member, phoneNumber: null }]);
    mock.onPost(base + '/worker').reply(409, { error: { code: 'STAFF_ACCOUNT_CHANGED' } });
    fireEvent.click(await screen.findByText('Add mobile number'));
    input('Mobile number', '0944123456');
    input('Reason', 'Enable WhatsApp');
    fireEvent.click(screen.getByText('Review decision'));
    fireEvent.click(screen.getByText('Confirm decision'));
    expect(await screen.findByRole('alert')).toHaveTextContent('record changed');
    expect(screen.getByText('Confirm decision')).toBeDisabled();
    mock.onGet(base).reply(200, { members: [member], audit: [], otpChannel: 'email' });
    fireEvent.click(screen.getByText('Close and refresh'));
    await waitFor(() => expect(screen.queryByText('Add mobile number')).toBeNull());
    expect(mock.history.post).toHaveLength(1);
  });
  it('never assumes a sign-in method from an invalid directory response', async () => {
    show([], 'unknown' as AuthOtpChannel);
    expect(await screen.findByRole('alert')).toBeVisible();
    expect(screen.queryByText('Invite employee')).toBeNull();
  });
  it('sends the expected membership version and refuses to silently retry stale changes', async () => {
    show();
    mock.onPost(base + '/worker').reply(409, { error: { message: 'do not expose this' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Sessions' }));
    fireEvent.click(screen.getByText('Revoke sessions'));
    input('Reason', 'Review activity');
    fireEvent.click(screen.getByText('Review decision'));
    fireEvent.click(screen.getByText('Confirm decision'));
    expect(await screen.findByRole('alert')).toHaveTextContent('record changed');
    expect(screen.queryByText(/do not expose/)).toBeNull();
    expect(mock.history.post).toHaveLength(1);
    expect(JSON.parse(mock.history.post[0].data)).toEqual({
      action: 'revoke_sessions',
      expectedVersion: 7,
      reason: 'Review activity',
    });
  });
  it('never offers an owner mutation even with inconsistent directory data', async () => {
    show([{ ...member, id: 'owner' }]);
    await screen.findByText('Invite employee');
    expect(screen.queryByText('Suspend account')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mock.history.post).toHaveLength(0);
  });
});
