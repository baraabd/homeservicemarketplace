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
import { comparisonGroups, difference, linksConversation, providerBranches } from './request-model';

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
const client = { id: 'customer', publicCode: 'U274M9K2X', name: 'Customer' };
const provider = {
  id: 'provider-user',
  publicCode: 'U277N2D5Q',
  providerId: 'provider',
  name: 'Selected plumber',
};
const rival = { id: 'rival-user', providerId: 'rival', name: 'Other plumber' };
const request = { id: 'job', publicCode: 'R278K4M2P', city: 'حلب', client, service: 'Repairs' };
const createdAt = '2026-03-01T10:00:00Z';
const booking = {
  id: 'booking',
  publicCode: 'K278K4M2P',
  bidId: 'bid',
  status: 'IN_PROGRESS',
  createdAt: '2026-03-01T12:15:00Z',
};
const bid: ActivityBid = {
  id: 'bid',
  publicCode: 'B278K4M2P',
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
  publicCode: 'B278K4M2T',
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
  publicCode: 'C278K4M2P',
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
  publicCode: 'C278K4M2T',
  provider: rival,
  association: 'BID',
  bookingId: null,
};
const dispute: ActivityCase = {
  id: 'case',
  publicCode: 'N278K4M2P',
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
async function askForSupport(value = '#٢٢') {
  fireEvent.click(await screen.findByRole('button', { name: 'Request access' }));
  const reason = await screen.findByRole('combobox', { name: 'Reason for access' });
  fireEvent.change(reason, { target: { value: 'SUPPORT' } });
  fireEvent.change(screen.getByRole('textbox', { name: 'Ticket number' }), {
    target: { value },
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
  it('rejects conflicting room participants and bookings but permits a request-only room', () => {
    expect(linksConversation(chat, bid)).toBe(true);
    expect(linksConversation({ ...chat, bookingId: null }, bid)).toBe(true);
    expect(linksConversation({ ...chat, provider: { ...provider, id: rival.id } }, bid)).toBe(
      false,
    );
    expect(linksConversation({ ...chat, request: { ...request, client: rival } }, bid)).toBe(false);
    expect(linksConversation({ ...chat, bookingId: 'other' }, dispute)).toBe(false);
    expect(linksConversation(chat, { ...bid, booking: { ...booking, bidId: other.id } })).toBe(
      false,
    );
  });
  it('includes the bidder, comparison, and booking on the request', async () => {
    renderDetail('requests', 'job', {}, 'compare');
    expect(await screen.findByText('Parts included')).toBeInTheDocument();
    expect(screen.getByText('Parts excluded')).toBeInTheDocument();
    expect(screen.getByText('K278K4M2P')).toBeInTheDocument();
    expect(screen.getByText(/Below accepted bid/)).toBeInTheDocument();
  });
  it('limits bid-linked rooms and cases to the matching party even on a broad server response', async () => {
    renderDetail('bids', 'bid');
    await screen.findByText('N278K4M2P');
    await waitFor(() => expect(screen.queryByText('Loading records…')).toBeNull());
    expect(screen.queryByText('Other plumber')).toBeNull();
    expect(http.history.get.find((row) => row.url === base + '/chats')?.params).toMatchObject({
      requestId: 'job',
      providerId: 'provider',
    });
    expect(http.history.post).toHaveLength(0);
  });
  it('resolves a public code and keeps internal keys out of the rendered timeline', async () => {
    http.onGet(base + '/requests/R278K4M2P').reply(200, job);
    renderDetail('requests', 'R278K4M2P', {}, 'timeline');
    await screen.findByRole('button', { name: /Booking created/ });
    expect(screen.getByText('R278K4M2P')).toBeVisible();
    expect(screen.getByText('B278K4M2P')).toBeVisible();
    expect(screen.getByText('U274M9K2X')).toBeVisible();
    expect(screen.queryByText('provider-user')).toBeNull();
    expect(screen.queryByText('booking')).toBeNull();
    expect(http.history.get.find((row) => row.url === base + '/chats')?.params.requestId).toBe(
      'job',
    );
  });
  it('switches request tabs and refreshes an empty linked list', async () => {
    http.onGet(base + '/chats').reply(200, page([]));
    renderDetail('requests', 'job');
    fireEvent.mouseDown(await screen.findByRole('tab', { name: /Conversations/ }), { button: 0 });
    await screen.findByText('No conversations linked to this request.');
    const calls = () => http.history.get.filter((req) => req.url === base + '/chats').length;
    const before = calls();
    click('Reload');
    await waitFor(() => expect(calls()).toBe(before + 1));
  });
  it('follows the cursor and deduplicates rooms without accepting unrelated requests', async () => {
    http.onGet(base + '/chats').reply((config) => [
      200,
      config.params.cursor === 'next'
        ? {
            ...page([
              chat,
              otherRoom,
              {
                ...chat,
                id: 'foreign',
                publicCode: 'C278K4M2N',
                request: { ...request, id: 'foreign-job' },
              },
            ]),
            total: 2,
            page: 2,
            nextCursor: null,
          }
        : { ...page([chat]), total: 2, nextCursor: 'next' },
    ]);
    renderDetail('requests', 'job', {}, 'chats');
    fireEvent.click(await screen.findByRole('button', { name: /Load more Conversations/ }));
    expect(await screen.findByText('C278K4M2T')).toBeVisible();
    expect(screen.getAllByText('C278K4M2P')).toHaveLength(1);
    expect(screen.queryByText('C278K4M2N')).toBeNull();
    expect(
      http.history.get.filter((req) => req.url === base + '/chats').at(-1)?.params,
    ).toMatchObject({ page: 2, cursor: 'next', requestId: 'job' });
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
    click('Request access');
    expect(screen.getByRole('dialog')).toBeVisible();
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
  it('normalizes support codes and preserves input on a retry without exposing raw server errors', async () => {
    const path = base + '/access/chats/chat';
    http.onPost(path).replyOnce(500, { message: 'confidential failure' });
    http.onPost(path).reply(403, { message: 'confidential denial' });
    renderDetail('chats', 'chat');
    await askForSupport('s27-8k4 m2p');
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load');
    expect(screen.queryByText(/confidential/)).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Ticket number' })).toHaveValue('s27-8k4 m2p');
    click('Try again');
    await screen.findByText(/Access denied/);
    expect(screen.queryByText(/confidential/)).toBeNull();
    expect(http.history.post).toHaveLength(2);
    for (const action of http.history.post)
      expect(JSON.parse(action.data)).toEqual({ reason: 'SUPPORT', reference: 'S278K4M2P' });
    click('Cancel');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('prevents a duplicate grant and discards an in-flight response on cancellation', async () => {
    let finish: (value: [number, unknown]) => void = () => undefined;
    const pending = new Promise<[number, unknown]>((resolve) => {
      finish = resolve;
    });
    http.onPost(base + '/access/chats/chat').reply(() => pending);
    renderDetail('chats', 'chat');
    await askForSupport();
    const checking = await screen.findByRole('button', { name: 'Checking…' });
    expect(checking).toBeDisabled();
    expect(checking.closest('form')).toHaveAttribute('aria-busy', 'true');
    fireEvent.click(checking);
    await waitFor(() => expect(http.history.post).toHaveLength(1));
    click('Cancel');
    await act(async () => {
      finish([200, { ...grant(), items: [message], nextCursor: null }]);
      await pending;
    });
    expect(screen.queryByText(message.body)).toBeNull();
    expect(screen.getByText('Protected messages')).toBeVisible();
  });
  it('opens only after an explicit reason, normalizes ticket numbers and closes on hide', async () => {
    http.onPost(base + '/access/drafts/draft').reply(200, {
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
    http.onPost(path).replyOnce(200, {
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
  it('rejects private messages returned under a different dispute before showing text or enabling pins', async () => {
    http
      .onPost(base + '/access/chats/chat')
      .reply(200, { ...grant(), disputeId: 'unrelated', items: [message], nextCursor: null });
    renderDetail('chats', 'chat');
    fireEvent.click(await screen.findByRole('button', { name: 'Request access' }));
    await screen.findByRole('option', { name: 'Dispute review' });
    fireEvent.change(screen.getByRole('combobox', { name: 'Reason for access' }), {
      target: { value: 'DISPUTE' },
    });
    click('Open for review');
    await screen.findByText(/Access denied/);
    expect(screen.queryByText(message.body)).toBeNull();
    expect(http.history.get.some((r) => r.url?.includes('/access/cases/'))).toBe(false);
    expect(http.history.post.at(-1)?.url).toBe(base + '/access/close');
  });
  it('pins only a message identifier under the matching dispute grant', async () => {
    const path = base + '/access/cases/case';
    http.onGet(path).reply(200, caseState);
    http
      .onPost(base + '/access/chats/chat')
      .reply(200, { ...grant(), items: [message], nextCursor: null });
    http.onPost(path + '/pins').replyOnce(200, {
      ...caseState,
      pins: [{ messageId: message.id, conversationId: 'chat', authorName: 'staff', createdAt }],
    });
    http.onPost(path + '/pins').reply(403, { message: 'confidential failure' });
    renderDetail('chats', 'chat');
    fireEvent.click(await screen.findByRole('button', { name: 'Request access' }));
    await screen.findByRole('option', { name: 'Dispute review' });
    fireEvent.change(screen.getByRole('combobox', { name: 'Reason for access' }), {
      target: { value: 'DISPUTE' },
    });
    const ref = screen.getByRole('textbox', { name: 'Related dispute' });
    expect(ref).toHaveValue('N278K4M2P');
    fireEvent.change(ref, { target: { value: 'N278K4M2T' } });
    expect(screen.getByRole('button', { name: 'Open for review' })).toBeDisabled();
    fireEvent.change(ref, { target: { value: 'n27-8k4 m2p' } });
    click('Open for review');
    fireEvent.click(await screen.findByRole('button', { name: 'Pin to dispute' }));
    expect(JSON.parse(http.history.post[0].data)).toEqual({
      reason: 'DISPUTE',
      reference: 'N278K4M2P',
    });
    await screen.findByRole('button', { name: 'Unpin' });
    expect(JSON.parse(http.history.post[1].data)).toEqual({
      grantId: 'volatile-id',
      messageId: message.id,
      conversationId: 'chat',
      pinned: true,
    });
    click('Unpin');
    await screen.findByText(/Access denied/);
    expect(screen.queryByText('confidential failure')).toBeNull();
    expect(screen.queryByText(message.body)).toBeNull();
    expect(http.history.post.at(-1)?.url).toBe(base + '/access/close');
  });
  it('writes trimmed internal notes and shows the server response', async () => {
    const path = base + '/access/cases/case';
    http.onGet(path).reply(200, caseState);
    http.onPost(path + '/notes').replyOnce(500, { message: 'confidential details' });
    http.onPost(path + '/notes').reply(200, {
      ...caseState,
      notes: [{ id: 'one', body: 'Saved by server', authorName: 'staff', createdAt }],
    });
    renderDetail('cases', 'case');
    fireEvent.click(await screen.findByRole('button', { name: 'Internal note' }));
    fireEvent.change(await screen.findByRole('textbox', { name: 'Internal note' }), {
      target: { value: '  Please verify price  ' },
    });
    click('Save note');
    const retry = await screen.findByRole('button', { name: 'Try again' });
    expect(screen.queryByText(/confidential details/)).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Internal note' })).toHaveValue(
      '  Please verify price  ',
    );
    fireEvent.click(retry);
    expect(await screen.findByText('Saved by server')).toBeInTheDocument();
    expect(JSON.parse(http.history.post[0].data)).toEqual({ body: 'Please verify price' });
  });
});
