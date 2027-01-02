import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import MockAdapter from 'axios-mock-adapter';
import { api } from '../../../lib/api';
import { resolvePostAuthDestination } from '../../../lib/auth-destination';
import { STAFF_ROLES } from '../../../../../../packages/contracts/src/staff';
import { marketplaceEntry } from '../landing/app-entry';
import StaffPortal from './StaffPortal';

const user = vi.hoisted(() => ({ id: 'staff', roles: ['support_agent'], status: 'ACTIVE' }));
vi.mock('../../../lib/auth-provider', () => ({ useAuth: () => ({ user }) }));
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
function show(path = '/staff') {
  render(
    <MemoryRouter initialEntries={[path]}>
      <QueryClientProvider client={new QueryClient()}>
        <Routes>
          <Route path="/staff/*" element={<StaffPortal />} />
        </Routes>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}
beforeEach(() => {
  user.roles = ['support_agent'];
  localStorage.setItem('hsm.lang', 'en');
  mock = new MockAdapter(api);
});
afterEach(() => {
  cleanup();
  mock.restore();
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
it('shows and records a whole Syrian pound settlement without changing units', async () => {
  user.roles = ['accountant'];
  mock.onGet(base).reply(200, {
    area: 'finance',
    areas: ['finance'],
    roles: user.roles,
    permissions: ['staff:finance:settle', 'staff:finance:read'],
    actions: [],
    nextCursor: null,
    items: [
      {
        ...ticket,
        id: 'proof',
        version: '1',
        fields: [{ label: 'amountSyp', value: '1000000' }],
        actions: ['settle'],
      },
    ],
  });
  mock.onPost(base).reply(200, { ok: true });
  show('/staff/finance');
  expect(await screen.findByText('1,000,000 SYP')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Record settlement' }));
  const amount = await screen.findByLabelText('Amount in SYP');
  expect(amount).toHaveAttribute('step', '1');
  fireEvent.change(amount, { target: { value: '1000000' } });
  fireEvent.change(screen.getByLabelText('Transaction reference on the statement'), {
    target: { value: 'TX-147' },
  });
  fireEvent.change(screen.getByLabelText('Local payment time'), {
    target: { value: '2026-11-30T12:23:54' },
  });
  fireEvent.click(screen.getByLabelText(/verified this deposit/));
  fireEvent.change(screen.getByLabelText('Reason for action'), {
    target: { value: 'Company statement checked' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Review' }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm action' }));
  await waitFor(() => expect(mock.history.post).toHaveLength(1));
  expect(JSON.parse(mock.history.post[0].data).data).toEqual({
    reason: 'Company statement checked',
    amountSyp: 1_000_000,
    transactionRef: 'TX-147',
    paidAt: new Date('2026-11-30T12:23:54').toISOString(),
    companyAccountVerified: true,
  });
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
