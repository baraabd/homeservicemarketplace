import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { MemoryRouter } from 'react-router';
import type { QueryClient } from '@tanstack/react-query';
import { api } from '../../../lib/api';
import { AuthProvider, createAuthQueryClient } from '../../../lib/auth-provider';
import { LanguageProvider } from '../../i18n/LanguageContext';
import { EcosystemProvider } from '../../context/EcosystemContext';
import { HomeScreen } from './HomeScreen';
import { CompletedPostsPage } from '../profile/CompletedPostsPage';

// ─────────────────────────────────────────────────────────────────────────────
// Slice 2.3 contract: the Bookings tab reads from /v1/me/bookings, not
// from the slice-2 BOOKING_DATA constant. Empty / loading / list / error
// states are all safe and never expose raw backend error text. The card
// visuals (status pill colour, avatar pill, pro line) are unchanged from
// the slice-2 placeholder.
// ─────────────────────────────────────────────────────────────────────────────

function renderHomeOnBookings() {
  return render(
    <AuthProvider client={qc}>
      <LanguageProvider>
        <EcosystemProvider>
          <MemoryRouter initialEntries={['/home/bookings']}>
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
});

afterEach(() => {
  mock.restore();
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

const BOOKING_OMAR = {
  id: 'bk-omar',
  requestId: 'req-1',
  bidId: 'bid-1',
  status: 'SCHEDULED' as const,
  scheduledAt: '2026-04-29T15:00:00.000Z',
  priceAmount: 35,
  currency: 'USD',
  pricingType: 'HOURLY' as const,
  createdAt: '2026-04-28T02:00:00.000Z',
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

describe('HomeScreen — Bookings tab (slice 2.3)', () => {
  beforeEach(() => {
    // Auth + requests are unrelated to bookings rendering but the
    // HomeScreen mounts both queries; mock them so they don't 404 the
    // tests with noisy console errors.
    mock.onGet('/v1/auth/session').reply(200, MOCK_ME);
    mock.onGet('/v1/me/requests').reply(200, { items: [], nextCursor: null });
  });

  it('reads from /v1/me/bookings and renders provider + service from API', async () => {
    mock.onGet('/v1/me/bookings').reply(200, {
      items: [BOOKING_OMAR],
      nextCursor: null,
    });
    renderHomeOnBookings();

    await waitFor(() => {
      // Service label from category, not from the old "Plumbing Repair" placeholder.
      expect(screen.getByText('Plumbing')).toBeInTheDocument();
    });
    // Pro line uses the API displayName, rendered privacy-safe
    // (Sprint 7.13): given-name initial + full family name. The raw
    // "Omar Al-Khalid" may still appear in a backend-composed
    // notification body; asserting the masked "O. Al-Khalid" pins the
    // booking card specifically.
    expect(screen.getAllByText(/O\. Al-Khalid/).length).toBeGreaterThan(0);
    // Avatar pill carries the API initials, not the slice-2 hardcoded set.
    expect(screen.getByText('OK')).toBeInTheDocument();

    // The slice-2 BOOKING_DATA had hardcoded service labels "AC
    // Maintenance" / "Cabinet Install" / "Deep Cleaning" / "Plumbing
    // Repair" — none of those should appear unless the API actually
    // returned them. (Other strings like "Sara M." also appeared in
    // BOOKING_DATA but are kept around in INITIAL_NOTIFS mock data,
    // which is unrelated to this slice — those are NOT asserted.)
    expect(screen.queryByText(/AC Maintenance/)).toBeNull();
    expect(screen.queryByText(/Cabinet Install/)).toBeNull();
    expect(screen.queryByText(/Deep Cleaning/)).toBeNull();
    expect(screen.queryByText(/Plumbing Repair/)).toBeNull();
  });

  it('distinguishes cancelled bookings from completed work', async () => {
    mock.onGet('/v1/me/bookings').reply(200, {
      items: [{ ...BOOKING_OMAR, status: 'CANCELLED' }],
      nextCursor: null,
    });
    renderHomeOnBookings();
    const card = await screen.findByTestId('booking-card-bk-omar');
    expect(card).toHaveTextContent('Cancelled');
    expect(card).not.toHaveTextContent('Completed');
  });

  it.each([
    ['SCHEDULED', 'queued', 'In queue'],
    ['IN_PROGRESS', 'awaiting_customer_confirmation', 'Awaiting your confirmation'],
    ['COMPLETED', 'auto_closed', 'Automatically closed'],
  ])('shows the specific cash state for %s / %s', async (status, state, label) => {
    mock.onGet('/v1/me/bookings').reply(200, {
      items: [
        {
          ...BOOKING_OMAR,
          status,
          execution: { state, paymentMethod: 'CASH', commissionAmountSyp: 0, autoCloseAt: null },
        },
      ],
      nextCursor: null,
    });
    renderHomeOnBookings();
    expect(await screen.findByTestId('booking-card-bk-omar')).toHaveTextContent(label);
  });

  it('renders the empty state when the API returns zero bookings', async () => {
    mock.onGet('/v1/me/bookings').reply(200, { items: [], nextCursor: null });
    renderHomeOnBookings();

    await waitFor(() => {
      expect(screen.getByText(/no bookings yet/i)).toBeInTheDocument();
    });
    // Empty-state copy is the existing slice-2 idiom.
    expect(screen.getByText(/post your first job/i)).toBeInTheDocument();
  });

  it('renders the loading state while the API is in flight', async () => {
    let resolve: (v: [number, unknown]) => void = () => {};
    const pending = new Promise<[number, unknown]>((r) => {
      resolve = r;
    });
    mock.onGet('/v1/me/bookings').reply(() => pending);
    renderHomeOnBookings();

    expect(await screen.findByRole('status')).toBeInTheDocument();
    expect(screen.getByText(/loading bookings/i)).toBeInTheDocument();
    resolve([200, { items: [], nextCursor: null }]);
  });

  it('renders a safe error message on 500 (no raw backend leak)', async () => {
    mock.onGet('/v1/me/bookings').reply(500, {
      error: {
        code: 'INTERNAL_ERROR',
        message: 'PrismaClientKnownRequestError: column bookings.foo does not exist',
      },
    });
    renderHomeOnBookings();

    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeInTheDocument();
    });
    expect(screen.getByText(/couldn't load bookings/i)).toBeInTheDocument();
    // Raw backend message must never reach the DOM.
    expect(screen.queryByText(/PrismaClient/i)).toBeNull();
    expect(screen.queryByText(/column bookings/i)).toBeNull();
  });
});

it.each(['en', 'ar'])(
  'reaches booking51 and preserves loaded bookings when a later page fails (%s)',
  async (language) => {
    localStorage.setItem('hsm.lang', language);
    mock.onGet('/v1/auth/session').reply(200, MOCK_ME);
    mock.onGet('/v1/me/requests').reply(200, { items: [], nextCursor: null });
    let failed = true;
    const rows = Array.from({ length: 50 }, (_, i) => ({ ...BOOKING_OMAR, id: `history-${i}` }));
    mock
      .onGet('/v1/me/bookings')
      .reply(({ params }) =>
        !params.cursor
          ? [200, { items: rows, nextCursor: 'history-49' }]
          : failed
            ? [503, {}]
            : [200, { items: [{ ...BOOKING_OMAR, id: 'history-50' }], nextCursor: null }],
      );
    renderHomeOnBookings();
    await screen.findByTestId('booking-card-history-49');
    fireEvent.click(screen.getByTestId('load-more-bookings'));
    await screen.findByText(/Could not load more|تعذّر تحميل المزيد/);
    expect(screen.getByTestId('booking-card-history-0')).toBeInTheDocument();
    failed = false;
    fireEvent.click(screen.getByTestId('load-more-bookings'));
    await screen.findByTestId('booking-card-history-50');
    expect(screen.getAllByTestId(/^booking-card-/)).toHaveLength(51);
    expect(screen.getByTestId('booking-card-history-50')).toHaveFocus();
    expect(screen.queryByTestId('load-more-bookings')).toBeNull();
    localStorage.removeItem('hsm.lang');
  },
);

it('Completed Posts can open an older completed booking after loading its page', async () => {
  localStorage.setItem('hsm.lang', 'en');
  mock.onGet('/v1/auth/session').reply(200, MOCK_ME);
  const rows = Array.from({ length: 50 }, (_, i) => ({
    ...BOOKING_OMAR,
    id: `done-${i}`,
    status: 'COMPLETED',
  }));
  mock
    .onGet('/v1/me/bookings')
    .reply(({ params }) =>
      !params.cursor
        ? [200, { items: rows, nextCursor: 'done-49' }]
        : [
            200,
            { items: [{ ...BOOKING_OMAR, id: 'done-50', status: 'COMPLETED' }], nextCursor: null },
          ],
    );
  const open = vi.fn();
  render(
    <AuthProvider client={qc}>
      <LanguageProvider>
        <CompletedPostsPage onBack={() => {}} onOpenBooking={open} />
      </LanguageProvider>
    </AuthProvider>,
  );
  await screen.findByTestId('completed-post-done-49');
  fireEvent.click(screen.getByTestId('load-more-bookings'));
  fireEvent.click(await screen.findByTestId('completed-post-done-50'));
  expect(open).toHaveBeenCalledWith('done-50');
  expect(
    mock.history.get.filter((r) => r.url === '/v1/me/bookings').map((r) => r.params.status),
  ).toEqual(['COMPLETED', 'COMPLETED']);
  localStorage.removeItem('hsm.lang');
});
