import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AnnualPaymentMethod } from '@homeservicemarketplace/contracts';
import { type ExecutionContext, type INestApplication, VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import sharp from 'sharp';
import request from 'supertest';
import { AppConfigService } from '../../src/config/app-config.service';
import { AllExceptionsFilter } from '../../src/infrastructure/http/all-exceptions.filter';
import {
  AnnualCatalogAdminController,
  AnnualCatalogProviderController,
} from '../../src/modules/annual-plans/annual-catalog.controller';
import { AnnualSandboxService } from '../../src/modules/annual-plans/annual-sandbox.service';
import {
  readAnnualPlan,
  resolveAnnualPlan,
} from '../../src/modules/annual-plans/annual-plan-resolver';
import { AnnualCatalogService } from '../../src/modules/annual-plans/annual-catalog.service';
import {
  ShamCashAdminController,
  ShamCashProviderController,
} from '../../src/modules/annual-plans/shamcash.controller';
import { JwtAuthGuard } from '../../src/modules/iam/authentication/guards/jwt-auth.guard';
import { loadMapAccess } from '../../src/modules/provider/available-requests/marketplace-access';
import { annualPaymentProviders } from '../support/annual-payments.fixture';
import { createIsolatedDatabase, type IsolatedDatabase } from '../support/isolated-database';

const admin = '/v1/admin/annual-plans';
const mine = '/v1/me/provider/annual-plans';
const history = '/v1/me/annual-plans/payments';
const queue = admin + '/payments';
const reviewer = 'reviewer';
const recorder = 'recorder';
const sy = 'aleppo-provider';
const sa = 'riyadh-provider';
const trial = 'trial-provider';
const providers = [sy, sa, trial];

function actor(id: string) {
  return { 'x-test-actor': id, Cookie: 'hsm_csrf=annual-test', 'x-csrf-token': 'annual-test' };
}

const qr: AnnualPaymentMethod = {
  id: '',
  version: 0,
  countryCode: 'SY',
  nameAr: 'سيريتل كاش',
  nameEn: 'Syriatel Cash',
  kind: 'QR',
  recipientLabel: 'Test destination',
  enabled: true,
  qrImageUrl: 'https://example.invalid/qr.png',
  checkoutUrl: '',
  officeAddress: '',
  officePhotos: [],
  instructionsAr: '',
  instructionsEn: '',
  sypPerUsd: 100,
};
const link: AnnualPaymentMethod = {
  ...qr,
  countryCode: 'SA',
  kind: 'LINK',
  nameAr: 'مدى',
  nameEn: 'Mada',
  qrImageUrl: '',
  checkoutUrl: 'https://example.invalid/checkout',
  sypPerUsd: null,
};

const describeDatabase = process.env.RUN_DB_INTEGRATION === '1' ? describe : describe.skip;
describeDatabase('Country-specific annual purchases (HTTP, private storage and PostgreSQL)', () => {
  let db: IsolatedDatabase;
  let root: string;
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let silverVersion: number;
  let receipt: Buffer;
  let replacement: Buffer;
  let other: Buffer;

  beforeAll(async () => {
    db = await createIsolatedDatabase('annual_countries');
    silverVersion = (await readAnnualPlan(db.prisma, 'pro')).version;
    root = await mkdtemp(join(tmpdir(), 'annual-countries-'));
    const moduleRef = await Test.createTestingModule({
      controllers: [
        AnnualCatalogAdminController,
        AnnualCatalogProviderController,
        ShamCashProviderController,
        ShamCashAdminController,
      ],
      providers: [AnnualCatalogService, ...annualPaymentProviders(db.prisma, root)],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate(context: ExecutionContext) {
          const req = context.switchToHttp().getRequest();
          const id = req.header('x-test-actor');
          req.user = { id, roles: [providers.includes(id) ? 'provider' : 'admin'] };
          req.authTransport = 'cookie';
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

    for (const name of ['admin', 'provider']) {
      await db.prisma.role.upsert({ where: { name }, create: { name }, update: {} });
    }
    for (const id of [recorder, reviewer, ...providers]) {
      const provider = providers.includes(id);
      const name = provider ? 'provider' : 'admin';
      await db.prisma.user.create({
        data: {
          id,
          email: id + '@example.invalid',
          firstName: 'Test',
          lastName: id,
          status: 'ACTIVE',
          userRoles: { create: { role: { connect: { name } } } },
        },
      });
      if (provider) {
        await db.prisma.providerProfile.create({
          data: {
            id,
            userId: id,
            initials: 'QA',
            displayName: id,
            status: 'ACTIVE',
            // Stale free-text country must not override the approved ISO code.
            serviceAreaCountry: 'Syria',
            serviceAreaCountryCode: id === sa ? 'SA' : 'SY',
            serviceAreaCity: id === sa ? 'Riyadh' : 'Aleppo',
          },
        });
      }
    }
    [receipt, replacement, other] = await Promise.all(
      ['#b2d8ab', '#e3bdf0', '#77bcca'].map((background) =>
        sharp({ create: { width: 24, height: 24, channels: 3, background } })
          .png()
          .toBuffer(),
      ),
    );
  }, 120000);

  afterAll(async () => {
    try {
      await app?.close();
    } finally {
      await db?.dispose();
      if (root) await rm(root, { recursive: true, force: true });
    }
  }, 30000);

  function write(method: AnnualPaymentMethod, id = reviewer) {
    return request(http)
      .put(admin + '/methods')
      .set(actor(id))
      .send({ method, reason: 'Configure test checkout' });
  }

  async function save(method: AnnualPaymentMethod): Promise<AnnualPaymentMethod> {
    return (await write(method).expect(200)).body;
  }

  async function catalog(id: string) {
    return (await request(http).get(mine).set(actor(id)).expect(200)).body;
  }

  function submit(
    id: string,
    method: AnnualPaymentMethod,
    image: Buffer,
    reference = 'T-102',
    simulationEndsAt?: string,
  ) {
    const upload = request(http)
      .post(history)
      .set(actor(id))
      .field('planCode', 'pro')
      .field('planVersion', String(silverVersion))
      .field('methodId', method.id)
      .field('gatewayVersion', String(method.version))
      .field('transactionRef', reference);
    if (simulationEndsAt) upload.field('simulationEndsAt', simulationEndsAt);
    return upload.attach('receipt', image, 'proof.png');
  }

  function pending(count: number) {
    return request(http)
      .get(queue + '/count')
      .set(actor(reviewer))
      .expect(200, { count });
  }

  it('requires active admin membership, CSRF, secure destinations and complete instructions', async () => {
    await write(qr, sy).expect(403);
    await write(qr, 'revoked').expect(403);
    await request(http)
      .put(admin + '/methods')
      .set('x-test-actor', reviewer)
      .send({ method: qr, reason: 'Missing CSRF' })
      .expect(403);
    await request(http)
      .get(queue + '/count')
      .set(actor(sa))
      .expect(403);
    await write({ ...link, checkoutUrl: 'http://example.invalid/pay' }).expect(400);
    await write({ ...link, nameEn: 'Stripe' }).expect(400);
    await write({ ...link, rail: 'SYRIATEL_CASH' }).expect(400);
    await write({ ...link, checkoutUrl: 'https://checkout.stripe.com/payment' }).expect(400);
    await write({ ...qr, qrImageUrl: '' }).expect(400);
    await write({ ...qr, kind: 'OFFICE', qrImageUrl: '', officeAddress: 'Test office' }).expect(
      400,
    );
    await write({ ...qr, kind: 'TRANSFER', qrImageUrl: '' }).expect(400);
  });

  it('revokes disabled destinations immediately and keeps past revisions private', async () => {
    const draft = await save({
      ...qr,
      kind: 'OFFICE',
      nameAr: 'المكتب',
      nameEn: 'Office',
      enabled: false,
      qrImageUrl: '',
      officeAddress: 'Test office',
      officePhotos: ['https://example.invalid/office.png'],
    });
    expect(JSON.stringify(await catalog(sy))).not.toContain('Test office');
    const office = await save({ ...draft, enabled: true });
    await write({ ...draft, enabled: true }).expect(409);
    await write({ ...office, countryCode: 'SA' }).expect(409);
    expect((await catalog(sy)).methods).toContainEqual(office);
    await submit(sy, draft, receipt).expect(409);
    await submit(sa, office, receipt).expect(409);
    const hidden = await save({ ...office, enabled: false });
    expect(JSON.stringify(await catalog(sy))).not.toContain('Test office');
    await submit(sy, office, receipt).expect(409);
    await submit(sy, hidden, receipt).expect(409);
    const revisions = await db.prisma.annualPlanAudit.findMany({
      where: { key: 'method:' + office.id },
      orderBy: { version: 'asc' },
    });
    expect(revisions).toMatchObject([
      { previous: null, next: draft },
      { previous: draft, next: office },
      { previous: office, next: hidden },
    ]);
  });

  it('filters by country, counts purchases and activates only inspected, independently verified receipts', async () => {
    const syria = await save({ ...qr, rail: 'SYRIATEL_CASH' });
    const saudi = await save(link);
    for (const [provider, local, foreign] of [
      [sy, syria, saudi],
      [sa, saudi, syria],
    ] as const) {
      const current = await catalog(provider);
      expect(current.countryCode).toEqual(local.countryCode);
      expect(current.methods).toContainEqual(local);
      expect(current.methods).not.toContainEqual(foreign);
    }
    await submit(sy, saudi, receipt).expect(409);
    await submit(sa, syria, receipt).expect(409);
    await pending(0);
    const first = (await submit(sy, syria, receipt).expect(201)).body.id;
    await pending(1);
    // Reference namespaces may overlap, but identical image evidence cannot be reused.
    await submit(sa, saudi, receipt).expect(409);
    const second = (await submit(sa, saudi, other).expect(201)).body.id;
    await pending(2);
    const page = await request(http)
      .get(queue)
      .query({ after: first })
      .set(actor(reviewer))
      .expect(200);
    expect(page.body.proofs).toMatchObject([{ id: second, status: 'pending_review' }]);
    await pending(2);
    const intent = (id: string) =>
      db.prisma.moneyPaymentIntent.findUniqueOrThrow({ where: { id } });
    expect((await intent(first)).method).toBe('SYRIATEL_CASH');
    expect((await intent(second)).method).toBe('MANUAL_EXTERNAL');
    await save({ ...saudi, enabled: false, nameEn: 'Archived' });
    const { proofs } = (await request(http).get(queue).set(actor(reviewer)).expect(200)).body;
    expect(proofs).toContainEqual(
      expect.objectContaining({
        id: second,
        providerCity: 'Riyadh',
        providerProfileId: sa,
        providerEmail: sa + '@example.invalid',
        countryCode: 'SA',
        methodNameEn: 'Mada',
        planCode: 'pro',
        amountUsd: 80,
      }),
    );
    expect((await request(http).get(history).set(actor(sy)).expect(200)).body.proofs).toHaveLength(
      1,
    );
    await request(http)
      .get(queue + '/' + first + '/receipt')
      .set(actor(sa))
      .expect(403);
    await request(http)
      .get(queue + '/' + first + '/receipt')
      .set(actor(reviewer))
      .expect(200);
    await request(http)
      .post(queue + '/' + first + '/analyze')
      .set(actor(sa))
      .expect(403);
    await request(http)
      .post(queue + '/' + first + '/analyze')
      .set('x-test-actor', reviewer)
      .expect(403);
    const adminNote = 'أعد إرسال صورة واضحة للإيصال.';
    await request(http)
      .post(queue + '/' + first + '/decision')
      .set(actor(reviewer))
      .send({ decision: 'reject', adminNote })
      .expect(200);
    await pending(1);
    expect((await request(http).get(history).set(actor(sy)).expect(200)).body).toMatchObject({
      current: null,
      proofs: [{ status: 'rejected', adminNote }],
    });
    const retry = (await submit(sy, syria, replacement).expect(201)).body.id;
    await pending(2);
    // A work area approved after payment affects future methods only. The
    // original receipt retains its country and may still be verified.
    await db.prisma.providerProfile.update({
      where: { id: sy },
      data: { serviceAreaCountryCode: 'SA', serviceAreaCountry: 'Saudi Arabia' },
    });
    expect((await catalog(sy)).methods).not.toContainEqual(syria);
    expect(
      await db.prisma.shamCashPaymentSubmission.findUnique({ where: { id: retry } }),
    ).toMatchObject({ countryCode: 'SY' });
    const end = new Date();
    end.setUTCDate(end.getUTCDate() + 90);
    end.setUTCHours(0, 0, 0, 0);
    const expiresAt = end.toISOString();
    for (const [id, provider] of [
      [retry, sy],
      [second, sa],
    ]) {
      const route = queue + '/' + id;
      await request(http)
        .get(route + '/receipt')
        .set(actor(recorder))
        .expect(200);
      await request(http)
        .post(route + '/settlement')
        .set(actor(recorder))
        .send({ transactionRef: 'T-102', amountUsd: 80 })
        .expect(201);
      const approve = (userId: string, expiry: string) =>
        request(http)
          .post(route + '/decision')
          .set(actor(userId))
          .send({ decision: 'approve', expiresAt: expiry });
      await approve(recorder, expiresAt).expect(409);
      const response = await request(http)
        .post(route + '/analyze')
        .set(actor(reviewer))
        .expect(409);
      expect(response.body.error.details.reason).toBe('INSPECTION_REQUIRED');
      await approve(reviewer, expiresAt).expect(409);
      await request(http)
        .get(route + '/receipt')
        .set(actor(reviewer))
        .expect('Cache-Control', /no-store/)
        .expect(200);
      await approve(reviewer, '2000-01-01T00:00:00.000Z').expect(409);
      await approve(reviewer, '2100-01-01T00:00:00.000Z').expect(409);
      expect((await catalog(provider)).current.code).toBe('basic');
      await approve(reviewer, expiresAt).expect(200);
      await approve(reviewer, expiresAt).expect(409);
      const payments = (await request(http).get(history).set(actor(provider)).expect(200)).body;
      expect(payments.current).toMatchObject({ planCode: 'pro', expiresAt });
      const profile = await db.prisma.providerProfile.findUniqueOrThrow({
        where: { id: provider },
      });
      expect(profile.annualEnrolled).toBe(true);
      const access = await loadMapAccess(db.prisma, [profile]);
      expect(access.get(profile.id)?.plan.code).toBe('pro');
      expect((await catalog(provider)).current.code).toBe('pro');
    }
    await pending(0);
    // Renaming / recreating a method and using a fresh image must not
    // allow reuse of the same receiving account's transfer number.
    const alias = await save({ ...link, nameEn: 'Visa', recipientLabel: 'TEST DESTINATION' });
    const duplicate = await submit(sa, alias, receipt).expect(409);
    expect(duplicate.body.error.details.reason).toBe('DUPLICATE_PROOF');
    await pending(0);
    expect(await db.prisma.moneyPaymentConfirmation.count()).toBe(2);
    expect(await db.prisma.ledgerEntry.count()).toBe(4);
  }, 30000);

  it('renews only the matching sandbox grant after review without consuming remaining time', async () => {
    const env = jest.replaceProperty(process, 'env', {
      ...process.env,
      APP_ENV: 'test',
      NODE_ENV: 'test',
    });
    try {
      const sandbox = app.get(AnnualSandboxService);
      const method = await save({ ...qr, recipientLabel: 'Renewal fixture' });
      const grant = (planCode: 'pro' | 'pro_plus', planVersion: number, expectedVersion: number) =>
        sandbox.change(reviewer, trial, {
          action: 'GRANT',
          planCode,
          planVersion,
          expectedVersion,
          durationDays: 7,
          reason: 'Check renewal boundaries',
        });
      const image = await sharp({
        create: { width: 24, height: 24, channels: 3, background: '#2c429f' },
      })
        .png()
        .toBuffer();
      const transactionRef = 'TRIAL-001';
      const renew = (endsAt?: string) => submit(trial, method, image, transactionRef, endsAt);
      const gold = await grant(
        'pro_plus',
        (await readAnnualPlan(db.prisma, 'pro_plus')).version,
        0,
      );
      await renew(gold.simulation!.endsAt).expect(409);
      const silver = await grant('pro', silverVersion, gold.version);
      const end = silver.simulation!.endsAt;
      const profile = await db.prisma.providerProfile.findUniqueOrThrow({ where: { id: trial } });
      const access = (await loadMapAccess(db.prisma, [profile])).get(trial);
      expect(access?.plan).toMatchObject({ code: 'pro', maxConcurrentActiveJobs: 3 });
      expect((await catalog(trial)).current).toEqual(access?.plan);
      await renew().expect(409);
      await renew('2099-01-01T00:00:00.000Z').expect(409);
      process.env.APP_ENV = 'staging';
      await renew(end).expect(409);
      process.env.APP_ENV = 'test';
      const { id } = (await renew(end).expect(201)).body;
      await renew(end).expect(409);
      expect((await sandbox.detail(trial)).blocked).toBe(true);
      const periods = async () =>
        (await request(http).get(history).set(actor(trial)).expect(200)).body;
      expect(await periods()).toMatchObject({ current: null, next: null });
      const route = queue + '/' + id;
      await request(http)
        .get(route + '/receipt')
        .set(actor(recorder))
        .expect(200);
      await request(http)
        .post(route + '/settlement')
        .set(actor(recorder))
        .send({ transactionRef, amountUsd: 80 })
        .expect(201);
      await request(http)
        .get(route + '/receipt')
        .set(actor(reviewer))
        .expect(200);
      await request(http)
        .post(route + '/decision')
        .set(actor(reviewer))
        .send({ decision: 'approve' })
        .expect(200);
      expect(await periods()).toMatchObject({
        current: null,
        next: { planCode: 'pro', startsAt: end },
      });
      expect((await catalog(trial)).simulation.endsAt).toBe(end);
      expect((await resolveAnnualPlan(db.prisma, trial, new Date(end))).code).toBe('pro');
      await renew(end).expect(409);
    } finally {
      env.restore();
    }
  }, 30000);
});
