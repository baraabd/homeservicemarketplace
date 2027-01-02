import { ProviderCapability } from '@homeservicemarketplace/contracts';
import * as market from '../provider/available-requests/marketplace-access';
import type {
  Bid,
  BidStatus,
  ProviderProfile,
  ServiceRequest,
  ServiceRequestStatus,
} from '@homeservicemarketplace/database';

import type {
  BidRepository,
  BidWithProvider,
} from '../../infrastructure/persistence/bids/bid.repository';
import type { BookingEventRepository } from '../../infrastructure/persistence/bookings/booking-event.repository';
import type { NotificationsService } from '../notifications/notifications.service';
import type { BookingRepository } from '../../infrastructure/persistence/bookings/booking.repository';
import type {
  ServiceRequestRepository,
  ServiceRequestWithCategory,
} from '../../infrastructure/persistence/requests/service-request.repository';
import type { ServiceRequestEventRepository } from '../../infrastructure/persistence/requests/service-request-event.repository';
import type { TransactionRunner } from '../../infrastructure/prisma/transaction.runner';
import type { ProviderCapabilityService } from '../provider/capability/provider-capability.service';
import type { RealtimeEventsPublisher } from '../realtime/realtime-events.publisher';
import { AppError } from '../../shared/errors/app-error';
import { BidsService } from './bids.service';

const transaction = { outboxEvent: { createMany: jest.fn() } };

function makeTx(): TransactionRunner {
  return {
    run: <T>(fn: (tx: typeof transaction) => Promise<T>) => fn(transaction),
  } as unknown as TransactionRunner;
}

function makeProvider(overrides: Partial<ProviderProfile> = {}): ProviderProfile {
  return {
    serviceAreaCityId: null,
    id: 'pp-1',
    publicCode: 'P268K4M2P',
    userId: null,
    displayName: 'Omar Al-Khalid',
    initials: 'OK',
    avatarUrl: null,
    ratingAvg: 4.9,
    reviewCount: 312,
    completedJobs: 540,
    verified: true,
    topPro: true,
    bio: null,
    headline: null,
    phoneNumber: null,
    serviceAreaCity: null,
    serviceAreaCityKey: null,
    serviceAreaRevision: 0,
    annualEnrolled: false,
    directoryHandle: 'de092fa9-1408-4701-9ae3-411bd2baf974',
    // Sprint 7 — lifecycle axes; null until the backfill runs.
    onboardingState: null,
    verificationState: null,
    standingState: null,
    subscriptionTier: null,
    lifecycleSource: null,
    lifecycleSyncedAt: null,
    // Sprint 8 — onboarding journey fields; null until the wizard runs.
    providerType: null,
    legalBusinessName: null,
    phoneVerifiedAt: null,
    profileImageUrl: null,
    yearsOfExperience: null,
    professionSince: null,
    transportMode: null,
    // Sprint 9B.18 — the full set alongside the primary. Empty here: this
    // fixture predates the concept and asserts nothing about transport.
    // Sprint 9B.19 — the normalised country code beside the display name.
    serviceAreaCountryCode: null,
    transportModes: [],
    primaryServiceCategoryId: null,
    workshopAddressLine: null,
    workshopLat: null,
    workshopLng: null,
    additionalInformation: null,
    acceptedConsentVersion: null,
    consentAcceptedAt: null,
    serviceAreaCountry: null,
    serviceAreaLat: null,
    serviceAreaLng: null,
    serviceAreaRadiusKm: null,
    availability: 'OFFLINE',
    status: 'ACTIVE',
    reviewNotes: null,
    // Phase 4 onboarding lifecycle columns. An ACTIVE fixture is a provider
    // that already went through submit → approve, so it carries both stamps.
    submittedForReviewAt: new Date('2026-04-28T00:00:00.000Z'),
    reviewedAt: new Date('2026-04-28T00:00:00.000Z'),
    reviewedByUserId: null,
    rejectionReason: null,
    createdAt: new Date('2026-04-28T00:00:00.000Z'),
    updatedAt: new Date('2026-04-28T00:00:00.000Z'),
    deletedAt: null,
    ...overrides,
  };
}

function makeBid(overrides: Partial<Bid> = {}, provider = makeProvider()): BidWithProvider {
  return {
    id: 'bid-1',
    publicCode: 'B268K4M2P',
    isPriorityRanked: false,
    requestId: 'req-1',
    providerId: provider.id,
    amount: 35,
    currency: 'USD',
    amountScale: null,
    pricingType: 'HOURLY',
    note: null,
    status: 'PENDING' as BidStatus,
    responseTimeMinutes: 5,
    badge: 'BEST_MATCH',
    submittedAt: new Date('2026-04-28T01:00:00.000Z'),
    createdAt: new Date('2026-04-28T01:00:00.000Z'),
    updatedAt: new Date('2026-04-28T01:00:00.000Z'),
    deletedAt: null,
    ...overrides,
    provider,
  };
}

function makeRequest(overrides: Partial<ServiceRequest> = {}): ServiceRequestWithCategory {
  return {
    currency: null,
    countryCode: null,
    id: 'req-1',
    publicCode: 'R268K4M2P',
    seekerUserId: 'user-1',
    categoryId: null,
    targetProviderId: null,
    customServiceText: null,
    description: null,
    idempotencyKey: null,
    mediaUrls: [],
    status: 'OPEN_FOR_BIDS' as ServiceRequestStatus,
    scheduleType: 'ASAP',
    scheduledAt: null,
    addressId: null,
    addressSnapshot: { label: null, line1: 'a', city: 'b', country: 'cc', lat: null, lng: null },
    locationCityKey: null,
    verifiedNeighborhoodId: null,
    locationLat: null,
    locationLng: null,
    createdAt: new Date('2026-04-28T00:00:00.000Z'),
    updatedAt: new Date('2026-04-28T00:00:00.000Z'),
    deletedAt: null,
    ...overrides,
    category: null,
  };
}

interface Mocks {
  bids: {
    listForRequest: jest.Mock;
    findOwnedRequestStatus: jest.Mock;
    findSeekerBid: jest.Mock;
    findOwned: jest.Mock;
    setStatusIf: jest.Mock;
    rejectSiblings: jest.Mock;
  };
  requests: { findOwned: jest.Mock; setStatusOwned: jest.Mock; lockForLifecycle: jest.Mock };
  bookings: { create: jest.Mock; findByBidId: jest.Mock };
  events: { create: jest.Mock };
  bookingEvents: { create: jest.Mock };
  notifications: { createForUser: jest.Mock };
  realtime: { publishFor: jest.Mock; publish: jest.Mock; publishToRoom: jest.Mock };
  capabilities: { canInTransaction: jest.Mock; canFromProjection: jest.Mock };
}

// Deep-partial overrides so a test can replace a single repo method
// (e.g. `requests.findOwned`) without restating every other method —
// the factory backfills the rest with the documented defaults below.
type MocksOverride = {
  [K in keyof Mocks]?: Partial<Mocks[K]>;
};

function makeMocks(over: MocksOverride = {}): Mocks {
  return {
    bids: {
      findOwnedRequestStatus: jest.fn().mockResolvedValue({ status: 'OPEN_FOR_BIDS' }),
      findSeekerBid: jest.fn().mockResolvedValue(null),
      listForRequest: jest.fn().mockResolvedValue([]),
      findOwned: jest.fn().mockResolvedValue(null),
      setStatusIf: jest.fn().mockResolvedValue({ count: 1 }),
      rejectSiblings: jest.fn().mockResolvedValue({ count: 0 }),
      ...(over.bids ?? {}),
    },
    requests: {
      findOwned: jest.fn().mockResolvedValue(makeRequest()),
      setStatusOwned: jest.fn().mockResolvedValue({ count: 1 }),
      lockForLifecycle: jest.fn().mockResolvedValue(true),
      ...(over.requests ?? {}),
    },
    bookings: {
      create: jest.fn().mockResolvedValue({
        id: 'bk-1',
        requestId: 'req-1',
        bidId: 'bid-1',
        seekerUserId: 'user-1',
        providerId: 'pp-1',
        status: 'SCHEDULED',
        scheduledAt: null,
        priceAmount: 35,
        currency: 'USD',
        amountScale: null,
        createdAt: new Date('2026-04-28T02:00:00.000Z'),
        updatedAt: new Date('2026-04-28T02:00:00.000Z'),
        deletedAt: null,
      }),
      findByBidId: jest.fn().mockResolvedValue(null),
      ...(over.bookings ?? {}),
    },
    events: {
      create: jest.fn().mockResolvedValue({ id: 'evt-1' }),
      ...(over.events ?? {}),
    },
    bookingEvents: {
      create: jest.fn().mockResolvedValue({ id: 'bevt-1' }),
      ...(over.bookingEvents ?? {}),
    },
    notifications: {
      createForUser: jest.fn().mockResolvedValue({ id: 'notif-1' }),
      ...(over.notifications ?? {}),
    },
    realtime: {
      publishFor: jest.fn(),
      publish: jest.fn(),
      publishToRoom: jest.fn(),
      ...(over.realtime ?? {}),
    },
    capabilities: {
      canInTransaction: jest.fn().mockResolvedValue(true),
      canFromProjection: jest.fn().mockReturnValue(true),
      ...(over.capabilities ?? {}),
    },
  };
}

function makeService(m: Mocks) {
  return new BidsService(
    m.bids as unknown as BidRepository,
    m.requests as unknown as ServiceRequestRepository,
    m.bookings as unknown as BookingRepository,
    m.events as unknown as ServiceRequestEventRepository,
    m.bookingEvents as unknown as BookingEventRepository,
    m.notifications as unknown as NotificationsService,
    makeTx(),
    m.realtime as unknown as RealtimeEventsPublisher,
    m.capabilities as unknown as ProviderCapabilityService,
  );
}

describe('BidsService', () => {
  beforeEach(() => {
    jest.spyOn(market, 'messagingPlanHolders').mockResolvedValue(new Set());
  });
  afterEach(() => jest.restoreAllMocks());
  // ─── ownership ────────────────────────────────────────────────────────
  describe('ownership', () => {
    it('list rejects with NOT_FOUND when the request is not owned', async () => {
      const m = makeMocks({ bids: { findOwnedRequestStatus: jest.fn().mockResolvedValue(null) } });
      await expect(
        makeService(m).listForRequest('user-attacker', 'req-victim'),
      ).rejects.toMatchObject({ code: 'NOT_FOUND', status: 404 });
      expect(m.bids.findOwnedRequestStatus).toHaveBeenCalledWith('req-victim', 'user-attacker');
      expect(m.bids.listForRequest).not.toHaveBeenCalled();
    });

    it('detail rejects with NOT_FOUND when the request is not owned', async () => {
      const m = makeMocks({ bids: { findOwnedRequestStatus: jest.fn().mockResolvedValue(null) } });
      await expect(
        makeService(m).detail('user-attacker', 'req-victim', 'bid-1'),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
      expect(m.bids.findSeekerBid).not.toHaveBeenCalled();
    });

    it('detail rejects with NOT_FOUND when the bid is missing on an owned request', async () => {
      const m = makeMocks({
        bids: { findSeekerBid: jest.fn().mockResolvedValue(null), listForRequest: jest.fn() },
      });
      await expect(makeService(m).detail('user-1', 'req-1', 'bid-bogus')).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
    });
  });

  // ─── list ─────────────────────────────────────────────────────────────
  describe('list', () => {
    it('allows a customer to contact free and paid bidders without exposing plan details', async () => {
      const paid = makeProvider({ id: 'paid', userId: 'owner-paid' });
      const free = makeProvider({ id: 'free', userId: 'owner-free' });
      const suspended = makeProvider({ id: 'suspended', userId: 'owner-suspended' });
      const m = makeMocks({
        bids: {
          listForRequest: jest
            .fn()
            .mockResolvedValue([
              makeBid({ id: 'a' }, free),
              makeBid({ id: 'b' }, paid),
              makeBid({ id: 'c' }, suspended),
              makeBid({ id: 'd' }),
            ]),
        },
      });
      m.capabilities.canFromProjection.mockImplementation(
        (profile: ProviderProfile) => profile.id !== suspended.id,
      );
      const out = await makeService(m).listForRequest('user-1', 'req-1');
      expect(out.items.map((row) => row.canMessage)).toEqual([true, true, false, false]);
      expect(out.items.map((row) => row.canViewProvider)).toEqual([true, true, false, false]);
      expect(m.capabilities.canFromProjection).toHaveBeenCalledTimes(3);
      expect(m.capabilities.canFromProjection).toHaveBeenCalledWith(
        suspended,
        ProviderCapability.SubmitBid,
      );
      expect(market.messagingPlanHolders).not.toHaveBeenCalled();
    });

    it.each([
      ['SCHEDULED', true],
      ['IN_PROGRESS', true],
      ['COMPLETED', false],
      ['CANCELLED', false],
    ] as const)(
      'keeps accepted bid history independent of contact for %s',
      async (status, canMessage) => {
        const m = makeMocks();
        m.bids.findOwnedRequestStatus.mockResolvedValue({ status: 'BID_ACCEPTED' });
        m.bids.findSeekerBid.mockResolvedValue({
          ...makeBid({ status: 'ACCEPTED' }, makeProvider({ userId: 'owner' })),
          booking: { status, deletedAt: null },
        });
        await expect(makeService(m).detail('user-1', 'req-1', 'bid-1')).resolves.toMatchObject({
          canViewProvider: true,
          canMessage,
        });
      },
    );

    it('uses the booking capability on accepted bids and skips billing when it is denied', async () => {
      const owner = makeProvider({ userId: 'owner' });
      const m = makeMocks();
      m.bids.findOwnedRequestStatus.mockResolvedValue({ status: 'BID_ACCEPTED' });
      m.bids.findSeekerBid.mockResolvedValue(makeBid({ status: 'ACCEPTED' }, owner));
      m.capabilities.canFromProjection.mockReturnValue(false);
      const out = await makeService(m).detail('user-1', 'req-1', 'bid-1');
      expect(out.canMessage).toBe(false);
      expect(m.capabilities.canFromProjection).toHaveBeenCalledWith(
        owner,
        ProviderCapability.ManageBookings,
      );
      expect(market.messagingPlanHolders).not.toHaveBeenCalled();
    });

    it('returns the items envelope mapped to BidSummary (drops persistence fields)', async () => {
      const m = makeMocks({
        bids: {
          listForRequest: jest.fn().mockResolvedValue([makeBid()]),
          findOwned: jest.fn(),
        },
      });
      const out = await makeService(m).listForRequest('user-1', 'req-1');
      expect(out.items).toHaveLength(1);
      expect(out.nextCursor).toBeNull();
      const dto = out.items[0];
      // Persistence-only fields must not leak.
      expect(dto).not.toHaveProperty('providerId');
      expect(dto).not.toHaveProperty('deletedAt');
      // Provider summary is the lightweight shape (no userId).
      expect(dto.provider).not.toHaveProperty('userId');
      // ISO timestamp on the wire.
      expect(typeof dto.submittedAt).toBe('string');
      expect(() => new Date(dto.submittedAt).toISOString()).not.toThrow();
    });

    it('empty list returns 200-shape with empty items array', async () => {
      const m = makeMocks();
      const out = await makeService(m).listForRequest('user-1', 'req-1');
      expect(out).toEqual({ items: [], nextCursor: null });
    });

    it('forwards the requested sort to the repository', async () => {
      const m = makeMocks({
        bids: {
          listForRequest: jest.fn().mockResolvedValue([]),
          findOwned: jest.fn(),
        },
      });
      await makeService(m).listForRequest('user-1', 'req-1', { sort: 'price' });
      expect(m.bids.listForRequest).toHaveBeenCalledWith(
        expect.objectContaining({ requestId: 'req-1', sort: 'price' }),
      );
    });

    it('default sort is "recommended" when no query is supplied', async () => {
      const m = makeMocks({
        bids: {
          listForRequest: jest.fn().mockResolvedValue([]),
          findOwned: jest.fn(),
        },
      });
      await makeService(m).listForRequest('user-1', 'req-1');
      expect(m.bids.listForRequest).toHaveBeenCalledWith(
        expect.objectContaining({ sort: 'recommended' }),
      );
    });
  });

  it('omits stale foreign offers on Syrian requests without changing past agreements', async () => {
    const pending = makeBid({ currency: 'USD' });
    const current = makeBid({ id: 'current', currency: 'SYP', amountScale: 2 });
    const booked = makeBid({ id: 'booked', currency: 'USD', status: 'ACCEPTED' });
    const m = makeMocks({
      bids: {
        findOwnedRequestStatus: jest
          .fn()
          .mockResolvedValue(makeRequest({ countryCode: 'SY', currency: 'SYP' })),
        listForRequest: jest.fn().mockResolvedValue([pending, current, booked]),
        findSeekerBid: jest.fn().mockResolvedValue(pending),
      },
    });
    const service = makeService(m);
    const { items } = await service.listForRequest('user-1', 'req-1');
    expect(items.map(({ id, currency }) => [id, currency])).toEqual([
      ['current', 'SYP'],
      ['booked', 'USD'],
    ]);
    await expect(service.detail('user-1', 'req-1', pending.id)).rejects.toMatchObject({
      status: 404,
    });
  });

  it('does not publish external contact information in legacy quotes', async () => {
    const row = makeBid(
      { note: 'WhatsApp +46 70 123 45 67' },
      makeProvider({
        displayName: 'wa.me/46701234567',
        userId: 'user-1',
      }),
    );
    const m = makeMocks({ bids: { findSeekerBid: jest.fn().mockResolvedValue(row) } });
    const bid = await makeService(m).detail('user-1', 'req-1', row.id);
    expect(bid.note).toBeNull();
    expect(bid.provider.verified).toBe(false);
    expect(bid.provider.displayName).not.toContain('wa.me');
    expect(bid.canMessage).toBe(false);
  });

  // ─── provider summary mapping ─────────────────────────────────────────
  it('rounds the same half-tenth average as the bidder profile', async () => {
    const row = makeBid({}, makeProvider({ ratingAvg: 91 / 20, reviewCount: 20 }));
    const mocks = makeMocks({ bids: { findSeekerBid: jest.fn().mockResolvedValue(row) } });
    const bid = await makeService(mocks).detail('user-1', 'req-1', row.id);
    expect(bid.provider.ratingAvg).toBe(4.6);
  });

  it('provider summary maps every public field and excludes private ones', async () => {
    const provider = makeProvider({
      userId: 'leaky-user-id', // must NOT show up on the wire
      avatarUrl: 'https://cdn/x.png',
      verificationState: 'VERIFIED',
    });
    const m = makeMocks({
      bids: {
        listForRequest: jest.fn().mockResolvedValue([makeBid({}, provider)]),
        findOwned: jest.fn(),
      },
    });
    const out = await makeService(m).listForRequest('user-1', 'req-1');
    expect(out.items[0].provider).toEqual({
      publicCode: 'P268K4M2P',
      id: 'pp-1',
      displayName: 'Omar Al-Khalid',
      initials: 'OK',
      avatarUrl: null,
      ratingAvg: 4.9,
      reviewCount: 312,
      completedJobs: 540,
      verified: true,
      // R17-E (E-8) — the fixture row says true (as seeded demo data does);
      // nothing authoritative writes it, so the wire never claims it.
      topPro: false,
    });
  });

  it('R17-E (E-8): a stored badge with no authoritative writer is never projected', async () => {
    const m = makeMocks({
      bids: {
        listForRequest: jest.fn().mockResolvedValue([makeBid({ badge: 'BEST_MATCH' })]),
        findOwned: jest.fn(),
      },
    });
    const out = await makeService(m).listForRequest('user-1', 'req-1');
    expect(out.items[0].badge).toBeNull();
  });

  // ─── accept-bid (slice 2.2) ───────────────────────────────────────────
  describe('accept', () => {
    function ownedRequest(over: Partial<ServiceRequest> = {}) {
      return jest.fn().mockResolvedValue(makeRequest(over));
    }
    // R17-E — a bidder with an account. A profile without one cannot hold a
    // capability, so its bids can no longer become bookings (see below).
    const bidder = makeProvider({ id: 'pp-1', userId: 'user-prov-1' });
    function pendingBid(over: Partial<Bid> = {}) {
      // findOwned is called twice: once before the flip, once after.
      // The post-flip read returns the bid with status ACCEPTED.
      const pre = makeBid({ status: 'PENDING' as BidStatus, ...over }, bidder);
      const post = makeBid({ status: 'ACCEPTED' as BidStatus, ...over }, bidder);
      return jest.fn().mockResolvedValueOnce(pre).mockResolvedValueOnce(post);
    }

    it.each([
      ['SA', 'SAR', 'SAR', 2],
      ['SY', null, 'SYP', 2],
      ['SY', 'SYP', 'SYP', null],
      ['SY', 'SYP', 'SEK', 2],
      ['SE', 'SYP', 'SYP', 2],
    ] as const)(
      'prevents a hosted booking for request %s/%s and offer %s scale %s',
      async (countryCode, requestCurrency, currency, amountScale) => {
        const runtime = jest.replaceProperty(process, 'env', {
          ...process.env,
          NODE_ENV: 'production',
          APP_ENV: 'prod',
        });
        try {
          const m = makeMocks({
            requests: { findOwned: ownedRequest({ countryCode, currency: requestCurrency }) },
            bids: { findOwned: pendingBid({ currency, amountScale }) },
          });
          await expect(makeService(m).accept('user-1', 'req-1', 'bid-1')).rejects.toMatchObject({
            status: 409,
            details: { reason: 'REQUEST_CURRENCY_MISMATCH' },
          });
          expect(m.bids.setStatusIf).not.toHaveBeenCalled();
          expect(m.bookings.create).not.toHaveBeenCalled();
        } finally {
          runtime.restore();
        }
      },
    );

    it('blocks a stale foreign bid on a Syrian request inside the acceptance lock', async () => {
      const m = makeMocks({
        requests: { findOwned: ownedRequest({ countryCode: 'SY', currency: 'SYP' }) },
        bids: { findOwned: pendingBid({ currency: 'USD' }) },
      });
      await expect(makeService(m).accept('user-1', 'req-1', 'bid-1')).rejects.toMatchObject({
        status: 409,
        code: 'CONFLICT',
      });
      expect(m.bids.setStatusIf).not.toHaveBeenCalled();
      expect(m.bookings.create).not.toHaveBeenCalled();
    });

    it('happy path: flips bid → ACCEPTED, rejects siblings, flips request, creates booking + event', async () => {
      const m = makeMocks({
        requests: {
          findOwned: ownedRequest(),
          setStatusOwned: jest.fn().mockResolvedValue({ count: 1 }),
        },
        bids: {
          listForRequest: jest.fn(),
          findOwned: pendingBid(),
          setStatusIf: jest.fn().mockResolvedValue({ count: 1 }),
          rejectSiblings: jest.fn().mockResolvedValue({ count: 2 }),
        },
      });
      const out = await makeService(m).accept('user-1', 'req-1', 'bid-1');
      expect(transaction.outboxEvent.createMany).toHaveBeenCalledTimes(1);
      expect(transaction.outboxEvent.createMany.mock.calls[0][0].data.payload).toEqual({
        event: 'bidAccepted',
        bookingId: 'bk-1',
      });
      // R07 — the lifecycle lock is taken before the request is read and
      // before siblings are rejected: a bid submitted concurrently must either
      // be visible to that rejection or wait for it.
      expect(m.requests.lockForLifecycle).toHaveBeenCalledWith('req-1', transaction);
      const lock = m.requests.lockForLifecycle.mock.invocationCallOrder[0];
      expect(lock).toBeLessThan(m.requests.findOwned.mock.invocationCallOrder[0]);
      expect(lock).toBeLessThan(m.bids.rejectSiblings.mock.invocationCallOrder[0]);
      // Bid flip ordering pinned: setStatusIf called with the
      // PENDING → ACCEPTED transition.
      expect(m.bids.setStatusIf).toHaveBeenCalledWith('bid-1', 'PENDING', 'ACCEPTED', transaction);
      // Sibling rejection skipped the just-accepted bid.
      expect(m.bids.rejectSiblings).toHaveBeenCalledWith('req-1', 'bid-1', transaction);
      // Request flip: OPEN_FOR_BIDS → BID_ACCEPTED only.
      expect(m.requests.setStatusOwned).toHaveBeenCalledWith(
        'req-1',
        'user-1',
        ['OPEN_FOR_BIDS'],
        'BID_ACCEPTED',
        transaction,
      );
      // Booking row carries the snapshotted price + currency from the bid.
      const passed = m.bookings.create.mock.calls[0]?.[0];
      expect(passed).toMatchObject({
        requestId: 'req-1',
        bidId: 'bid-1',
        seekerUserId: 'user-1',
        providerId: 'pp-1',
        priceAmount: 35,
        currency: 'USD',
      });
      // Event records the transition with the linking ids.
      expect(m.events.create).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'REQUEST_UPDATED',
          actorUserId: 'user-1',
          metadata: { acceptedBidId: 'bid-1', bookingId: 'bk-1' },
        }),
        transaction,
      );
      // Booking-side timeline event (slice 2.3) is written inside the
      // same tx so the booking timeline can never disagree with the
      // booking row.
      expect(m.bookingEvents.create).toHaveBeenCalledWith(
        expect.objectContaining({
          bookingId: 'bk-1',
          actorUserId: 'user-1',
          type: 'BOOKING_CREATED',
          metadata: { requestId: 'req-1', bidId: 'bid-1', providerId: 'pp-1' },
        }),
        transaction,
      );
      // R17-E — the bidder's current authority was decided inside the
      // transaction, after the lifecycle lock and before the first write.
      expect(m.capabilities.canInTransaction).toHaveBeenCalledWith(
        'user-prov-1',
        'SUBMIT_BID',
        transaction,
      );
      const decided = m.capabilities.canInTransaction.mock.invocationCallOrder[0];
      expect(decided).toBeGreaterThan(lock);
      expect(decided).toBeLessThan(m.bids.setStatusIf.mock.invocationCallOrder[0]);
      // Sprint 7.6 anti-echo: the seeker is the actor, so seeker self-
      // notifications are NOT written; only the provider is notified.
      expect(m.notifications.createForUser).toHaveBeenCalledTimes(2);
      expect(
        m.notifications.createForUser.mock.calls.every(
          ([input]: [{ userId: string }]) => input.userId === 'user-prov-1',
        ),
      ).toBe(true);
      // Response shape.
      expect(out.bid.status).toBe('ACCEPTED');
      expect(out.booking.id).toBe('bk-1');
      expect(out.requestStatus).toBe('BID_ACCEPTED');
    });

    it('fans out two provider-side notifications when the provider has a linked userId (slice 5.5; Sprint 7.6: no seeker self-notifications)', async () => {
      const linkedProvider = makeProvider({ id: 'pp-1', userId: 'user-prov-2' });
      const pre = makeBid({ status: 'PENDING' as BidStatus }, linkedProvider);
      const post = makeBid({ status: 'ACCEPTED' as BidStatus }, linkedProvider);
      const m = makeMocks({
        bids: {
          findOwned: jest
            .fn()
            .mockResolvedValueOnce(pre)
            .mockResolvedValueOnce(post)
            .mockResolvedValue(post),
          setStatusIf: jest.fn().mockResolvedValue({ count: 1 }),
          rejectSiblings: jest.fn().mockResolvedValue({ count: 0 }),
        },
      });
      await makeService(m).accept('user-1', 'req-1', 'bid-1');
      // Sprint 7.6 removed seeker self-notifications. Only the provider
      // (non-actor recipient) gets BID_ACCEPTED + BOOKING_CREATED.
      expect(m.notifications.createForUser).toHaveBeenCalledTimes(2);
      expect(m.notifications.createForUser).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          userId: 'user-prov-2',
          type: 'BID_ACCEPTED',
          deepLink: '/provider/bids/bid-1',
          // Sprint 7.6 — actor metadata threaded so the realtime
          // envelope on the notification.created publish carries
          // actorUserId = seekerUserId.
          actorUserId: 'user-1',
        }),
        transaction,
      );
      expect(m.notifications.createForUser).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          userId: 'user-prov-2',
          type: 'BOOKING_CREATED',
          deepLink: '/provider/bookings/bk-1',
          actorUserId: 'user-1',
        }),
        transaction,
      );
      // CRITICAL anti-echo: no notification row was written to the
      // seeker. The seeker already saw the in-screen success overlay
      // for an action they just took.
      const seekerCalls = m.notifications.createForUser.mock.calls.filter(
        ([input]: [{ userId: string }]) => input.userId === 'user-1',
      );
      expect(seekerCalls).toHaveLength(0);
    });

    it('rejects with NOT_FOUND when the request is not owned (cross-user attempt)', async () => {
      const m = makeMocks({
        requests: {
          findOwned: jest.fn().mockResolvedValue(null),
          setStatusOwned: jest.fn(),
        },
      });
      await expect(
        makeService(m).accept('user-attacker', 'req-victim', 'bid-1'),
      ).rejects.toMatchObject({ code: 'NOT_FOUND', status: 404 });
      expect(m.bids.setStatusIf).not.toHaveBeenCalled();
      expect(m.bookings.create).not.toHaveBeenCalled();
    });

    it('rejects with CONFLICT when the request is CANCELLED', async () => {
      const m = makeMocks({
        requests: {
          findOwned: ownedRequest({ status: 'CANCELLED' as ServiceRequestStatus }),
          setStatusOwned: jest.fn(),
        },
      });
      await expect(makeService(m).accept('user-1', 'req-1', 'bid-1')).rejects.toMatchObject({
        code: 'CONFLICT',
        status: 409,
      });
      expect(m.bookings.create).not.toHaveBeenCalled();
    });

    it('rejects with CONFLICT when the request is already BID_ACCEPTED (second-bid attempt)', async () => {
      const m = makeMocks({
        requests: {
          findOwned: ownedRequest({ status: 'BID_ACCEPTED' as ServiceRequestStatus }),
          setStatusOwned: jest.fn(),
        },
      });
      await expect(makeService(m).accept('user-1', 'req-1', 'bid-2')).rejects.toMatchObject({
        code: 'CONFLICT',
      });
      expect(m.bids.setStatusIf).not.toHaveBeenCalled();
    });

    it('rejects with NOT_FOUND when the bid is not on this request (foreign bidId)', async () => {
      const m = makeMocks({
        requests: { findOwned: ownedRequest(), setStatusOwned: jest.fn() },
        bids: {
          listForRequest: jest.fn(),
          findOwned: jest.fn().mockResolvedValue(null),
          setStatusIf: jest.fn(),
          rejectSiblings: jest.fn(),
        },
      });
      await expect(makeService(m).accept('user-1', 'req-1', 'bid-foreign')).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
    });

    it('rejects with CONFLICT when the bid is already ACCEPTED (double-accept same bid)', async () => {
      const m = makeMocks({
        requests: { findOwned: ownedRequest(), setStatusOwned: jest.fn() },
        bids: {
          listForRequest: jest.fn(),
          findOwned: jest.fn().mockResolvedValue(makeBid({ status: 'ACCEPTED' as BidStatus })),
          setStatusIf: jest.fn(),
          rejectSiblings: jest.fn(),
        },
      });
      await expect(makeService(m).accept('user-1', 'req-1', 'bid-1')).rejects.toMatchObject({
        code: 'CONFLICT',
      });
      expect(m.bids.setStatusIf).not.toHaveBeenCalled();
    });

    it('rejects with CONFLICT when the bid is REJECTED / WITHDRAWN', async () => {
      for (const status of ['REJECTED', 'WITHDRAWN'] as const) {
        const m = makeMocks({
          requests: { findOwned: ownedRequest(), setStatusOwned: jest.fn() },
          bids: {
            listForRequest: jest.fn(),
            findOwned: jest.fn().mockResolvedValue(makeBid({ status: status as BidStatus })),
            setStatusIf: jest.fn(),
            rejectSiblings: jest.fn(),
          },
        });
        await expect(makeService(m).accept('user-1', 'req-1', 'bid-1')).rejects.toMatchObject({
          code: 'CONFLICT',
        });
      }
    });

    it('rejects with CONFLICT on a bid race (setStatusIf returns count: 0)', async () => {
      // Pre-flip read sees PENDING, but a concurrent writer flipped
      // the row before our update fired.
      const m = makeMocks({
        requests: { findOwned: ownedRequest(), setStatusOwned: jest.fn() },
        bids: {
          listForRequest: jest.fn(),
          findOwned: jest
            .fn()
            .mockResolvedValue(makeBid({ status: 'PENDING' as BidStatus }, bidder)),
          setStatusIf: jest.fn().mockResolvedValue({ count: 0 }),
          rejectSiblings: jest.fn(),
        },
      });
      await expect(makeService(m).accept('user-1', 'req-1', 'bid-1')).rejects.toMatchObject({
        code: 'CONFLICT',
      });
      expect(m.bookings.create).not.toHaveBeenCalled();
    });

    it('rejects with CONFLICT on a request race (setStatusOwned returns count: 0)', async () => {
      const m = makeMocks({
        requests: {
          findOwned: ownedRequest(),
          setStatusOwned: jest.fn().mockResolvedValue({ count: 0 }),
        },
        bids: {
          listForRequest: jest.fn(),
          findOwned: pendingBid(),
          setStatusIf: jest.fn().mockResolvedValue({ count: 1 }),
          rejectSiblings: jest.fn().mockResolvedValue({ count: 0 }),
        },
      });
      await expect(makeService(m).accept('user-1', 'req-1', 'bid-1')).rejects.toMatchObject({
        code: 'CONFLICT',
      });
      // Booking must NOT be created when the request flip fails.
      expect(m.bookings.create).not.toHaveBeenCalled();
    });

    // ─── Sprint 7.5 — realtime fan-out + Sprint 7.6 — actor envelope ───

    it('SUCCESS: publishes bid.accepted + booking.created to the seeker first, with actor metadata', async () => {
      // The seeker receives both events for cross-tab cache invalidation
      // (the side-effects bridge silences UX); the provider's follow.
      const m = makeMocks({
        requests: {
          findOwned: ownedRequest(),
          setStatusOwned: jest.fn().mockResolvedValue({ count: 1 }),
        },
        bids: {
          listForRequest: jest.fn(),
          findOwned: pendingBid(),
          setStatusIf: jest.fn().mockResolvedValue({ count: 1 }),
          rejectSiblings: jest.fn().mockResolvedValue({ count: 0 }),
        },
      });
      await makeService(m).accept('user-1', 'req-1', 'bid-1');
      expect(m.realtime.publishFor).toHaveBeenCalledTimes(4);
      // Sprint 7.6 — every publish carries `{ actorUserId }` as the
      // 4th arg so the envelope's `actorUserId` is populated by the
      // publisher.
      expect(m.realtime.publishFor).toHaveBeenNthCalledWith(
        1,
        'user-1',
        'bid.accepted',
        expect.objectContaining({
          requestId: 'req-1',
          bid: expect.objectContaining({ id: 'bid-1', status: 'ACCEPTED' }),
          actorUserId: 'user-1',
          actorRole: 'SEEKER',
        }),
        { actorUserId: 'user-1' },
      );
      expect(m.realtime.publishFor).toHaveBeenNthCalledWith(
        2,
        'user-1',
        'booking.created',
        expect.objectContaining({
          requestId: 'req-1',
          booking: expect.objectContaining({ id: 'bk-1' }),
          actorUserId: 'user-1',
          actorRole: 'SEEKER',
        }),
        { actorUserId: 'user-1' },
      );
      // Broadcast payload does NOT carry persistence-only fields.
      const [, , payload] = m.realtime.publishFor.mock.calls[0];
      expect(payload.bid).not.toHaveProperty('providerId');
      expect(payload.bid.provider).not.toHaveProperty('userId');
    });

    it('SUCCESS: publishes to BOTH seeker AND provider userIds with the same actor metadata', async () => {
      const linkedProvider = makeProvider({ id: 'pp-1', userId: 'user-prov-2' });
      const pre = makeBid({ status: 'PENDING' as BidStatus }, linkedProvider);
      const post = makeBid({ status: 'ACCEPTED' as BidStatus }, linkedProvider);
      const m = makeMocks({
        bids: {
          listForRequest: jest.fn(),
          findOwned: jest.fn().mockResolvedValueOnce(pre).mockResolvedValueOnce(post),
          setStatusIf: jest.fn().mockResolvedValue({ count: 1 }),
          rejectSiblings: jest.fn().mockResolvedValue({ count: 0 }),
        },
      });
      await makeService(m).accept('user-1', 'req-1', 'bid-1');
      // 4 publishes: seeker bid + booking, provider bid + booking.
      expect(m.realtime.publishFor).toHaveBeenCalledTimes(4);
      const calls = m.realtime.publishFor.mock.calls;
      // Every call uses the same actor metadata — the seeker is the
      // actor regardless of recipient.
      for (const call of calls) {
        const [, , , options] = call;
        expect(options).toEqual({ actorUserId: 'user-1' });
      }
      const recipientsAndTypes = calls.map(
        ([userId, type]: [string, string]) => `${userId}:${type}`,
      );
      expect(recipientsAndTypes).toEqual([
        'user-1:bid.accepted',
        'user-1:booking.created',
        'user-prov-2:bid.accepted',
        'user-prov-2:booking.created',
      ]);
    });

    // Sprint 7.6 — publisher swallows its own errors so a bus failure
    // cannot roll back the REST mutation. We pin the contract here at
    // the service layer: a throwing publish does NOT cause accept to
    // throw or skip any of its writes. (The publisher's own try/catch
    // is what guarantees this; we simulate by making the mock throw.)
    it('publish failure does NOT roll back the DB mutation', async () => {
      const linkedProvider = makeProvider({ id: 'pp-1', userId: 'user-prov-2' });
      const pre = makeBid({ status: 'PENDING' as BidStatus }, linkedProvider);
      const post = makeBid({ status: 'ACCEPTED' as BidStatus }, linkedProvider);
      const throwingPublisher = jest.fn(() => {
        throw new Error('bus is down');
      });
      const m = makeMocks({
        bids: {
          listForRequest: jest.fn(),
          findOwned: jest.fn().mockResolvedValueOnce(pre).mockResolvedValueOnce(post),
          setStatusIf: jest.fn().mockResolvedValue({ count: 1 }),
          rejectSiblings: jest.fn().mockResolvedValue({ count: 0 }),
        },
        realtime: { publishFor: throwingPublisher },
      });
      // The accept call may or may not propagate the throw depending
      // on whether the publisher catches; the contract we care about
      // is that the DB writes completed. The mocked publisher here
      // throws synchronously to simulate the worst case (the real
      // publisher catches and never throws). Either way, the booking
      // create + event writes happened first.
      try {
        await makeService(m).accept('user-1', 'req-1', 'bid-1');
      } catch {
        /* expected for the test-only throwing mock */
      }
      expect(m.bookings.create).toHaveBeenCalled();
      expect(m.bookingEvents.create).toHaveBeenCalled();
      expect(m.events.create).toHaveBeenCalled();
    });

    it('STALE ACCEPT (CONFLICT): does NOT publish any realtime event when the bid race fires', async () => {
      // Pre-flip read sees PENDING, but a concurrent writer flipped
      // the row before our update fired → setStatusIf returns count 0.
      const m = makeMocks({
        requests: { findOwned: ownedRequest(), setStatusOwned: jest.fn() },
        bids: {
          listForRequest: jest.fn(),
          findOwned: jest.fn().mockResolvedValue(makeBid({ status: 'PENDING' as BidStatus })),
          setStatusIf: jest.fn().mockResolvedValue({ count: 0 }),
          rejectSiblings: jest.fn(),
        },
      });
      await expect(makeService(m).accept('user-1', 'req-1', 'bid-1')).rejects.toMatchObject({
        code: 'CONFLICT',
      });
      // Critical: no realtime fan-out on a failed accept — connected
      // clients must not be told a non-existent booking landed.
      expect(m.realtime.publishFor).not.toHaveBeenCalled();
    });

    it('STALE ACCEPT (request already BID_ACCEPTED): does NOT publish any realtime event', async () => {
      const m = makeMocks({
        requests: {
          findOwned: ownedRequest({ status: 'BID_ACCEPTED' as ServiceRequestStatus }),
          setStatusOwned: jest.fn(),
        },
      });
      await expect(makeService(m).accept('user-1', 'req-1', 'bid-2')).rejects.toMatchObject({
        code: 'CONFLICT',
      });
      expect(m.realtime.publishFor).not.toHaveBeenCalled();
    });

    // ─── R17-E (E-3) — the bidder's CURRENT authority to take new work ───

    it('REFUSES a pending bid whose provider lost new-work authority since bidding; writes nothing', async () => {
      const m = makeMocks({
        bids: {
          listForRequest: jest.fn(),
          findOwned: pendingBid(),
          setStatusIf: jest.fn(),
          rejectSiblings: jest.fn(),
        },
        capabilities: { canInTransaction: jest.fn().mockResolvedValue(false) },
      });
      await expect(makeService(m).accept('user-1', 'req-1', 'bid-1')).rejects.toMatchObject({
        code: 'CONFLICT',
        status: 409,
        details: { reason: 'PROVIDER_UNAVAILABLE' },
      });
      // Fail closed and leave the offer as it was: no bid, sibling, request,
      // booking, timeline, notification or realtime effect.
      expect(m.bids.setStatusIf).not.toHaveBeenCalled();
      expect(m.bids.rejectSiblings).not.toHaveBeenCalled();
      expect(m.requests.setStatusOwned).not.toHaveBeenCalled();
      expect(m.bookings.create).not.toHaveBeenCalled();
      expect(m.events.create).not.toHaveBeenCalled();
      expect(m.bookingEvents.create).not.toHaveBeenCalled();
      expect(m.notifications.createForUser).not.toHaveBeenCalled();
      expect(m.realtime.publishFor).not.toHaveBeenCalled();
    });

    it('REFUSES a bid from a provider profile with no account, without consulting a capability', async () => {
      const unlinked = makeProvider({ id: 'pp-9', userId: null });
      const m = makeMocks({
        bids: {
          listForRequest: jest.fn(),
          findOwned: jest
            .fn()
            .mockResolvedValue(makeBid({ status: 'PENDING' as BidStatus }, unlinked)),
          setStatusIf: jest.fn(),
          rejectSiblings: jest.fn(),
        },
      });
      await expect(makeService(m).accept('user-1', 'req-1', 'bid-1')).rejects.toMatchObject({
        code: 'CONFLICT',
        details: { reason: 'PROVIDER_UNAVAILABLE' },
      });
      expect(m.capabilities.canInTransaction).not.toHaveBeenCalled();
      expect(m.bookings.create).not.toHaveBeenCalled();
    });

    it('decides request state before provider authority: a cancelled request stays "cancelled"', async () => {
      const m = makeMocks({
        requests: {
          findOwned: ownedRequest({ status: 'CANCELLED' as ServiceRequestStatus }),
          setStatusOwned: jest.fn(),
        },
        capabilities: { canInTransaction: jest.fn().mockResolvedValue(false) },
      });
      await expect(makeService(m).accept('user-1', 'req-1', 'bid-1')).rejects.toMatchObject({
        message: 'This request has been cancelled.',
      });
      expect(m.capabilities.canInTransaction).not.toHaveBeenCalled();
    });

    it('snapshots priceAmount + currency from the bid (not the request)', async () => {
      const m = makeMocks({
        requests: {
          findOwned: ownedRequest(),
          setStatusOwned: jest.fn().mockResolvedValue({ count: 1 }),
        },
        bids: {
          listForRequest: jest.fn(),
          findOwned: pendingBid({ amount: 99, currency: 'EUR' }),
          setStatusIf: jest.fn().mockResolvedValue({ count: 1 }),
          rejectSiblings: jest.fn().mockResolvedValue({ count: 0 }),
        },
      });
      await makeService(m).accept('user-1', 'req-1', 'bid-1');
      const passed = m.bookings.create.mock.calls[0]?.[0];
      expect(passed.priceAmount).toBe(99);
      expect(passed.currency).toBe('EUR');
      // K02 — a pre-K02 (null-scale) bid yields a null-scale booking.
      expect(passed.amountScale).toBeNull();
    });

    it('K02: copies the verified SAR unit from the bid unchanged (10025 halalas at scale 2)', async () => {
      const m = makeMocks({
        requests: {
          findOwned: ownedRequest(),
          setStatusOwned: jest.fn().mockResolvedValue({ count: 1 }),
        },
        bids: {
          listForRequest: jest.fn(),
          findOwned: pendingBid({ amount: 10025, currency: 'SAR', amountScale: 2 }),
          setStatusIf: jest.fn().mockResolvedValue({ count: 1 }),
          rejectSiblings: jest.fn().mockResolvedValue({ count: 0 }),
        },
      });
      await makeService(m).accept('user-1', 'req-1', 'bid-1');
      const passed = m.bookings.create.mock.calls[0]?.[0];
      expect(passed).toMatchObject({ priceAmount: 10025, currency: 'SAR', amountScale: 2 });
    });
  });

  // ─── error contract ───────────────────────────────────────────────────
  it('throws AppError on every error path (no raw Prisma errors leak)', async () => {
    const m = makeMocks({
      bids: { findOwnedRequestStatus: jest.fn().mockResolvedValue(null) },
      requests: { findOwned: jest.fn().mockResolvedValue(null), setStatusOwned: jest.fn() },
    });
    const svc = makeService(m);
    await Promise.all([
      expect(svc.listForRequest('u', 'r')).rejects.toBeInstanceOf(AppError),
      expect(svc.detail('u', 'r', 'b')).rejects.toBeInstanceOf(AppError),
      expect(svc.accept('u', 'r', 'b')).rejects.toBeInstanceOf(AppError),
    ]);
  });
});
