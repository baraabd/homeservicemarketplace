import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AnnualPaymentMethod } from '@homeservicemarketplace/contracts';
import { type ExecutionContext, type INestApplication, VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import sharp from 'sharp';
import { Readable } from 'node:stream';
import { RESTRICTED_OBJECT_STORAGE } from '../../src/infrastructure/storage/restricted-object-storage.port';
import { NotificationWriter } from '../../src/modules/notifications/notification-writer';
import { TechnicalIncidentsService } from '../../src/modules/technical-monitor/technical-incidents.service';
import { MALWARE_SCANNER_PORT } from '../../src/modules/provider/verification/media/malware-scanner.port';
import request from 'supertest';
import { AppConfigService } from '../../src/config/app-config.service';
import { AllExceptionsFilter } from '../../src/infrastructure/http/all-exceptions.filter';
import {
  AnnualCatalogAdminController,
  AnnualCatalogProviderController,
} from '../../src/modules/annual-plans/annual-catalog.controller';
import { ShamCashService } from '../../src/modules/annual-plans/shamcash.service';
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
const manualOwner = 'shamcash-owner';
const fallbackOwner = 'annual-fallback';
const providers = [sy, sa, trial, manualOwner, fallbackOwner];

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
};
const link: AnnualPaymentMethod = {
  ...qr,
  countryCode: 'SA',
  kind: 'LINK',
  nameAr: 'مدى',
  nameEn: 'Mada',
  qrImageUrl: '',
  checkoutUrl: 'https://example.invalid/checkout',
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

  async function createApp(manual?: {
    scan: () => unknown;
    onWrite?: () => void;
    configured?: boolean;
  }) {
    const builder = Test.createTestingModule({
      controllers: [
        AnnualCatalogAdminController,
        AnnualCatalogProviderController,
        ShamCashProviderController,
        ShamCashAdminController,
      ],
      providers: [
        AnnualCatalogService,
        NotificationWriter,
        TechnicalIncidentsService,
        ...annualPaymentProviders(db.prisma, root),
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate(context: ExecutionContext) {
          const req = context.switchToHttp().getRequest();
          const id = req.header('x-test-actor');
          req.user = {
            id,
            clientKind: 'WEB',
            roles:
              id === recorder
                ? ['admin', 'provider']
                : [providers.includes(id) ? 'provider' : 'admin'],
          };
          req.authTransport = 'cookie';
          return Boolean(id);
        },
      });
    if (manual) {
      const objects = new Map<string, Buffer>();
      builder.overrideProvider(AppConfigService).useValue({
        get: (key: string) => {
          if (key === 'STORAGE_DRIVER') return 'b2';
          if (key === 'ANNUAL_SHAMCASH_MANUAL_REVIEW') return !manual.configured;
          return process.env[key];
        },
      });
      builder
        .overrideProvider(MALWARE_SCANNER_PORT)
        .useValue({ scannerId: 'fixture', isRealScanner: !!manual.configured, scan: manual.scan });
      builder.overrideProvider(RESTRICTED_OBJECT_STORAGE).useValue({
        async putObjectFromBuffer({ key, body }: { key: string; body: Buffer }) {
          if (objects.has(key)) throw new Error('Already stored');
          manual.onWrite?.();
          objects.set(key, Buffer.from(body));
        },
        async openReadStream(key: string) {
          const bytes = objects.get(key);
          if (!bytes) throw new Error('Not found');
          return Readable.from([bytes]);
        },
        async deleteObject(key: string) {
          objects.delete(key);
        },
      });
    }
    const moduleRef = await builder.compile();
    const instance = moduleRef.createNestApplication();
    instance.use(cookieParser());
    instance.useGlobalFilters(new AllExceptionsFilter(moduleRef.get(AppConfigService)));
    instance.enableVersioning({ type: VersioningType.URI });
    await instance.init();
    return instance;
  }

  beforeAll(async () => {
    db = await createIsolatedDatabase('annual_countries');
    silverVersion = (await readAnnualPlan(db.prisma, 'pro')).version;
    root = await mkdtemp(join(tmpdir(), 'annual-countries-'));
    app = await createApp();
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
      if (id === recorder)
        await db.prisma.userRole.create({
          data: { user: { connect: { id } }, role: { connect: { name: 'provider' } } },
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
    await write({ ...link, checkoutUrl: 'https://example.invalid/pay?price={amount}' }).expect(400);
    await write({ ...link, nameEn: 'Stripe' }).expect(400);
    await write({ ...link, rail: 'SYRIATEL_CASH' }).expect(400);
    await write({ ...link, checkoutUrl: 'https://checkout.stripe.com/payment' }).expect(400);
    await write({ ...qr, qrImageUrl: '' }).expect(400);
    await write({
      ...qr,
      kind: 'OFFICE',
      qrImageUrl: '',
      officeAddress: 'Test office',
    }).expect(400);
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

  it('allows only Syrian checkout on hosted deployments even with restored foreign destinations', async () => {
    const foreign = await save(link);
    const local = await save({
      ...qr,
      instructionsAr: 'الدفع بالليرة السورية',
      instructionsEn: 'Pay in SYP',
    });
    const runtime = jest.replaceProperty(process, 'env', { ...process.env, APP_ENV: 'staging' });
    try {
      await write(link).expect(400);
      await write({ ...qr, instructionsAr: 'ادفع ٥٠ ريال' }).expect(400);
      await write({
        ...link,
        countryCode: 'SY',
        checkoutUrl: 'https://example.invalid/pay?currency=EUR',
      }).expect(400);
      expect((await catalog(sy)).methods).toContainEqual(local);
      expect((await catalog(sa)).methods).toEqual([]);
      await submit(sa, foreign, receipt).expect(409);
      await submit(sy, foreign, receipt).expect(409);
      await pending(0);
    } finally {
      runtime.restore();
      await save({ ...foreign, enabled: false });
      await save({ ...local, enabled: false });
    }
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
    const hosted = jest.replaceProperty(process, 'env', { ...process.env, APP_ENV: 'staging' });
    try {
      await request(http)
        .post(queue + '/' + second + '/settlement')
        .set(actor(recorder))
        .send({ transactionRef: 'T-102', amountSyp: 1_000_000 })
        .expect(409);
      expect((await intent(second)).status).toBe('PROCESSING');
    } finally {
      hosted.restore();
    }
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
        amountSyp: 1_000_000,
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
        .send({ transactionRef: 'T-102', amountSyp: 1_000_000 })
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
    const alias = await save({
      ...link,
      nameEn: 'Visa',
      recipientLabel: 'TEST DESTINATION',
    });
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
      const profile = await db.prisma.providerProfile.findUniqueOrThrow({
        where: { id: trial },
      });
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
        .send({ transactionRef, amountSyp: 1_000_000 })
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

  it('routes a country receipt to Finance during a mid-upload outage and resumes scanning without losing the proof', async () => {
    const method = await save({ ...qr, recipientLabel: 'Fallback account' });
    const clean = { state: 'CLEAN', scannerId: 'fixture' };
    const scan = jest.fn().mockResolvedValue(clean);
    const write = jest.fn();
    const instance = await createApp({ configured: true, scan, onWrite: write });
    try {
      const api = request(instance.getHttpServer());
      const owner = actor(fallbackOwner);
      const status = async () => (await api.get(history).set(owner).expect(200)).body;
      expect(await status()).toMatchObject({
        scannerReady: true,
        manualFallbackAvailable: true,
        current: null,
      });
      const transactionRef = 'FALLBACK-2026';
      const upload = (photo: Buffer, reference: string) =>
        api
          .post(history)
          .set(owner)
          .field('planCode', 'pro')
          .field('planVersion', String(silverVersion))
          .field('gatewayVersion', String(method.version))
          .field('methodId', method.id)
          .field('transactionRef', reference)
          .attach('receipt', photo, 'receipt.png');
      const original = await sharp(receipt)
        .withMetadata({ orientation: 6 })
        .resize(36, 24)
        .png()
        .toBuffer();
      scan
        .mockResolvedValueOnce(clean)
        .mockRejectedValueOnce(new Error('private scanner transport error'));
      const {
        id,
        manualReview,
        status: state,
      } = (await upload(original, transactionRef).expect(201)).body;
      expect(manualReview).toBe(true);
      expect(state).toBe('pending_review');
      expect(write).toHaveBeenCalledTimes(1);
      expect(await status()).toMatchObject({
        scannerReady: false,
        manualFallbackAvailable: true,
        current: null,
        proofs: [{ id, manualReview: true, status: 'pending_review' }],
      });
      expect((await api.get(mine).set(owner).expect(200)).body.methods).toContainEqual(method);
      const receiptRow = await db.prisma.moneyManualReceiptVersion.findFirstOrThrow({
        where: { paymentIntentId: id },
        include: { mediaAsset: true },
      });
      expect(receiptRow.mediaAsset).toMatchObject({
        scanState: 'PENDING',
        scannedAt: null,
        scanSignature: null,
        visibility: 'RESTRICTED',
      });
      const monitored = await instance.get(TechnicalIncidentsService).list({ scope: 'active' });
      expect(monitored.items).toContainEqual(
        expect.objectContaining({ priority: 'HIGH', route: history }),
      );
      expect(JSON.stringify(monitored)).not.toContain(transactionRef);
      expect(JSON.stringify(monitored)).not.toContain('private scanner transport error');
      await upload(original, transactionRef).expect(409);
      expect(write).toHaveBeenCalledTimes(1);
      const row = (await api.get(queue).set(actor(reviewer)).expect(200)).body.proofs.find(
        (p: { id: string }) => p.id === id,
      );
      expect(row).toMatchObject({ manualReview: true, manualApproval: false, canApprove: false });
      const route = queue + '/' + id;
      const inspect = (user: string) => api.get(route + '/receipt').set(actor(user));
      const approve = (user: string) =>
        api
          .post(route + '/decision')
          .set(actor(user))
          .send({ decision: 'approve' });
      const rendered = (await inspect(recorder).expect(200)).body;
      expect(rendered).not.toEqual(original);
      expect((await sharp(rendered).metadata()).exif).toBeUndefined();
      await api
        .post(route + '/analyze')
        .set(actor(recorder))
        .expect(409);
      await api
        .post(route + '/settlement')
        .set(actor(recorder))
        .send({ transactionRef, amountSyp: 1_000_000 })
        .expect(201);
      await approve(recorder).expect(409);
      await approve(reviewer).expect(409);
      await inspect(reviewer).expect(200);
      await approve(reviewer).expect(200);
      expect((await status()).current.planCode).toBe('pro');
      const next = await sharp(other).resize(25, 30).png().toBuffer();
      expect((await upload(next, 'RECOVERED-2026').expect(201)).body.manualReview).toBe(false);
      expect((await status()).scannerReady).toBe(true);
      await api
        .get(history + '/' + id + '/receipt')
        .set(owner)
        .expect(200);
      const pendingId = (await status()).proofs[0].id;
      await api
        .get(queue + '/' + pendingId + '/receipt')
        .set(actor(reviewer))
        .expect(200);
      await api
        .post(queue + '/' + pendingId + '/decision')
        .set(actor(reviewer))
        .send({ decision: 'reject', adminNote: 'Test correction' })
        .expect(200);
    } finally {
      await instance.close();
    }
  }, 30000);

  it('requires a separate inspection and independent approval of manual ShamCash statements', async () => {
    const env = jest.replaceProperty(process, 'env', {
      ...process.env,
      APP_ENV: 'test',
      NODE_ENV: 'test',
    });
    const scan = jest.fn(() => {
      throw new Error('A manual transfer must not invoke a scanner');
    });
    const write = jest.fn();
    const manual = await createApp({ scan, onWrite: write });
    try {
      const api = request(manual.getHttpServer());
      const current = (await api.get(admin).set(actor(reviewer)).expect(200)).body;
      expect(current).toMatchObject({ manualReviewEnabled: true, scannerReady: false });
      const config = {
        ...current.shamCash,
        enabled: true,
        recipientLabel: 'Company test account',
        qrImageUrl: 'data:image/png;base64,' + receipt.toString('base64'),
      };
      const gateway = (
        await api
          .put(admin + '/shamcash')
          .set(actor(reviewer))
          .send({ config, reason: 'Enable test destination' })
          .expect(200)
      ).body;
      const owner = actor(manualOwner);
      const sandbox = manual.get(AnnualSandboxService);
      const grant = await sandbox.change(reviewer, manualOwner, {
        action: 'GRANT',
        planCode: 'pro',
        durationDays: 7,
        planVersion: silverVersion,
        expectedVersion: 0,
        reason: 'Manual upgrade from Silver',
      });
      const catalog = (await api.get(mine).set(owner).expect(200)).body;
      expect(catalog.methods[0]).toMatchObject({
        id: 'shamcash',
        qrImageUrl: gateway.qrImageUrl,
      });
      const gold = await readAnnualPlan(db.prisma, 'pro_plus');
      const upload = (reference: string, image: Buffer, trialEnds?: string) => {
        const form = api
          .post(history)
          .set(owner)
          .field('planCode', gold.code)
          .field('planVersion', String(gold.version))
          .field('gatewayVersion', String(gateway.version))
          .field('transactionRef', reference)
          .field('methodId', 'shamcash');
        if (trialEnds) form.field('simulationEndsAt', trialEnds);
        return form.attach('receipt', image, 'proof.png');
      };
      const paused = async (count: number) =>
        api
          .get(queue + '/count')
          .set(actor(reviewer))
          .expect(200, { count });
      const photo = async (background: string) =>
        sharp({ create: { width: 32, height: 24, channels: 3, background } })
          .png()
          .toBuffer();
      const transactionRef = '7000000123456';
      const first = await photo('#fd1234');
      const end = grant.simulation!.endsAt;
      // Only this test's disposable database is touched. A stale database
      // still has both triggers, but lacks the manual image predicate.
      write.mockClear();
      await db.prisma
        .$executeRaw`ALTER FUNCTION annual_rendered_shamcash_receipt(text,text,integer,text)
        RENAME TO unavailable_annual_receipt`;
      try {
        const hidden = (await api.get(mine).set(owner).expect(200)).body;
        expect(hidden.shamCash).toMatchObject({
          enabled: false,
          qrImageUrl: '',
          recipientLabel: '',
        });
        expect(hidden.methods).not.toContainEqual(expect.objectContaining({ id: 'shamcash' }));
        const summary = (await api.get(history).set(owner).expect(200)).body;
        expect(summary).toMatchObject({ manualReviewBlocked: true, proofs: [] });
        expect(
          (await api.get(admin).set(actor(reviewer)).expect(200)).body.manualReviewBlocked,
        ).toBe(true);
        expect((await api.get(history).set(actor(sa)).expect(200)).body.manualReviewBlocked).toBe(
          false,
        );
        const blocked = await upload(transactionRef, first, end).expect(503);
        expect(blocked.body.error.details.reason).toBe('SHAMCASH_REVIEW_UNAVAILABLE');
        expect(write).not.toHaveBeenCalled();
        await paused(0);
      } finally {
        await db.prisma
          .$executeRaw`ALTER FUNCTION unavailable_annual_receipt(text,text,integer,text)
          RENAME TO annual_rendered_shamcash_receipt`;
      }

      // Recovery takes effect on the next read, without a new server or a new transfer.
      expect((await api.get(history).set(owner).expect(200)).body.manualReviewBlocked).toBe(false);
      expect((await api.get(mine).set(owner).expect(200)).body.shamCash.qrImageUrl).toBe(
        gateway.qrImageUrl,
      );
      await upload(transactionRef, first).expect(409);
      const { id } = (await upload(transactionRef, first, end).expect(201)).body;
      expect(write).toHaveBeenCalledTimes(1);
      await upload(transactionRef, first, end).expect(409);
      await paused(1);
      const list = (await api.get(queue).set(actor(reviewer)).expect(200)).body.proofs;
      expect(list).toContainEqual(
        expect.objectContaining({
          id,
          manualApproval: true,
          status: 'pending_review',
          providerProfileId: manualOwner,
        }),
      );
      const view = history + '/' + id + '/receipt';
      const path = queue + '/' + id;
      await api.get(view).set(actor(sa)).expect(404);
      await api
        .get(view)
        .set(owner)
        .expect('Cache-Control', /no-store/)
        .expect('Content-Type', /image\/png/)
        .expect(200);
      const pending = (await api.get(history).set(owner).expect(200)).body;
      expect(pending).toMatchObject({
        scannerReady: false,
        manualReviewEnabled: true,
        current: null,
        next: null,
        proofs: [{ id, paidAt: null }],
      });
      expect(JSON.stringify(pending)).not.toContain('financial-receipts/');
      const paidAt = new Date(Date.now() - 120000).toISOString();
      const match = {
        amountSyp: gold.annualPriceSyp,
        transactionRef,
        paidAt,
        companyAccountVerified: true,
      };
      const settle = (patch: Record<string, unknown> = {}) =>
        api
          .post(path + '/settlement')
          .set(actor(recorder))
          .send({ ...match, ...patch });
      const approve = (user = reviewer, patch: Record<string, unknown> = {}) =>
        api
          .post(path + '/decision')
          .set(actor(user))
          .send({ decision: 'approve', ...patch });
      const inspect = (user: string) =>
        api
          .get(path + '/receipt')
          .set(actor(user))
          .expect(200);
      const pendingFor = async (user: string) =>
        (await api.get(queue).set(actor(user)).expect(200)).body.proofs.find(
          (row: { id: string }) => row.id === id,
        );
      expect((await settle().expect(409)).body.error.details.reason).toBe('INSPECTION_REQUIRED');
      await inspect(recorder);
      // The former one-step payload is invalid on either command, even for
      // an administrator who inspected the proof and has a second role.
      await approve(recorder, match).expect(400);
      await settle({ decision: 'approve' }).expect(400);
      await settle({ companyAccountVerified: false }).expect(400);
      await settle({ paidAt: new Date(Date.now() + 3600000).toISOString() }).expect(409);
      await settle({ amountSyp: 0.01 }).expect(400);
      await settle({ amountUsd: 100 }).expect(400);
      await settle({ amountSyp: 1 }).expect(409);
      await settle({ transactionRef: 'OTHER' }).expect(409);
      await api
        .post(path + '/settlement')
        .set(actor(recorder))
        .send({ amountSyp: gold.annualPriceSyp, transactionRef })
        .expect(409);
      expect((await approve(recorder).expect(409)).body.error.details.reason).toBe(
        'INDEPENDENT_SETTLEMENT_REQUIRED',
      );
      expect(
        await db.prisma.moneyManualSettlement.count({
          where: { referenceCanonical: transactionRef },
        }),
      ).toBe(0);
      const matches = await Promise.all([settle(), settle()]);
      expect(matches.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(matches.find((r) => r.status === 201)!.body).toEqual({ settlementRecorded: true });
      expect(await pendingFor(recorder)).toMatchObject({
        status: 'pending_review',
        manualApproval: false,
        canApprove: false,
        settlementRecorded: true,
        paidAt,
      });
      expect(await pendingFor(reviewer)).toMatchObject({
        status: 'pending_review',
        manualApproval: false,
        canApprove: true,
        settlementRecorded: true,
        paidAt,
      });
      expect((await approve(recorder).expect(409)).body.error.details.reason).toBe(
        'INDEPENDENT_SETTLEMENT_REQUIRED',
      );
      expect((await approve().expect(409)).body.error.details.reason).toBe('INSPECTION_REQUIRED');
      // A valid recorded statement plus the recorder's own inspection must
      // also fail at the database boundary, outside the HTTP controller.
      const inspection = await db.prisma.moneyManualReceiptInspection.findFirstOrThrow({
        where: { reviewerUserId: recorder, receipt: { paymentIntentId: id } },
      });
      const settlement = await db.prisma.moneyManualSettlement.findFirstOrThrow({
        where: { referenceCanonical: transactionRef, recordedByUserId: recorder },
      });
      await expect(
        db.prisma.moneyManualReviewDecision.create({
          data: {
            paymentIntentId: id,
            receiptId: inspection.receiptId,
            inspectionId: inspection.id,
            reviewerUserId: recorder,
            action: 'APPROVED',
            settlementId: settlement.id,
            expectedVersion: 1,
            providerMessage: 'Invalid self-review',
            idempotencyKey: 'test-same-recorder',
            requestDigest: '0'.repeat(64),
          },
        }),
      ).rejects.toThrow('Manual approval requires independently recorded matching settlement');
      expect(
        await db.prisma.moneyPaymentIntent.findUniqueOrThrow({
          where: { id },
          select: {
            status: true,
            manualDecisions: true,
            confirmation: true,
            manualSettlementClaim: true,
          },
        }),
      ).toEqual({
        status: 'PROCESSING',
        manualDecisions: [],
        confirmation: null,
        manualSettlementClaim: null,
      });
      await inspect(reviewer);
      await approve(reviewer, match).expect(400);
      const competing = await Promise.all([approve(), approve()]);
      expect(competing.map((r) => r.status).sort()).toEqual([200, 409]);
      // The one successful response must correspond to one inspected decision,
      // one claimed settlement and a posted subscription for the actual owner.
      const purchase = await db.prisma.moneyPaymentIntent.findUniqueOrThrow({
        where: { id },
        select: {
          manualDecisions: { select: { id: true, action: true, reviewerUserId: true } },
          manualSettlementClaim: { select: { decisionId: true } },
          confirmation: {
            select: {
              amountMinor: true,
              currency: true,
              ledgerTransaction: { select: { status: true } },
              period: { select: { subscription: { select: { providerProfileId: true } } } },
            },
          },
        },
      });
      expect(purchase.manualDecisions).toEqual([
        { id: expect.any(String), action: 'APPROVED', reviewerUserId: reviewer },
      ]);
      expect(purchase.manualSettlementClaim?.decisionId).toBe(purchase.manualDecisions[0]!.id);
      expect(purchase.confirmation).toEqual({
        amountMinor: 150_000_000n,
        currency: 'SYP',
        ledgerTransaction: { status: 'POSTED' },
        period: { subscription: { providerProfileId: manualOwner } },
      });
      await paused(0);
      const approved = (await api.get(history).set(owner).expect(200)).body;
      expect(approved).toMatchObject({
        current: { planCode: 'pro_plus' },
        proofs: [
          {
            id,
            methodId: 'shamcash',
            transactionRef,
            paidAt,
            amountSyp: gold.annualPriceSyp,
            status: 'approved',
            startsAt: approved.current.startsAt,
            expiresAt: approved.current.expiresAt,
          },
        ],
      });
      expect((await sandbox.detail(manualOwner)).simulation).toBeNull();
      const nextImage = await photo('#246813');
      await upload(transactionRef, nextImage).expect(409);
      const nextRef = 'S-CASH-78';
      const second = (await upload(nextRef, nextImage).expect(201)).body.id;
      const route = queue + '/' + second;
      // A staff accountant may match the company statement. An administrator
      // still has to inspect this new receipt before approving the renewal.
      const accountant = 'manual-accountant';
      const now = new Date();
      const expiresAt = new Date(now.getTime() + 600000);
      const worker = await db.prisma.user.create({
        data: {
          id: accountant,
          firstName: 'Synthetic',
          lastName: 'Staff',
          status: 'ACTIVE',
          email: accountant + '@example.invalid',
          emailVerifiedAt: now,
          staffAccount: { create: { acceptedAt: now, invitationExpiresAt: expiresAt } },
          sessions: {
            create: {
              familyId: accountant,
              currentJti: accountant,
              tokenHash: accountant,
              ipAddress: '127.0.0.1',
              userAgent: 'test',
              clientKind: 'WEB',
              expiresAt,
            },
          },
        },
        select: { sessions: { select: { id: true } } },
      });
      await db.prisma.userRole.create({
        data: { user: { connect: { id: accountant } }, role: { connect: { name: 'accountant' } } },
      });
      await manual.get(ShamCashService).staffSettlement(
        {
          id: accountant,
          roles: ['accountant'],
          sessionId: worker.sessions[0]!.id,
          jti: accountant,
        },
        second,
        { ...match, transactionRef: nextRef },
        'Verified statement',
      );
      const renew = () =>
        api
          .post(route + '/decision')
          .set(actor(recorder))
          .send({ decision: 'approve' });
      await renew().expect(409);
      await api
        .get(route + '/receipt')
        .set(actor(recorder))
        .expect(200);
      await renew().expect(200);
      const renewed = (await api.get(history).set(owner).expect(200)).body;
      expect(renewed.next.startsAt).toBe(approved.current.expiresAt);
      expect(renewed.proofs).toHaveLength(2);
      const older = (await api.get(history).query({ after: second }).set(owner).expect(200)).body;
      expect(older.proofs).toMatchObject([{ id }]);
      await api.get(history).query({ after: second }).set(actor(sa)).expect(409);
      await api.get(view).set(owner).expect(200);
      await paused(0);
      expect(scan).not.toHaveBeenCalled();
    } finally {
      await manual.close();
      env.restore();
    }
  }, 30000);
});
