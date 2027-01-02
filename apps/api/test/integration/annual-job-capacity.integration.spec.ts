import { prisma } from '@homeservicemarketplace/database';
import { clearOfferEvents } from '../support/marketplace-outbox';
import type { AppConfigService } from '../../src/config/app-config.service';
import type { PrismaService } from '../../src/infrastructure/prisma/prisma.service';
import { TransactionRunner } from '../../src/infrastructure/prisma/transaction.runner';
import { OutboxRepository } from '../../src/infrastructure/outbox/outbox.repository';
import { BidRepository } from '../../src/infrastructure/persistence/bids/bid.repository';
import { ProviderProfileRepository } from '../../src/infrastructure/persistence/bids/provider-profile.repository';
import { NotificationRepository } from '../../src/infrastructure/persistence/notifications/notification.repository';
import { BookingRepository } from '../../src/infrastructure/persistence/bookings/booking.repository';
import { BookingEventRepository } from '../../src/infrastructure/persistence/bookings/booking-event.repository';
import { ServiceRequestRepository } from '../../src/infrastructure/persistence/requests/service-request.repository';
import { ServiceRequestEventRepository } from '../../src/infrastructure/persistence/requests/service-request-event.repository';
import * as catalog from '../../src/modules/annual-plans/annual-plan-resolver';
import { BidsService } from '../../src/modules/bids/bids.service';
import { BookingsService } from '../../src/modules/bookings/bookings.service';
import { CashAutoCloseJob } from '../../src/modules/bookings/cash-auto-close.job';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { ProviderBookingsService } from '../../src/modules/provider/bookings/provider-bookings.service';
import { ProviderCapabilityService } from '../../src/modules/provider/capability/provider-capability.service';
import type { RealtimeEventsPublisher } from '../../src/modules/realtime/realtime-events.publisher';
import { acquireAdvisoryLocks, fixturePrefix, type HeldLock } from '../support/db-isolation';

const pg = process.env.RUN_DB_INTEGRATION === '1' ? describe : describe.skip;
jest.setTimeout(180_000);

pg('Annual plans and cash jobs, real PostgreSQL transactions', () => {
  const prefix = fixturePrefix('annualjobs');
  const customer = prefix + 'customer';
  const user = prefix + 'worker';
  const profile = prefix + 'provider';
  const primary = prefix + 'primary';
  const secondary = prefix + 'secondary';
  const db = { client: prisma } as PrismaService;
  const tx = new TransactionRunner(db);
  const repo = new BookingRepository(db);
  const events = new BookingEventRepository(db);
  const notifications = new NotificationsService(
    new NotificationRepository(db),
    new OutboxRepository(db),
    tx,
  );
  const realtime = { publishFor: jest.fn() } as unknown as RealtimeEventsPublisher;
  const capabilities = new ProviderCapabilityService(db, {
    get: () => false,
  } as unknown as AppConfigService);
  const bids = new BidsService(
    new BidRepository(db),
    new ServiceRequestRepository(db),
    repo,
    new ServiceRequestEventRepository(db),
    events,
    notifications,
    tx,
    realtime,
    capabilities,
  );
  const worker = new ProviderBookingsService(
    new ProviderProfileRepository(db),
    repo,
    events,
    notifications,
    tx,
    realtime,
  );
  const bookings = new BookingsService(repo, events, notifications, tx, realtime, capabilities);
  const autoClose = new CashAutoCloseJob(db, bookings);
  let lock: HeldLock;
  let seq = 0;

  async function cleanup() {
    const ids = await prisma.notification.findMany({
      where: { userId: { in: [customer, user] } },
      select: { id: true },
    });
    await clearOfferEvents(prisma, { seekerUserId: customer });
    await prisma.outboxEvent.deleteMany({
      where: { aggregateType: 'Notification', aggregateId: { in: ids.map(({ id }) => id) } },
    });
    await prisma.notification.deleteMany({ where: { userId: { in: [customer, user] } } });
    await prisma.dispute.deleteMany({ where: { openedById: customer } });
    await prisma.booking.deleteMany({ where: { providerId: profile } });
    await prisma.serviceRequest.deleteMany({ where: { seekerUserId: customer } });
    await prisma.providerProfile.deleteMany({ where: { id: profile } });
    await prisma.serviceCategory.deleteMany({ where: { id: { in: [primary, secondary] } } });
    await prisma.user.deleteMany({ where: { id: { in: [customer, user] } } });
  }

  beforeAll(async () => {
    lock = await acquireAdvisoryLocks([
      { resource: 'providerLifecycle', mode: 'shared' },
      { resource: 'outbox', mode: 'shared' },
      { resource: 'serviceRequests', mode: 'shared' },
    ]);
  });
  beforeEach(async () => {
    await cleanup();
    await prisma.user.createMany({
      data: [customer, user].map((id) => ({
        id,
        email: id + '@example.test',
        firstName: 'Test',
        lastName: 'Job',
        status: 'ACTIVE' as const,
      })),
    });
    await prisma.serviceCategory.createMany({
      data: [primary, secondary].map((id) => ({
        id,
        slug: id,
        labelAr: id,
        labelEn: id,
        icon: 'wrench',
      })),
    });
    await prisma.providerProfile.create({
      data: {
        id: profile,
        userId: user,
        initials: 'TJ',
        displayName: 'Test Job',
        status: 'ACTIVE',
        onboardingState: 'ACCEPTED',
        standingState: 'GOOD',
        verificationState: 'VERIFIED',
        serviceAreaCountryCode: 'SY',
        serviceAreaCity: 'Aleppo',
        serviceAreaCityKey: 'aleppo',
        serviceAreaLat: 36.2,
        serviceAreaLng: 37.16,
        serviceAreaRadiusKm: 30,
        primaryServiceCategoryId: primary,
        serviceCategories: {
          create: [primary, secondary].map((serviceCategoryId) => ({ serviceCategoryId })),
        },
      },
    });
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });
  afterAll(async () => {
    try {
      if (lock) await cleanup();
    } finally {
      await lock?.release();
    }
  });

  async function quote(
    kind: 'asap' | 'scheduled' | 'direct' = 'asap',
    categoryId = primary,
    market = { countryCode: 'SY', currency: 'SYP', city: 'Aleppo', lat: 36.2, lng: 37.16 },
  ) {
    const requestId = prefix + ++seq;
    const bidId = requestId + '-bid';
    await prisma.serviceRequest.create({
      data: {
        id: requestId,
        seekerUserId: customer,
        countryCode: market.countryCode,
        currency: market.currency,
        addressSnapshot: { country: market.countryCode, city: market.city },
        categoryId,
        locationCityKey: market.city.toLowerCase(),
        locationLat: market.lat,
        locationLng: market.lng,
        createdAt: new Date(Date.now() - 3_600_000),
        scheduleType: kind === 'scheduled' ? 'LATER' : 'ASAP',
        scheduledAt: kind === 'scheduled' ? new Date(Date.now() + 3600000) : null,
        targetProviderId: kind === 'direct' ? profile : null,
      },
    });
    await prisma.bid.create({
      data: {
        id: bidId,
        requestId,
        providerId: profile,
        amount: 12300,
        currency: market.currency,
        amountScale: 2,
        pricingType: 'FIXED',
      },
    });
    return () => bids.accept(customer, requestId, bidId);
  }
  async function finish() {
    const { booking } = await (await quote())();
    await worker.start(user, booking.id);
    await worker.complete(user, booking.id);
    return booking.id;
  }

  it('only books verified SYP offers in the deployed market and leaves old quotes intact', async () => {
    const old = await quote('asap', primary, {
      countryCode: 'SA',
      currency: 'SAR',
      city: 'Riyadh',
      lat: 24.7,
      lng: 46.7,
    });
    const current = await quote();
    const oldBid = await prisma.bid.findFirstOrThrow({
      where: { providerId: profile, currency: 'SAR' },
    });
    const runtime = jest.replaceProperty(process, 'env', {
      ...process.env,
      NODE_ENV: 'production',
      APP_ENV: 'prod',
    });
    try {
      await expect(old()).rejects.toMatchObject({
        status: 409,
        details: { reason: 'REQUEST_CURRENCY_MISMATCH' },
      });
      await expect(bids.listForRequest(customer, oldBid.requestId)).resolves.toMatchObject({
        items: [],
      });
      await expect(current()).resolves.toMatchObject({
        booking: { currency: 'SYP', amountScale: 2, priceAmount: 12300 },
      });
      expect(await prisma.booking.count({ where: { providerId: profile } })).toBe(1);
      expect(await prisma.bid.findUniqueOrThrow({ where: { id: oldBid.id } })).toEqual(oldBid);
    } finally {
      runtime.restore();
    }
  });

  it('one of two simultaneous Basic acceptances wins, the other bid stays pending', async () => {
    const offers = await Promise.all([quote(), quote()]);
    const results = await Promise.allSettled(offers.map((accept) => accept()));
    expect(results.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((x) => x.status === 'rejected')).toMatchObject({ reason: { status: 409 } });
    expect(await prisma.booking.count({ where: { providerId: profile } })).toBe(1);
    expect(await prisma.bid.count({ where: { providerId: profile, status: 'PENDING' } })).toBe(1);
    await expect((await quote('direct'))()).rejects.toMatchObject({ status: 409 });
  });

  it('rechecks the effective specialty before accepting a quote after downgrade', async () => {
    const accept = await quote('asap', secondary);
    await expect(accept()).rejects.toMatchObject({
      status: 409,
      details: { reason: 'PROVIDER_UNAVAILABLE' },
    });
    expect(await prisma.bid.count({ where: { providerId: profile, status: 'PENDING' } })).toBe(1);
    expect(await prisma.booking.count({ where: { providerId: profile } })).toBe(0);
    jest
      .spyOn(catalog, 'resolveAnnualPlan')
      .mockResolvedValue(await catalog.readAnnualPlan(prisma, 'pro_plus'));
    await expect(accept()).resolves.toMatchObject({
      booking: { execution: { state: 'reserved' } },
    });
  });

  it('reserves Saudi annual slots under the current plan without changing how the job is paid', async () => {
    const market = { countryCode: 'SA', currency: 'SAR', city: 'Riyadh', lat: 24.7, lng: 46.7 };
    await prisma.providerProfile.update({
      where: { id: profile },
      data: {
        annualEnrolled: true,
        serviceAreaCountryCode: market.countryCode,
        serviceAreaCity: market.city,
        serviceAreaCityKey: market.city.toLowerCase(),
        serviceAreaLat: market.lat,
        serviceAreaLng: market.lng,
      },
    });
    const accept = await quote('asap', secondary, market);
    await expect(accept()).rejects.toMatchObject({ details: { reason: 'PROVIDER_UNAVAILABLE' } });
    jest
      .spyOn(catalog, 'resolveAnnualPlan')
      .mockResolvedValue(await catalog.readAnnualPlan(prisma, 'pro'));
    const { booking } = await accept();
    expect(booking.currency).toBe('SAR');
    expect(booking.execution).toBeUndefined();
    for (let i = 0; i < 2; i++) {
      await expect((await quote('asap', primary, market))()).resolves.toMatchObject({
        booking: { currency: 'SAR' },
      });
    }
    await expect((await quote('asap', primary, market))()).rejects.toMatchObject({
      details: { reason: 'ACTIVE_JOB_CAPACITY_EXCEEDED' },
    });
  });

  it('rechecks the map delay and radius on edited requests, with no side effects on refusal', async () => {
    const accept = await quote();
    const update = (data: { createdAt?: Date; locationLat?: number }) =>
      prisma.serviceRequest.updateMany({ where: { seekerUserId: customer }, data });
    await update({ createdAt: new Date() });
    await expect(accept()).rejects.toMatchObject({ status: 409 });
    await update({ createdAt: new Date(Date.now() - 3_600_000), locationLat: 36.38 });
    await expect(accept()).rejects.toMatchObject({ status: 409 });
    expect(await prisma.booking.count({ where: { providerId: profile } })).toBe(0);
    await update({ locationLat: 36.2 });
    await expect(accept()).resolves.toMatchObject({
      booking: { execution: { state: 'reserved' } },
    });
  });

  it('pages only bookings occupying active slots, including legacy jobs and excluding pending confirmations', async () => {
    jest
      .spyOn(catalog, 'resolveAnnualPlan')
      .mockResolvedValue(await catalog.readAnnualPlan(prisma, 'business'));
    const legacy = (await (await quote())()).booking;
    await prisma.jobExecution.delete({ where: { bookingId: legacy.id } });
    const running = (await (await quote())()).booking;
    await worker.start(user, running.id);
    const reserved = (await (await quote('scheduled'))()).booking;
    const queued = (await (await quote('scheduled'))()).booking;
    expect(queued.execution?.state).toBe('queued');

    const first = await worker.list(user, { scope: 'active', limit: 1 });
    expect(first.items.map((row) => row.id)).toEqual([reserved.id]);
    expect(first.nextCursor).toBe(reserved.id);
    const rest = await worker.list(user, { scope: 'active', cursor: reserved.id });
    expect(rest.items.map((row) => row.id).sort()).toEqual([legacy.id, running.id].sort());
    expect(rest.nextCursor).toBeNull();

    await worker.complete(user, running.id);
    const next = await worker.list(user, { scope: 'active' });
    expect(next.items.map((row) => row.id).sort()).toEqual(
      [legacy.id, reserved.id, queued.id].sort(),
    );
    expect((await worker.list(user, {})).items).toHaveLength(4);
  });

  it('queues a private job, blocks start, promotes it after cash receipt, then confirms exactly once', async () => {
    // Exercise an administrator-configured single active slot.
    const plan = {
      ...(await catalog.readAnnualPlan(prisma, 'pro_plus')),
      maxConcurrentActiveJobs: 1,
    };
    jest.spyOn(catalog, 'resolveAnnualPlan').mockResolvedValue(plan);
    const first = (await (await quote())()).booking;
    const second = (await (await quote('direct'))()).booking;
    expect(second.execution?.state).toBe('queued');
    await expect((await quote('scheduled'))()).rejects.toMatchObject({ status: 409 });
    await expect(worker.start(user, second.id)).rejects.toMatchObject({ status: 409 });
    await worker.start(user, first.id);
    await expect(bookings.confirmCash(customer, first.id)).rejects.toMatchObject({ status: 409 });
    const result = await worker.complete(user, first.id);
    expect(result.booking.execution).toMatchObject({
      state: 'awaiting_customer_confirmation',
      paymentMethod: 'CASH',
      commissionAmountSyp: 0,
    });
    await expect(worker.complete(user, first.id)).rejects.toMatchObject({ status: 409 });
    expect((await worker.detail(user, second.id)).execution?.state).toBe('reserved');
    await worker.start(user, second.id);
    await expect(bookings.confirmCash(user, first.id)).rejects.toMatchObject({ status: 404 });
    const confirmations = await Promise.allSettled([
      bookings.confirmCash(customer, first.id),
      bookings.confirmCash(customer, first.id),
    ]);
    expect(confirmations.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect((await bookings.detail(customer, first.id)).execution?.state).toBe('completed');
    expect(
      (await prisma.providerProfile.findUniqueOrThrow({ where: { id: profile } })).completedJobs,
    ).toBe(1);
    expect(
      await prisma.notification.count({
        where: { resourceId: first.id, type: 'BOOKING_CASH_CONFIRMATION' },
      }),
    ).toBe(1);
  });

  it.each(['pro', 'pro_plus', 'business'] as const)(
    'reserves three %s slots and promotes scheduled work after customer cancellation',
    async (code) => {
      const plan = await catalog.readAnnualPlan(prisma, code);
      expect(plan.maxConcurrentActiveJobs).toBe(3);
      jest.spyOn(catalog, 'resolveAnnualPlan').mockResolvedValue(plan);
      const offers = await Promise.all([quote(), quote(), quote(), quote()]);
      const results = await Promise.allSettled(offers.map((accept) => accept()));
      expect(results.filter((x) => x.status === 'fulfilled')).toHaveLength(3);
      const queued = (await (await quote('scheduled'))()).booking;
      expect(queued.execution?.state).toBe('queued');
      const chosen = results.find((r) => r.status === 'fulfilled');
      if (!chosen || chosen.status !== 'fulfilled') throw new Error('Expected accepted quote');
      await bookings.cancel(customer, chosen.value.booking.id);
      expect((await worker.detail(user, queued.id)).execution?.state).toBe('reserved');
    },
  );

  it('starts a queued direct booking immediately after an upgrade without finishing the first job', async () => {
    const resolve = jest.spyOn(catalog, 'resolveAnnualPlan').mockResolvedValue({
      ...(await catalog.readAnnualPlan(prisma, 'pro_plus')),
      maxConcurrentActiveJobs: 1,
    });
    const first = (await (await quote())()).booking;
    await worker.start(user, first.id);
    const queued = (await (await quote('direct'))()).booking;
    expect(queued.execution?.state).toBe('queued');
    await expect(worker.start(user, queued.id)).rejects.toMatchObject({
      status: 409,
      details: { reason: 'ACTIVE_JOB_CAPACITY_EXCEEDED' },
    });

    resolve.mockResolvedValue(await catalog.readAnnualPlan(prisma, 'business'));
    const started = await worker.start(user, queued.id);
    expect(started.booking.execution?.state).toBe('in_progress');
    expect((await worker.detail(user, first.id)).execution?.state).toBe('in_progress');
    expect(
      await prisma.bookingEvent.count({
        where: { bookingId: queued.id, metadata: { path: ['execution'], equals: 'promoted' } },
      }),
    ).toBe(1);
  });

  it('respects queue order and the revised cap when queued jobs race for one new slot', async () => {
    const plan = {
      ...(await catalog.readAnnualPlan(prisma, 'pro')),
      maxConcurrentActiveJobs: 1,
      maxScheduledJobs: 2,
    };
    const resolve = jest.spyOn(catalog, 'resolveAnnualPlan').mockResolvedValue(plan);
    const active = (await (await quote())()).booking;
    await worker.start(user, active.id);
    const earlier = (await (await quote('scheduled'))()).booking;
    const later = (await (await quote('scheduled'))()).booking;
    expect([earlier.execution?.state, later.execution?.state]).toEqual(['queued', 'queued']);

    resolve.mockResolvedValue({ ...plan, version: plan.version + 1, maxConcurrentActiveJobs: 2 });
    const [last, first] = await Promise.allSettled([
      worker.start(user, later.id),
      worker.start(user, earlier.id),
    ]);
    expect(last).toMatchObject({ status: 'rejected', reason: { status: 409 } });
    expect(first).toMatchObject({ status: 'fulfilled' });
    expect((await worker.detail(user, earlier.id)).execution?.state).toBe('in_progress');
    expect((await worker.detail(user, later.id)).execution?.state).toBe('queued');
    expect(
      await prisma.booking.count({ where: { providerId: profile, status: 'IN_PROGRESS' } }),
    ).toBe(2);
  });

  it('preserves accepted reservations on downgrade while serializing starts at the lower limit', async () => {
    const plan = await catalog.readAnnualPlan(prisma, 'business');
    const resolve = jest.spyOn(catalog, 'resolveAnnualPlan').mockResolvedValue(plan);
    const first = (await (await quote())()).booking;
    const second = (await (await quote())()).booking;
    resolve.mockRestore();
    await worker.start(user, first.id);
    await expect(worker.start(user, second.id)).rejects.toMatchObject({ status: 409 });
    expect((await worker.detail(user, second.id)).execution?.state).toBe('reserved');
    await worker.complete(user, first.id);
    expect((await worker.start(user, second.id)).booking.execution?.state).toBe('in_progress');
  });

  it('does not close early or during a dispute, then auto-closes once across workers', async () => {
    const bookingId = await finish();
    expect(await bookings.autoCloseCash(bookingId)).toBe(false);
    await prisma.jobExecution.update({
      where: { bookingId },
      data: { autoCloseAt: new Date(Date.now() - 60000) },
    });
    const dispute = await prisma.dispute.create({
      data: { bookingId, openedById: customer, reason: 'Test dispute' },
    });
    await autoClose.runOnce();
    expect(await bookings.autoCloseCash(bookingId)).toBe(false);
    expect((await repo.cashJobMonitor()).deadlines).toContainEqual(
      expect.objectContaining({ bookingId, held: true }),
    );
    await prisma.dispute.update({ where: { id: dispute.id }, data: { status: 'CANCELLED' } });
    await Promise.all([autoClose.runOnce(), autoClose.runOnce()]);
    expect((await bookings.detail(customer, bookingId)).execution?.state).toBe('auto_closed');
    expect(
      await prisma.bookingEvent.count({
        where: {
          bookingId,
          type: 'BOOKING_STATUS_CHANGED',
          metadata: { path: ['to'], equals: 'COMPLETED' },
        },
      }),
    ).toBe(1);
  });
});
