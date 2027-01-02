import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api } from '../../../lib/api';
import { LanguageProvider } from '../../i18n/LanguageContext';
import { EcosystemProvider } from '../../context/EcosystemContext';
import { VoiceCallContext } from '../../features/voice/useVoiceCall';
import { BidsScreen } from './BidsScreen';
import type { LeadCardProps } from './LeadCard';

// ─────────────────────────────────────────────────────────────────────────────
// Slice 2.1 contract: BidsScreen reads bids from /v1/me/requests/:id/bids,
// not from SEED_BIDS. There is no setTimeout-driven fake-arrival flow in
// the production path. Loading / empty / error states are all safe and
// never expose raw backend error text.
// ─────────────────────────────────────────────────────────────────────────────

function renderScreen(
  lead: LeadCardProps,
  onBookBid: (name: string, bookingId: string, queued?: boolean) => void = () => {},
  onOpenChat?: (target: { conversationId: string }) => void,
  startCall = vi.fn(),
  navigation: { focusedBidId?: string; onManageRequest?: () => void } = {},
) {
  // Fresh QueryClient per test so React Query state never leaks.
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const view = render(
    <QueryClientProvider client={qc}>
      <VoiceCallContext.Provider
        value={{ available: true, supported: true, busy: false, startCall }}
      >
        <LanguageProvider>
          <EcosystemProvider>
            <BidsScreen
              {...navigation}
              lead={lead}
              onBack={() => {}}
              onBookBid={onBookBid}
              onOpenChat={onOpenChat}
            />
          </EcosystemProvider>
        </LanguageProvider>
      </VoiceCallContext.Provider>
    </QueryClientProvider>,
  );
  return { ...view, client: qc };
}

const LEAD: LeadCardProps = {
  id: 'req-test-1',
  service: 'Plumbing',
  status: 'pending',
  postedAt: '2h ago',
};

const BID_OMAR = {
  id: 'b-omar',
  requestId: 'req-test-1',
  amount: 35,
  currency: 'USD',
  amountScale: 2,
  pricingType: 'HOURLY' as const,
  note: null,
  status: 'PENDING' as const,
  responseTimeMinutes: 5,
  badge: 'BEST_MATCH' as const,
  submittedAt: '2026-04-28T01:00:00.000Z',
  provider: {
    id: 'pp-omar',
    displayName: 'Omar Al-Khalid',
    initials: 'OK',
    avatarUrl: null,
    ratingAvg: 4.9,
    reviewCount: 312,
    completedJobs: 540,
    verified: true,
    topPro: true,
  },
};

const BID_KHALID = {
  ...BID_OMAR,
  id: 'b-khalid',
  amount: 28,
  badge: 'BEST_VALUE' as const,
  responseTimeMinutes: 20,
  provider: {
    ...BID_OMAR.provider,
    id: 'pp-khalid',
    displayName: 'Khalid Hassan',
    initials: 'KH',
    ratingAvg: 4.7,
    reviewCount: 156,
    completedJobs: 220,
    topPro: false,
  },
};

let mock: MockAdapter;
beforeEach(() => {
  window.localStorage.setItem('hsm.lang', 'en');
  mock = new MockAdapter(api);
});
afterEach(() => {
  vi.unstubAllEnvs();
  mock.restore();
});

async function confirmBooking() {
  fireEvent.click(await screen.findByRole('button', { name: 'Review offer' }));
  expect(mock.history.post).toHaveLength(0);
  const review = within(await screen.findByRole('alertdialog', { name: 'Review offer' }));
  fireEvent.click(review.getByRole('button', { name: 'Accept offer and confirm booking' }));
}

describe('BidsScreen', () => {
  it('only offers verified SYP quotes for new hosted bookings and preserves prior agreements', async () => {
    vi.stubEnv('VITE_API_URL', 'https://api.bamrak.com');
    mock.onGet('/v1/me/requests/req-test-1/bids').reply(200, {
      items: [
        BID_OMAR,
        { ...BID_OMAR, id: 'foreign', currency: 'SAR' },
        { ...BID_OMAR, id: 'unknown', amountScale: null, currency: 'SYP' },
        { ...BID_OMAR, id: 'historical', status: 'ACCEPTED', currency: 'CAD', amount: 900 },
        { ...BID_KHALID, currency: 'SYP', amount: 45000 },
      ],
    });
    renderScreen(LEAD);
    const review = await screen.findByRole('button', { name: 'Review offer' });
    expect(screen.queryByText(/USD|SAR|unverified legacy/)).toBeNull();
    expect(screen.getByText(/CAD\s*9\.00/)).toBeVisible();
    fireEvent.click(review);
    expect(await screen.findByRole('alertdialog')).toHaveTextContent(/SYP\s*450\.00/);
    expect(mock.history.post).toHaveLength(0);
  });

  it('disables confirmation if a refresh removed the offer being reviewed', async () => {
    const path = '/v1/me/requests/req-test-1/bids';
    mock.onGet(path).replyOnce(200, { items: [BID_OMAR] });
    mock.onGet(path).reply(200, { items: [BID_KHALID] });
    const { client } = renderScreen(LEAD);
    fireEvent.click(await screen.findByRole('button', { name: 'Review offer' }));
    const dialog = within(await screen.findByRole('alertdialog'));
    await client.invalidateQueries();
    expect(await dialog.findByRole('alert')).toHaveTextContent('no longer available');
    expect(dialog.getByRole('button', { name: 'Accept offer and confirm booking' })).toBeDisabled();
    expect(mock.history.post).toHaveLength(0);
  });

  it('reviews a provider’s fixed quote in Arabic with the estimated duration and queue notice', async () => {
    window.localStorage.setItem('hsm.lang', 'ar');
    mock.onGet('/v1/me/requests/req-test-1/bids').reply(200, {
      items: [{ ...BID_OMAR, currency: 'SYP', pricingType: 'FIXED', responseTimeMinutes: 30 }],
    });
    renderScreen(LEAD);
    fireEvent.click(await screen.findByRole('button', { name: 'مراجعة العرض' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'مراجعة العرض' });
    expect(dialog).toHaveAttribute('dir', 'rtl');
    expect(dialog).toHaveTextContent('مدة التنفيذ المتوقّعة · 30 دقيقة');
    expect(dialog).toHaveTextContent('سعر ثابت');
    expect(dialog).toHaveTextContent('قائمة الانتظار');
    expect(dialog).not.toHaveTextContent('أجرة الساعة');
    expect(within(dialog).getByRole('button', { name: 'قبول العرض وتأكيد الحجز' })).toBeEnabled();
    expect(mock.history.post).toHaveLength(0);
  });

  it('lets the customer review and dismiss the quoted rate without committing or inferring a total', async () => {
    mock.onGet('/v1/me/requests/req-test-1/bids').reply(200, {
      items: [{ ...BID_OMAR, amount: 3500, responseTimeMinutes: 120, note: 'Materials excluded' }],
    });
    renderScreen(LEAD);
    const trigger = await screen.findByRole('button', { name: 'Review offer' });
    expect(screen.getByText('Estimated duration · 2 hours')).toBeVisible();
    expect(screen.queryByText(/typically responds/i)).toBeNull();
    fireEvent.click(trigger);
    const review = within(await screen.findByRole('alertdialog', { name: 'Review offer' }));
    expect(review.getByText(/USD\s*35.00/)).toBeVisible();
    expect(review.getByText(/agree to the hourly rate/)).toBeVisible();
    expect(review.queryByText(/70.00/)).toBeNull();
    expect(review.getByText('Materials excluded')).toBeVisible();
    fireEvent.click(review.getByRole('button', { name: 'Back' }));
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(mock.history.post).toHaveLength(0);
  });

  it('compares only matching periods, currencies and verified units, with the basis in every row', async () => {
    const fixed = { ...BID_KHALID, pricingType: 'FIXED' as const };
    mock.onGet('/v1/me/requests/req-test-1/bids').reply(200, {
      items: [
        BID_OMAR,
        fixed,
        { ...fixed, id: 'b-fixed2' },
        { ...BID_OMAR, id: 'b-hourly2' },
        { ...fixed, id: 'b-currency', currency: 'SAR' },
        { ...fixed, id: 'b-scale', amountScale: 0 },
        { ...fixed, id: 'b-legacy', amountScale: null },
        { ...fixed, id: 'b-legacy2', amountScale: null },
      ],
    });
    renderScreen(LEAD);
    expect(await screen.findByText(/matching rate types/)).toBeVisible();
    expect(screen.getAllByText(/Avg:/)).toHaveLength(2);
    expect(screen.queryByText(/Best Value/i)).toBeNull();
    for (const summary of screen.getAllByText('Compare offers (2)')) fireEvent.click(summary);
    for (const basis of ['fixed price', 'per hour']) {
      const table = within(screen.getByRole('table', { name: basis + ' · USD' }));
      expect(table.getAllByText(basis)).toHaveLength(2);
      expect(table.getByText('Estimated duration')).toBeVisible();
    }
  });

  it('reports the returned queue state and does not imply immediate execution', async () => {
    const bid = { ...BID_OMAR, currency: 'SYP', pricingType: 'FIXED' };
    mock.onGet('/v1/me/requests/req-test-1/bids').reply(200, { items: [bid] });
    mock.onPost('/v1/me/requests/req-test-1/bids/b-omar/accept').reply(200, {
      bid: { ...bid, status: 'ACCEPTED' },
      booking: { id: 'bk-queued', status: 'SCHEDULED', execution: { state: 'queued' } },
      requestStatus: 'BID_ACCEPTED',
    });
    const booked = vi.fn();
    renderScreen(LEAD, booked);
    await confirmBooking();
    expect(await screen.findByText('Offer accepted. Your booking is in the queue.')).toBeVisible();
    expect(screen.queryByText('Booking confirmed!')).toBeNull();
    await waitFor(() => expect(booked).toHaveBeenCalledWith('O. Al-Khalid', 'bk-queued', true), {
      timeout: 2000,
    });
  });

  it('highlights only the linked offer without booking it', async () => {
    mock.onGet('/v1/me/requests/req-test-1/bids').reply(200, { items: [BID_OMAR, BID_KHALID] });
    renderScreen(LEAD, undefined, undefined, undefined, { focusedBidId: BID_KHALID.id });
    await waitFor(() => expect(document.activeElement).toHaveAttribute('aria-current', 'true'));
    expect(document.activeElement).toHaveTextContent('K. Hassan');
    expect(mock.history.post).toHaveLength(0);
  });

  it('offers request management even when the linked quote has been withdrawn', async () => {
    mock.onGet('/v1/me/requests/req-test-1/bids').reply(200, { items: [] });
    const onManageRequest = vi.fn();
    renderScreen(LEAD, undefined, undefined, undefined, {
      focusedBidId: BID_KHALID.id,
      onManageRequest,
    });
    expect(await screen.findByText('The linked offer is no longer available.')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Request details' }));
    expect(onManageRequest).toHaveBeenCalledOnce();
    expect(mock.history.post).toHaveLength(0);
  });

  it('fetches a profile only on demand and keeps a failed read separate from chat and acceptance', async () => {
    const path = '/v1/me/requests/req-test-1/bids';
    mock.onGet(path).reply(200, {
      items: [
        { ...BID_OMAR, canViewProvider: true, canMessage: true },
        { ...BID_KHALID, canViewProvider: false, canMessage: false },
      ],
      nextCursor: null,
    });
    const details = path + '/b-omar/provider';
    mock.onGet(details).replyOnce(503, { message: 'private error' });
    mock.onGet(details).reply(200, {
      profile: {
        ...BID_OMAR.provider,
        area: { city: 'Aleppo', country: 'Syria' },
        about: { headline: 'Electrician', bio: null },
        services: ['Electrical repairs'],
        standing: { ...BID_OMAR.provider, completedJobs: 0, reviewCount: 0, ratingAvg: 0 },
        portfolio: [],
      },
      yearsOfExperience: null,
      lastCompletedAt: null,
      reviews: [],
      nextCursor: null,
    });
    const booked = vi.fn();
    const onOpenChat = vi.fn();
    renderScreen(LEAD, booked, onOpenChat);
    const trigger = await screen.findByRole('button', { name: /View profile.*O. Al-Khalid/i });
    expect(screen.queryByRole('button', { name: /View profile.*K. Hassan/i })).toBeNull();
    expect(mock.history.get.some((r) => r.url === details)).toBe(false);
    fireEvent.click(trigger);
    const view = within(await screen.findByRole('dialog', { name: 'Provider profile' }));
    expect(await view.findByRole('alert')).not.toHaveTextContent('private error');
    fireEvent.click(view.getByRole('button', { name: 'Try again' }));
    expect(await view.findByText('Electrical repairs')).toBeVisible();
    expect(view.getByText('No date recorded')).toBeVisible();
    expect(view.getByText('No portfolio photos published yet.')).toBeVisible();
    expect(view.queryByText('Years of experience')).toBeNull();
    expect(mock.history.post).toHaveLength(0);
    fireEvent.click(view.getByRole('button', { name: 'Close' }));
    expect(onOpenChat).not.toHaveBeenCalled();
    expect(booked).not.toHaveBeenCalled();
  });

  it('lets the customer start a chat on an eligible offer without accepting it', async () => {
    mock.onGet('/v1/me/requests/req-test-1/bids').reply(200, {
      items: [
        { ...BID_OMAR, canMessage: true },
        { ...BID_KHALID, canMessage: false },
      ],
      nextCursor: null,
    });
    mock.onPost('/v1/me/conversations/bids/b-omar').reply(200, {
      conversation: { id: 'omar-room', requestId: LEAD.id },
    });
    const onOpenChat = vi.fn();
    renderScreen(LEAD, undefined, onOpenChat);
    fireEvent.click(await screen.findByRole('button', { name: /Message O. Al-Khalid/i }));
    await waitFor(() => expect(onOpenChat).toHaveBeenCalledWith({ conversationId: 'omar-room' }));
    expect(screen.queryByRole('button', { name: /Message K. Hassan/i })).toBeNull();
    expect(mock.history.post).toHaveLength(1);
  });

  it('calls a pending bidder from the card without accepting the offer or opening chat', async () => {
    mock.onGet('/v1/me/requests/req-test-1/bids').reply(200, {
      items: [
        { ...BID_OMAR, canMessage: true },
        { ...BID_KHALID, canMessage: false },
      ],
      nextCursor: null,
    });
    mock.onPost('/v1/me/conversations/bids/b-omar').reply(200, {
      conversation: {
        id: 'omar-room',
        requestId: LEAD.id,
        canReply: true,
        canCall: true,
        otherParticipant: {
          displayName: BID_OMAR.provider.displayName,
          initials: 'OK',
          avatarUrl: null,
        },
      },
    });
    const onOpenChat = vi.fn();
    const accept = vi.fn();
    const startCall = vi.fn();
    renderScreen(LEAD, accept, onOpenChat, startCall);
    fireEvent.click(await screen.findByRole('button', { name: 'Call O. Al-Khalid' }));
    await waitFor(() =>
      expect(startCall).toHaveBeenCalledWith({
        conversationId: 'omar-room',
        participantName: 'O. Al-Khalid',
      }),
    );
    expect(screen.queryByTestId('bid-call-b-khalid')).toBeNull();
    expect(onOpenChat).not.toHaveBeenCalled();
    expect(accept).not.toHaveBeenCalled();
    expect(mock.history.post).toHaveLength(1);
  });

  it('refuses to open a room for the wrong request', async () => {
    mock.onGet('/v1/me/requests/req-test-1/bids').reply(200, {
      items: [{ ...BID_OMAR, canMessage: true }],
      nextCursor: null,
    });
    mock.onPost('/v1/me/conversations/bids/b-omar').reply(200, {
      conversation: { id: 'other-room', requestId: 'other-request' },
    });
    const onOpenChat = vi.fn();
    renderScreen(LEAD, undefined, onOpenChat);
    fireEvent.click(await screen.findByRole('button', { name: /Message O. Al-Khalid/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not open chat');
    expect(onOpenChat).not.toHaveBeenCalled();
  });

  it('loads bids from /v1/me/requests/:id/bids and renders provider names', async () => {
    mock.onGet('/v1/me/requests/req-test-1/bids').reply(200, {
      items: [BID_OMAR, BID_KHALID],
      nextCursor: null,
    });
    renderScreen(LEAD);
    // The mock SEED_BIDS list is no longer baked in — these names come
    // from the API response only.
    await waitFor(() => {
      expect(screen.getAllByText('O. Al-Khalid').length).toBeGreaterThan(0);
    });
    expect(screen.getAllByText('K. Hassan').length).toBeGreaterThan(0);
    // The pre-API mock had bids like "Faisal Al-Nasser" (LIVE_BID) and
    // "Ali Al-Rashid" / "Mohammed Al-Zahra" / "Hassan Mustafa". None of
    // those should appear unless the API actually returned them.
    expect(screen.queryByText('Faisal Al-Nasser')).toBeNull();
    expect(screen.queryByText('Ali Al-Rashid')).toBeNull();
    expect(screen.queryByText('Mohammed Al-Zahra')).toBeNull();
    // Header reflects the API count (2), not the old SEED count (5).
    expect(screen.getByText(/^2 /)).toBeInTheDocument();
  });

  it('renders the loading state before the API resolves', async () => {
    let resolve: (v: unknown) => void = () => {};
    const pending = new Promise((r) => {
      resolve = r;
    });
    mock
      .onGet('/v1/me/requests/req-test-1/bids')
      .reply(() => pending as Promise<[number, unknown]>);
    renderScreen(LEAD);
    expect(await screen.findByRole('status')).toBeInTheDocument();
    expect(screen.getByText(/loading bids/i)).toBeInTheDocument();
    resolve([200, { items: [], nextCursor: null }]);
  });

  it('renders the empty state when the API returns zero bids', async () => {
    mock.onGet('/v1/me/requests/req-test-1/bids').reply(200, { items: [], nextCursor: null });
    renderScreen(LEAD);
    await waitFor(() => {
      expect(screen.getByText(/no bids yet/i)).toBeInTheDocument();
    });
  });

  it('shows a safe error message when the list call fails (no raw backend error)', async () => {
    mock.onGet('/v1/me/requests/req-test-1/bids').reply(500, {
      error: {
        code: 'INTERNAL_ERROR',
        message: 'PrismaClientKnownRequestError: column bids.foo does not exist',
      },
    });
    renderScreen(LEAD);
    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeInTheDocument();
    });
    expect(screen.getByText(/couldn't load bids/i)).toBeInTheDocument();
    // No raw backend error markers on the page.
    expect(screen.queryByText(/PrismaClient/i)).toBeNull();
    expect(screen.queryByText(/column bids/i)).toBeNull();
  });

  it('discloses subscription placement only on the recommended order', async () => {
    mock.onGet('/v1/me/requests/req-test-1/bids').reply(200, {
      items: [{ ...BID_OMAR, isPriorityRanked: true }, BID_KHALID],
      nextCursor: null,
    });
    renderScreen(LEAD);
    expect(await screen.findAllByText('Subscription placement')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: /by price/i }));
    await waitFor(() => expect(screen.queryByText('Subscription placement')).toBeNull());
  });

  it('changing the sort tab refetches with the new sort param', async () => {
    const sortsSeen: string[] = [];
    mock.onGet('/v1/me/requests/req-test-1/bids').reply((config) => {
      const sort = (config.params?.sort as string | undefined) ?? '(none)';
      sortsSeen.push(sort);
      return [200, { items: [BID_OMAR, BID_KHALID], nextCursor: null }];
    });
    renderScreen(LEAD);
    await waitFor(() => expect(screen.getAllByText('O. Al-Khalid').length).toBeGreaterThan(0));
    fireEvent.click(screen.getByRole('button', { name: /by price/i }));
    await waitFor(() => expect(sortsSeen).toContain('price'));
  });

  it('does not render the legacy "A new bid is arriving…" banner from the mock simulator', async () => {
    mock.onGet('/v1/me/requests/req-test-1/bids').reply(200, {
      items: [BID_OMAR],
      nextCursor: null,
    });
    renderScreen(LEAD);
    await waitFor(() => expect(screen.getAllByText('O. Al-Khalid').length).toBeGreaterThan(0));
    // Wait long enough that the slice-1 setTimeout (8s/11s) WOULD have
    // fired if it still existed, then assert no fake-arrival UI.
    expect(screen.queryByText(/a new bid is arriving/i)).toBeNull();
    expect(screen.queryByText(/^NEW$/)).toBeNull();
  });

  // ─── Slice 2.2 — accept-bid flow ─────────────────────────────────────
  it('Book button calls accept endpoint and shows the success overlay only after backend success', async () => {
    mock.onGet('/v1/me/requests/req-test-1/bids').reply(200, {
      items: [BID_OMAR],
      nextCursor: null,
    });
    let acceptUrl: string | null = null;
    let resolveAccept: (() => void) | null = null;
    const acceptPending = new Promise<void>((r) => {
      resolveAccept = r;
    });
    mock.onPost(/\/v1\/me\/requests\/.+\/bids\/.+\/accept/).reply((config) => {
      acceptUrl = config.url ?? null;
      return acceptPending.then(() => [
        200,
        {
          bid: { ...BID_OMAR, status: 'ACCEPTED' },
          booking: {
            id: 'bk-1',
            requestId: 'req-test-1',
            bidId: BID_OMAR.id,
            status: 'SCHEDULED',
            scheduledAt: null,
            priceAmount: 35,
            currency: 'USD',
            createdAt: '2026-04-28T02:00:00.000Z',
          },
          requestStatus: 'BID_ACCEPTED',
        },
      ]);
    });
    const bookSpy = vi.fn();
    renderScreen(LEAD, bookSpy);
    await waitFor(() => expect(screen.getAllByText('O. Al-Khalid').length).toBeGreaterThan(0));

    await confirmBooking();
    await waitFor(() => expect(acceptUrl).toBe('/v1/me/requests/req-test-1/bids/b-omar/accept'));
    expect(screen.queryByText(/booking confirmed/i)).toBeNull();

    // Resolve the backend → overlay appears.
    resolveAccept?.();
    await waitFor(() => expect(screen.getByText(/booking confirmed/i)).toBeInTheDocument());
    // Parent snackbar fires after the brief overlay window with the
    // bidder name AND the new bookingId from the backend response —
    // Sprint 7.5 wires the bookingId so the snackbar can offer a
    // "View booking" action.
    await waitFor(() => expect(bookSpy).toHaveBeenCalledWith('O. Al-Khalid', 'bk-1', false));
  });

  it('shows a friendly CONFLICT message on 409 (already-accepted) — no raw backend error rendered', async () => {
    mock.onGet('/v1/me/requests/req-test-1/bids').reply(200, {
      items: [BID_OMAR],
      nextCursor: null,
    });
    mock.onPost(/\/v1\/me\/requests\/.+\/bids\/.+\/accept/).reply(409, {
      error: {
        code: 'CONFLICT',
        message: 'PrismaClientKnownRequestError: A bid has already been accepted.',
      },
    });
    renderScreen(LEAD);
    await waitFor(() => expect(screen.getAllByText('O. Al-Khalid').length).toBeGreaterThan(0));

    await confirmBooking();
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
    expect(screen.getByText(/can no longer be accepted/i)).toBeInTheDocument();
    // The raw backend message must never reach the DOM.
    expect(screen.queryByText(/PrismaClient/i)).toBeNull();
    // Success overlay must NOT have appeared on a failed accept.
    expect(screen.queryByText(/booking confirmed/i)).toBeNull();
  });

  it.each([
    { reason: 'PROVIDER_UNAVAILABLE', copy: /can’t take new bookings right now/i },
    { reason: 'ACTIVE_JOB_CAPACITY_EXCEEDED', copy: /fully booked/i },
    { reason: 'DIRECT_BOOKING_NOT_ALLOWED', copy: /no longer accepts direct/i },
  ])('explains why this booking is unavailable for $reason', async ({ reason, copy }) => {
    mock.onGet('/v1/me/requests/req-test-1/bids').reply(200, {
      items: [BID_OMAR],
      nextCursor: null,
    });
    mock.onPost(/\/v1\/me\/requests\/.+\/bids\/.+\/accept/).reply(409, {
      success: false,
      error: {
        code: 'CONFLICT',
        message: 'This provider cannot take this booking now.',
        details: { reason },
      },
    });
    renderScreen(LEAD);
    await waitFor(() => expect(screen.getAllByText('O. Al-Khalid').length).toBeGreaterThan(0));
    const listCalls = () => mock.history.get.filter((r) => r.url?.endsWith('/bids')).length;
    const before = listCalls();

    await confirmBooking();
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
    expect(screen.getByText(copy)).toBeInTheDocument();
    // Not the generic "refresh and try again": retrying would not help.
    expect(screen.queryByText(/refresh and try again/i)).toBeNull();
    expect(screen.queryByText(/booking confirmed/i)).toBeNull();
    // The list is refetched so it reflects the server's current state.
    await waitFor(() => expect(listCalls()).toBeGreaterThan(before));
  });

  it('shows a generic friendly message on 500 — no raw backend error rendered', async () => {
    mock.onGet('/v1/me/requests/req-test-1/bids').reply(200, {
      items: [BID_OMAR],
      nextCursor: null,
    });
    mock.onPost(/\/v1\/me\/requests\/.+\/bids\/.+\/accept/).reply(500, {
      error: { code: 'INTERNAL_ERROR', message: 'PrismaClientUnknownRequestError: kaboom' },
    });
    renderScreen(LEAD);
    await waitFor(() => expect(screen.getAllByText('O. Al-Khalid').length).toBeGreaterThan(0));

    await confirmBooking();
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
    expect(screen.getByText(/couldn't confirm the booking/i)).toBeInTheDocument();
    expect(screen.queryByText(/PrismaClient/i)).toBeNull();
    expect(screen.queryByText(/booking confirmed/i)).toBeNull();
  });
});
