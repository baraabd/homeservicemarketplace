import type { ProviderCapabilityService } from '../capability/provider-capability.service';
import type { ResourceChangeService } from '../../resource-change.service';
import * as contact from '../../../infrastructure/persistence/conversations/customer-contact';
import * as market from '../available-requests/marketplace-access';
import type {
  Bid,
  ProviderProfile,
  ServiceCategory,
  ServiceRequest,
  ServiceRequestStatus,
} from '@homeservicemarketplace/database';

import type { BidRepository } from '../../../infrastructure/persistence/bids/bid.repository';
import type { ProviderProfileRepository } from '../../../infrastructure/persistence/bids/provider-profile.repository';
import type {
  ServiceRequestRepository,
  ServiceRequestWithCategory,
} from '../../../infrastructure/persistence/requests/service-request.repository';
import type { ServiceRequestEventRepository } from '../../../infrastructure/persistence/requests/service-request-event.repository';
import type { TransactionRunner } from '../../../infrastructure/prisma/transaction.runner';
import type { NotificationsService } from '../../notifications/notifications.service';
import { ProviderBidsService } from './provider-bids.service';
import { cityError } from '../../../shared/geo/work-area-city';
import { riyadhCity } from '../../../../test/support/provider-city-fixture';

const transaction = { outboxEvent: { createMany: jest.fn() } };

function makeTx(): TransactionRunner {
  return {
    run: <T>(fn: (tx: typeof transaction) => Promise<T>) => fn(transaction),
  } as unknown as TransactionRunner;
}

function makeProfile(over: Partial<ProviderProfile> = {}): ProviderProfile {
  return {
    id: 'pp-1',
    userId: 'user-provider-1',
    displayName: 'Ada L.',
    initials: 'AL',
    avatarUrl: null,
    ratingAvg: 0,
    reviewCount: 0,
    completedJobs: 0,
    verified: false,
    topPro: false,
    bio: null,
    headline: null,
    phoneNumber: null,
    serviceAreaCity: 'Riyadh',
    serviceAreaCountry: 'SA',
    serviceAreaCityKey: 'riyadh',
    serviceAreaLat: null,
    serviceAreaLng: null,
    serviceAreaRadiusKm: null,
    availability: 'ONLINE',
    status: 'ACTIVE',
    createdAt: new Date('2026-04-30T00:00:00Z'),
    updatedAt: new Date('2026-04-30T00:00:00Z'),
    deletedAt: null,
    ...over,
  } as ProviderProfile;
}

function makeRequest(
  over: Partial<ServiceRequest> = {},
  category: ServiceCategory | null = null,
): ServiceRequestWithCategory {
  return {
    id: 'req-1',
    seekerUserId: 'user-seeker-1',
    categoryId: category?.id ?? null,
    targetProviderId: null,
    customServiceText: null,
    description: null,
    status: 'OPEN_FOR_BIDS' as ServiceRequestStatus,
    scheduleType: 'ASAP',
    scheduledAt: null,
    addressId: null,
    addressSnapshot: { city: 'Riyadh', country: 'SA' },
    createdAt: new Date('2026-05-01T00:00:00Z'),
    updatedAt: new Date('2026-05-01T00:00:00Z'),
    deletedAt: null,
    category,
    ...over,
  } as unknown as ServiceRequestWithCategory;
}

function makeBid(over: Partial<Bid> = {}): Bid {
  return {
    id: 'bid-1',
    isPriorityRanked: false,
    requestId: 'req-1',
    providerId: 'pp-1',
    amount: 4500,
    currency: 'SAR',
    amountScale: 2,
    pricingType: 'HOURLY',
    note: null,
    status: 'PENDING',
    responseTimeMinutes: 30,
    badge: null,
    submittedAt: new Date('2026-05-01T01:00:00Z'),
    createdAt: new Date('2026-05-01T01:00:00Z'),
    updatedAt: new Date('2026-05-01T01:00:00Z'),
    deletedAt: null,
    ...over,
  } as Bid;
}

interface Mocks {
  capabilities: ProviderCapabilityService;
  providers: ProviderProfileRepository;
  bids: BidRepository;
  requests: ServiceRequestRepository;
  events: ServiceRequestEventRepository;
  notifications: NotificationsService;
}

function makeMocks(
  over: {
    profile?: ProviderProfile | null;
    request?: ServiceRequestWithCategory | null;
    visibleRequest?: ServiceRequestWithCategory | null;
    existingActiveBid?: Bid | null;
    createdBid?: Bid;
    ownedBid?: Bid | null;
    setStatusCount?: number;
  } = {},
): Mocks {
  const profile = over.profile === undefined ? makeProfile() : over.profile;
  const request = over.request === undefined ? makeRequest() : over.request;
  const ownedBid = over.ownedBid;
  const setStatusCount = over.setStatusCount ?? 1;
  const profileWithCategories = profile
    ? ({
        ...profile,
        operatingCity: riyadhCity(),
        serviceCategories: [
          {
            providerProfileId: profile.id,
            serviceCategoryId: 'cat-1',
            createdAt: new Date('2026-04-30T00:00:00Z'),
            serviceCategory: { id: 'cat-1' },
          },
        ],
        categoryApplications: [],
      } as unknown)
    : null;
  const defaultVisible =
    request && request.status === ('OPEN_FOR_BIDS' as ServiceRequestStatus) ? request : null;
  const visibleRequest = over.visibleRequest === undefined ? defaultVisible : over.visibleRequest;
  return {
    capabilities: {
      canInTransaction: jest.fn().mockResolvedValue(true),
    } as unknown as ProviderCapabilityService,
    providers: {
      resolveOperatingCity: jest.fn().mockResolvedValue(riyadhCity()),
      findByUserId: jest.fn().mockResolvedValue(profile),
      findMarketplaceProfileByUserId: jest.fn().mockResolvedValue(profileWithCategories),
      findByUserIdWithCategories: jest.fn().mockResolvedValue(profileWithCategories),
    } as unknown as ProviderProfileRepository,
    bids: {
      findActiveBidForRequest: jest.fn().mockResolvedValue(over.existingActiveBid ?? null),
      createForProvider: jest.fn().mockResolvedValue(over.createdBid ?? makeBid()),
      findOwnedByProvider: jest.fn().mockResolvedValue(ownedBid ?? null),
      setStatusIf: jest.fn().mockResolvedValue({ count: setStatusCount }),
      listForProvider: jest.fn().mockResolvedValue([]),
      providerPageSummary: jest.fn().mockResolvedValue({
        statusCounts: { PENDING: 0, ACCEPTED: 0, REJECTED: 0, WITHDRAWN: 0 },
        contacted: new Set(),
      }),
      isCursorOwnedByProvider: jest.fn().mockResolvedValue(true),
    } as unknown as BidRepository,
    requests: {
      findById: jest.fn().mockResolvedValue(request),
      lockForLifecycle: jest.fn().mockResolvedValue(request !== null),
      findAvailableForProvider: jest
        .fn()
        .mockImplementation((_requestId: string, args: { excludeSeekerUserId: string | null }) =>
          Promise.resolve(
            visibleRequest &&
              (!args.excludeSeekerUserId ||
                visibleRequest.seekerUserId !== args.excludeSeekerUserId)
              ? visibleRequest
              : null,
          ),
        ),
    } as unknown as ServiceRequestRepository,
    events: {
      create: jest.fn().mockResolvedValue(undefined),
    } as unknown as ServiceRequestEventRepository,
    notifications: {
      createForUser: jest.fn().mockResolvedValue(undefined),
    } as unknown as NotificationsService,
  };
}

function makeService(mocks: Mocks, changes?: ResourceChangeService): ProviderBidsService {
  return new ProviderBidsService(
    mocks.providers,
    mocks.bids,
    mocks.requests,
    mocks.events,
    mocks.notifications,
    makeTx(),
    mocks.capabilities,
    changes,
  );
}

describe('ProviderBidsService.submit', () => {
  describe('hosted service market', () => {
    beforeEach(() => {
      jest.replaceProperty(process, 'env', {
        ...process.env,
        NODE_ENV: 'production',
        APP_ENV: 'staging',
      });
    });
    afterEach(() => jest.restoreAllMocks());

    it.each(['SAR', 'SEK', 'CAD', 'USD'])('rejects %s before acquiring locks', async (currency) => {
      const m = makeMocks();
      await expect(
        makeService(m).submit('user-provider-1', {
          requestId: 'req-1',
          amountDecimal: '250',
          currency,
          pricingType: 'FIXED',
        }),
      ).rejects.toMatchObject({
        status: 400,
        details: { reason: 'CURRENCY_NOT_APPROVED', currency: 'SYP' },
      });
      expect(m.requests.lockForLifecycle).not.toHaveBeenCalled();
      expect(m.bids.createForProvider).not.toHaveBeenCalled();
    });

    it('does not reprice a legacy request simply because a bid names SYP', async () => {
      const m = makeMocks({ request: makeRequest({ countryCode: 'SY', currency: null }) });
      await expect(
        makeService(m).submit('user-provider-1', {
          requestId: 'req-1',
          amountDecimal: '250',
          currency: 'SYP',
          pricingType: 'FIXED',
        }),
      ).rejects.toMatchObject({
        status: 409,
        details: { reason: 'REQUEST_CURRENCY_MISMATCH' },
      });
      expect(m.bids.createForProvider).not.toHaveBeenCalled();
      expect(m.notifications.createForUser).not.toHaveBeenCalled();
    });
  });

  it('refuses to create a bid after provider access lapses while waiting', async () => {
    const mocks = makeMocks();
    (mocks.capabilities.canInTransaction as jest.Mock).mockResolvedValue(false);
    await expect(
      makeService(mocks).submit('user-provider-1', {
        requestId: 'req-1',
        amountDecimal: '45.00',
        currency: 'SAR',
        pricingType: 'HOURLY',
      }),
    ).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });
    expect(mocks.bids.createForProvider).not.toHaveBeenCalled();
    expect(mocks.notifications.createForUser).not.toHaveBeenCalled();
  });

  it('rejects contact details in a bid note without publishing or notifying', async () => {
    const mocks = makeMocks({});
    await expect(
      makeService(mocks).submit('user-provider-1', {
        requestId: 'req-1',
        amountDecimal: '45.00',
        currency: 'SAR',
        pricingType: 'HOURLY',
        note: 'تواصل معي واتساب ٠٩١٢٣٤٥٦٧٨',
      }),
    ).rejects.toMatchObject({ status: 400, details: { reason: 'EXTERNAL_CONTACT' } });
    expect(mocks.bids.createForProvider).not.toHaveBeenCalled();
    expect(mocks.notifications.createForUser).not.toHaveBeenCalled();
  });

  it('does not deliver an external contact through a provider name in a notification', async () => {
    const mocks = makeMocks({ profile: makeProfile({ displayName: 'Ada +963 912 345 678' }) });
    await makeService(mocks).submit('user-provider-1', {
      requestId: 'req-1',
      amountDecimal: '45.00',
      currency: 'SAR',
      pricingType: 'HOURLY',
    });
    expect(mocks.notifications.createForUser).toHaveBeenCalledWith(
      expect.objectContaining({ body: 'A provider bid on your request.' }),
      transaction,
    );
  });

  it('creates a PENDING bid and notifies the seeker on the happy path', async () => {
    const created = makeBid({ id: 'bid-new' });
    const mocks = makeMocks({ createdBid: created });
    const service = makeService(mocks);

    const out = await service.submit('user-provider-1', {
      requestId: 'req-1',
      amountDecimal: '45.00',
      currency: 'SAR',
      pricingType: 'HOURLY',
      note: 'I can be there in 20 minutes',
    });

    expect(out.bid.id).toBe('bid-new');
    expect(transaction.outboxEvent.createMany).toHaveBeenCalledTimes(1);
    expect(transaction.outboxEvent.createMany.mock.calls[0][0].data.payload).toEqual({
      event: 'bidReceived',
      bidId: 'bid-new',
    });
    expect(mocks.providers.resolveOperatingCity).not.toHaveBeenCalled();
    expect(mocks.requests.findById).not.toHaveBeenCalled();
    expect(out.bid.amount).toBe(4500);
    expect(mocks.bids.createForProvider).toHaveBeenCalledWith(
      expect.objectContaining({
        requestId: 'req-1',
        providerId: 'pp-1',
        // K02 — "45.00" SAR is stored once as 4500 halalas at scale 2.
        amount: 4500,
        currency: 'SAR',
        amountScale: 2,
        pricingType: 'HOURLY',
      }),
      transaction,
    );
    expect(mocks.notifications.createForUser).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user-seeker-1',
        type: 'BID_RECEIVED',
        resourceType: 'BID',
        resourceId: 'bid-new',
      }),
      transaction,
    );
    expect(mocks.events.create).toHaveBeenCalledWith(
      expect.objectContaining({
        requestId: 'req-1',
        actorUserId: 'user-provider-1',
        type: 'REQUEST_UPDATED',
      }),
      transaction,
    );
  });

  it('K02: converts "100.25" SAR exactly to 10025 halalas at scale 2', async () => {
    const mocks = makeMocks();
    await makeService(mocks).submit('user-provider-1', {
      requestId: 'req-1',
      amountDecimal: '100.25',
      currency: 'SAR',
      pricingType: 'FIXED',
    });
    expect(mocks.bids.createForProvider).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 10025,
        currency: 'SAR',
        amountScale: 2,
        pricingType: 'FIXED',
      }),
      transaction,
    );
  });

  it('K02: refuses a currency other than the approved launch currency before any write', async () => {
    const mocks = makeMocks();
    await expect(
      makeService(mocks).submit('user-provider-1', {
        requestId: 'req-1',
        amountDecimal: '100',
        currency: 'USD',
        pricingType: 'FIXED',
      }),
    ).rejects.toMatchObject({
      status: 400,
      code: 'VALIDATION_ERROR',
      details: { reason: 'CURRENCY_NOT_APPROVED' },
    });
    expect(mocks.requests.lockForLifecycle).not.toHaveBeenCalled();
    expect(mocks.bids.createForProvider).not.toHaveBeenCalled();
  });

  it('K02: refuses more fraction digits than the currency scale instead of rounding', async () => {
    const mocks = makeMocks();
    await expect(
      makeService(mocks).submit('user-provider-1', {
        requestId: 'req-1',
        amountDecimal: '1.005',
        currency: 'SAR',
        pricingType: 'FIXED',
      }),
    ).rejects.toMatchObject({
      status: 400,
      code: 'VALIDATION_ERROR',
      details: { reason: 'TOO_MANY_FRACTION_DIGITS' },
    });
    expect(mocks.bids.createForProvider).not.toHaveBeenCalled();
  });

  it('returns 404 if the request does not exist', async () => {
    const mocks = makeMocks({ request: null });
    await expect(
      makeService(mocks).submit('user-provider-1', {
        requestId: 'req-missing',
        amountDecimal: '100',
        currency: 'SAR',
        pricingType: 'HOURLY',
      }),
    ).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
  });

  it('returns 404 if the request is no longer visible because it is not OPEN_FOR_BIDS', async () => {
    const mocks = makeMocks({
      request: makeRequest({ status: 'BID_ACCEPTED' as ServiceRequestStatus }),
    });
    await expect(
      makeService(mocks).submit('user-provider-1', {
        requestId: 'req-1',
        amountDecimal: '100',
        currency: 'SAR',
        pricingType: 'HOURLY',
      }),
    ).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
  });

  it('hides the provider own request from bid submission', async () => {
    const mocks = makeMocks({
      request: makeRequest({ seekerUserId: 'user-provider-1' }),
    });
    await expect(
      makeService(mocks).submit('user-provider-1', {
        requestId: 'req-1',
        amountDecimal: '100',
        currency: 'SAR',
        pricingType: 'HOURLY',
      }),
    ).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
  });

  it('refuses a request that the provider eligibility predicate hides', async () => {
    const mocks = makeMocks({ visibleRequest: null });
    await expect(
      makeService(mocks).submit('user-provider-1', {
        requestId: 'req-1',
        amountDecimal: '100',
        currency: 'SAR',
        pricingType: 'HOURLY',
      }),
    ).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
    expect(mocks.bids.createForProvider).not.toHaveBeenCalled();
  });

  it('takes the lifecycle row lock before evaluating request visibility', async () => {
    const mocks = makeMocks();
    await makeService(mocks).submit('user-provider-1', {
      requestId: 'req-1',
      amountDecimal: '100',
      currency: 'SAR',
      pricingType: 'HOURLY',
    });
    expect(mocks.requests.lockForLifecycle).toHaveBeenCalledWith('req-1', transaction);
    expect(mocks.requests.findAvailableForProvider).toHaveBeenCalled();
    expect((mocks.requests.lockForLifecycle as jest.Mock).mock.invocationCallOrder[0]).toBeLessThan(
      (mocks.requests.findAvailableForProvider as jest.Mock).mock.invocationCallOrder[0],
    );
  });

  it('rejects a duplicate active bid (one-active-bid invariant)', async () => {
    const mocks = makeMocks({ existingActiveBid: makeBid() });
    await expect(
      makeService(mocks).submit('user-provider-1', {
        requestId: 'req-1',
        amountDecimal: '100',
        currency: 'SAR',
        pricingType: 'HOURLY',
      }),
    ).rejects.toMatchObject({
      status: 409,
      code: 'CONFLICT',
      details: { reason: 'ACTIVE_BID_EXISTS' },
    });
  });

  it('distinguishes a work area review from an existing bid', async () => {
    const mocks = makeMocks({ profile: makeProfile({ serviceAreaCity: 'Jeddah' }) });
    await expect(
      makeService(mocks).submit('user-provider-1', {
        requestId: 'req-1',
        amountDecimal: '100',
        currency: 'SAR',
        pricingType: 'FIXED',
      }),
    ).rejects.toMatchObject({
      status: 409,
      code: 'CONFLICT',
      details: { reason: 'WORK_AREA_REVIEW_REQUIRED' },
    });
    expect(mocks.bids.createForProvider).not.toHaveBeenCalled();
  });

  it('returns 404 if the provider profile vanished between guard and service', async () => {
    const mocks = makeMocks({ profile: null });
    await expect(
      makeService(mocks).submit('user-provider-1', {
        requestId: 'req-1',
        amountDecimal: '100',
        currency: 'SAR',
        pricingType: 'HOURLY',
      }),
    ).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
  });

  it('does not leak seekerUserId on the wire', async () => {
    const mocks = makeMocks({ createdBid: makeBid({ id: 'bid-x' }) });
    const out = await makeService(mocks).submit('user-provider-1', {
      requestId: 'req-1',
      amountDecimal: '100',
      currency: 'SAR',
      pricingType: 'HOURLY',
    });
    const wire = JSON.stringify(out);
    expect(wire).not.toContain('user-seeker-1');
    expect(wire).not.toContain('seekerUserId');
  });
});

describe('ProviderBidsService.withdraw', () => {
  it('does not notify either participant if withdrawal rolls back', async () => {
    const mocks = makeMocks({ ownedBid: makeBid({ status: 'PENDING' }) });
    jest.mocked(mocks.events.create).mockRejectedValue(new Error('transaction failed'));
    const notify = jest.fn();
    await expect(
      makeService(mocks, { notify } as unknown as ResourceChangeService).withdraw(
        'user-provider-1',
        'bid-1',
      ),
    ).rejects.toThrow('transaction failed');
    expect(notify).not.toHaveBeenCalled();
  });

  it('flips PENDING → WITHDRAWN and emits a timeline event', async () => {
    const ownedAfter = makeBid({ status: 'WITHDRAWN' });
    // First findOwnedByProvider returns PENDING; second (after flip) returns WITHDRAWN.
    let call = 0;
    const mocks = makeMocks({});
    (mocks.bids.findOwnedByProvider as jest.Mock).mockImplementation(() => {
      call += 1;
      return Promise.resolve(call === 1 ? makeBid({ status: 'PENDING' }) : ownedAfter);
    });
    (mocks.requests.findById as jest.Mock).mockResolvedValue(
      makeRequest({
        locationLat: 24.7,
        locationLng: 46.7,
      }),
    );
    jest
      .mocked(mocks.providers.resolveOperatingCity)
      .mockRejectedValue(cityError('CITY_NOT_IN_CATALOG'));
    const notify = jest.fn();
    const out = await makeService(mocks, { notify } as unknown as ResourceChangeService).withdraw(
      'user-provider-1',
      'bid-1',
    );
    expect(notify).toHaveBeenCalledWith('jobs', 'user-provider-1', 'user-seeker-1');
    expect(out).not.toHaveProperty('seekerUserId');
    expect(out.bid.status).toBe('WITHDRAWN');
    expect(out.bid.request).toMatchObject({ distanceKm: null, estimatedDistanceKm: null });
    expect(mocks.bids.setStatusIf).toHaveBeenCalledWith(
      'bid-1',
      'PENDING',
      'WITHDRAWN',
      transaction,
    );
    expect(mocks.events.create).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'REQUEST_UPDATED' }),
      transaction,
    );
  });

  it('returns 404 if the bid is not found / not owned', async () => {
    const mocks = makeMocks({});
    (mocks.bids.findOwnedByProvider as jest.Mock).mockResolvedValue(null);
    await expect(
      makeService(mocks).withdraw('user-provider-1', 'bid-foreign'),
    ).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
  });

  it('returns 409 if the bid is already WITHDRAWN', async () => {
    const mocks = makeMocks({});
    (mocks.bids.findOwnedByProvider as jest.Mock).mockResolvedValue(
      makeBid({ status: 'WITHDRAWN' }),
    );
    await expect(makeService(mocks).withdraw('user-provider-1', 'bid-1')).rejects.toMatchObject({
      status: 409,
      code: 'CONFLICT',
    });
  });

  it('returns 409 if the bid is ACCEPTED (terminal — cannot withdraw)', async () => {
    const mocks = makeMocks({});
    (mocks.bids.findOwnedByProvider as jest.Mock).mockResolvedValue(
      makeBid({ status: 'ACCEPTED' }),
    );
    await expect(makeService(mocks).withdraw('user-provider-1', 'bid-1')).rejects.toMatchObject({
      status: 409,
      code: 'CONFLICT',
    });
  });

  it('returns 409 if the conditional setStatus loses the race', async () => {
    const mocks = makeMocks({ setStatusCount: 0 });
    (mocks.bids.findOwnedByProvider as jest.Mock).mockResolvedValue(makeBid({ status: 'PENDING' }));
    await expect(makeService(mocks).withdraw('user-provider-1', 'bid-1')).rejects.toMatchObject({
      status: 409,
      code: 'CONFLICT',
    });
  });
});

describe('ProviderBidsService.list', () => {
  beforeEach(() => {
    jest.spyOn(market, 'canMessageOnPlan').mockResolvedValue(true);
  });
  afterEach(() => jest.restoreAllMocks());

  it('closes accepted bid contact when the linked booking ends before the request updates', async () => {
    const m = makeMocks({});
    (m.bids.listForProvider as jest.Mock).mockResolvedValue(
      ['SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'].map((status) => ({
        ...makeBid({ id: status, status: 'ACCEPTED' }),
        request: makeRequest({ status: 'BID_ACCEPTED' }),
        booking: { id: status, status, deletedAt: null, execution: null },
      })),
    );
    const out = await makeService(m).list('user-provider-1', {});
    expect(out.items.map((row) => row.canMessage)).toEqual([true, true, false, false]);
  });

  it('distinguishes open requests from cancelled and withdrawn bids without querying each row', async () => {
    const m = makeMocks({});
    (m.bids.listForProvider as jest.Mock).mockResolvedValue([
      { ...makeBid(), request: makeRequest() },
      { ...makeBid({ id: 'closed' }), request: makeRequest({ status: 'CANCELLED' }) },
      { ...makeBid({ id: 'withdrawn', status: 'WITHDRAWN' }), request: makeRequest() },
    ]);
    const service = makeService(m);
    const paid = await service.list('user-provider-1', {});
    expect(paid.items.map((row) => row.canMessage)).toEqual([true, false, false]);
    expect(market.canMessageOnPlan).toHaveBeenCalledTimes(1);
    jest.mocked(market.canMessageOnPlan).mockResolvedValue(false);
    const conversations = jest
      .spyOn(contact, 'customerContactedRequests')
      .mockResolvedValue(new Set());
    const free = await service.list('user-provider-1', {});
    expect(free.items.every((row) => !row.canMessage)).toBe(true);
    expect(free.items.map((row) => row.messageUnavailableReason)).toEqual([
      'CUSTOMER_MESSAGE_REQUIRED',
      undefined,
      undefined,
    ]);
    jest.mocked(m.bids.providerPageSummary).mockResolvedValue({
      statusCounts: { PENDING: 2, ACCEPTED: 0, REJECTED: 0, WITHDRAWN: 1 },
      contacted: new Set(['req-1']),
    });
    const invited = await service.list('user-provider-1', {});
    expect(invited.items.map((row) => row.canMessage)).toEqual([true, false, false]);
    expect(conversations).not.toHaveBeenCalled();

    conversations.mockResolvedValue(new Set(['req-1']));
    const more = await service.list('user-provider-1', { cursor: 'owned' });
    expect(more.items.map((row) => row.canMessage)).toEqual([true, false, false]);
    expect(conversations).toHaveBeenCalledTimes(1);
    expect(more).not.toHaveProperty('statusCounts');
  });

  it('publishes the rounded work-pin distance without address or coordinates in My Bids', async () => {
    const profile = makeProfile({ serviceAreaLat: 24.7, serviceAreaLng: 46.7 });
    const request = makeRequest({
      locationLat: 24.7,
      locationLng: 46.7,
      addressSnapshot: { city: 'Riyadh', country: 'SA', lat: 24.69, lng: 46.71, line1: 'Private' },
    });
    const m = makeMocks({ profile, request });
    (m.bids.listForProvider as jest.Mock).mockResolvedValue([
      { ...makeBid(), request },
      {
        ...makeBid({ id: 'legacy' }),
        request: { ...request, locationLat: null, locationLng: null },
      },
      { ...makeBid({ id: 'partial' }), request: { ...request, locationLat: null } },
    ]);
    const service = makeService(m);
    const out = await service.list('user-provider-1', {});
    expect(out.items.map((row) => row.request.distanceKm)).toEqual([0, 1.5, null]);
    expect(m.providers.resolveOperatingCity).not.toHaveBeenCalled();
    const submitted = await service.submit('user-provider-1', {
      requestId: request.id,
      amountDecimal: '45.00',
      currency: 'SAR',
      pricingType: 'HOURLY',
    });
    expect(submitted.bid.request).toEqual(out.items[0].request);
    expect(JSON.stringify(out)).not.toMatch(
      /locationLat|locationLng|lat|lng|Private|addressSnapshot|seekerUserId|serviceArea/,
    );
  });

  it('uses the joined work city for estimates without a second city query', async () => {
    const m = makeMocks();
    const city = riyadhCity();
    jest.mocked(m.providers.findMarketplaceProfileByUserId).mockResolvedValue({
      ...makeProfile({ serviceAreaCityId: city.id }),
      serviceAreaCityCenter: { lat: city.latitude!, lng: city.longitude! },
      serviceCategories: [],
    });
    const request = makeRequest({ locationLat: 24.7, locationLng: 46.7 });
    (m.bids.listForProvider as jest.Mock).mockResolvedValue([{ ...makeBid(), request }]);
    const out = await makeService(m).list('user-provider-1', {});
    expect(out.items[0].request).toMatchObject({ distanceKm: null, estimatedDistanceKm: 2.6 });
    expect(m.providers.findMarketplaceProfileByUserId).toHaveBeenCalledWith('user-provider-1');
    expect(m.providers.findByUserId).not.toHaveBeenCalled();
    expect(m.providers.resolveOperatingCity).not.toHaveBeenCalled();
  });

  it('keeps city-centre estimates distinct from actual distances on My Bids', async () => {
    const m = makeMocks();
    const request = makeRequest({
      addressSnapshot: { city: 'Riyadh', country: 'SA', lat: 24.7, lng: 46.7 },
    });
    (m.bids.listForProvider as jest.Mock).mockResolvedValue([
      { ...makeBid(), request },
      { ...makeBid({ id: 'missing' }), request: makeRequest() },
    ]);
    const out = await makeService(m).list('user-provider-1', {});
    expect(out.items[0].request).toMatchObject({ distanceKm: null, estimatedDistanceKm: 2.6 });
    expect(out.items[1].request).toMatchObject({ distanceKm: null, estimatedDistanceKm: null });
    expect(m.providers.resolveOperatingCity).toHaveBeenCalledTimes(1);
  });

  it('returns the cursor-paginated page of my bids', async () => {
    const mocks = makeMocks({});
    const baseDate = new Date('2026-05-01T01:00:00Z');
    const rows = [
      {
        ...makeBid({ id: 'a' }),
        provider: makeProfile(),
        request: {
          id: 'req-a',
          categoryId: null,
          customServiceText: 'Custom service',
          description: null,
          addressSnapshot: { city: 'Riyadh', country: 'SA' },
          category: null,
        },
      },
      {
        ...makeBid({ id: 'b', submittedAt: new Date(baseDate.getTime() - 60_000) }),
        provider: makeProfile(),
        request: {
          id: 'req-b',
          categoryId: 'cat-plumbing',
          customServiceText: null,
          description: 'Pipe leak',
          addressSnapshot: { city: 'Jeddah', country: 'SA' },
          category: { id: 'cat-plumbing', slug: 'plumbing', labelEn: 'Plumbing', labelAr: 'سباكة' },
        },
      },
    ];
    (mocks.bids.listForProvider as jest.Mock).mockResolvedValue(rows);
    const out = await makeService(mocks).list('user-provider-1', { limit: 50 });
    expect(out.items).toHaveLength(2);
    expect(out.items[0].id).toBe('a');
    expect(out.items[1].request.category?.slug).toBe('plumbing');
    expect(out.nextCursor).toBeNull();
  });

  it('returns owner-wide totals even when the selected status has no bids', async () => {
    const mocks = makeMocks();
    const counts = { PENDING: 0, ACCEPTED: 20, REJECTED: 2, WITHDRAWN: 1 };
    jest
      .mocked(mocks.bids.providerPageSummary)
      .mockResolvedValue({ statusCounts: counts, contacted: new Set() });
    const out = await makeService(mocks).list('user-provider-1', { status: 'PENDING', limit: 1 });
    expect(out).toEqual({ items: [], nextCursor: null, statusCounts: counts });
    expect(mocks.bids.providerPageSummary).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'pp-1' }),
      [],
      transaction,
    );
  });

  it('emits nextCursor when more rows exist beyond the page', async () => {
    const mocks = makeMocks({});
    const rows = ['a', 'b', 'c'].map((id) => ({
      ...makeBid({ id }),
      provider: makeProfile(),
      request: {
        id: `req-${id}`,
        categoryId: null,
        customServiceText: null,
        description: null,
        addressSnapshot: { city: 'Riyadh', country: 'SA' },
        category: null,
      },
    }));
    (mocks.bids.listForProvider as jest.Mock).mockResolvedValue(rows);
    const out = await makeService(mocks).list('user-provider-1', { limit: 2 });
    expect(out.items.map((i) => i.id)).toEqual(['a', 'b']);
    expect(out.nextCursor).toBe('b');
  });

  // E-18 — My Bids pages through every bid; a cursor is the caller's own.
  it('refuses a cursor that is not one of the provider’s own bids (400) and never lists', async () => {
    const mocks = makeMocks({});
    (mocks.bids.isCursorOwnedByProvider as jest.Mock).mockResolvedValue(false);
    await expect(
      makeService(mocks).list('user-provider-1', { cursor: 'someone-elses-bid' }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
    expect(mocks.bids.isCursorOwnedByProvider).toHaveBeenCalledWith('someone-elses-bid', 'pp-1');
    expect(mocks.bids.listForProvider).not.toHaveBeenCalled();
  });

  it('passes an owned cursor through to the repository', async () => {
    const mocks = makeMocks({});
    const out = await makeService(mocks).list('user-provider-1', { cursor: 'mine' });
    expect(out).not.toHaveProperty('statusCounts');
    expect(mocks.bids.providerPageSummary).not.toHaveBeenCalled();
    expect(mocks.bids.listForProvider).toHaveBeenCalledWith(
      expect.objectContaining({ providerId: 'pp-1', cursor: 'mine' }),
      transaction,
    );
  });

  it('links an accepted bid to its live booking, and a deleted booking to none', async () => {
    const mocks = makeMocks({});
    const request = {
      id: 'req',
      categoryId: null,
      customServiceText: null,
      description: null,
      addressSnapshot: { city: 'Riyadh', country: 'SA' },
      category: null,
    };
    (mocks.bids.listForProvider as jest.Mock).mockResolvedValue([
      {
        ...makeBid({ id: 'live', status: 'ACCEPTED' }),
        provider: makeProfile(),
        request,
        booking: { id: 'bk-live', status: 'IN_PROGRESS', deletedAt: null },
      },
      {
        ...makeBid({ id: 'gone', status: 'ACCEPTED' }),
        provider: makeProfile(),
        request,
        booking: { id: 'bk-gone', status: 'SCHEDULED', deletedAt: new Date() },
      },
      { ...makeBid({ id: 'pending' }), provider: makeProfile(), request, booking: null },
    ]);
    const out = await makeService(mocks).list('user-provider-1', {});
    expect(out.items.map((i) => i.booking)).toEqual([
      { id: 'bk-live', status: 'IN_PROGRESS' },
      null,
      null,
    ]);
  });
});
