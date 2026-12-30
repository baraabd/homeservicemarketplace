import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { MemoryRouter, useLocation } from 'react-router';
import type { QueryClient } from '@tanstack/react-query';
import { api } from '../../../lib/api';
import { AuthProvider, createAuthQueryClient } from '../../../lib/auth-provider';
import { LanguageProvider } from '../../i18n/LanguageContext';
import { EcosystemProvider } from '../../context/EcosystemContext';
import { HomeScreen } from './HomeScreen';

// ─────────────────────────────────────────────────────────────────────────────
// Sprint 7.14 — Active Leads carousel.
//   • Phase 4: completed jobs never render in Active Leads.
//   • Phase 5: the carousel is horizontally scrollable (overflow-x-auto).
//   • Phase 6: a booking-backed lead opens the BOOKING detail source.
// ─────────────────────────────────────────────────────────────────────────────

function CurrentRoute() {
  const { pathname } = useLocation();
  return <output data-testid="customer-path">{pathname}</output>;
}

function renderHome(path = '/home') {
  return render(
    <AuthProvider client={qc}>
      <LanguageProvider>
        <EcosystemProvider>
          <MemoryRouter initialEntries={[path]}>
            <CurrentRoute />
            <HomeScreen isOffline={false} onServiceSelect={() => {}} />
          </MemoryRouter>
        </EcosystemProvider>
      </LanguageProvider>
    </AuthProvider>,
  );
}

let mock: MockAdapter;
let qc: QueryClient;

beforeEach(() => {
  mock = new MockAdapter(api);
  qc = createAuthQueryClient();
  mock.onGet('/v1/auth/session').reply(200, MOCK_ME);
  mock.onGet('/v1/me/bookings').reply(200, { items: [], nextCursor: null });
  mock.onGet('/v1/me/notifications').reply(200, { items: [], nextCursor: null });
  mock.onGet('/v1/me/notifications/unread-count').reply(200, { count: 0 });
  mock.onGet('/v1/me/conversations').reply(200, { items: [], nextCursor: null });
});

afterEach(() => {
  mock.restore();
  qc.clear();
  localStorage.removeItem('hsm.lang');
  document.cookie.split(';').forEach((c) => {
    const name = c.split('=')[0]?.trim();
    if (name) document.cookie = `${name}=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/`;
  });
});

const MOCK_ME = {
  id: 'u1',
  email: 'ada@example.com',
  firstName: 'Ada',
  lastName: 'Lovelace',
  status: 'ACTIVE' as const,
  emailVerifiedAt: '2026-04-19T00:00:00.000Z',
  mfaEnabled: false,
  roles: ['customer' as const],
};

function makeRequest(over: {
  id: string;
  slug: string;
  status?: string;
  activeBookingStatus?: string | null;
  activeBookingId?: string | null;
  bidsCount?: number;
}) {
  return {
    id: over.id,
    status: over.status ?? 'OPEN_FOR_BIDS',
    category: {
      id: `cat-${over.slug}`,
      slug: over.slug,
      labelEn: over.slug,
      labelAr: over.slug,
    },
    customServiceText: null,
    description: null,
    scheduleType: 'ASAP' as const,
    scheduledAt: null,
    addressSnapshot: {
      label: null,
      line1: '1 St',
      city: 'Riyadh',
      country: 'SA',
      lat: null,
      lng: null,
    },
    mediaUrls: [],
    bidsCount: over.bidsCount ?? 0,
    activeBookingId: over.activeBookingId ?? null,
    activeBookingStatus: over.activeBookingStatus ?? null,
    activeBookingUpdatedAt: null,
    createdAt: '2026-05-01T10:00:00.000Z',
    updatedAt: '2026-05-01T10:00:00.000Z',
  };
}

describe('HomeScreen — Active Leads (Sprint 7.14)', () => {
  it.each(['en', 'ar'] as const)(
    'keeps existing work and support visible after customer revocation in %s',
    async (lang) => {
      localStorage.setItem('hsm.lang', lang);
      mock.onGet('/v1/auth/session').reply(200, {
        ...MOCK_ME,
        roles: ['provider'],
        customerRoleRevoked: true,
      });
      mock.onGet('/v1/services').reply(200, { items: [] });
      mock.onGet('/v1/me/requests').reply(200, {
        items: [makeRequest({ id: 'existing', slug: 'plumbing' })],
        nextCursor: null,
      });
      renderHome();
      const notice = await screen.findByText(
        lang === 'ar' ? /أُزيل دور العميل/ : /Your customer role was removed/,
      );
      await waitFor(() => expect(notice).toBeVisible());
      expect(
        screen.getByRole('link', { name: lang === 'ar' ? 'المساعدة والدعم' : 'Help & Support' }),
      ).toHaveAttribute('href', '/home/support');
      expect(screen.queryByRole('textbox')).toBeNull();
      expect(screen.getByTestId('service-categories-grid')).not.toBeVisible();
      const carousel = within(screen.getByTestId('active-leads-carousel'));
      expect(await carousel.findByTestId('lead-card')).toBeVisible();
      expect(carousel.queryByRole('button', { name: /Post New Job|نشر طلب جديد/ })).toBeNull();
      fireEvent.click(screen.getByTestId('view-all-requests'));
      const requests = within(screen.getByTestId('all-requests'));
      expect(requests.getByTestId('request-row-existing')).toBeVisible();
      expect(
        requests.queryByRole('button', { name: /Post a New Request|نشر طلب جديد/ }),
      ).toBeNull();
    },
  );

  it('excludes completed and cancelled jobs from the Active Leads carousel', async () => {
    mock.onGet('/v1/me/requests').reply(200, {
      items: [
        makeRequest({
          id: 'req-done',
          slug: 'plumbing',
          status: 'BID_ACCEPTED',
          activeBookingStatus: 'COMPLETED',
          activeBookingId: 'bk-done',
          bidsCount: 1,
        }),
        makeRequest({ id: 'req-cancelled', slug: 'cleaning', status: 'CANCELLED' }),
        makeRequest({
          id: 'req-cancelled-booking',
          slug: 'cleaning',
          status: 'BID_ACCEPTED',
          activeBookingStatus: 'CANCELLED',
          activeBookingId: 'bk-cancelled',
        }),
        makeRequest({ id: 'req-open', slug: 'electrical', status: 'OPEN_FOR_BIDS' }),
        makeRequest({
          id: 'req-prog',
          slug: 'cleaning',
          status: 'BID_ACCEPTED',
          activeBookingStatus: 'IN_PROGRESS',
          activeBookingId: 'bk-prog',
          bidsCount: 1,
        }),
      ],
      nextCursor: null,
    });

    renderHome();

    const carousel = await screen.findByTestId('active-leads-carousel');
    // Only the pending request and in-progress booking remain.
    await waitFor(() => expect(within(carousel).getAllByTestId('lead-card')).toHaveLength(2));
    const statuses = within(carousel)
      .getAllByTestId('lead-card')
      .map((el) => el.getAttribute('data-status'));
    expect(statuses).not.toContain('completed');
    expect(statuses).not.toContain('cancelled');
    expect(statuses).toEqual(expect.arrayContaining(['pending', 'active']));
  });

  it('renders no lead cards when every request is completed', async () => {
    mock.onGet('/v1/me/requests').reply(200, {
      items: [
        makeRequest({
          id: 'req-done',
          slug: 'plumbing',
          status: 'BID_ACCEPTED',
          activeBookingStatus: 'COMPLETED',
          activeBookingId: 'bk-done',
          bidsCount: 1,
        }),
      ],
      nextCursor: null,
    });

    renderHome();
    const carousel = await screen.findByTestId('active-leads-carousel');
    // Give the feed a tick to settle, then assert no lead cards.
    await waitFor(() => expect(screen.getByTestId('active-leads-carousel')).toBeInTheDocument());
    expect(within(carousel).queryAllByTestId('lead-card')).toHaveLength(0);
  });

  it('Phase 5 — the carousel is horizontally scrollable and a vertical wheel scrolls it sideways', async () => {
    mock.onGet('/v1/me/requests').reply(200, {
      items: [
        makeRequest({ id: 'r1', slug: 'plumbing' }),
        makeRequest({ id: 'r2', slug: 'electrical' }),
        makeRequest({ id: 'r3', slug: 'cleaning' }),
        makeRequest({ id: 'r4', slug: 'carpentry' }),
      ],
      nextCursor: null,
    });

    renderHome();
    const carousel = await screen.findByTestId('active-leads-carousel');
    await waitFor(() =>
      expect(within(carousel).getAllByTestId('lead-card').length).toBeGreaterThan(0),
    );
    // Scroll-enabling layout is present.
    expect(carousel.className).toContain('overflow-x-auto');
    expect(carousel.style.touchAction).toBe('pan-x');

    // A vertical mouse wheel is translated into horizontal scrolling.
    const before = carousel.scrollLeft;
    fireEvent.wheel(carousel, { deltaY: 120, deltaX: 0 });
    expect(carousel.scrollLeft).toBeGreaterThan(before);
  });

  it('Phase 6 — tapping a booking-backed lead opens the BOOKING detail source', async () => {
    mock.onGet('/v1/me/requests').reply(200, {
      items: [
        makeRequest({
          id: 'req-prog',
          slug: 'plumbing',
          status: 'BID_ACCEPTED',
          activeBookingStatus: 'IN_PROGRESS',
          activeBookingId: 'bk-prog',
          bidsCount: 1,
        }),
      ],
      nextCursor: null,
    });
    let bookingFetched = false;
    let requestDetailFetched = false;
    mock.onGet('/v1/me/bookings/bk-prog').reply(() => {
      bookingFetched = true;
      return [200, BOOKING_DETAIL];
    });
    mock.onGet('/v1/me/bookings/bk-prog/timeline').reply(200, { items: [] });
    mock.onGet('/v1/me/requests/req-prog').reply(() => {
      requestDetailFetched = true;
      return [200, {}];
    });

    renderHome();
    const carousel = await screen.findByTestId('active-leads-carousel');
    const card = (await waitFor(() => within(carousel).getAllByTestId('lead-card')))[0];
    fireEvent.click(card);

    // It opens the BOOKING detail (correct lifecycle source), NOT the
    // request-only detail.
    await waitFor(() => expect(bookingFetched).toBe(true));
    expect(requestDetailFetched).toBe(false);
  });
});

const BOOKING_DETAIL = {
  id: 'bk-prog',
  requestId: 'req-prog',
  bidId: 'bid-1',
  status: 'COMPLETED' as const,
  scheduledAt: '2026-04-29T15:00:00.000Z',
  priceAmount: 35,
  currency: 'USD',
  pricingType: 'HOURLY' as const,
  createdAt: '2026-04-28T10:30:00.000Z',
  updatedAt: '2026-04-30T10:30:00.000Z',
  description: 'Leaky tap',
  bidNote: null,
  requestCreatedAt: '2026-04-28T08:00:00.000Z',
  requestMediaUrls: [],
  service: {
    categorySlug: 'plumbing',
    categoryLabelEn: 'Plumbing',
    categoryLabelAr: 'سباكة',
    customServiceText: null,
  },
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
  addressSnapshot: {
    label: 'Home',
    line1: '123 Main',
    city: 'Riyadh',
    country: 'SA',
    lat: null,
    lng: null,
  },
};

it.each(['en', 'ar'])(
  'reaches older requests through page failure and retry (%s)',
  async (language) => {
    localStorage.setItem('hsm.lang', language);
    let failed = true;
    const rows = Array.from({ length: 50 }, (_, i) =>
      makeRequest({ id: `history-${i}`, slug: 'plumbing' }),
    );
    mock
      .onGet('/v1/me/requests')
      .reply(({ params }) =>
        !params.cursor
          ? [200, { items: rows, nextCursor: 'history-49' }]
          : failed
            ? [503, {}]
            : [
                200,
                { items: [makeRequest({ id: 'history-50', slug: 'cleaning' })], nextCursor: null },
              ],
      );
    renderHome();
    await waitFor(() => expect(screen.getByTestId('request-row-history-49')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('view-all-requests'));
    const panel = screen.getByTestId('all-requests');
    expect(panel).toHaveAttribute('aria-hidden', 'false');
    fireEvent.click(within(panel).getByTestId('load-more-requests'));
    await waitFor(() => expect(within(panel).getByRole('alert')).toBeInTheDocument());
    expect(within(panel).getByTestId('request-row-history-0')).toBeInTheDocument();
    failed = false;
    fireEvent.click(within(panel).getByTestId('load-more-requests'));
    await waitFor(() =>
      expect(within(panel).getByTestId('request-row-history-50')).toBeInTheDocument(),
    );
    expect(within(panel).getAllByTestId(/^request-row-/)).toHaveLength(51);
    expect(within(panel).getByTestId('request-row-history-50')).toHaveFocus();
    expect(within(panel).queryByTestId('load-more-requests')).toBeNull();
    localStorage.removeItem('hsm.lang');
  },
);

describe('Customer job links', () => {
  const request = makeRequest({ id: 'req-701', slug: 'plumbing' });
  const path = () => screen.getByTestId('customer-path').textContent;
  beforeEach(() => {
    localStorage.setItem('hsm.lang', 'en');
    mock.onGet('/v1/me/requests').reply(200, {
      items: [makeRequest({ id: 'unrelated', slug: 'cleaning' })],
      nextCursor: null,
    });
    mock.onGet('/v1/me/requests/req-701/timeline').reply(200, { items: [] });
    mock.onGet('/v1/me/requests/req-701/bids').reply(200, { items: [], nextCursor: null });
    mock.onGet('/v1/services').reply(200, { items: [] });
  });

  it.each(['/home/requests/req-701/bids', '/home/requests/req-701/bids/bid-3'])(
    'fetches a linked request outside the first page at %s and navigates to its details and back',
    async (url) => {
      mock.onGet('/v1/me/requests/req-701').reply(200, request);
      renderHome(url);
      const details = await screen.findByRole('button', { name: 'Request details' });
      await waitFor(() =>
        expect(mock.history.get.some((r) => r.url === '/v1/me/requests/req-701/bids')).toBe(true),
      );
      expect(mock.history.get.some((r) => r.url === '/v1/me/requests/unrelated/bids')).toBe(false);
      if (url.endsWith('bid-3')) {
        expect(await screen.findByText('The linked offer is no longer available.')).toBeVisible();
      }
      fireEvent.click(details);
      expect(await screen.findByRole('button', { name: 'Cancel Request' })).toBeVisible();
      expect(path()).toBe('/home/requests/req-701');
      fireEvent.click(screen.getByRole('button', { name: 'Back' }));
      await waitFor(() => expect(path()).toBe(url));
      await screen.findByRole('button', { name: 'Request details' });
      fireEvent.click(screen.getByRole('button', { name: 'Back' }));
      await waitFor(() => expect(path()).toBe('/home'));
    },
  );

  it('leaves closed requests browsable in history after cancellation from an empty offers page', async () => {
    let current = request;
    mock.onGet('/v1/me/requests').reply(() => [200, { items: [current], nextCursor: null }]);
    mock.onGet('/v1/me/requests/req-701').reply(() => [200, current]);
    mock.onPost('/v1/me/requests/req-701/cancel').reply(() => {
      current = { ...current, status: 'CANCELLED' };
      return [200, current];
    });
    renderHome();
    fireEvent.click(await screen.findByTestId('lead-card'));
    expect(await screen.findByText('No bids yet')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Request details' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel Request' }));
    await waitFor(() => expect(screen.queryByTestId('lead-card')).toBeNull());
    expect(
      mock.history.post.filter((r) => r.url === '/v1/me/requests/req-701/cancel'),
    ).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Cancel Request' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(await screen.findByText(/no longer accepts offers/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    await waitFor(() => expect(path()).toBe('/home'));
    fireEvent.click(screen.getByTestId('view-all-requests'));
    expect(await screen.findByTestId('request-row-req-701')).toHaveTextContent('Cancelled');
  });

  it('rejects malformed links before looking up an identifier', async () => {
    renderHome('/home/requests/bad%2Fid/bids');
    expect(await screen.findByText('This link is unavailable.')).toBeVisible();
    expect(mock.history.get.some((r) => r.url?.startsWith('/v1/me/requests/'))).toBe(false);
  });

  it('does not request offers when the linked request is not owned by the session', async () => {
    mock.onGet('/v1/me/requests/req-701').reply(404, { message: 'private error' });
    renderHome('/home/requests/req-701/bids');
    expect(await screen.findByText('This link is unavailable.')).toBeVisible();
    expect(screen.queryByText('private error')).toBeNull();
    expect(mock.history.get.some((r) => r.url?.endsWith('/bids'))).toBe(false);
  });

  it('allows cancellation only while the booking is still scheduled', async () => {
    let current = { ...BOOKING_DETAIL, status: 'SCHEDULED' };
    mock.onGet('/v1/me/bookings/bk-prog').reply(() => [200, current]);
    mock.onGet('/v1/me/bookings/bk-prog/timeline').reply(200, { items: [] });
    mock.onPost('/v1/me/bookings/bk-prog/cancel').reply(() => {
      current = { ...current, status: 'CANCELLED' };
      return [200, current];
    });
    renderHome('/home/bookings/bk-prog');
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel Booking' }));
    expect(await screen.findByText('Cancelled', { selector: 'span' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Cancel Booking' })).toBeNull();
    expect(
      mock.history.post.filter((r) => r.url === '/v1/me/bookings/bk-prog/cancel'),
    ).toHaveLength(1);
  });

  it('restores a saved review directly from a completed booking URL without resubmitting it', async () => {
    const bookingId = BOOKING_DETAIL.id;
    const endpoint = `/v1/me/bookings/${bookingId}`;
    mock.onGet(endpoint).reply(200, BOOKING_DETAIL);
    mock.onGet(`${endpoint}/timeline`).reply(200, { items: [] });
    mock.onGet(`${endpoint}/review`).reply(200, {
      bookingId,
      eligibility: 'ALREADY_REVIEWED',
      review: {
        id: 'review-1',
        bookingId,
        rating: 5,
        comment: 'Fixed the leak',
        state: 'PUBLISHED',
        createdAt: '2026-05-01T10:00:00.000Z',
      },
    });

    const url = `/home/bookings/${bookingId}`;
    renderHome(url);
    expect(await screen.findByTestId('booking-review-saved-comment')).toHaveTextContent(
      'Fixed the leak',
    );
    expect(path()).toBe(url);
    expect(screen.queryByTestId('booking-review-open')).toBeNull();
    expect(mock.history.post.some((r) => r.url === `${endpoint}/review`)).toBe(false);
  });

  it('loads a booking by ID on a cold visit, with a safe back destination', async () => {
    mock.onGet('/v1/me/bookings/bk-prog').reply(200, { ...BOOKING_DETAIL, status: 'IN_PROGRESS' });
    mock.onGet('/v1/me/bookings/bk-prog/timeline').reply(200, { items: [] });
    renderHome('/home/bookings/bk-prog');
    expect(await screen.findByText('Leaky tap')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Cancel Booking' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    await waitFor(() => expect(path()).toBe('/home/bookings'));
  });
});
