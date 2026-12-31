import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import MockAdapter from 'axios-mock-adapter';
import type {
  ActivityBid,
  ActivityChat,
  ActivityCase,
  ActivitySummary,
} from '@homeservicemarketplace/contracts';
import { api } from '@/lib/api';
import type { ActivityKind } from '../navigation';
import { ActivityDetail } from './ActivityDetail';
import { comparisonGroups, difference, providerBranches } from './request-model';

vi.mock('@/lib/auth-provider', () => ({
  useAuth: () => ({ user: { id: 'reviewer' }, isDegraded: false, logoutState: 'idle' }),
}));

const base = '/v1/admin/activity';
const summary: ActivitySummary = {
  users: 3,
  requests: 1,
  drafts: 1,
  accepted: 1,
  openCases: 1,
  withoutBids: 0,
  cities: [],
  services: [],
  canReadCases: true,
  canReadDrafts: true,
  canReadMessages: true,
  canReadAudit: false,
};
const client = { id: 'customer', name: 'Customer' };
const provider = { id: 'provider-user', providerId: 'provider', name: 'Selected plumber' };
const rival = { id: 'rival-user', providerId: 'rival', name: 'Other plumber' };
const request = { id: 'job', city: 'حلب', client, service: 'Repairs' };
const createdAt = '2026-03-01T10:00:00Z';
const booking = {
  id: 'booking',
  bidId: 'bid',
  status: 'IN_PROGRESS',
  createdAt: '2026-03-01T12:15:00Z',
};
const bid: ActivityBid = {
  id: 'bid',
  provider,
  request,
  amount: 20000,
  currency: 'SYP',
  amountScale: 2,
  pricingType: 'FIXED',
  note: 'Parts excluded',
  status: 'ACCEPTED',
  createdAt,
  booking,
};
const other: ActivityBid = {
  ...bid,
  id: 'alternative',
  provider: rival,
  amount: 19000,
  note: 'Parts included',
  status: 'REJECTED',
  booking: null,
};
const job = {
  ...request,
  status: 'IN_PROGRESS',
  description: 'Issue',
  createdAt: '2026-02-28T15:00:00Z',
  events: [],
  bidCount: 2,
  invited: rival,
  winner: bid,
};
const draft = { ...request, id: 'draft', status: 'DRAFT', createdAt, updatedAt: createdAt };
const chat: ActivityChat = {
  id: 'chat',
  provider,
  request,
  bookingId: booking.id,
  association: 'ACCEPTED',
  messageCount: 2,
  lastMessageAt: createdAt,
  createdAt,
};
const otherRoom: ActivityChat = {
  ...chat,
  id: 'other-chat',
  provider: rival,
  association: 'BID',
  bookingId: null,
};
const dispute: ActivityCase = {
  id: 'case',
  request,
  provider,
  booking,
  reason: 'Price disagreement',
  description: 'Review required',
  status: 'OPEN',
  priority: 'HIGH',
  createdAt: '2026-03-02T10:00:00Z',
};
const caseState = { notes: [], pins: [], notesAvailable: true, canWrite: true };
const grant = () => ({
  grantId: 'volatile-id',
  expiresAt: new Date(Date.now() + 600000).toISOString(),
});
const message = {
  id: 'message',
  body: 'Sensitive text',
  senderRole: 'SEEKER',
  createdAt,
  hasPhoto: false,
};
let http: MockAdapter;
let qc: QueryClient;

function page<T>(items: T[]) {
  return { items, total: items.length, page: 1, limit: 50 };
}
beforeEach(() => {
  http = new MockAdapter(api);
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  http.onGet(base + '/requests/job').reply(200, job);
  http.onGet(base + '/bids/bid').reply(200, bid);
  http.onGet(base + '/cases/case').reply(200, dispute);
  http.onGet(base + '/chats/chat').reply(200, chat);
  http.onGet(base + '/chats/other-chat').reply(200, otherRoom);
  http.onGet(base + '/drafts/draft').reply(200, draft);
  http.onGet(base + '/bids').reply(200, page([other, bid]));
  http.onGet(base + '/chats').reply(200, page([chat, otherRoom]));
  http.onGet(base + '/cases').reply(200, page([dispute]));
  http.onPost(base + '/access/close').reply(200, { closed: true });
});
afterEach(() => {
  cleanup();
  qc.clear();
  http.restore();
  vi.useRealTimers();
});
function renderDetail(
  kind: ActivityKind,
  id: string,
  overrides: Partial<ActivitySummary> = {},
  tab?: string,
) {
  return render(
    <MemoryRouter>
      <QueryClientProvider client={qc}>
        <ActivityDetail
          kind={kind}
          id={id}
          lang="en"
          summary={{ ...summary, ...overrides }}
          tab={tab}
        />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
async function askForSupport() {
  const reason = await screen.findByRole('combobox', { name: 'Reason for access' });
  fireEvent.change(reason, { target: { value: 'SUPPORT' } });
  fireEvent.change(screen.getByRole('textbox', { name: 'Ticket number' }), {
    target: { value: '#٢٢' },
  });
  click('Open for review');
}
describe('activity relationships', () => {
  it('compares bids only within a verified currency, scale, and rate basis', () => {
    const legacy = { ...bid, amountScale: null };
    const mixed: ActivityBid[] = [
      legacy,
      { ...other, currency: 'SAR' },
      { ...other, amountScale: 0 },
      { ...other, pricingType: 'HOURLY' },
    ];
    expect(comparisonGroups([bid, other, ...mixed])).toHaveLength(5);
    expect(comparisonGroups([bid, other])[0].rows).toEqual([other, bid]);
    expect(difference(other, bid)).toBe(-1000);
    for (const row of mixed) expect(difference(row, bid)).toBeNull();
    expect(difference(legacy, legacy)).toBeNull();
  });
  it('joins by profile rather than assuming a shared order implies a common provider', () => {
    const rows = providerBranches(job, [other, bid], [otherRoom, chat], [dispute]);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ selected: true, bids: [bid], chats: [chat], cases: [dispute] });
    expect(rows[1]).toMatchObject({
      invited: true,
      selected: false,
      bids: [other],
      chats: [otherRoom],
      cases: [],
    });
  });
  it('includes the bidder, comparison, and booking on the request', async () => {
    renderDetail('requests', 'job', {}, 'compare');
    expect(await screen.findByText('Parts included')).toBeInTheDocument();
    expect(screen.getByText('Parts excluded')).toBeInTheDocument();
    expect(screen.getByText('booking')).toBeInTheDocument();
    expect(screen.getByText(/Below accepted bid/)).toBeInTheDocument();
  });
  it('limits bid-linked rooms and cases to the matching party even on a broad server response', async () => {
    renderDetail('bids', 'bid');
    await screen.findByText('Price disagreement');
    await waitFor(() => expect(screen.queryByText('Loading records…')).toBeNull());
    expect(screen.queryByText('Other plumber')).toBeNull();
    expect(http.history.get.find((row) => row.url === base + '/chats')?.params).toMatchObject({
      requestId: 'job',
      providerId: 'provider',
    });
    expect(http.history.post).toHaveLength(0);
  });
  it('does not fetch dispute data for reviewers without access', async () => {
    renderDetail('map', 'job', { canReadCases: false });
    expect(await screen.findByText('Chosen by customer')).toBeInTheDocument();
    expect(http.history.get.some((row) => row.url?.includes('/cases'))).toBe(false);
  });
});
describe('protected content', () => {
  it('requires explicit access and never offers the wrong dispute in another provider’s room', async () => {
    renderDetail('chats', 'other-chat');
    expect(await screen.findByText('Protected messages')).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Dispute review' })).toBeNull();
    expect(http.history.post).toHaveLength(0);
  });
  it('does not request private draft contents without a grant or rights', async () => {
    renderDetail('drafts', 'draft', { canReadDrafts: false });
    expect(
      await screen.findByText('This account cannot view private content.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(http.history.post).toHaveLength(0);
  });
  it('opens only after an explicit reason, normalizes ticket numbers and closes on hide', async () => {
    http
      .onPost(base + '/access/drafts/draft')
      .reply(200, {
        ...grant(),
        description: 'Sensitive text',
        specialty: 'Plumbing',
        workType: 'Repair',
      });
    renderDetail('drafts', 'draft');
    await askForSupport();
    expect(await screen.findByText(message.body)).toBeInTheDocument();
    expect(JSON.parse(http.history.post[0].data)).toEqual({ reason: 'SUPPORT', reference: '22' });
    click('Lock content');
    expect(screen.queryByText(message.body)).toBeNull();
    await waitFor(() =>
      expect(http.history.post.some((r) => r.url === base + '/access/close')).toBe(true),
    );
  });
  it('discards the thread after access expires while the page is in the background', async () => {
    http
      .onPost(base + '/access/chats/chat')
      .reply(200, { ...grant(), items: [message], nextCursor: null });
    renderDetail('chats', 'chat');
    await askForSupport();
    await screen.findByText(message.body);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 610000);
    act(() => document.dispatchEvent(new Event('visibilitychange')));
    expect(screen.queryByText(message.body)).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent('Access expired');
  });
  it('requests older messages via POST, clears content on denial and keeps private text out of the query cache', async () => {
    const path = base + '/access/chats/chat';
    const access = grant();
    http.onPost(path).replyOnce(200, { ...access, items: [message], nextCursor: 'cursor' });
    http
      .onPost(path)
      .replyOnce(200, {
        ...access,
        items: [{ ...message, id: 'first', body: 'Earlier message' }],
        nextCursor: null,
      });
    http.onPost(path).reply(403, {});
    renderDetail('chats', 'chat');
    await askForSupport();
    await screen.findByText(message.body);
    click('Show older messages');
    await screen.findByText('Earlier message');
    expect(JSON.parse(http.history.post[1].data)).toEqual({
      grantId: access.grantId,
      cursor: 'cursor',
    });
    expect(JSON.stringify(qc.getQueriesData({}))).not.toContain(message.body);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'private phrase' } });
    click('Search');
    await screen.findByText(/Access expired/);
    expect(screen.queryByText(message.body)).toBeNull();
    expect(screen.queryByText('Earlier message')).toBeNull();
    expect(JSON.stringify(qc.getQueriesData({}))).not.toContain('private phrase');
  });
  it('pins only a message identifier under the matching dispute grant', async () => {
    const path = base + '/access/cases/case';
    http.onGet(path).reply(200, caseState);
    http
      .onPost(base + '/access/chats/chat')
      .reply(200, { ...grant(), items: [message], nextCursor: null });
    http
      .onPost(path + '/pins')
      .reply(200, {
        ...caseState,
        pins: [{ messageId: message.id, conversationId: 'chat', authorName: 'staff', createdAt }],
      });
    renderDetail('chats', 'chat');
    await screen.findByRole('option', { name: 'Dispute review' });
    fireEvent.change(screen.getByRole('combobox', { name: 'Reason for access' }), {
      target: { value: 'DISPUTE' },
    });
    click('Open for review');
    fireEvent.click(await screen.findByRole('button', { name: 'Pin to dispute' }));
    await screen.findByRole('button', { name: 'Unpin' });
    expect(JSON.parse(http.history.post[1].data)).toEqual({
      grantId: 'volatile-id',
      messageId: message.id,
      conversationId: 'chat',
      pinned: true,
    });
  });
  it('writes trimmed internal notes and shows the server response', async () => {
    const path = base + '/access/cases/case';
    http.onGet(path).reply(200, caseState);
    http
      .onPost(path + '/notes')
      .reply(200, {
        ...caseState,
        notes: [{ id: 'one', body: 'Saved by server', authorName: 'staff', createdAt }],
      });
    renderDetail('cases', 'case');
    fireEvent.change(await screen.findByRole('textbox', { name: 'Internal note' }), {
      target: { value: '  Please verify price  ' },
    });
    click('Save note');
    expect(await screen.findByText('Saved by server')).toBeInTheDocument();
    expect(JSON.parse(http.history.post[0].data)).toEqual({ body: 'Please verify price' });
  });
});
