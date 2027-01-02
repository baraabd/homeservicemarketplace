import { type ExecutionContext, type INestApplication, VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import type { AnnualCatalog, AnnualPlan } from '@homeservicemarketplace/contracts';
import { createIsolatedDatabase, type IsolatedDatabase } from '../support/isolated-database';
import { AppConfigService } from '../../src/config/app-config.service';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service';
import { AllExceptionsFilter } from '../../src/infrastructure/http/all-exceptions.filter';
import { ShamCashReceiptService } from '../../src/modules/annual-plans/shamcash-receipt.service';
import { AnnualCatalogService } from '../../src/modules/annual-plans/annual-catalog.service';
import {
  AnnualCatalogAdminController,
  AnnualCatalogProviderController,
} from '../../src/modules/annual-plans/annual-catalog.controller';
import { JwtAuthGuard } from '../../src/modules/iam/authentication/guards/jwt-auth.guard';

// The identity fixture replaces token issuance only. The real role, live membership,
// CSRF, controller, price validation, transaction and provider queries run together.
const gated = process.env.RUN_DB_INTEGRATION === '1' ? describe : describe.skip;
gated('Annual finance REST round trip', () => {
  const checkScanner = jest.fn().mockResolvedValue(true);
  let h: IsolatedDatabase;
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  const admin = '/v1/admin/annual-plans';
  const mine = '/v1/me/provider/annual-plans';
  const headers = {
    'x-test-actor': 'admin',
    Cookie: 'hsm_csrf=annual-test',
    'x-csrf-token': 'annual-test',
  };
  beforeAll(async () => {
    h = await createIsolatedDatabase('annual_http');
    const config = { isProduction: false, get: () => undefined };
    const moduleRef = await Test.createTestingModule({
      controllers: [AnnualCatalogAdminController, AnnualCatalogProviderController],
      providers: [
        AnnualCatalogService,
        { provide: ShamCashReceiptService, useValue: { checkScanner } },
        { provide: PrismaService, useValue: { client: h.prisma } },
        { provide: AppConfigService, useValue: config },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate(ctx: ExecutionContext) {
          const req = ctx.switchToHttp().getRequest();
          const id = req.headers['x-test-actor'];
          req.authTransport = 'cookie';
          req.user = { id, clientKind: 'WEB', roles: [id === 'revoked' ? 'admin' : id] };
          return Boolean(id);
        },
      })
      .compile();
    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    app.useGlobalFilters(new AllExceptionsFilter(moduleRef.get(AppConfigService)));
    app.enableVersioning({ type: VersioningType.URI });
    await app.init();
    http = app.getHttpServer();
    for (const id of ['admin', 'provider']) {
      await h.prisma.role.upsert({ where: { name: id }, create: { name: id }, update: {} });
      await h.prisma.user.create({
        data: {
          id,
          firstName: 'Test',
          lastName: id,
          email: id + '@example.invalid',
          status: 'ACTIVE',
          userRoles: { create: { role: { connect: { name: id } } } },
        },
      });
    }
    await h.prisma.providerProfile.create({
      data: {
        userId: 'provider',
        initials: 'TP',
        displayName: 'Test',
        status: 'ACTIVE',
        serviceAreaCountryCode: 'SY',
      },
    });
  }, 120000);
  afterAll(async () => {
    await app?.close();
    await h?.dispose();
  }, 30000);

  it('rejects a provider, revoked admin and missing CSRF without mutations', async () => {
    await request(http).get(admin).set('x-test-actor', 'provider').expect(403);
    await request(http).get(admin).set('x-test-actor', 'revoked').expect(403);
    await request(http)
      .put(admin + '/pro')
      .set('x-test-actor', 'admin')
      .send({})
      .expect(403);
    await request(http)
      .put(admin + '/shamcash')
      .set(headers)
      .send({ reason: 'Incomplete', config: { enabled: true } })
      .expect(400);
    expect(await h.prisma.annualPlanAudit.count()).toBe(0);
  });
  it('publishes the winning price to the provider and one immutable revision', async () => {
    const initial: AnnualCatalog = (await request(http).get(admin).set(headers).expect(200)).body;
    const silver = initial.plans.find((p) => p.code === 'pro')!;
    expect(silver.annualPriceSyp).toBe(1_000_000);
    for (const patch of [{ annualPriceUsd: 80 }, { annualPriceSyp: 0.01 }]) {
      await request(http)
        .put(admin + '/pro')
        .set(headers)
        .send({ plan: { ...silver, ...patch }, reason: 'Invalid price' })
        .expect(400);
    }
    const responses = await Promise.all(
      [1_100_000, 1_200_000].map((annualPriceSyp) =>
        request(http)
          .put(admin + '/pro')
          .set(headers)
          .send({ plan: { ...silver, annualPriceSyp }, reason: 'Annual test price' }),
      ),
    );
    expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
    const accepted = responses.find((r) => r.status === 200)!.body as AnnualPlan;
    const personal = (await request(http).get(mine).set('x-test-actor', 'provider').expect(200))
      .body;
    expect(personal.plans).toHaveLength(4);
    expect(personal.plans).toContainEqual(
      expect.objectContaining({ code: 'business', annualPriceSyp: 1_800_000, isActive: true }),
    );
    expect(personal.current.code).toBe('basic');
    expect(personal.plans).toContainEqual(accepted);
    expect(personal).not.toHaveProperty('history');
    const after: AnnualCatalog = (await request(http).get(admin).set(headers).expect(200)).body;
    expect(after.history).toHaveLength(1);
    expect(after.history[0]).toMatchObject({
      key: 'pro',
      previous: silver,
      next: accepted,
      changedByAdminId: 'admin',
    });
    await expect(
      h.prisma.annualPlanAudit.update({
        where: { id: after.history[0].id },
        data: { reason: 'Rewrite' },
      }),
    ).rejects.toThrow('append only');
  });
  it('keeps an explicit single-slot admin override on top of the original Gold catalog', async () => {
    const { plans } = (await request(http).get(admin).set(headers).expect(200))
      .body as AnnualCatalog;
    const gold = plans.find((plan) => plan.code === 'pro_plus')!;
    expect(gold.maxConcurrentActiveJobs).toBe(3);
    const updated = await request(http)
      .put(admin + '/pro_plus')
      .set(headers)
      .send({ plan: { ...gold, maxConcurrentActiveJobs: 1 }, reason: 'One job per provider' })
      .expect(200);
    expect(updated.body).toMatchObject({ version: gold.version + 1, maxConcurrentActiveJobs: 1 });
    const provider = await request(http).get(mine).set('x-test-actor', 'provider').expect(200);
    expect(provider.body.plans).toContainEqual(updated.body);
    expect((await request(http).get(admin).set(headers).expect(200)).body.plans).toContainEqual(
      updated.body,
    );
  });

  it('protects unpublished recipient details and publishes only an enabled version', async () => {
    const { shamCash } = (await request(http).get(admin).set(headers).expect(200))
      .body as AnnualCatalog;
    const draft = {
      ...shamCash,
      recipientLabel: 'Test merchant',
      qrImageUrl: 'https://example.invalid/qr.png',
    };
    const write = (config: typeof draft) =>
      request(http)
        .put(admin + '/shamcash')
        .set(headers)
        .send({ config, reason: 'Payment destination' });
    await request(http)
      .put(admin + '/shamcash')
      .set(headers)
      .send({ config: { ...draft, sypPerUsd: 50 }, reason: 'Invalid exchange rate' })
      .expect(400);
    await write(draft).expect(200);
    const read = async () =>
      (await request(http).get(mine).set('x-test-actor', 'provider').expect(200)).body.shamCash;
    expect(await read()).toMatchObject({ enabled: false, recipientLabel: '', qrImageUrl: '' });
    await write({ ...draft, enabled: true }).expect(409);
    const published = (
      await write({ ...draft, version: draft.version + 1, enabled: true }).expect(200)
    ).body;
    expect(await read()).toEqual(published);
    // This catalog-only fixture has no private storage for a fallback.
    checkScanner.mockResolvedValueOnce(false);
    expect(await read()).toMatchObject({ enabled: false, recipientLabel: '', qrImageUrl: '' });
    expect(await read()).toEqual(published);
  });
});
