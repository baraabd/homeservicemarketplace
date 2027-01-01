import { type ExecutionContext, type INestApplication, VersioningType } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import type {
  AnnualPlanCode,
  AnnualSandboxChange,
  AnnualSandboxView,
} from '@homeservicemarketplace/contracts';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { AppConfigService } from '../../src/config/app-config.service';
import { AllExceptionsFilter } from '../../src/infrastructure/http/all-exceptions.filter';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service';
import { AnnualCatalogService } from '../../src/modules/annual-plans/annual-catalog.service';
import {
  readAnnualPlans,
  resolveAnnualPlan,
} from '../../src/modules/annual-plans/annual-plan-resolver';
import { AnnualSandboxController } from '../../src/modules/annual-plans/annual-sandbox.controller';
import { AnnualSandboxService } from '../../src/modules/annual-plans/annual-sandbox.service';
import { canChange } from '../../src/modules/annual-plans/shamcash.repository';
import { JwtAuthGuard } from '../../src/modules/iam/authentication/guards/jwt-auth.guard';
import { loadMapAccess } from '../../src/modules/provider/available-requests/marketplace-access';
import { createIsolatedDatabase, type IsolatedDatabase } from '../support/isolated-database';

// The simulation history is immutable. A suite-owned database exercises real
// migrations and row locks without deleting records from another suite.
const dbDescribe = process.env.RUN_DB_INTEGRATION === '1' ? describe : describe.skip;
dbDescribe('Annual plan sandbox (HTTP, PostgreSQL and marketplace access)', () => {
  const base = '/v1/admin/annual-plans/sandbox';
  const admin = 'sandbox-admin';
  const reason = 'اختبار مزايا الباقة في حلب';
  let h: IsolatedDatabase;
  let app: INestApplication;
  let catalog: AnnualCatalogService;
  let env: { restore(): void };
  const versions = new Map<AnnualPlanCode, number>();

  beforeAll(async () => {
    h = await createIsolatedDatabase('annual_sandbox');
    env = jest.replaceProperty(process, 'env', {
      ...process.env,
      APP_ENV: 'test',
      NODE_ENV: 'test',
    });
    const moduleRef = await Test.createTestingModule({
      controllers: [AnnualSandboxController],
      providers: [
        AnnualSandboxService,
        AnnualCatalogService,
        { provide: PrismaService, useValue: { client: h.prisma } },
        {
          provide: AppConfigService,
          useValue: {
            get: (key: string) => (key === 'AUTH_COOKIE_PREFIX' ? 'hsm' : process.env[key]),
          },
        },
        { provide: APP_FILTER, useClass: AllExceptionsFilter },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate(context: ExecutionContext) {
          const req = context.switchToHttp().getRequest();
          // A stale token may still claim 'admin' after its real role is revoked.
          req.user = { id: req.header('x-test-actor') ?? admin, roles: ['admin'] };
          req.authTransport = 'cookie';
          return true;
        },
      })
      .compile();
    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    app.enableVersioning({ type: VersioningType.URI });
    await app.init();
    catalog = moduleRef.get(AnnualCatalogService);
    for (const plan of await readAnnualPlans(h.prisma)) versions.set(plan.code, plan.version);
    for (const name of ['admin', 'provider']) {
      await h.prisma.role.upsert({ where: { name }, create: { name }, update: {} });
    }
    await account(admin, 'admin');
  }, 120000);

  afterAll(async () => {
    env?.restore();
    try {
      await app?.close();
    } finally {
      await h?.dispose();
    }
  }, 30000);

  function account(id: string, name: string) {
    return h.prisma.user.create({
      data: {
        id,
        email: id + '@example.invalid',
        firstName: 'Test',
        lastName: 'Sandbox',
        status: 'ACTIVE',
        userRoles: { create: { role: { connect: { name } } } },
      },
    });
  }

  async function provider(name: string, country = 'SY') {
    const owner = await account(name, 'provider');
    return h.prisma.providerProfile.create({
      data: {
        userId: owner.id,
        displayName: name,
        initials: 'QA',
        status: 'ACTIVE',
        serviceAreaCountryCode: country,
        serviceAreaCity: country === 'SY' ? 'Aleppo' : 'Riyadh',
      },
    });
  }

  function grant(
    planCode: AnnualPlanCode,
    expectedVersion = 0,
    durationDays = 1,
  ): AnnualSandboxChange {
    return {
      action: 'GRANT',
      planCode,
      expectedVersion,
      durationDays,
      reason,
      planVersion: versions.get(planCode)!,
    };
  }

  function post(id: string) {
    return request(app.getHttpServer())
      .post(base + '/' + id)
      .set('Cookie', 'hsm_csrf=sandbox')
      .set('x-csrf-token', 'sandbox');
  }

  async function change(id: string, data: AnnualSandboxChange): Promise<AnnualSandboxView> {
    const response = await post(id).send(data).expect(200);
    return response.body;
  }

  it('scopes search to eligible providers; rejects stale admin claims and missing CSRF tokens', async () => {
    const local = await provider('MeBot');
    const foreign = await provider('MeBotOther', 'SA');
    const http = request(app.getHttpServer());
    for (const q of [
      'mebot',
      local.id,
      local.publicCode.toLowerCase().replace(/^(.{3})/, '$1 - '),
    ]) {
      const response = await http.get(base).query({ q }).expect(200);
      expect(response.body.items).toEqual([
        { id: local.id, publicCode: local.publicCode, displayName: 'MeBot', city: 'Aleppo' },
      ]);
    }
    await http
      .get(base + '/' + local.id)
      .set('x-test-actor', local.userId!)
      .expect(403);
    await http
      .post(base + '/' + local.id)
      .send(grant('pro'))
      .expect(403);
    await post(local.id).set('x-test-actor', local.userId!).send(grant('pro')).expect(403);
    await post(foreign.id).send(grant('pro')).expect(404);
    const initial = await http.get(base + '/' + local.id).expect(200);
    expect(initial.body).toMatchObject({
      version: 0,
      current: { code: 'basic' },
      blocked: false,
      history: [],
    });
  });

  it('rejects invalid changes, stale catalog versions and racing commands without double grants', async () => {
    const { id } = await provider('Race');
    const input = grant('business');
    for (const extra of [
      { reason: '   ' },
      { durationDays: 0 },
      { durationDays: 366 },
      { durationDays: 1.5 },
      { changedByAdminId: admin },
    ]) {
      await post(id)
        .send({ ...input, ...extra })
        .expect(400);
    }
    await post(id)
      .send({ ...input, planVersion: versions.get('business')! + 1 })
      .expect(409);
    const results = await Promise.all([post(id).send(input), post(id).send(input)]);
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(1);
    await post(id).send(input).expect(409);
    const detail = await request(app.getHttpServer())
      .get(base + '/' + id)
      .expect(200);
    expect(detail.body.history).toMatchObject([
      { version: 1, action: 'GRANT', changedByAdminId: admin, reason },
    ]);
  });

  it('applies the newest grant to provider and map reads, with no paid term or revival of older grants', async () => {
    const profile = await provider('Timeline');
    const { id } = profile;
    const initial = await change(id, grant('pro', 0, 365));
    expect(initial.current.code).toBe('pro');
    const upgrade = await change(id, grant('business', 1, 30));
    expect(upgrade.current.code).toBe('business');
    const downgrade = await change(id, grant('pro_plus', 2));
    expect(downgrade.current.code).toBe('pro_plus');
    expect(await catalog.providerCatalog(profile.userId!)).toMatchObject({
      current: { code: 'pro_plus' },
      simulation: { endsAt: downgrade.simulation!.endsAt },
    });
    const map = await loadMapAccess(h.prisma, [profile]);
    expect(map.get(id)?.window).toMatchObject({
      mapDelayMinutes: 0,
      maxRadiusKm: 15,
      directBookingEnabled: true,
    });
    await expect(canChange(h.prisma, id)).rejects.toMatchObject({ status: 409 });
    const end = new Date(downgrade.simulation!.endsAt);
    expect(end.getTime() - Date.parse(downgrade.history[0].startsAt)).toBe(86400000);
    expect((await resolveAnnualPlan(h.prisma, id, new Date(end.getTime() - 1))).code).toBe(
      'pro_plus',
    );
    expect((await resolveAnnualPlan(h.prisma, id, end)).code).toBe('basic');
    const expired = await change(id, { action: 'EXPIRE', expectedVersion: 3, reason });
    expect(expired).toMatchObject({ version: 4, current: { code: 'basic' }, simulation: null });
    expect(await canChange(h.prisma, id)).toBeNull();
    await change(id, grant('basic', 4));
    const reverted = await change(id, { action: 'REVERT', expectedVersion: 5, reason });
    expect(reverted).toMatchObject({ version: 6, current: { code: 'basic' }, simulation: null });
    expect(reverted.history.map((row) => row.version)).toEqual([6, 5, 4, 3, 2, 1]);
    expect(await h.prisma.providerSubscription.count()).toBe(0);
    expect(await h.prisma.subscriptionPeriod.count()).toBe(0);
    expect(await h.prisma.shamCashPaymentSubmission.count()).toBe(0);
    expect(await h.prisma.moneyPaymentIntent.count()).toBe(0);
    expect(await h.prisma.ledgerEntry.count()).toBe(0);
  });

  it('limits draft grants to the current market and keeps suspended profiles out of the sandbox', async () => {
    const profile = await provider('DraftMarket');
    const id = profile.id;
    await h.prisma.providerProfile.update({ where: { id }, data: { status: 'DRAFT' } });
    expect((await change(id, grant('pro'))).current.code).toBe('pro');
    await h.prisma.providerProfile.update({
      where: { id },
      data: { serviceAreaCountryCode: 'SA', serviceAreaCity: 'Riyadh' },
    });
    expect((await resolveAnnualPlan(h.prisma, id)).code).toBe('basic');
    await post(id).send(grant('pro', 1)).expect(404);
    await h.prisma.providerProfile.update({
      where: { id },
      data: { serviceAreaCountryCode: 'SY', status: 'SUSPENDED' },
    });
    await post(id).send(grant('business', 1)).expect(404);
    const response = await request(app.getHttpServer()).get(base).query({ q: id }).expect(200);
    expect(response.body.items).toEqual([]);
  });

  it('ignores a restored grant in hardened environments, including batched map reads', async () => {
    const profile = await provider('Restored');
    await change(profile.id, grant('business'));
    for (const appEnv of ['prod', 'staging']) {
      process.env.APP_ENV = appEnv;
      process.env.NODE_ENV = 'production';
      try {
        expect((await catalog.adminCatalog()).sandboxEnabled).toBe(false);
        expect((await resolveAnnualPlan(h.prisma, profile.id)).code).toBe('basic');
        const map = await loadMapAccess(h.prisma, [profile]);
        expect(map.get(profile.id)?.plan.code).toBe('basic');
        await post(profile.id).send(grant('pro', 1)).expect(404);
        await request(app.getHttpServer()).get(base).query({ q: 'Restored' }).expect(404);
      } finally {
        process.env.APP_ENV = 'test';
        process.env.NODE_ENV = 'test';
      }
    }
  });
});
