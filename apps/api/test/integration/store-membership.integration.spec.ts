import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type {
  AnnualPaymentMethod,
  StoreCatalog,
  StorePlatform,
} from '@homeservicemarketplace/contracts';
import { type INestApplication, VersioningType } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import sharp from 'sharp';
import request from 'supertest';
import { AppConfigService } from '../../src/config/app-config.service';
import { AllExceptionsFilter } from '../../src/infrastructure/http/all-exceptions.filter';
import { SessionRepository } from '../../src/infrastructure/persistence/iam/session.repository';
import {
  AnnualCatalogAdminController,
  AnnualCatalogProviderController,
} from '../../src/modules/annual-plans/annual-catalog.controller';
import { AnnualCatalogService } from '../../src/modules/annual-plans/annual-catalog.service';
import { readAnnualPlan } from '../../src/modules/annual-plans/annual-plan-resolver';
import {
  ShamCashAdminController,
  ShamCashProviderController,
} from '../../src/modules/annual-plans/shamcash.controller';
import {
  StoreController,
  StoreHookController,
} from '../../src/modules/annual-plans/store.controller';
import { StoreService } from '../../src/modules/annual-plans/store.service';
import { SessionValidationService } from '../../src/modules/iam/authentication/services/session-validation.service';
import { TokenService } from '../../src/modules/iam/authentication/services/token.service';
import { JwtStrategy } from '../../src/modules/iam/authentication/strategies/jwt.strategy';
import { NotificationWriter } from '../../src/modules/notifications/notification-writer';
import { TechnicalIncidentsService } from '../../src/modules/technical-monitor/technical-incidents.service';
import { annualPaymentProviders } from '../support/annual-payments.fixture';
import { createIsolatedDatabase, type IsolatedDatabase } from '../support/isolated-database';

const endpoint = '/v1/me/annual-plans/store';
const admin = '/v1/admin/annual-plans';
const payments = '/v1/me/annual-plans/payments';
const webCatalog = '/v1/me/provider/annual-plans';
const ios = 'mobile-ios';
const android = 'mobile-android';
const appleSku = 'pro.annual';
const playSku = 'professional:annual';
const countries = { SA: 'SAU', SY: 'SYR' };
const config = {
  mode: 'SANDBOX',
  sales: true,
  [ios]: { publicKey: 'appl_test01', countries, products: [{ code: 'pro', productId: appleSku }] },
  [android]: {
    publicKey: 'goog_test02',
    countries,
    products: [{ code: 'pro_plus', productId: playSku, receiptId: 'professional' }],
  },
};
const webhookToken = randomBytes(32).toString('hex');
const restKey = 'sk_' + randomBytes(24).toString('hex');

const suite = process.env.RUN_DB_INTEGRATION === '1' ? describe : describe.skip;
suite('Native store and annual web checkout (HTTP, signed sessions and PostgreSQL)', () => {
  let db: IsolatedDatabase;
  let root: string;
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let tokens: TokenService;
  let storeFetch: jest.SpiedFunction<typeof fetch>;

  beforeAll(async () => {
    db = await createIsolatedDatabase('store_membership');
    root = await mkdtemp(join(tmpdir(), 'store-membership-'));
    const secret = randomBytes(48).toString('base64url');
    const settings: Record<string, unknown> = {
      JWT_ACCESS_SECRET: secret,
      JWT_ISSUER: 'store-tests',
      JWT_AUDIENCE: 'store-tests',
      JWT_ACCESS_TTL_SECONDS: 900,
      JWT_REFRESH_TTL_DAYS: 1,
    };
    const auth = { get: (key: string) => settings[key] } as AppConfigService;
    tokens = new TokenService(new JwtService({ secret }), auth);
    const moduleRef = await Test.createTestingModule({
      controllers: [
        StoreController,
        StoreHookController,
        AnnualCatalogAdminController,
        AnnualCatalogProviderController,
        ShamCashProviderController,
        ShamCashAdminController,
      ],
      providers: [
        ...annualPaymentProviders(db.prisma, root),
        StoreService,
        AnnualCatalogService,
        NotificationWriter,
        TechnicalIncidentsService,
        SessionRepository,
        SessionValidationService,
        {
          provide: JwtStrategy,
          inject: [SessionValidationService],
          useFactory: (validation: SessionValidationService) => new JwtStrategy(auth, validation),
        },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    app.useGlobalFilters(new AllExceptionsFilter(moduleRef.get(AppConfigService)));
    app.enableVersioning({ type: VersioningType.URI });
    await app.init();
    http = app.getHttpServer();
    for (const name of ['admin', 'provider']) {
      await db.prisma.role.upsert({ where: { name }, create: { name }, update: {} });
    }
  }, 120_000);

  beforeEach(() => {
    jest.replaceProperty(process, 'env', {
      ...process.env,
      APP_ENV: 'test',
      STORE_CATALOG: JSON.stringify(config),
      STORE_REST_KEY: restKey,
      STORE_WEBHOOK_TOKEN: webhookToken,
    });
    // Supertest goes through Nest over HTTP. Only outbound subscriber requests are stubbed.
    storeFetch = jest
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('Unexpected store request'));
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    try {
      await app?.close();
    } finally {
      await db?.dispose();
      if (root) await rm(root, { recursive: true, force: true });
    }
  }, 30_000);

  async function actor(role: 'admin' | 'provider' = 'provider', country = 'SA') {
    const id = randomUUID();
    await db.prisma.user.create({
      data: {
        id,
        email: id + '@example.invalid',
        firstName: 'Store',
        lastName: 'Test',
        status: 'ACTIVE',
        userRoles: { create: { role: { connect: { name: role } } } },
      },
    });
    if (role === 'provider')
      await db.prisma.providerProfile.create({
        data: {
          id,
          userId: id,
          initials: 'ST',
          displayName: 'Test',
          status: 'ACTIVE',
          serviceAreaCountryCode: country,
        },
      });
    async function session(clientKind: 'WEB' | 'MOBILE') {
      const sessionId = randomUUID();
      const access = tokens.signAccessToken({ userId: id, sessionId, roles: [role] });
      const refresh = tokens.mintRefreshToken();
      await db.prisma.session.create({
        data: {
          id: sessionId,
          userId: id,
          familyId: sessionId,
          currentJti: access.jti,
          tokenHash: refresh.hash,
          ipAddress: '127.0.0.1',
          userAgent: 'test',
          clientKind,
          expiresAt: refresh.expiresAt,
        },
      });
      return access.token;
    }
    const webToken = await session('WEB');
    const web = {
      Cookie: 'hsm_at=' + webToken + '; hsm_csrf=store-test',
      'x-csrf-token': 'store-test',
    };
    const mobile = {
      Authorization: 'Bearer ' + (await session('MOBILE')),
      'x-client-kind': 'mobile',
    };
    const catalog = (platform: StorePlatform = ios, reserve?: string) =>
      request(http).post(endpoint).set(mobile).send({ platform, reserve });
    return {
      id,
      web,
      webToken,
      mobile,
      catalog,
      async read(platform: StorePlatform = ios): Promise<StoreCatalog> {
        return (
          await catalog(platform)
            .expect('Cache-Control', /no-store/)
            .expect(200)
        ).body;
      },
      verify: () =>
        request(http)
          .post(endpoint + '/verify')
          .set(mobile),
    };
  }

  function hook(id: string, token = webhookToken) {
    return request(http)
      .post('/v1/annual-plans/webhooks/store')
      .set('Authorization', 'Bearer ' + token)
      .send({
        event: {
          app_user_id: id,
          original_app_user_id: id,
          transferred_to: [id],
          product_id: 'untrusted',
        },
      });
  }

  function snapshot(
    id: string,
    checkedAt: number,
    receipt: Record<string, unknown> = {},
    sku = appleSku,
  ) {
    const expires = new Date(checkedAt + 365 * 86_400_000);
    const term = {
      store: 'app_store',
      is_sandbox: true,
      purchase_date: new Date(checkedAt - 60_000).toISOString(),
      expires_date: expires.toISOString(),
      ...receipt,
    };
    const body = {
      request_date_ms: checkedAt,
      subscriber: { original_app_user_id: id, subscriptions: { [sku]: term } },
    };
    storeFetch.mockResolvedValueOnce(Response.json(body));
    return term.expires_date;
  }

  it('uses the stored session kind and actual transport, never a caller-selected channel', async () => {
    const owner = await actor();
    await request(http).post(endpoint).send({ platform: ios }).expect(401);
    await request(http).get(webCatalog).set(owner.web).expect(200);
    for (const path of [endpoint, endpoint + '/verify']) {
      await request(http)
        .post(path)
        .set(owner.web)
        .set('x-client-kind', 'mobile')
        .send({ platform: ios })
        .expect(403);
      await request(http)
        .post(path)
        .set('Authorization', 'Bearer ' + owner.webToken)
        .send({ platform: ios })
        .expect(403);
    }
    await request(http).get(webCatalog).set(owner.mobile).expect(403);
    await request(http).post(payments).set(owner.mobile).expect(403);
    await request(http)
      .post(endpoint)
      .set(owner.mobile)
      .send({ platform: ios, countryCode: 'SA', price: 1 })
      .expect(400);
    await owner.verify().expect(409);
    expect(storeFetch).not.toHaveBeenCalled();
  });

  it('offers no native sale in Syria even if both storefronts are configured', async () => {
    const owner = await actor('provider', 'SY');
    for (const platform of [ios, android] as const) {
      expect(await owner.read(platform)).toMatchObject({
        countryCode: 'SY',
        store: null,
        membership: null,
      });
      await owner.catalog(platform, platform === ios ? appleSku : playSku).expect(409);
    }
    expect(await db.prisma.storeMembership.count({ where: { providerProfileId: owner.id } })).toBe(
      0,
    );
  });

  it('serializes competing platform reservations and excludes pending or paid web terms in both directions', async () => {
    const owner = await actor();
    const reviewer = await actor('admin');
    const recorder = await actor('admin');
    const plan = await readAnnualPlan(db.prisma, 'pro');
    const method: AnnualPaymentMethod = {
      id: '',
      version: 0,
      countryCode: 'SA',
      nameAr: 'مدى',
      nameEn: 'Mada',
      kind: 'LINK',
      recipientLabel: 'Test destination',
      enabled: true,
      qrImageUrl: '',
      checkoutUrl: 'https://example.invalid/checkout',
      officeAddress: '',
      officePhotos: [],
      instructionsAr: '',
      instructionsEn: '',
    };
    const destination = (
      await request(http)
        .put(admin + '/methods')
        .set(reviewer.web)
        .send({ method, reason: 'Configure test checkout' })
        .expect(200)
    ).body;
    const receipt = await sharp({
      create: { width: 24, height: 24, channels: 3, background: '#345678' },
    })
      .png()
      .toBuffer();
    const transactionRef = 'STORE-102';
    const submit = () =>
      request(http)
        .post(payments)
        .set(owner.web)
        .field('planCode', 'pro')
        .field('planVersion', String(plan.version))
        .field('methodId', destination.id)
        .field('gatewayVersion', String(destination.version))
        .field('transactionRef', transactionRef)
        .attach('receipt', receipt, 'proof.png');

    await owner.catalog(ios, playSku).expect(409);
    const attempts = await Promise.all([
      owner.catalog(ios, appleSku),
      owner.catalog(android, playSku),
    ]);
    expect(attempts.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await owner.read()).toMatchObject({ blocked: true, store: { products: [] } });
    expect((await submit().expect(409)).body.error.details.reason).toBe('STORE_MEMBERSHIP_ACTIVE');

    const where = {
      providerProfileId_mode: { providerProfileId: owner.id, mode: 'SANDBOX' as const },
    };
    await db.prisma.storeMembership.update({
      where,
      data: { checkoutUntil: new Date(Date.now() - 1000) },
    });
    const pending = (await submit().expect(201)).body;
    expect(await owner.read()).toMatchObject({
      current: { code: 'basic' },
      blocked: true,
      store: { products: [] },
    });
    await owner.catalog(ios, appleSku).expect(409);
    const review = admin + '/payments/' + pending.id;
    await request(http)
      .get(review + '/receipt')
      .set(recorder.web)
      .expect(200);
    await request(http)
      .post(review + '/settlement')
      .set(recorder.web)
      .send({ transactionRef, amountSyp: plan.annualPriceSyp })
      .expect(201);
    await request(http)
      .get(review + '/receipt')
      .set(reviewer.web)
      .expect(200);
    const end = new Date(Date.now() + 90 * 86_400_000);
    end.setUTCHours(0, 0, 0, 0);
    await request(http)
      .post(review + '/decision')
      .set(reviewer.web)
      .send({ decision: 'approve', expiresAt: end.toISOString() })
      .expect(200);
    expect(await owner.read(android)).toMatchObject({
      current: { code: 'pro' },
      membership: null,
      blocked: true,
      store: { products: [] },
    });
    await owner.catalog(android, playSku).expect(409);
  }, 30_000);

  it('verifies restoration and renewal server-side, keeps cancelled terms and revokes refunds despite stale retries', async () => {
    const owner = await actor();
    const { store } = await owner.read();
    expect(store).toMatchObject({
      publicKey: 'appl_test01',
      storefront: 'SAU',
      products: [{ code: 'pro', productId: appleSku, annualPriceSyp: 1_000_000 }],
    });
    const id = store!.appUserId;
    expect(id).not.toBe(owner.id);
    expect((await owner.read(android)).store?.appUserId).toBe(id);
    await hook(id, 'invalid').expect(403);
    expect(storeFetch).not.toHaveBeenCalled();

    const now = Date.now() - 10_000;
    const expiresAt = snapshot(id, now);
    await owner.verify().expect(200, { verified: true });
    expect(storeFetch).toHaveBeenCalledWith(
      'https://api.revenuecat.com/v1/subscribers/' + id,
      expect.objectContaining({
        redirect: 'error',
        headers: expect.objectContaining({
          Authorization: 'Bearer ' + restKey,
          'X-Is-Sandbox': 'true',
        }),
      }),
    );
    expect(await owner.read()).toMatchObject({
      current: { code: 'pro' },
      blocked: true,
      membership: { platform: ios, autoRenew: true, expiresAt },
      store: { products: [] },
    });
    await owner.catalog(ios, appleSku).expect(409);
    expect(
      await db.prisma.providerProfile.findUniqueOrThrow({ where: { id: owner.id } }),
    ).toMatchObject({ annualEnrolled: true });

    const renewed = snapshot(id, now + 1000);
    await hook(id).expect(200, { received: true });
    expect(storeFetch).toHaveBeenCalledTimes(2);
    expect((await owner.read()).membership?.expiresAt).toBe(renewed);
    snapshot(id, now + 2000, {
      expires_date: renewed,
      unsubscribe_detected_at: new Date(now).toISOString(),
    });
    await hook(id).expect(200);
    expect((await owner.read()).membership).toMatchObject({ expiresAt: renewed, autoRenew: false });
    snapshot(id, now - 600_000, { refunded_at: new Date(now).toISOString() });
    await hook(id).expect(503);
    expect((await owner.read()).current.code).toBe('pro');
    snapshot(id, now + 3000, { refunded_at: new Date(now).toISOString() });
    await hook(id).expect(200);
    for (const older of [now + 3000, now + 2000]) {
      snapshot(id, older);
      await hook(id).expect(200);
      expect(await owner.read()).toMatchObject({
        current: { code: 'basic' },
        membership: null,
        blocked: false,
      });
    }
  });

  it('maps Play receipts to base plans and allows restoration when new sales are paused', async () => {
    const owner = await actor();
    const { store } = await owner.read(android);
    expect(store).toMatchObject({ products: [{ code: 'pro_plus', productId: playSku }] });
    const id = store!.appUserId;
    await owner.catalog(android, playSku).expect(200);
    process.env.STORE_CATALOG = JSON.stringify({ ...config, sales: false });
    expect((await owner.read(android)).store).toMatchObject({ appUserId: id, products: [] });
    snapshot(id, Date.now() - 1000, { store: 'play_store' }, 'professional');
    await owner.verify().expect(200);
    expect(await owner.read()).toMatchObject({
      current: { code: 'pro_plus' },
      membership: { platform: android },
    });
    expect(await db.prisma.storeMembership.findUniqueOrThrow({ where: { id } })).toMatchObject({
      checkoutUntil: null,
      productId: playSku,
    });
  });

  it('keeps restored LIVE rows, identities and receipts separate from SANDBOX authorizations', async () => {
    const owner = await actor();
    const live = await db.prisma.storeMembership.create({
      data: {
        providerProfileId: owner.id,
        mode: 'LIVE',
        platform: ios,
        planCode: 'pro',
        productId: appleSku,
        checkedAt: new Date(),
        startsAt: new Date(Date.now() - 1000),
        expiresAt: new Date(Date.now() + 86_400_000),
        autoRenew: true,
      },
    });
    const catalog = await owner.read();
    expect(catalog).toMatchObject({ current: { code: 'basic' }, membership: null, blocked: false });
    const id = catalog.store!.appUserId;
    expect(id).not.toBe(live.id);
    await hook(live.id).expect(200);
    expect(storeFetch).not.toHaveBeenCalled();
    snapshot(id, Date.now() - 1000, { is_sandbox: false });
    await owner.verify().expect(200);
    expect((await owner.read()).membership).toBeNull();
    process.env.STORE_CATALOG = JSON.stringify({ ...config, mode: 'LIVE' });
    expect((await owner.read()).store).toBeNull();
    await hook(id).expect(503);
    expect(await db.prisma.storeMembership.findUniqueOrThrow({ where: { id: live.id } })).toEqual(
      live,
    );
  });
});
