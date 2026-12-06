/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/no-explicit-any --
 * Prisma is loaded only inside the RUN_DB_INTEGRATION gate. The fixture uses
 * real PostgreSQL transactions, live role grants, audit and the outbox.
 */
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
import { acquireAdvisoryLocks, fixturePrefix, type HeldLock } from '../support/db-isolation';

const d = process.env.RUN_DB_INTEGRATION === '1' ? describe : describe.skip;
const P = fixturePrefix('workarea');
const OWNER = `${P}owner`;
const OTHER = `${P}other`;
const ADMIN = `${P}admin`;
const PROFILE = `${P}profile`;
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

jest.setTimeout(60_000);

d('provider work-area review (real HTTP and PostgreSQL)', () => {
  let prisma: any;
  let service: ProviderWorkAreaChangeService;
  let notifications: any;
  let permissions: any;
  let defaults: any;
  let app: INestApplication;
  let http: any;
  let locks: HeldLock | undefined;
  let originalRegistry: any;
  let providerRole: any;
  let adminRole: any;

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
    lat: profile.serviceAreaLat,
    lng: profile.serviceAreaLng,
    radiusKm: profile.serviceAreaRadiusKm,
    cityKey: profile.serviceAreaCityKey,
  });

  async function clean() {
    if (!prisma) return;
    const notices = await prisma.notification.findMany({
      where: { userId: { startsWith: P } },
      select: { id: true },
    });
    await prisma.outboxEvent.deleteMany({
      where: { aggregateType: 'Notification', aggregateId: { in: notices.map((n: any) => n.id) } },
    });
    await prisma.auditEvent.deleteMany({ where: { userId: { startsWith: P } } });
    await prisma.serviceRequest.deleteMany({ where: { id: { startsWith: P } } });
    await prisma.providerProfile.deleteMany({ where: { id: { startsWith: P } } });
    await prisma.city.deleteMany({ where: { id: { startsWith: P } } });
    await prisma.user.deleteMany({ where: { id: { startsWith: P } } });
  }

  beforeAll(async () => {
    locks = await acquireAdvisoryLocks([
      { resource: 'providerLifecycle', mode: 'shared' },
      { resource: 'outbox', mode: 'shared' },
      { resource: 'serviceRequests', mode: 'shared' },
      { resource: 'marketRegistry', mode: 'exclusive' },
    ]);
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
      ProviderCapabilityGuard,
    } = require('../../src/modules/provider/guards/provider-capability.guard');
    const { JwtAuthGuard } = require('../../src/modules/iam/authentication/guards/jwt-auth.guard');
    const { CsrfGuard } = require('../../src/modules/iam/authentication/guards/csrf.guard');
    const { AllExceptionsFilter } = require('../../src/infrastructure/http/all-exceptions.filter');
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
    const moduleRef = await Test.createTestingModule({
      controllers: [
        ProviderWorkAreaChangeController,
        AdminWorkAreaChangeController,
        ProviderController,
      ],
      providers: [
        Reflector,
        { provide: PrismaService, useValue: db },
        { provide: ChangeService, useValue: service },
        { provide: ProviderService, useValue: profiles },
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
  });

  beforeEach(async () => {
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
  afterAll(async () => {
    try {
      await clean();
      if (originalRegistry)
        await prisma.platformSetting.update({
          where: { key: REGISTRY },
          data: { value: originalRegistry },
        });
    } finally {
      await app?.close();
      await prisma?.$disconnect();
      await locks?.release();
    }
  });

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
      }).matches,
    ).toBe(true);
    expect(
      matchServiceArea(areaForMatching(pending), {
        lat: TARGET.lat!,
        lng: TARGET.lng!,
        cityKey: 'oslo',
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
      }).matches,
    ).toBe(true);
    expect(
      matchServiceArea(areaForMatching(approved), {
        lat: OLD.lat,
        lng: OLD.lng,
        cityKey: 'helsinki',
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
    expect((await review(view.pending!.id)).status).toBe(403);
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
});
