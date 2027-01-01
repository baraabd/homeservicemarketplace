import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import MockAdapter from 'axios-mock-adapter';
import type { StaffMember } from '@homeservicemarketplace/contracts';
import { api } from '../../../lib/api';
import { LanguageProvider } from '../../i18n/LanguageContext';
import Team from './Team';

const actor = vi.hoisted(() => ({
  id: 'owner',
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
function show(members: StaffMember[] = [member]) {
  mock.onGet(base).reply(200, { members, audit: [] });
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
      reason: 'Support coverage',
      roles: ['support_agent', 'dispute_reader', 'dispute_evidence'],
    });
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
