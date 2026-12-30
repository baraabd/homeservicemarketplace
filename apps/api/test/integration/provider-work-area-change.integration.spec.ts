/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/no-explicit-any --
 * Prisma is loaded only inside the RUN_DB_INTEGRATION gate. The fixture uses
 * real PostgreSQL transactions, live role grants, audit and the outbox.
 */
import { clearOfferEvents } from '../support/marketplace-outbox';
import { instantMapPlan } from '../support/instant-map-plan';
import { Test } from '@nestjs/testing';
import { APP_FILTER, Reflector } from '@nestjs/core';
import {
  CanActivate,
  ExecutionContext,
  INestApplication,
  ValidationPipe,
  VersioningType,
} from '@nestjs/common';
import request from 'supertest';
import type { CreateProviderWorkAreaChangeRequest } from '@homeservicemarketplace/contracts';
import type { ProviderWorkAreaChangeService } from '../../src/modules/provider/work-area/work-area-change.service';
import { matchServiceArea } from '../../src/shared/geo/service-area';
import { fixturePrefix, registerLockedFixture } from '../support/db-isolation';

const d = process.env.RUN_DB_INTEGRATION === '1' ? describe : describe.skip;
const P = fixturePrefix('workarea');
const OWNER = `${P}owner`;
const OTHER = `${P}other`;
const ADMIN = `${P}admin`;
const PROFILE = `${P}profile`;
const published = {
  categoryId: `${P}category`,
  createdAt: new Date(0),
  targetProviderId: null,
  scheduledAt: null,
};
const REGISTRY = 'platform_supported_markets';
const PROVIDER_PATH = '/v1/me/provider/work-area-change';
const ADMIN_PATH = '/v1/admin/provider-work-area-changes';
const OLD = {
  countryCode: 'FI',
  city: 'Helsinki',
  lat: 60.1699,
  lng: 24.9384,
  radiusKm: 15,
  timezone: 'Europe/Helsinki',
};
const TARGET: CreateProviderWorkAreaChangeRequest = {
  expectedRevision: 0,
  countryCode: 'NO',
  city: 'Oslo',
  lat: 59.9139,
  lng: 10.7522,
  radiusKm: 25,
  reason: 'Moving my work to Oslo.',
};

class TestIdentityGuard implements CanActivate {
  canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest();
    const id = req.headers['x-test-user'];
    if (![OWNER, OTHER, ADMIN].includes(id)) return false;
    req.user = { id, roles: id === ADMIN ? ['admin'] : ['provider'] };
    return true;
  }
}
class PassGuard implements CanActivate {
  canActivate() {
    return true;
  }
}

const fixtureTimeoutMs = 60_000;
jest.setTimeout(fixtureTimeoutMs);

d('provider work-area review (real HTTP and PostgreSQL)', () => {
  let prisma: any;
  let service: ProviderWorkAreaChangeService;
  let notifications: any;
  let permissions: any;
  let defaults: any;
  let app: INestApplication;
  let http: any;
  let originalRegistry: any;
  let providerRole: any;
  let adminRole: any;
  let providers: any;
  let requests: any;
  let earnings: any;
  let requestRepo: any;

  async function markets(disableNorway = false) {
    const keep = originalRegistry.filter((m: any) => !['FI', 'NO', 'BR'].includes(m.countryCode));
    await prisma.platformSetting.update({
      where: { key: REGISTRY },
      data: {
        value: [
          ...keep,
          {
            countryCode: 'FI',
            enabled: true,
            displayNameKey: 'market.FI',
            defaultTimezone: OLD.timezone,
            bounds: { south: 59, north: 71, west: 19, east: 32 },
          },
          {
            countryCode: 'NO',
            enabled: !disableNorway,
            displayNameKey: 'market.NO',
            defaultTimezone: 'Europe/Oslo',
            bounds: { south: 58, north: 72, west: 4, east: 32 },
          },
          {
            countryCode: 'BR',
            enabled: true,
            displayNameKey: 'market.BR',
            timezones: ['America/Sao_Paulo', 'America/Manaus'],
          },
        ],
      },
    });
  }

  const getProfile = () => prisma.providerProfile.findUniqueOrThrow({ where: { id: PROFILE } });
  const getView = (who = OWNER) => request(http).get(PROVIDER_PATH).set('x-test-user', who);
  const propose = (
    body: Record<string, unknown> = TARGET as unknown as Record<string, unknown>,
    who = OWNER,
  ) => request(http).post(PROVIDER_PATH).set('x-test-user', who).send(body);
  const review = (id: string, action: 'approve' | 'reject' = 'approve', who = ADMIN) =>
    request(http)
      .post(`${ADMIN_PATH}/${id}/${action}`)
      .set('x-test-user', who)
      .send({ reason: 'Reviewed the requested operating area.' });
  const reasonOf = (res: any) => res.body.error?.details?.reason;
  const areaForMatching = (profile: any) => ({
    countryCode: profile.serviceAreaCountryCode,
    lat: profile.serviceAreaLat,
    lng: profile.serviceAreaLng,
    radiusKm: profile.serviceAreaRadiusKm,
    cityKey: profile.serviceAreaCityKey,
  });

  const profileView = () => request(http).get('/v1/me/provider/profile').set('x-test-user', OWNER);
  const feed = (query: Record<string, unknown> = {}) =>
    request(http).get('/v1/provider/available-requests').set('x-test-user', OWNER).query(query);
  const detail = (id: string) =>
    request(http).get(`/v1/provider/available-requests/${id}`).set('x-test-user', OWNER);
  const quote = (requestId: string, currency: string) =>
    request(http)
      .post('/v1/provider/bids')
      .set('x-test-user', OWNER)
      .send({ requestId, currency, amountDecimal: '125.25', pricingType: 'FIXED' });

  async function operatingCity(cityId = 'geonames-170063') {
    const city = await prisma.city.findUniqueOrThrow({ where: { id: cityId } });
    await prisma.providerProfile.update({
      where: { id: PROFILE },
      data: {
        serviceAreaCountryCode: city.countryCode,
        serviceAreaCountry: new Intl.DisplayNames(['en'], { type: 'region' }).of(city.countryCode),
        serviceAreaCity: city.labelEn,
        serviceAreaCityKey: city.labelEn.toLowerCase(),
        serviceAreaCityId: city.id,
        serviceAreaLat: null,
        serviceAreaLng: null,
      },
    });
    await prisma.serviceCategory.upsert({
      where: { id: `${P}category` },
      create: {
        id: `${P}category`,
        slug: `${P}category`,
        labelEn: 'Test work',
        labelAr: 'عمل',
        icon: 'wrench',
      },
      update: {},
    });
    await prisma.providerProfileServiceCategory.upsert({
      where: {
        providerProfileId_serviceCategoryId: {
          providerProfileId: PROFILE,
          serviceCategoryId: `${P}category`,
        },
      },
      create: { providerProfileId: PROFILE, serviceCategoryId: `${P}category` },
      update: {},
    });
    return city;
  }

  const createRequest = (
    country: string | null,
    city = 'Aleppo',
    extra: Record<string, unknown> = {},
  ) =>
    request(http)
      .post('/v1/me/requests')
      .set('x-test-user', OTHER)
      .send({
        categoryId: `${P}category`,
        scheduleType: 'ASAP',
        manualAddress: { line1: 'Synthetic service address', city, country },
        ...extra,
      });

  async function historicalRequest(suffix: string, over: Record<string, unknown> = {}) {
    return prisma.serviceRequest.create({
      data: {
        id: `${P}request-${suffix}`,
        seekerUserId: OTHER,
        categoryId: `${P}category`,
        status: 'OPEN_FOR_BIDS',
        scheduleType: 'ASAP',
        addressSnapshot: { line1: 'Original address', city: 'Aleppo', country: 'Syria' },
        locationCityKey: 'aleppo',
        currency: null,
        countryCode: null,
        ...over,
      },
    });
  }

  async function matchingRecipients(cityKey: string, countryCode = 'SY') {
    const {
      RequestAvailableAudience,
    } = require('../../src/modules/requests/outbox/request-available.handler');
    // Isolate only work-capability decisions. Both PostgreSQL candidate
    // selection and the exact location decision are production implementations.
    const audience = new RequestAvailableAudience(providers, {
      marketplaceCandidateWhere: () => ({ status: 'ACTIVE' }),
      holdersAmong: async (ids: string[]) => new Set(ids),
    });
    const location = { cityKey, countryCode, lat: null, lng: null };
    return prisma.$transaction(async (tx: any) => {
      const candidates = await audience.candidates(
        {
          categoryId: `${P}category`,
          location,
          excludeSeekerUserId: OTHER,
          take: 100,
          onlyUserIds: [OWNER],
        },
        tx,
      );
      return (await audience.decide(candidates, location, OTHER, tx, published)).map(
        (row: any) => row.userId,
      );
    });
  }

  async function completedBooking(suffix: string, currency: string, amount: number) {
    const row = await historicalRequest(`completed-${suffix}`, { status: 'COMPLETED' });
    const bid = await prisma.bid.create({
      data: {
        id: `${P}bid-${suffix}`,
        requestId: row.id,
        providerId: PROFILE,
        amount,
        currency,
        amountScale: 2,
        pricingType: 'FIXED',
        status: 'ACCEPTED',
      },
    });
    return prisma.booking.create({
      data: {
        id: `${P}booking-${suffix}`,
        requestId: row.id,
        bidId: bid.id,
        seekerUserId: OTHER,
        providerId: PROFILE,
        status: 'COMPLETED',
        priceAmount: amount,
        currency,
        amountScale: 2,
      },
    });
  }

  async function clean() {
    if (!prisma) return;
    const requestRows = await prisma.serviceRequest.findMany({
      where: { seekerUserId: { startsWith: P } },
      select: { id: true },
    });
    const notices = await prisma.notification.findMany({
      where: { userId: { startsWith: P } },
      select: { id: true },
    });
    await clearOfferEvents(prisma, { seekerUserId: { startsWith: P } });
    await prisma.outboxEvent.deleteMany({
      where: {
        OR: [
          { aggregateType: 'Notification', aggregateId: { in: notices.map((n: any) => n.id) } },
          {
            aggregateType: 'ServiceRequest',
            aggregateId: { in: requestRows.map((r: any) => r.id) },
          },
        ],
      },
    });
    await prisma.auditEvent.deleteMany({ where: { userId: { startsWith: P } } });
    await prisma.serviceRequest.deleteMany({
      where: { OR: [{ id: { startsWith: P } }, { seekerUserId: { startsWith: P } }] },
    });
    await prisma.providerProfile.deleteMany({ where: { id: { startsWith: P } } });
    await prisma.city.deleteMany({ where: { id: { startsWith: P } } });
    await prisma.user.deleteMany({ where: { id: { startsWith: P } } });
    await prisma.serviceCategory.deleteMany({ where: { id: { startsWith: P } } });
  }

  registerLockedFixture(
    [
      { resource: 'providerLifecycle', mode: 'shared' },
      { resource: 'outbox', mode: 'shared' },
      { resource: 'serviceRequests', mode: 'shared' },
      { resource: 'marketRegistry', mode: 'exclusive' },
    ],
    fixtureTimeoutMs,
    setup,
    teardown,
  );

  async function setup() {
    prisma = require('@homeservicemarketplace/database').prisma;
    const { PrismaService } = require('../../src/infrastructure/prisma/prisma.service');
    const { TransactionRunner } = require('../../src/infrastructure/prisma/transaction.runner');
    const {
      PlatformSettingRepository,
    } = require('../../src/infrastructure/persistence/settings/platform-setting.repository');
    const { RoleRepository } = require('../../src/infrastructure/persistence/iam/role.repository');
    const { UserRepository } = require('../../src/infrastructure/persistence/iam/user.repository');
    const {
      ProviderProfileRepository,
    } = require('../../src/infrastructure/persistence/bids/provider-profile.repository');
    const {
      ServiceCategoryRepository,
    } = require('../../src/infrastructure/persistence/services/service-category.repository');
    const {
      AuditEventRepository,
    } = require('../../src/infrastructure/persistence/iam/audit-event.repository');
    const { AuditService } = require('../../src/modules/iam/audit/audit.service');
    const {
      NotificationRepository,
    } = require('../../src/infrastructure/persistence/notifications/notification.repository');
    const { OutboxRepository } = require('../../src/infrastructure/outbox/outbox.repository');
    const {
      NotificationsService,
    } = require('../../src/modules/notifications/notifications.service');
    const {
      PermissionResolverService,
    } = require('../../src/modules/iam/authorization/services/permission-resolver.service');
    const {
      MarketRegistryService,
    } = require('../../src/modules/provider/onboarding/market/market-registry.service');
    const {
      ProviderOnboardingDefaultsService,
    } = require('../../src/modules/provider/onboarding/market/onboarding-defaults.service');
    const {
      ProviderWorkAreaChangeService: ChangeService,
    } = require('../../src/modules/provider/work-area/work-area-change.service');
    const {
      ProviderWorkAreaChangeController,
    } = require('../../src/modules/provider/work-area/work-area-change.controller');
    const {
      AdminWorkAreaChangeController,
    } = require('../../src/modules/provider/work-area/admin-work-area-change.controller');
    const { ProviderService } = require('../../src/modules/provider/provider.service');
    const { ProviderController } = require('../../src/modules/provider/provider.controller');
    const {
      ProviderOnboardingService,
    } = require('../../src/modules/provider/onboarding/provider-onboarding.service');
    const {
      ProviderCapabilityService,
    } = require('../../src/modules/provider/capability/provider-capability.service');
    const {
      ProviderCapabilityGuard,
    } = require('../../src/modules/provider/guards/provider-capability.guard');
    const { JwtAuthGuard } = require('../../src/modules/iam/authentication/guards/jwt-auth.guard');
    const { CsrfGuard } = require('../../src/modules/iam/authentication/guards/csrf.guard');
    const { AllExceptionsFilter } = require('../../src/infrastructure/http/all-exceptions.filter');
    const {
      ProviderWorkAreaCitiesController,
    } = require('../../src/modules/provider/work-area/work-area-cities.controller');
    const {
      ProviderWorkAreaCitiesService,
    } = require('../../src/modules/provider/work-area/work-area-cities.service');
    const { RequestsController } = require('../../src/modules/requests/requests.controller');
    const { RequestsService } = require('../../src/modules/requests/requests.service');
    const {
      ProviderBidsController,
    } = require('../../src/modules/provider/bids/provider-bids.controller');
    const {
      ProviderBidsService,
    } = require('../../src/modules/provider/bids/provider-bids.service');
    const {
      AvailableRequestsController,
    } = require('../../src/modules/provider/available-requests/available-requests.controller');
    const {
      AvailableRequestsService,
    } = require('../../src/modules/provider/available-requests/available-requests.service');
    const {
      ProviderActiveGuard,
    } = require('../../src/modules/provider/guards/provider-active.guard');
    const { BidRepository } = require('../../src/infrastructure/persistence/bids/bid.repository');
    const {
      ServiceRequestRepository,
    } = require('../../src/infrastructure/persistence/requests/service-request.repository');
    const {
      ServiceRequestEventRepository,
    } = require('../../src/infrastructure/persistence/requests/service-request-event.repository');
    const {
      AddressRepository,
    } = require('../../src/infrastructure/persistence/addresses/address.repository');
    const {
      BookingRepository,
    } = require('../../src/infrastructure/persistence/bookings/booking.repository');
    const { RequestMediaService } = require('../../src/modules/media/request-media.service');
    const {
      ProviderEarningsService,
    } = require('../../src/modules/provider/wallet/provider-earnings.service');
    const db = { client: prisma };
    const tx = new TransactionRunner(db);
    const settings = new PlatformSettingRepository(db);
    const roles = new RoleRepository(db);
    const audit = new AuditService(new AuditEventRepository(db));
    const registry = new MarketRegistryService(settings);
    notifications = new NotificationsService(
      new NotificationRepository(db),
      new OutboxRepository(db),
      tx,
    );
    permissions = new PermissionResolverService(roles, {}, {});
    defaults = new ProviderOnboardingDefaultsService(db);
    service = new ChangeService(
      db,
      tx,
      registry,
      settings,
      audit,
      notifications,
      permissions,
      defaults,
    );
    const profiles = new ProviderService(
      new UserRepository(db),
      roles,
      new ProviderProfileRepository(db),
      new ServiceCategoryRepository(db),
      tx,
      audit,
      registry,
      settings,
    );
    providers = new ProviderProfileRepository(db);
    requestRepo = new ServiceRequestRepository(db);
    const events = new ServiceRequestEventRepository(db);
    const bidRepo = new BidRepository(db);
    const categories = new ServiceCategoryRepository(db);
    requests = new RequestsService(
      requestRepo,
      events,
      new AddressRepository(db),
      categories,
      tx,
      new OutboxRepository(db),
      new RequestMediaService(db, {}, {}),
    );
    const bids = new ProviderBidsService(
      providers,
      bidRepo,
      requestRepo,
      events,
      notifications,
      tx,
      new ProviderCapabilityService(db, { get: () => false }),
    );
    earnings = new ProviderEarningsService(providers, new BookingRepository(db));
    const moduleRef = await Test.createTestingModule({
      controllers: [
        ProviderWorkAreaChangeController,
        AdminWorkAreaChangeController,
        ProviderController,
        ProviderWorkAreaCitiesController,
        RequestsController,
        ProviderBidsController,
        AvailableRequestsController,
      ],
      providers: [
        Reflector,
        { provide: PrismaService, useValue: db },
        { provide: ChangeService, useValue: service },
        { provide: ProviderService, useValue: profiles },
        {
          provide: ProviderWorkAreaCitiesService,
          useValue: new ProviderWorkAreaCitiesService(db, registry),
        },
        { provide: RequestsService, useValue: requests },
        { provide: ProviderBidsService, useValue: bids },
        {
          provide: AvailableRequestsService,
          useValue: new AvailableRequestsService(providers, requestRepo, bidRepo, categories, db),
        },
        { provide: ProviderOnboardingService, useValue: {} },
        { provide: PermissionResolverService, useValue: permissions },
        { provide: APP_FILTER, useValue: new AllExceptionsFilter({ isProduction: false }) },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useClass(TestIdentityGuard)
      .overrideGuard(CsrfGuard)
      .useClass(PassGuard)
      .overrideGuard(ProviderCapabilityGuard)
      .useClass(PassGuard)
      .overrideGuard(ProviderActiveGuard)
      .useClass(PassGuard)
      .compile();
    app = moduleRef.createNestApplication();
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();
    http = app.getHttpServer();
    originalRegistry = (
      await prisma.platformSetting.findUniqueOrThrow({ where: { key: REGISTRY } })
    ).value;
    providerRole = await prisma.role.findUniqueOrThrow({ where: { name: 'provider' } });
    adminRole = await prisma.role.findUniqueOrThrow({ where: { name: 'admin' } });
  }

  beforeEach(async () => {
    instantMapPlan(P);
    await clean();
    await markets();
    for (const id of [OWNER, OTHER, ADMIN]) {
      await prisma.user.create({
        data: {
          id,
          email: `${id}@example.test`,
          firstName: 'Work',
          lastName: 'Area',
          status: 'ACTIVE',
          isActive: true,
          userRoles: { create: { roleId: id === ADMIN ? adminRole.id : providerRole.id } },
        },
      });
    }
    await prisma.city.create({
      data: {
        id: `${P}helsinki`,
        cityKey: `${P}helsinki`,
        labelEn: 'Helsinki',
        labelAr: 'هلسنكي',
        countryCode: 'FI',
      },
    });
    await prisma.city.createMany({
      data: [
        { id: `${P}oslo`, cityKey: 'oslo', labelEn: 'Oslo', labelAr: 'أوسلو', countryCode: 'NO' },
        {
          id: `${P}bergen`,
          cityKey: 'bergen',
          labelEn: 'Bergen',
          labelAr: 'برغن',
          countryCode: 'NO',
        },
        {
          id: `${P}turku`,
          cityKey: 'turku',
          labelEn: 'Turku',
          labelAr: 'توركو',
          countryCode: 'FI',
        },
        {
          id: `${P}manaus`,
          cityKey: 'manaus',
          labelEn: 'Manaus',
          labelAr: 'ماناوس',
          countryCode: 'BR',
        },
      ],
    });
    await prisma.providerProfile.create({
      data: {
        id: PROFILE,
        userId: OWNER,
        displayName: 'Area provider',
        initials: 'AP',
        status: 'ACTIVE',
        onboardingState: 'ACCEPTED',
        standingState: 'GOOD',
        serviceAreaCountryCode: OLD.countryCode,
        serviceAreaCountry: 'Finland',
        serviceAreaCity: OLD.city,
        serviceAreaCityKey: 'helsinki',
        serviceAreaLat: OLD.lat,
        serviceAreaLng: OLD.lng,
        serviceAreaRadiusKm: OLD.radiusKm,
        onboardingDraft: {
          create: {
            currentStep: 'REVIEW',
            policyVersion: 'test',
            data: { timezone: OLD.timezone },
          },
        },
        availabilityIntervals: {
          create: { dayOfWeek: 1, startMinute: 540, endMinute: 1020, timezone: OLD.timezone },
        },
        serviceAreas: { create: { cityId: `${P}helsinki` } },
      },
    });
    await prisma.providerProfile.create({
      data: {
        id: `${P}other-profile`,
        userId: OTHER,
        displayName: 'Other provider',
        initials: 'OP',
        status: 'ACTIVE',
        onboardingState: 'ACCEPTED',
      },
    });
  });

  afterEach(() => jest.restoreAllMocks());

  async function teardown() {
    try {
      await clean();
      if (originalRegistry)
        await prisma.platformSetting.update({
          where: { key: REGISTRY },
          data: { value: originalRegistry },
        });
    } finally {
      try {
        await app?.close();
      } finally {
        await prisma?.$disconnect();
      }
    }
  }

  it('keeps the approved area and matching until review, then commits the approved area, timezone, audit and notification together', async () => {
    const req = await prisma.serviceRequest.create({
      data: {
        id: `${P}booked-request`,
        seekerUserId: OTHER,
        status: 'BOOKED',
        scheduleType: 'LATER',
        scheduledAt: new Date('2027-01-03T10:00:00Z'),
        addressSnapshot: { city: OLD.city, countryCode: OLD.countryCode },
        locationLat: OLD.lat,
        locationLng: OLD.lng,
        locationCityKey: 'helsinki',
      },
    });
    const bid = await prisma.bid.create({
      data: {
        id: `${P}booked-bid`,
        requestId: req.id,
        providerId: PROFILE,
        amount: 10000,
        currency: 'SAR',
        amountScale: 2,
        pricingType: 'FIXED',
        status: 'ACCEPTED',
      },
    });
    const booking = await prisma.booking.create({
      data: {
        id: `${P}booking`,
        requestId: req.id,
        bidId: bid.id,
        seekerUserId: OTHER,
        providerId: PROFILE,
        scheduledAt: req.scheduledAt,
        priceAmount: 10000,
        currency: 'SAR',
        amountScale: 2,
      },
    });
    const response = await propose();
    expect(response.status).toBe(200);
    expect(response.body.current).toMatchObject(OLD);
    expect(response.body.pending.requested).toMatchObject({
      city: 'Oslo',
      countryCode: 'NO',
      timezone: 'Europe/Oslo',
    });
    const pending = await getProfile();
    expect(
      matchServiceArea(areaForMatching(pending), {
        lat: OLD.lat,
        lng: OLD.lng,
        cityKey: 'helsinki',
        countryCode: 'FI',
      }).matches,
    ).toBe(true);
    expect(
      matchServiceArea(areaForMatching(pending), {
        lat: TARGET.lat!,
        lng: TARGET.lng!,
        cityKey: 'oslo',
        countryCode: 'NO',
      }).matches,
    ).toBe(false);
    expect((await review(response.body.pending.id)).status).toBe(200);
    const approved = await getProfile();
    expect(approved).toMatchObject({
      serviceAreaCountryCode: 'NO',
      serviceAreaCity: 'Oslo',
      serviceAreaCityKey: 'oslo',
      serviceAreaLat: TARGET.lat,
      serviceAreaLng: TARGET.lng,
      serviceAreaRadiusKm: 25,
      serviceAreaRevision: 1,
      status: 'ACTIVE',
      onboardingState: 'ACCEPTED',
    });
    expect(
      matchServiceArea(areaForMatching(approved), {
        lat: TARGET.lat!,
        lng: TARGET.lng!,
        cityKey: 'oslo',
        countryCode: 'NO',
      }).matches,
    ).toBe(true);
    expect(
      matchServiceArea(areaForMatching(approved), {
        lat: OLD.lat,
        lng: OLD.lng,
        cityKey: 'helsinki',
        countryCode: 'FI',
      }).matches,
    ).toBe(false);
    expect(await prisma.providerServiceArea.count({ where: { providerProfileId: PROFILE } })).toBe(
      0,
    );
    expect(
      await prisma.providerAvailabilityInterval.findFirst({
        where: { providerProfileId: PROFILE },
      }),
    ).toMatchObject({ startMinute: 540, endMinute: 1020, timezone: 'Europe/Oslo' });
    expect(await prisma.booking.findUnique({ where: { id: booking.id } })).toEqual(booking);
    expect(await prisma.serviceRequest.findUnique({ where: { id: req.id } })).toEqual(req);
    expect(
      await prisma.providerWorkAccessGrant.count({ where: { providerProfileId: PROFILE } }),
    ).toBe(0);
    const saved = await getView();
    expect(saved.body).toMatchObject({
      current: { city: 'Oslo', countryCode: 'NO', timezone: 'Europe/Oslo' },
      revision: 1,
      pending: null,
      latest: { status: 'APPROVED' },
    });
    const profileRead = await request(http)
      .get('/v1/me/provider/profile')
      .set('x-test-user', OWNER);
    expect(profileRead.body.profile).toMatchObject({
      serviceAreaCity: 'Oslo',
      serviceAreaCountryCode: 'NO',
      serviceAreaRevision: 1,
    });
    expect(
      await prisma.auditEvent.count({
        where: { userId: ADMIN, type: 'ADMIN_WORK_AREA_CHANGE_APPROVED' },
      }),
    ).toBe(1);
    const notices = await prisma.notification.findMany({ where: { userId: OWNER } });
    expect(notices).toHaveLength(1);
    expect(
      await prisma.outboxEvent.count({
        where: { aggregateId: notices[0].id, eventType: 'notification.created' },
      }),
    ).toBe(1);
  });

  it('keeps rejected proposals out of the active profile and records the decision reason', async () => {
    const result = await propose();
    expect((await review(result.body.pending.id, 'reject')).status).toBe(200);
    expect((await getView()).body).toMatchObject({
      current: OLD,
      revision: 0,
      pending: null,
      latest: { status: 'REJECTED', decisionReason: 'Reviewed the requested operating area.' },
    });
  });

  it('makes identical concurrent proposals idempotent, including the audit record', async () => {
    const results = await Promise.all([
      service.request(OWNER, TARGET),
      service.request(OWNER, TARGET),
    ]);
    expect(results[0].pending?.id).toBe(results[1].pending?.id);
    expect(
      await prisma.providerWorkAreaChange.count({
        where: { providerProfileId: PROFILE, status: 'PENDING' },
      }),
    ).toBe(1);
    expect(
      await prisma.auditEvent.count({
        where: { userId: OWNER, type: 'PROVIDER_WORK_AREA_CHANGE_REQUESTED' },
      }),
    ).toBe(1);
  });

  it('permits one pending request under concurrent different proposals and enforces the partial unique index', async () => {
    const results = await Promise.allSettled([
      service.request(OWNER, TARGET),
      service.request(OWNER, { ...TARGET, city: 'Bergen' }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const failed = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(failed.reason).toMatchObject({ status: 409 });
    const pending = await prisma.providerWorkAreaChange.findFirstOrThrow({
      where: { providerProfileId: PROFILE, status: 'PENDING' },
    });
    await expect(
      prisma.providerWorkAreaChange.create({
        data: {
          providerProfileId: PROFILE,
          baseRevision: 0,
          previousArea: pending.previousArea,
          countryCode: 'NO',
          city: 'Bergen',
          radiusKm: 25,
          timezone: 'Europe/Oslo',
          reason: 'Another pending change.',
        },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('makes concurrent duplicate approval idempotent with one revision and one notification', async () => {
    const view = await service.request(OWNER, TARGET);
    const id = view.pending!.id;
    await Promise.all([
      service.decide(ADMIN, id, 'APPROVED', 'Approved relocation.'),
      service.decide(ADMIN, id, 'APPROVED', 'Retried relocation.'),
    ]);
    expect((await getProfile()).serviceAreaRevision).toBe(1);
    expect(await prisma.notification.count({ where: { userId: OWNER } })).toBe(1);
    expect(
      await prisma.auditEvent.count({
        where: { userId: ADMIN, type: 'ADMIN_WORK_AREA_CHANGE_APPROVED' },
      }),
    ).toBe(1);
    await expect(
      service.decide(ADMIN, id, 'REJECTED', 'Opposing stale decision.'),
    ).rejects.toMatchObject({ status: 409 });
  });

  it.each(['reject', 'cancel'] as const)(
    'serializes competing approval and %s into one terminal decision',
    async (opponent) => {
      const view = await service.request(OWNER, TARGET);
      const id = view.pending!.id;
      const results = await Promise.allSettled([
        service.decide(ADMIN, id, 'APPROVED', 'Reviewed relocation.'),
        opponent === 'cancel'
          ? service.cancel(OWNER, id)
          : service.decide(ADMIN, id, 'REJECTED', 'Declined relocation.'),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(
        (results.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason,
      ).toMatchObject({ status: 409 });
      const row = await prisma.providerWorkAreaChange.findUniqueOrThrow({ where: { id } });
      expect((await getProfile()).serviceAreaRevision).toBe(row.status === 'APPROVED' ? 1 : 0);
    },
  );

  it('scopes cancellation to the owner, allows idempotent cancel, and allows a later new proposal', async () => {
    const view = await service.request(OWNER, TARGET);
    await expect(service.cancel(OTHER, view.pending!.id)).rejects.toMatchObject({ status: 404 });
    await service.cancel(OWNER, view.pending!.id);
    await service.cancel(OWNER, view.pending!.id);
    const next = await service.request(OWNER, TARGET);
    expect(next.pending!.id).not.toBe(view.pending!.id);
    expect(next.current).toMatchObject(OLD);
  });

  it('rejects a stale base revision before applying an approval', async () => {
    const view = await service.request(OWNER, TARGET);
    await prisma.providerProfile.update({
      where: { id: PROFILE },
      data: { serviceAreaRevision: { increment: 1 } },
    });
    await expect(
      service.decide(ADMIN, view.pending!.id, 'APPROVED', 'Stale review.'),
    ).rejects.toMatchObject({ status: 409, details: { reason: 'WORK_AREA_REVISION_CHANGED' } });
    expect((await getProfile()).serviceAreaCity).toBe(OLD.city);
    expect((await getView()).body.pending.status).toBe('PENDING');
  });

  it('revalidates a market disabled after submission and leaves the proposal available for rejection', async () => {
    const view = await service.request(OWNER, TARGET);
    await markets(true);
    const decision = await review(view.pending!.id);
    expect(decision.status).toBe(400);
    expect(reasonOf(decision)).toBe('MARKET_NOT_SUPPORTED');
    expect((await getProfile()).serviceAreaRevision).toBe(0);
    expect((await review(view.pending!.id, 'reject')).status).toBe(200);
  });

  it('rolls back area, request, hours and audit when notification persistence fails', async () => {
    const view = await service.request(OWNER, TARGET);
    jest
      .spyOn(notifications, 'createForUser')
      .mockRejectedValueOnce(new Error('Fixture persistence failure'));
    await expect(
      service.decide(ADMIN, view.pending!.id, 'APPROVED', 'Reviewed relocation.'),
    ).rejects.toThrow('Fixture persistence failure');
    expect((await getProfile()).serviceAreaRevision).toBe(0);
    expect((await getView()).body).toMatchObject({ current: OLD, pending: { status: 'PENDING' } });
    expect(await prisma.auditEvent.count({ where: { userId: ADMIN } })).toBe(0);
    expect(await prisma.notification.count({ where: { userId: OWNER } })).toBe(0);
    expect(await prisma.providerServiceArea.count({ where: { providerProfileId: PROFILE } })).toBe(
      1,
    );
  });

  it('checks live administrator membership and forbids self approval', async () => {
    const view = await service.request(OWNER, TARGET);
    expect((await review(view.pending!.id, 'approve', OWNER)).status).toBe(403);
    await prisma.userRole.create({ data: { userId: OWNER, roleId: adminRole.id } });
    await expect(
      service.decide(OWNER, view.pending!.id, 'APPROVED', 'Approving myself.'),
    ).rejects.toMatchObject({ status: 403 });
    await prisma.userRole.delete({
      where: { userId_roleId: { userId: ADMIN, roleId: adminRole.id } },
    });
    expect((await review(view.pending!.id)).status).toBe(403);
    expect((await getProfile()).serviceAreaRevision).toBe(0);
  });

  it('reports read-only queue permissions and refuses decisions without the current write grant', async () => {
    const view = await service.request(OWNER, TARGET);
    jest.spyOn(permissions, 'resolveFreshForUser').mockResolvedValue(new Set(['user:read:any']));
    const list = await request(http).get(ADMIN_PATH).set('x-test-user', ADMIN);
    expect(list.status).toBe(200);
    expect(list.body.canDecide).toBe(false);
    expect(list.body.items.some((item: any) => item.id === view.pending!.id)).toBe(true);
    expect(
      list.body.items.find((item: any) => item.id === view.pending!.id).availableActions,
    ).toEqual([]);
    expect((await review(view.pending!.id)).status).toBe(403);
  });

  it('scopes pending decisions and paginated history to the opened provider dossier', async () => {
    const first = await service.request(OWNER, TARGET);
    await service.decide(ADMIN, first.pending!.id, 'REJECTED', 'Please correct the city.');
    const second = await service.request(OWNER, TARGET);
    await service.decide(ADMIN, second.pending!.id, 'REJECTED', 'Please confirm your move date.');
    const active = await service.request(OWNER, TARGET);
    const unrelated = await service.request(OTHER, TARGET);
    const scoped = (query: Record<string, unknown> = {}) =>
      request(http)
        .get(ADMIN_PATH)
        .set('x-test-user', ADMIN)
        .query({ providerProfileId: PROFILE, ...query });

    const pending = await scoped();
    expect(pending.status).toBe(200);
    expect(pending.body.items.map((row: any) => row.id)).toEqual([active.pending!.id]);
    expect(pending.body.items[0].availableActions).toEqual(['APPROVE', 'REJECT']);
    expect(pending.body.items[0]).not.toHaveProperty('providerUserId');
    const page1 = await scoped({ status: 'REJECTED', take: 1 });
    expect(page1.status).toBe(200);
    expect(page1.body.items).toHaveLength(1);
    expect(page1.body.items[0].availableActions).toEqual([]);
    expect(page1.body.nextCursor).toBeTruthy();
    const page2 = await scoped({ status: 'REJECTED', take: 1, cursor: page1.body.nextCursor });
    expect(page2.status).toBe(200);
    expect(page2.body.items).toHaveLength(1);
    expect(new Set([...page1.body.items, ...page2.body.items].map((row: any) => row.id))).toEqual(
      new Set([first.pending!.id, second.pending!.id]),
    );
    expect(page2.body.nextCursor).toBeNull();
    expect(
      (await scoped({ providerProfileId: `${P}other-profile` })).body.items.map(
        (row: any) => row.id,
      ),
    ).toEqual([unrelated.pending!.id]);
    expect((await scoped({ providerProfileId: `${P}missing-profile` })).body.items).toEqual([]);
    expect((await scoped({ providerProfileId: '' })).status).toBe(400);
    expect((await scoped({ providerProfileId: 'x'.repeat(101) })).status).toBe(400);
    expect(
      (
        await request(http)
          .get(ADMIN_PATH)
          .set('x-test-user', OTHER)
          .query({ providerProfileId: PROFILE })
      ).status,
    ).toBe(403);
  });

  it('does not advertise a decision on an administrator’s own work-area request', async () => {
    const own = await service.request(OWNER, TARGET);
    await prisma.userRole.create({ data: { userId: OWNER, roleId: adminRole.id } });
    const ownQueue = await service.list(OWNER, { providerProfileId: PROFILE });
    expect(ownQueue.items.find((row) => row.id === own.pending!.id)?.availableActions).toEqual([]);
    await expect(
      service.decide(OWNER, own.pending!.id, 'APPROVED', 'Self review attempt.'),
    ).rejects.toMatchObject({ status: 403 });
    expect((await getProfile()).serviceAreaRevision).toBe(0);
  });

  it('blocks legacy profile edits and automatic radius defaults for accepted work areas', async () => {
    const result = await request(http)
      .patch('/v1/me/provider/profile')
      .set('x-test-user', OWNER)
      .send({ serviceAreaCity: 'Oslo' });
    expect(result.status).toBe(409);
    expect(reasonOf(result)).toBe('WORK_AREA_CHANGE_REQUIRES_APPROVAL');
    await prisma.providerOnboardingDraft.update({
      where: { providerProfileId: PROFILE },
      data: {
        data: {
          timezone: OLD.timezone,
          v2DerivedRadius: {
            countryCode: 'FI',
            basedOn: 'CAR',
            policyVersion: 'old',
            km: 15,
            at: new Date().toISOString(),
          },
        },
      },
    });
    await defaults.apply(PROFILE, {
      suggestedTitle: null,
      radius: { suggestedKm: 40, basedOn: 'CAR', countryCode: 'FI', policyVersion: 'new' },
    });
    expect((await getProfile()).serviceAreaRadiusKm).toBe(15);
  });

  it('handles active legacy profiles without a draft or coordinates through explicit review', async () => {
    await prisma.providerOnboardingDraft.delete({ where: { providerProfileId: PROFILE } });
    await prisma.providerAvailabilityInterval.deleteMany({ where: { providerProfileId: PROFILE } });
    await prisma.providerProfile.update({
      where: { id: PROFILE },
      data: {
        onboardingState: 'DRAFT',
        serviceAreaCountryCode: null,
        serviceAreaCountry: null,
        serviceAreaCity: null,
        serviceAreaCityKey: null,
        serviceAreaLat: null,
        serviceAreaLng: null,
        serviceAreaRadiusKm: null,
      },
    });
    const view = await service.request(OWNER, { ...TARGET, lat: null, lng: null });
    expect(view.current.city).toBeNull();
    await service.decide(ADMIN, view.pending!.id, 'APPROVED', 'Approved first area.');
    const accepted = await service.get(OWNER);
    expect(accepted.current).toMatchObject({
      countryCode: 'NO',
      city: 'Oslo',
      lat: null,
      lng: null,
      timezone: 'Europe/Oslo',
    });
  });

  it('does not reuse the previous city coordinates when a new city is proposed without a pin', async () => {
    const view = await service.request(OWNER, {
      ...TARGET,
      countryCode: 'FI',
      city: 'Turku',
      lat: undefined,
      lng: undefined,
    });
    expect(view.pending!.requested).toMatchObject({ lat: null, lng: null });
    await service.decide(ADMIN, view.pending!.id, 'APPROVED', 'Approved city change.');
    expect((await service.get(OWNER)).current).toMatchObject({
      city: 'Turku',
      lat: null,
      lng: null,
    });
  });

  it.each([
    ['unknown country', { countryCode: 'ZZ' }],
    ['disabled country', { countryCode: 'US' }],
    ['blank city', { city: '  ' }],
    ['control characters in city', { city: 'Oslo\nOther' }],
    ['partial coordinates', { lat: null }],
    ['point outside market', { lat: 20, lng: 25 }],
    ['fractional radius', { radiusKm: 10.5 }],
    ['radius above policy', { radiusKm: 500 }],
    ['foreign timezone', { timezone: 'Asia/Riyadh' }],
    ['short reason', { reason: 'x' }],
    ['injected approval', { status: 'APPROVED' }],
    ['injected owner', { userId: OTHER }],
  ])('rejects %s without creating a proposal', async (_label, over) => {
    const result = await propose({ ...TARGET, ...over });
    expect(result.status).toBe(400);
    expect(
      await prisma.providerWorkAreaChange.count({ where: { providerProfileId: PROFILE } }),
    ).toBe(0);
  });

  it('requires an explicit zone for a multi-zone country and accepts an allowed selection', async () => {
    const body = { ...TARGET, countryCode: 'BR', city: 'Manaus', lat: null, lng: null };
    const missing = await propose(body);
    expect(missing.status).toBe(400);
    expect(reasonOf(missing)).toBe('TIMEZONE_REQUIRED');
    const accepted = await propose({ ...body, timezone: 'America/Manaus' });
    expect(accepted.status).toBe(200);
    expect(accepted.body.pending.requested.timezone).toBe('America/Manaus');
  });

  it('serves a country-scoped source catalog to accepted providers without guessing missing cities', async () => {
    const sy = await request(http)
      .get('/v1/me/provider/work-area-cities?countryCode=SY')
      .set('x-test-user', OWNER);
    expect(sy.status).toBe(200);
    expect(sy.body).toMatchObject({ countryCode: 'SY', catalogAvailable: true });
    expect(sy.body.cities).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'geonames-170063',
          nameEn: 'Aleppo',
          nameAr: 'حلب',
          lat: expect.any(Number),
          lng: expect.any(Number),
        }),
        expect.objectContaining({ id: 'geonames-170654', nameEn: 'Damascus' }),
      ]),
    );
    expect(sy.body.cities.some((city: any) => city.id === 'geonames-108410')).toBe(false);
    const missing = await propose({
      ...TARGET,
      countryCode: 'SY',
      city: 'Unlisted synthetic town',
      lat: null,
      lng: null,
    });
    expect(missing.status).toBe(400);
    expect(reasonOf(missing)).toBe('CITY_NOT_IN_CATALOG');
    expect((await getProfile()).serviceAreaRevision).toBe(0);
  });

  it.each([
    [{ countryCode: 'SA', city: 'Aleppo', cityId: 'geonames-170063' }, 'CITY_COUNTRY_MISMATCH'],
    [{ countryCode: 'SA', city: 'Aleppo' }, 'CITY_COUNTRY_MISMATCH'],
    [{ countryCode: 'SY', city: 'Damascus', cityId: 'geonames-170063' }, 'CITY_NAME_MISMATCH'],
  ])('refuses a contradictory country/city proposal atomically: %j', async (selection, reason) => {
    const before = await getProfile();
    const result = await propose({ ...TARGET, ...selection, lat: null, lng: null });
    expect(result.status).toBe(400);
    expect(reasonOf(result)).toBe(reason);
    expect(await getProfile()).toEqual(before);
    expect(
      await prisma.providerWorkAreaChange.count({ where: { providerProfileId: PROFILE } }),
    ).toBe(0);
  });

  it('refuses an ambiguous city name but accepts an explicit country-scoped catalog id', async () => {
    await prisma.city.createMany({
      data: [1, 2].map((n) => ({
        id: `${P}duplicate-${n}`,
        cityKey: 'synthetic duplicate',
        labelEn: 'Synthetic Duplicate',
        labelAr: 'مدينة تجريبية',
        countryCode: 'SY',
        aliases: [],
      })),
    });
    const body = {
      ...TARGET,
      countryCode: 'SY',
      city: 'Synthetic Duplicate',
      lat: null,
      lng: null,
    };
    const refused = await propose(body);
    expect(refused.status).toBe(400);
    expect(reasonOf(refused)).toBe('CITY_AMBIGUOUS');
    const accepted = await propose({ ...body, cityId: `${P}duplicate-1` });
    expect(accepted.status).toBe(200);
    expect(accepted.body.pending.requested.cityId).toBe(`${P}duplicate-1`);
  });

  it('verifies a legitimate legacy city and explicit country label without rewriting approved data', async () => {
    await operatingCity();
    await prisma.providerProfile.update({
      where: { id: PROFILE },
      data: {
        serviceAreaCityId: null,
        serviceAreaCity: 'حلب',
        serviceAreaCityKey: 'حلب',
        serviceAreaCountryCode: null,
        serviceAreaCountry: ' SyRiA ',
      },
    });
    const before = await getProfile();
    const response = await profileView();
    expect(response.status).toBe(200);
    expect(response.body.profile).toMatchObject({
      serviceAreaValidation: 'VERIFIED',
      serviceAreaCityId: 'geonames-170063',
      serviceAreaCountryCode: 'SY',
      serviceAreaCountry: 'Syria',
      serviceAreaCityCenter: { lat: expect.any(Number), lng: expect.any(Number) },
      pricing: { status: 'AVAILABLE', countryCode: 'SY', currency: 'SYP', amountScale: 2 },
    });
    expect((await getView()).body).toMatchObject({
      currentValidation: 'VERIFIED',
      current: { countryCode: 'SY', country: 'Syria', city: 'حلب', cityId: 'geonames-170063' },
    });
    expect(await getProfile()).toEqual(before);
  });

  it('does not require a new review just to resolve an existing city alias to its catalog id', async () => {
    await prisma.providerProfile.update({
      where: { id: PROFILE },
      data: {
        serviceAreaCity: 'هلسنكي',
        serviceAreaCityId: null,
      },
    });
    const before = await getProfile();
    const unchanged = await propose({
      ...OLD,
      expectedRevision: 0,
      reason: 'Confirm the same work area.',
    });
    expect(unchanged.status).toBe(409);
    expect(reasonOf(unchanged)).toBe('WORK_AREA_UNCHANGED');
    expect(await getProfile()).toEqual(before);
    expect(
      await prisma.providerWorkAreaChange.count({ where: { providerProfileId: PROFILE } }),
    ).toBe(0);
  });

  it('revalidates the catalog at approval without applying a city withdrawn after the proposal', async () => {
    const submitted = await propose();
    expect(submitted.status).toBe(200);
    await prisma.city.update({ where: { id: `${P}oslo` }, data: { isActive: false } });
    const before = await getProfile();
    const refused = await review(submitted.body.pending.id);
    expect(refused.status).toBe(400);
    expect(reasonOf(refused)).toBe('CITY_NOT_IN_CATALOG');
    expect(await getProfile()).toEqual(before);
    expect((await getView()).body.pending.status).toBe('PENDING');
  });

  it('marks Aleppo/Saudi Arabia as requiring review instead of inventing a city or quote currency', async () => {
    await operatingCity();
    await prisma.providerProfile.update({
      where: { id: PROFILE },
      data: {
        serviceAreaCountryCode: 'SA',
        serviceAreaCountry: 'Saudi Arabia',
        serviceAreaCityId: null,
      },
    });
    const before = await getProfile();
    const response = await profileView();
    expect(response.body.profile).toMatchObject({
      serviceAreaValidation: 'REVIEW_REQUIRED',
      serviceAreaCityId: null,
      serviceAreaCityCenter: null,
      pricing: { status: 'UNAVAILABLE', reason: 'WORK_AREA_REVIEW_REQUIRED' },
    });
    expect((await getView()).body).toMatchObject({
      currentValidation: 'REVIEW_REQUIRED',
      current: { countryCode: 'SA', city: 'Aleppo', cityId: null },
    });
    await expect(earnings.chart(OWNER, '7d')).rejects.toMatchObject({ status: 409 });
    expect(await getProfile()).toEqual(before);
  });

  it.each([
    ['SY', 'Aleppo', 'SYP'],
    ['SA', 'Riyadh', 'SAR'],
    ['SE', 'Gothenburg', 'SEK'],
    ['CA', 'Toronto', 'CAD'],
  ])(
    'snapshots %s request pricing from its declared country as %s/%s',
    async (country, city, currency) => {
      await operatingCity();
      const result = await createRequest(country, city);
      expect(result.status).toBe(201);
      expect(result.body).toMatchObject({ currency, amountScale: 2 });
      const stored = await prisma.serviceRequest.findUniqueOrThrow({
        where: { id: result.body.id },
      });
      expect(stored).toMatchObject({ countryCode: country, currency });
    },
  );

  it('refuses caller-selected request currency and an unspecified country without persisting requests', async () => {
    await operatingCity();
    expect((await createRequest('SY', 'Aleppo', { currency: 'SAR' })).status).toBe(400);
    expect((await createRequest(null)).status).toBe(400);
    expect(await prisma.serviceRequest.count({ where: { seekerUserId: OTHER } })).toBe(0);
  });

  it('changes default pricing only after admin approval and preserves historical amounts and locations', async () => {
    await operatingCity('geonames-108410');
    const historic = await completedBooking('old-sar', 'SAR', 12345);
    const historicRequest = await prisma.serviceRequest.findUniqueOrThrow({
      where: { id: historic.requestId },
    });
    const historicBid = await prisma.bid.findUniqueOrThrow({ where: { id: historic.bidId } });
    const pending = await propose({
      expectedRevision: 0,
      countryCode: 'SY',
      city: 'Aleppo',
      cityId: 'geonames-170063',
      lat: null,
      lng: null,
      radiusKm: 25,
      reason: 'Relocating my operating area to Aleppo.',
    });
    expect(pending.status).toBe(200);
    expect((await profileView()).body.profile.pricing).toMatchObject({
      currency: 'SAR',
      countryCode: 'SA',
    });
    expect((await review(pending.body.pending.id)).status).toBe(200);
    const approved = await profileView();
    expect(approved.body.profile).toMatchObject({
      serviceAreaRevision: 1,
      serviceAreaCityId: 'geonames-170063',
      serviceAreaCountry: 'Syria',
      pricing: { status: 'AVAILABLE', currency: 'SYP', countryCode: 'SY', amountScale: 2 },
    });
    expect(
      await prisma.serviceRequest.findUniqueOrThrow({ where: { id: historic.requestId } }),
    ).toEqual(historicRequest);
    expect(await prisma.bid.findUniqueOrThrow({ where: { id: historic.bidId } })).toEqual(
      historicBid,
    );
    expect(await prisma.booking.findUniqueOrThrow({ where: { id: historic.id } })).toEqual(
      historic,
    );
  });

  it('quotes a new Syrian request in its recorded SYP currency and preserves the price scale', async () => {
    await operatingCity();
    const created = await createRequest('SY');
    expect(created.status).toBe(201);
    const view = await detail(created.body.id);
    expect(view.body).toMatchObject({ currency: 'SYP', amountScale: 2 });
    const refused = await quote(created.body.id, 'SAR');
    expect(refused.status).toBe(400);
    expect(reasonOf(refused)).toBe('REQUEST_CURRENCY_MISMATCH');
    expect(await prisma.bid.count({ where: { requestId: created.body.id } })).toBe(0);
    const accepted = await quote(created.body.id, 'SYP');
    expect(accepted.status).toBe(201);
    expect(
      await prisma.bid.findFirstOrThrow({ where: { requestId: created.body.id } }),
    ).toMatchObject({
      currency: 'SYP',
      amountScale: 2,
      amount: 12525,
    });
  });

  it('keeps the original SAR policy for a legacy Syrian request even when provider default is SYP', async () => {
    await operatingCity();
    const legacy = await historicalRequest('legacy-quote');
    expect((await detail(legacy.id)).body).toMatchObject({ currency: 'SAR', amountScale: 2 });
    expect((await profileView()).body.profile.pricing.currency).toBe('SYP');
    const refused = await quote(legacy.id, 'SYP');
    expect(refused.status).toBe(400);
    expect(reasonOf(refused)).toBe('REQUEST_CURRENCY_MISMATCH');
    expect((await quote(legacy.id, 'SAR')).status).toBe(201);
    expect(
      (await prisma.serviceRequest.findUniqueOrThrow({ where: { id: legacy.id } })).currency,
    ).toBeNull();
  });

  it('allows same-country corrections on a legacy SY/SAR request while rejecting a country move and keeping bids unchanged', async () => {
    await operatingCity();
    const legacy = await historicalRequest('legacy-address');
    const accepted = await quote(legacy.id, 'SAR');
    expect(accepted.status).toBe(201);
    const bidBefore = await prisma.bid.findUniqueOrThrow({ where: { id: accepted.body.bid.id } });
    const changed = await request(http)
      .patch(`/v1/me/requests/${legacy.id}`)
      .set('x-test-user', OTHER)
      .send({
        manualAddress: { line1: 'Corrected Syrian street', city: 'Aleppo', country: ' SyRiA ' },
      });
    expect(changed.status).toBe(200);
    expect(changed.body.request ?? changed.body).toMatchObject({ currency: 'SAR', amountScale: 2 });
    const persisted = await prisma.serviceRequest.findUniqueOrThrow({ where: { id: legacy.id } });
    expect(persisted.currency).toBeNull();
    const refused = await request(http)
      .patch(`/v1/me/requests/${legacy.id}`)
      .set('x-test-user', OTHER)
      .send({ manualAddress: { line1: 'Foreign address', city: 'Riyadh', country: 'SA' } });
    expect(refused.status).toBe(409);
    expect(reasonOf(refused)).toBe('REQUEST_CURRENCY_IMMUTABLE');
    expect(await prisma.serviceRequest.findUniqueOrThrow({ where: { id: legacy.id } })).toEqual(
      persisted,
    );
    expect(await prisma.bid.findUniqueOrThrow({ where: { id: bidBefore.id } })).toEqual(bidBefore);
  });

  it('keeps currency-specific earnings, transaction history and charts after the operating market changes', async () => {
    await operatingCity();
    const amounts = { SAR: 11000, SYP: 22000, SEK: 33000, CAD: 44000 };
    for (const [currency, amount] of Object.entries(amounts))
      await completedBooking(currency, currency, amount);
    const summary = await earnings.summary(OWNER);
    expect(summary.byCurrency).toHaveLength(4);
    for (const [currency, amount] of Object.entries(amounts)) {
      expect(summary.byCurrency.find((row: any) => row.currency === currency)).toMatchObject({
        amountScale: 2,
        completedValue: amount,
        completedCount: 1,
      });
    }
    const transactions = await earnings.transactions(OWNER, {});
    expect(transactions.items).toHaveLength(4);
    for (const row of transactions.items)
      expect(row.amount).toBe(amounts[row.currency as keyof typeof amounts]);
    const current = await earnings.chart(OWNER, '7d');
    expect(current.currency).toBe('SYP');
    expect(current.buckets.reduce((sum: number, row: any) => sum + row.grossEarnings, 0)).toBe(
      22000,
    );
    const old = await earnings.chart(OWNER, '7d', 'SAR');
    expect(old.currency).toBe('SAR');
    expect(old.buckets.reduce((sum: number, row: any) => sum + row.grossEarnings, 0)).toBe(11000);
  });

  it('keeps country matching identical for feed, detail and bids, including legacy label case and whitespace', async () => {
    await operatingCity('geonames-108410');
    const same = await createRequest('SA', 'Riyadh');
    const foreign = await createRequest('SE', 'Riyadh');
    expect(same.status).toBe(201);
    expect(foreign.status).toBe(201);
    const old = await historicalRequest('legacy-country', {
      addressSnapshot: { city: 'Riyadh', country: ' SaUdI ArAbIa ' },
      locationCityKey: 'riyadh',
    });
    const unknown = await historicalRequest('unknown-country', {
      addressSnapshot: { city: 'Riyadh' },
      locationCityKey: 'riyadh',
    });
    // Put refused legacy candidates first: a city-only page must scan past
    // these rather than claim the legitimate older rows do not exist.
    for (let n = 0; n < 4; n += 1)
      await historicalRequest(`foreign-legacy-${n}`, {
        addressSnapshot: { city: 'Riyadh', country: ' Sweden ' },
        locationCityKey: 'riyadh',
        createdAt: new Date(Date.now() + 1000 + n),
      });
    const all: string[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 8; page += 1) {
      const result = await feed({ limit: 1, ...(cursor ? { cursor } : {}) });
      expect(result.status).toBe(200);
      all.push(...result.body.items.map((row: any) => row.id));
      if (!result.body.nextCursor) break;
      cursor = result.body.nextCursor;
    }
    expect(all.sort()).toEqual([same.body.id, old.id].sort());
    expect((await feed({ near: 'Riyadh' })).body.items.map((row: any) => row.id).sort()).toEqual(
      all,
    );
    for (const id of [foreign.body.id, unknown.id]) {
      expect((await detail(id)).status).toBe(404);
      expect((await quote(id, 'SAR')).status).toBe(404);
    }
    expect((await detail(old.id)).status).toBe(200);
    expect((await quote(old.id, 'SAR')).status).toBe(201);
    expect((await detail(same.body.id)).status).toBe(200);
  });

  it.each([false, true])(
    'matches Arabic/English catalog-equivalent cities across feed, detail, bids and fan-out (legacy provider=%s)',
    async (legacyProvider) => {
      await operatingCity();
      if (legacyProvider) {
        await prisma.providerProfile.update({
          where: { id: PROFILE },
          data: {
            serviceAreaCity: 'حلب',
            serviceAreaCityKey: 'حلب',
            serviceAreaCityId: null,
            serviceAreaCountryCode: null,
            serviceAreaCountry: ' SyRiA ',
          },
        });
      }
      const current = await prisma.providerProfile.findUniqueOrThrow({ where: { id: PROFILE } });
      const good = legacyProvider
        ? (await createRequest('SY', 'Aleppo')).body
        : await historicalRequest('arabic-alias', {
            addressSnapshot: { city: 'حلب', country: ' SyRiA ' },
            locationCityKey: 'حلب',
          });
      const original = await prisma.serviceRequest.findUniqueOrThrow({ where: { id: good.id } });
      const city = legacyProvider ? 'Aleppo' : 'حلب';
      const foreign = await createRequest('SA', city);
      expect(foreign.status).toBe(201);
      expect((await feed()).body.items.map((row: any) => row.id)).toEqual([good.id]);
      expect((await detail(good.id)).status).toBe(200);
      expect((await detail(foreign.body.id)).status).toBe(404);
      expect((await quote(foreign.body.id, 'SAR')).status).toBe(404);
      expect(await matchingRecipients(city.toLowerCase())).toEqual([OWNER]);
      expect(await matchingRecipients(city.toLowerCase(), 'SA')).toEqual([]);
      expect((await quote(good.id, legacyProvider ? 'SYP' : 'SAR')).status).toBe(201);
      expect(await prisma.providerProfile.findUniqueOrThrow({ where: { id: PROFILE } })).toEqual(
        current,
      );
      const saved = await prisma.serviceRequest.findUniqueOrThrow({ where: { id: good.id } });
      expect(saved.addressSnapshot).toEqual(original.addressSnapshot);
      expect(saved.currency).toBe(original.currency);
      expect(saved.locationCityKey).toBe(original.locationCityKey);
    },
  );

  it.each([
    ['geonames-110059', 'Umm ad Damar', 'العقيق'],
    ['geonames-110060', 'العقيق', 'Umm ad Damar'],
  ])(
    'uses selected identity %s for unique aliases without joining ambiguous text or the other city',
    async (cityId, ownAlias, otherAlias) => {
      await operatingCity(cityId);
      const same = await createRequest('SA', ownAlias);
      const other = await createRequest('SA', otherAlias);
      const ambiguous = await createRequest('SA', 'Al ‘Aqīq');
      for (const result of [same, other, ambiguous]) expect(result.status).toBe(201);
      expect((await feed()).body.items.map((row: any) => row.id)).toEqual([same.body.id]);
      expect((await detail(same.body.id)).status).toBe(200);
      for (const result of [other, ambiguous]) {
        expect((await detail(result.body.id)).status).toBe(404);
        expect((await quote(result.body.id, 'SAR')).status).toBe(404);
      }
      expect(await matchingRecipients(ownAlias.toLowerCase(), 'SA')).toEqual([OWNER]);
      expect(await matchingRecipients(otherAlias.toLowerCase(), 'SA')).toEqual([]);
      expect(await matchingRecipients('al ‘aqīq', 'SA')).toEqual([]);
      expect((await quote(same.body.id, 'SAR')).status).toBe(201);
    },
  );

  it('keeps country enforcement for radius and near overrides while allowing a real same-country request', async () => {
    await operatingCity();
    await prisma.providerProfile.update({
      where: { id: PROFILE },
      data: {
        serviceAreaLat: 36.2021,
        serviceAreaLng: 37.1343,
        serviceAreaRadiusKm: 25,
      },
    });
    const same = await historicalRequest('radius-same', {
      countryCode: 'SY',
      locationLat: 36.2022,
      locationLng: 37.1343,
    });
    const foreign = await historicalRequest('radius-foreign', {
      countryCode: 'SA',
      locationLat: 36.2022,
      locationLng: 37.1343,
      addressSnapshot: { city: 'Riyadh', country: 'Saudi Arabia', lat: 36.2022, lng: 37.1343 },
    });
    expect((await feed()).body.items.map((row: any) => row.id)).toEqual([same.id]);
    expect(
      (await feed({ near: 'Riyadh' })).body.items.some((row: any) => row.id === foreign.id),
    ).toBe(false);
    expect((await detail(foreign.id)).status).toBe(404);
    expect((await quote(foreign.id, 'SAR')).status).toBe(404);
  });

  it('uses the same exact legacy country rule after PostgreSQL fan-out candidate selection', async () => {
    await operatingCity();
    await prisma.providerProfile.create({
      data: {
        id: `${P}legacy-recipient`,
        userId: ADMIN,
        displayName: 'Legacy provider',
        initials: 'LP',
        status: 'ACTIVE',
        onboardingState: 'ACCEPTED',
        serviceAreaCity: 'Aleppo',
        serviceAreaCityKey: 'aleppo',
        serviceAreaCountry: ' SyRiA ',
        serviceAreaCountryCode: null,
        serviceCategories: { create: { serviceCategoryId: `${P}category` } },
      },
    });
    const {
      RequestAvailableAudience,
    } = require('../../src/modules/requests/outbox/request-available.handler');
    // Capability decisions are isolated here; PostgreSQL candidate selection
    // and both country predicates are the production implementations.
    const audience = new RequestAvailableAudience(providers, {
      marketplaceCandidateWhere: () => ({ status: 'ACTIVE' }),
      holdersAmong: async (ids: string[]) => new Set(ids),
    });
    const location = { cityKey: 'aleppo', lat: null, lng: null, countryCode: 'SY' };
    await prisma.$transaction(async (tx: any) => {
      const candidates = await audience.candidates(
        {
          categoryId: `${P}category`,
          location,
          excludeSeekerUserId: OTHER,
          take: 100,
          onlyUserIds: [OWNER, ADMIN],
        },
        tx,
      );
      expect(candidates.map((row: any) => row.userId).sort()).toEqual([OWNER, ADMIN].sort());
      expect(
        (await audience.decide(candidates, location, OTHER, tx, published))
          .map((row: any) => row.userId)
          .sort(),
      ).toEqual([OWNER, ADMIN].sort());
      expect(
        await audience.decide(candidates, { ...location, countryCode: 'SA' }, OTHER, tx, published),
      ).toEqual([]);
      expect(
        await audience.decide(candidates, { ...location, countryCode: null }, OTHER, tx, published),
      ).toEqual([]);
    });
    await prisma.providerProfile.update({
      where: { id: `${P}legacy-recipient` },
      data: { serviceAreaCountry: null },
    });
    const candidates = await providers.listEligibleRecipientsPage({
      categoryId: `${P}category`,
      location,
      excludeSeekerUserId: OTHER,
      take: 100,
      authority: { status: 'ACTIVE' },
      onlyUserIds: [OWNER, ADMIN],
    });
    expect(
      (await audience.decide(candidates, location, OTHER, prisma, published)).map(
        (row: any) => row.userId,
      ),
    ).toEqual([OWNER]);
    expect(
      await providers.listEligibleRecipientsPage({
        categoryId: `${P}category`,
        location: { ...location, countryCode: null },
        excludeSeekerUserId: OTHER,
        take: 100,
        authority: { status: 'ACTIVE' },
      }),
    ).toEqual([]);
  });
});
