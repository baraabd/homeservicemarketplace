import type { ProviderProfile } from '@homeservicemarketplace/database';

import type { BookedValueGroupRow } from '../../../infrastructure/persistence/bookings/booked-value';
import type { BookingRepository } from '../../../infrastructure/persistence/bookings/booking.repository';
import type { ProviderProfileRepository } from '../../../infrastructure/persistence/bids/provider-profile.repository';
import { ProviderEarningsService } from './provider-earnings.service';
import { riyadhCity } from '../../../../test/support/provider-city-fixture';

// ProviderEarningsService unit tests. Pin (K02, hsm.amount-unit.v1):
//  - summary is per currency; currencies are never added together
//  - only verified FIXED-price value is summed; legacy-unit and
//    hourly-rate bookings are counted in `excluded`
//  - no fee / net / available-balance figure (no fee is approved)
//  - transactions endpoint is COMPLETED-only on the wire (no status
//    filter accepted)
//  - chart returns one bucket per day in range, zero-filled for empty
//    days, range '7d'/'30d'/'90d'
//  - foreign provider profile → 404 NOT_FOUND
//  - empty state → no currency entries (no invented fallback currency)

function makeProfile(over: Partial<ProviderProfile> = {}): ProviderProfile {
  return {
    id: 'pp-1',
    userId: 'user-provider-1',
    displayName: 'Ada L.',
    initials: 'AL',
    avatarUrl: null,
    ratingAvg: 4.8,
    reviewCount: 12,
    completedJobs: 12,
    verified: true,
    topPro: false,
    bio: null,
    headline: null,
    phoneNumber: null,
    serviceAreaCity: 'Riyadh',
    serviceAreaCountry: 'Saudi Arabia',
    serviceAreaLat: null,
    serviceAreaLng: null,
    serviceAreaRadiusKm: null,
    availability: 'ONLINE',
    status: 'ACTIVE',
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    deletedAt: null,
    ...over,
  } as ProviderProfile;
}

function group(over: Partial<BookedValueGroupRow> = {}): BookedValueGroupRow {
  return {
    currency: 'SAR',
    amountScale: 2,
    pricingType: 'FIXED',
    completedCount: 0,
    completedValue: 0,
    currentMonthValue: 0,
    inFlightCount: 0,
    inFlightValue: 0,
    ...over,
  };
}

interface Mocks {
  providers: ProviderProfileRepository;
  bookings: BookingRepository;
}

function makeMocks(
  over: {
    profile?: ProviderProfile | null;
    groups?: BookedValueGroupRow[];
    listRows?: unknown[];
    chartRows?: Array<{ day: Date; gross: number; completedCount: number }>;
  } = {},
): Mocks {
  const profile = over.profile === undefined ? makeProfile() : over.profile;
  return {
    providers: {
      findByUserId: jest.fn().mockResolvedValue(profile),
      findByUserIdWithCategories: jest.fn().mockResolvedValue(
        profile
          ? {
              ...profile,
              operatingCity: riyadhCity(),
              serviceCategories: [],
              categoryApplications: [],
            }
          : null,
      ),
    } as unknown as ProviderProfileRepository,
    bookings: {
      bookedValueGroups: jest.fn().mockResolvedValue(over.groups ?? []),
      listForProvider: jest.fn().mockResolvedValue(over.listRows ?? []),
      aggregateEarningsByDayForProvider: jest.fn().mockResolvedValue(over.chartRows ?? []),
    } as unknown as BookingRepository,
  };
}

function makeService(m: Mocks): ProviderEarningsService {
  return new ProviderEarningsService(m.providers, m.bookings);
}

describe('ProviderEarningsService.summary', () => {
  it('returns per-currency booked value with no fee, net or balance figure', async () => {
    const mocks = makeMocks({
      groups: [
        group({
          completedCount: 17,
          completedValue: 12_000,
          currentMonthValue: 4_500,
          inFlightCount: 2,
          inFlightValue: 800,
        }),
      ],
      profile: makeProfile({ ratingAvg: 4.7, reviewCount: 23 }),
    });
    const out = await makeService(mocks).summary('user-provider-1');
    expect(out).toEqual({
      byCurrency: [
        {
          currency: 'SAR',
          amountScale: 2,
          completedValue: 12_000,
          completedCount: 17,
          currentMonthValue: 4_500,
          inFlightValue: 800,
          inFlightCount: 2,
        },
      ],
      excluded: [],
      completedBookingsCount: 17,
      feeStatus: 'NOT_APPROVED',
      platformFeeRateBps: null,
      ratingAvg: 4.7,
      reviewCount: 23,
    });
  });

  it('keeps each currency separate and excludes legacy-unit and hourly amounts from every sum', async () => {
    const mocks = makeMocks({
      groups: [
        group({ completedCount: 1, completedValue: 10_025 }),
        group({ pricingType: 'HOURLY', completedCount: 2, completedValue: 9_000 }),
        group({ currency: 'USD', amountScale: null, completedCount: 3, completedValue: 1_000 }),
      ],
    });
    const out = await makeService(mocks).summary('user-provider-1');
    expect(out.byCurrency).toHaveLength(1);
    expect(out.byCurrency[0]).toMatchObject({
      currency: 'SAR',
      completedValue: 10_025,
      completedCount: 1,
    });
    expect(out.excluded).toEqual([
      { currency: 'SAR', reason: 'HOURLY_RATE', completedCount: 2, inFlightCount: 0 },
      { currency: 'USD', reason: 'LEGACY_UNVERIFIED', completedCount: 3, inFlightCount: 0 },
    ]);
    // Counts still include every completed booking.
    expect(out.completedBookingsCount).toBe(6);
  });

  it('returns no currency entry (and no USD fallback) for an empty earnings state', async () => {
    const out = await makeService(makeMocks()).summary('user-provider-1');
    expect(out.byCurrency).toEqual([]);
    expect(out.excluded).toEqual([]);
    expect(out.completedBookingsCount).toBe(0);
  });

  it('returns 404 when the provider profile is missing', async () => {
    const mocks = makeMocks({ profile: null });
    await expect(makeService(mocks).summary('user-provider-1')).rejects.toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
    });
  });

  it('queries the aggregate with a UTC start-of-month timestamp', async () => {
    const mocks = makeMocks();
    await makeService(mocks).summary('user-provider-1');
    const callArgs = (mocks.bookings.bookedValueGroups as jest.Mock).mock.calls[0];
    expect(callArgs[0].providerId).toBe('pp-1');
    const monthStart = callArgs[0].monthStart as Date;
    expect(monthStart.getUTCDate()).toBe(1);
    expect(monthStart.getUTCHours()).toBe(0);
    expect(monthStart.getUTCMinutes()).toBe(0);
  });
});

describe('ProviderEarningsService.transactions', () => {
  function makeRow(over: Record<string, unknown> = {}) {
    const date = new Date('2026-05-02T10:00:00Z');
    return {
      id: 'bk-1',
      requestId: 'req-1',
      bidId: 'bid-1',
      seekerUserId: 'user-seeker-1',
      providerId: 'pp-1',
      status: 'COMPLETED',
      scheduledAt: date,
      priceAmount: 4500,
      currency: 'SAR',
      amountScale: 2,
      createdAt: date,
      updatedAt: date,
      deletedAt: null,
      ...over,
      request: {
        id: 'req-1',
        seekerUserId: 'user-seeker-1',
        categoryId: 'cat-plumbing',
        customServiceText: null,
        description: 'Pipe leak',
        addressSnapshot: { city: 'Riyadh', country: 'SA', line1: 'private' },
        category: {
          id: 'cat-plumbing',
          slug: 'plumbing',
          labelEn: 'Plumbing',
          labelAr: 'سباكة',
        },
      },
      bid: {
        id: 'bid-1',
        amount: 4500,
        currency: 'SAR',
        amountScale: 2,
        pricingType: 'HOURLY',
        note: null,
      },
      provider: makeProfile(),
      seeker: { id: 'user-seeker-1', firstName: 'Ahmed' },
    };
  }

  it('forces status=COMPLETED on the wire — cancelled and in-flight rows are excluded by definition', async () => {
    const row = makeRow();
    const mocks = makeMocks({ listRows: [row] });
    await makeService(mocks).transactions('user-provider-1', {});
    expect(mocks.bookings.listForProvider).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'COMPLETED', providerId: 'pp-1' }),
    );
  });

  it('projects each row in its own currency and unit, with its pricing basis and no fee', async () => {
    const row = makeRow();
    const mocks = makeMocks({ listRows: [row] });
    const out = await makeService(mocks).transactions('user-provider-1', {});
    expect(out.items).toHaveLength(1);
    expect(out.items[0]).toMatchObject({
      id: 'bk-1',
      bookingId: 'bk-1',
      kind: 'BOOKING_COMPLETED',
      amount: 4500,
      pricingType: 'HOURLY',
      currency: 'SAR',
      amountScale: 2,
      city: 'Riyadh',
      service: { categorySlug: 'plumbing' },
    });
    expect(out.items[0]).not.toHaveProperty('platformFee');
    expect(out.items[0]).not.toHaveProperty('netAmount');
    // line1 of the address snapshot must NOT leak through.
    expect(JSON.stringify(out)).not.toContain('private');
  });

  it('emits nextCursor when the page overflows', async () => {
    const rows = ['a', 'b', 'c'].map((id) => makeRow({ id }));
    const mocks = makeMocks({ listRows: rows });
    const out = await makeService(mocks).transactions('user-provider-1', { limit: 2 });
    expect(out.items.map((i) => i.id)).toEqual(['a', 'b']);
    expect(out.nextCursor).toBe('b');
  });

  it('forwards the cursor on the wire so callers can paginate', async () => {
    const mocks = makeMocks({ listRows: [] });
    await makeService(mocks).transactions('user-provider-1', { cursor: 'opaque-1' });
    expect(mocks.bookings.listForProvider).toHaveBeenCalledWith(
      expect.objectContaining({ cursor: 'opaque-1' }),
    );
  });

  it('returns 404 when the provider profile is missing', async () => {
    const mocks = makeMocks({ profile: null });
    await expect(makeService(mocks).transactions('user-provider-1', {})).rejects.toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
    });
  });
});

describe('ProviderEarningsService.chart', () => {
  it('returns one bucket per day for range=7d, zero-filled when no data', async () => {
    const mocks = makeMocks();
    const out = await makeService(mocks).chart('user-provider-1', '7d');
    expect(out.range).toBe('7d');
    expect(out.buckets).toHaveLength(7);
    expect(out.buckets.every((b) => b.grossEarnings === 0 && b.completedBookings === 0)).toBe(true);
    // Buckets sort chronologically by ISO 'YYYY-MM-DD' string.
    const sorted = [...out.buckets].map((b) => b.date).sort();
    expect(out.buckets.map((b) => b.date)).toEqual(sorted);
  });

  it('returns 30 buckets for the default range', async () => {
    const mocks = makeMocks();
    const out = await makeService(mocks).chart('user-provider-1', '30d');
    expect(out.buckets).toHaveLength(30);
  });

  it('returns 90 buckets for range=90d', async () => {
    const mocks = makeMocks();
    const out = await makeService(mocks).chart('user-provider-1', '90d');
    expect(out.buckets).toHaveLength(90);
  });

  it('zero-fills empty days while honouring the days that have data', async () => {
    // Pick a day in the recent window.
    const today = new Date();
    const todayUtc = new Date(
      Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()),
    );
    const mocks = makeMocks({
      chartRows: [{ day: todayUtc, gross: 5000, completedCount: 2 }],
    });
    const out = await makeService(mocks).chart('user-provider-1', '7d');
    expect(out.buckets).toHaveLength(7);
    const todayIso = todayUtc.toISOString().slice(0, 10);
    const todayBucket = out.buckets.find((b) => b.date === todayIso);
    expect(todayBucket).toBeDefined();
    expect(todayBucket).toEqual({ date: todayIso, grossEarnings: 5000, completedBookings: 2 });
    expect(out).toMatchObject({ currency: 'SAR', amountScale: 2 });
    // Other days zero-filled.
    const others = out.buckets.filter((b) => b.date !== todayIso);
    expect(others.every((b) => b.grossEarnings === 0 && b.completedBookings === 0)).toBe(true);
  });

  it('queries the repository with a [windowStart, windowEnd) day-aligned range', async () => {
    const mocks = makeMocks();
    await makeService(mocks).chart('user-provider-1', '30d');
    const args = (mocks.bookings.aggregateEarningsByDayForProvider as jest.Mock).mock.calls[0];
    const start = args[1] as Date;
    const end = args[2] as Date;
    // Day-aligned UTC midnight on both ends.
    expect(start.getUTCHours()).toBe(0);
    expect(start.getUTCMinutes()).toBe(0);
    expect(end.getUTCHours()).toBe(0);
    expect(end.getUTCMinutes()).toBe(0);
    // 30-day window: end - start = 30 * 86_400_000 ms.
    expect(end.getTime() - start.getTime()).toBe(30 * 24 * 60 * 60 * 1000);
    // K02 — one currency and unit per chart (default: the launch currency).
    expect(args[3]).toEqual({ currency: 'SAR', amountScale: 2 });
  });

  it('refuses a currency that is not approved instead of charting it', async () => {
    const mocks = makeMocks();
    await expect(makeService(mocks).chart('user-provider-1', '7d', 'USD')).rejects.toMatchObject({
      status: 400,
      details: { reason: 'CURRENCY_NOT_APPROVED' },
    });
    expect(mocks.bookings.aggregateEarningsByDayForProvider).not.toHaveBeenCalled();
  });

  it('returns 404 when the provider profile is missing', async () => {
    const mocks = makeMocks({ profile: null });
    await expect(makeService(mocks).chart('user-provider-1', '30d')).rejects.toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
    });
  });
});
