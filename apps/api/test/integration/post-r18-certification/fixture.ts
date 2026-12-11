import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { lstat, writeFile, rename } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import sharp from 'sharp';
import {
  CURRENT_LEGAL_DOCUMENTS,
  type ManualPaymentDetailV1,
  type ManualReceiptReservationV1,
  type ManualReviewDetailV1,
  type MoneyMyPlanWireV1,
  type PaymentIntentWireV1,
} from '@homeservicemarketplace/contracts';
import {
  r24MoneyHttpFixture,
  R24_PERMISSIONS,
  type R24ActorName,
  type R24HttpSession,
} from '../../support/r24-money-http.fixture';
import { InMemoryMailAdapter } from '../../../src/infrastructure/mail/in-memory-mail.adapter';
import { OutboxWorker } from '../../../src/infrastructure/outbox/outbox.worker';
import { EvidenceScanJob } from '../../../src/modules/provider/verification/media/evidence-scan.job';
import { PasswordService } from '../../../src/modules/iam/authentication/services/password.service';
import { LedgerService } from '../../../src/modules/money/ledger/ledger.service';
import { MANUAL_ADAPTER_ID } from '../../../src/modules/money/adapters/manual/manual-rail.config';
import { MoneyCommandService } from '../../../src/modules/money/application/money-command.service';

const { validCiDatabaseTarget } =
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- Share the launcher's exact target boundary with the Jest fixture.
  require('../../../../../scripts/production/cross-role-certification/ci-database.cjs') as {
    validCiDatabaseTarget(
      raw: string | undefined,
      options?: { allowBoundedPool?: boolean },
    ): boolean;
  };

// One composition, shared with R24/R30, rather than a fifth application stack.
// Real AppModule, newly migrated PostgreSQL, real Redis, ClamAV and actual money
// participants. ONLY initial actors, reference data and synthetic XTS policies
// are fixture writes. No accepted provider, booking, scan verdict, subscription,
// payment, ledger posting, refund result or review is seeded.
// Test mail observes genuinely generated/delivered OTPs; it is not SMTP evidence.
export const VERSION = { contractVersion: 'hsm.money.v1' } as const;
export type RefundEffect = 'SUSPEND_SUBSCRIPTION' | 'CANCEL_SUBSCRIPTION';
export const ENGINES = ['chromium', 'firefox', 'webkit'] as const;
export type Engine = (typeof ENGINES)[number];
export interface BrowserAccount {
  email: string;
  password: string;
  userId: string;
  profileId: string;
  otpFile: string;
}
export interface Purchase {
  intent: PaymentIntentWireV1;
  planVersionId: string;
  confirmationId: string;
  subscriptionId: string;
  periodId: string;
  receiptAssetId: string;
  receiptVersionId: string;
  policyVersion: string;
  effect: RefundEffect;
  contentSha256?: string;
}
export interface BrowserProject {
  accounts: Record<
    'provider' | 'seeker' | 'outsider' | 'payer' | 'admin' | 'recorder',
    BrowserAccount
  >;
  purchases: Record<RefundEffect, Purchase>;
}

export async function post<T>(
  session: R24HttpSession,
  path: string,
  body: unknown,
  expected: number,
  key = 'r35-' + randomUUID(),
): Promise<T> {
  const result = await session.request<T>(path, { method: 'POST', body, idempotencyKey: key });
  assert.equal(result.status, expected, `R35 ${path.split('?')[0]} returned HTTP ${result.status}`);
  return result.body;
}

export async function createR35Fixture(options: { privateDir?: string; browsers?: boolean } = {}) {
  if (
    process.env.RUN_DB_INTEGRATION !== '1' ||
    process.env.NODE_ENV !== 'test' ||
    process.env.APP_ENV !== 'test'
  )
    throw new Error('R35 fixture requires explicit disposable test integration gates.');
  const validPort = (value: string | undefined) =>
    typeof value === 'string' && /^[1-9][0-9]{0,4}$/u.test(value) && Number(value) <= 65535;
  if (!validCiDatabaseTarget(process.env.DATABASE_URL, { allowBoundedPool: true }))
    throw new Error(
      'R35 fixture requires the exact disposable loopback database without connection overrides.',
    );
  if (process.env.REDIS_URL) {
    const redis = new URL(process.env.REDIS_URL);
    if (
      redis.protocol !== 'redis:' ||
      !['127.0.0.1', 'localhost', '[::1]'].includes(redis.hostname) ||
      !validPort(redis.port) ||
      redis.search ||
      redis.hash ||
      !['', '/', '/12'].includes(redis.pathname)
    )
      throw new Error('R35 fixture refuses an alternate Redis connection authority.');
  } else if (
    !['127.0.0.1', 'localhost', '::1'].includes(process.env.REDIS_HOST ?? '') ||
    !validPort(process.env.REDIS_PORT)
  ) {
    throw new Error('R35 fixture requires explicit bounded loopback Redis.');
  }
  if (
    !['127.0.0.1', 'localhost', '::1'].includes(process.env.CLAMAV_HOST ?? '') ||
    !validPort(process.env.CLAMAV_PORT)
  )
    throw new Error('R35 fixture requires explicit bounded loopback ClamAV.');
  if (options.browsers) {
    if (!options.privateDir || !isAbsolute(options.privateDir))
      throw new Error('R35 needs an owned private directory.');
    const mode = await lstat(options.privateDir);
    if (!mode.isDirectory() || mode.isSymbolicLink() || (mode.mode & 0o777) !== 0o700)
      throw new Error('R35 private directory must be an actual mode-0700 directory.');
  }
  const previous = process.env.MONEY_REFUND_AUTHORIZATION_ENABLED;
  process.env.MONEY_REFUND_AUTHORIZATION_ENABLED = 'true';
  let h: Awaited<ReturnType<typeof r24MoneyHttpFixture>> | undefined;
  let pump: NodeJS.Timeout | undefined;
  let pumping: Promise<void> = Promise.resolve();
  let workerFailure = false;
  const passwords = new Map<string, string>();
  const mailFiles = new Map<string, string>();
  let stopped = false;
  async function dispose() {
    stopped = true;
    if (pump) clearTimeout(pump);
    try {
      await pumping;
      await h?.dispose();
    } finally {
      if (previous === undefined) delete process.env.MONEY_REFUND_AUTHORIZATION_ENABLED;
      else process.env.MONEY_REFUND_AUTHORIZATION_ENABLED = previous;
    }
  }
  try {
    h = await r24MoneyHttpFixture({ scannerDriver: 'clamav', isolateRateLimits: true });
    const runtime = h;
    const mailbox = h.app.get(InMemoryMailAdapter);
    const originalSend = mailbox.send.bind(mailbox);
    mailbox.send = async (message) => {
      await originalSend(message);
      const target = mailFiles.get(message.to.toLowerCase());
      const code = message.text?.match(/\b\d{6}\b/u)?.[0];
      if (!target || !code) return;
      const temporary = target + '.' + randomUUID() + '.tmp';
      await writeFile(
        temporary,
        JSON.stringify({
          id: randomUUID(),
          code,
          createdAt: new Date().toISOString(),
          transport: 'REAL_AUTH_TEST_MAIL',
        }),
        { flag: 'wx', mode: 0o600 },
      );
      await rename(temporary, target);
    };
    for (const actor of Object.values(h.actors)) {
      const password = 'R35!' + randomBytes(24).toString('base64url') + 'a7';
      passwords.set(actor.email, password);
      await h.prisma.user.update({
        where: { id: actor.userId },
        data: { passwordHash: await h.app.get(PasswordService).hash(password) },
      });
    }
    const adminRole = await h.prisma.role.findUniqueOrThrow({ where: { name: 'admin' } });
    await h.prisma.userRole.create({
      data: { userId: h.actors.noPermission.userId, roleId: adminRole.id },
    });
    for (const key of [
      R24_PERMISSIONS.review,
      R24_PERMISSIONS.receiptSettlement,
      R24_PERMISSIONS.refundReview,
    ])
      await h.grant('noPermission', key);
    await h.grant('reviewer', R24_PERMISSIONS.receiptView);
    // Bootstrap independent operator permissions only in the newly created DB.
    // Decisions themselves still go through their public guarded endpoints.
    for (const key of [
      'user:read:self',
      'user:write:self',
      'user:read:any',
      'verification:evidence:view',
      'verification:decide',
      'portfolio:read',
      'portfolio:review',
      'reviews:read',
    ]) {
      const permission = await h.prisma.permission.upsert({
        where: { key },
        update: {},
        create: { key, description: 'R35 isolated operator fixture' },
      });
      await h.prisma.rolePermission.upsert({
        where: {
          roleId_permissionId: {
            roleId: h.actors.reviewer.permissionRoleId,
            permissionId: permission.id,
          },
        },
        update: {},
        create: { roleId: h.actors.reviewer.permissionRoleId, permissionId: permission.id },
      });
    }
    for (const name of ['customer', 'provider']) {
      const role = await h.prisma.role.findUniqueOrThrow({ where: { name } });
      for (const key of ['user:read:self', 'user:write:self']) {
        const permission = await h.prisma.permission.findUniqueOrThrow({ where: { key } });
        await h.prisma.rolePermission.upsert({
          where: { roleId_permissionId: { roleId: role.id, permissionId: permission.id } },
          update: {},
          create: { roleId: role.id, permissionId: permission.id },
        });
      }
    }
    await h.prisma.serviceCategory.upsert({
      where: { slug: 'plumbing' },
      update: {},
      create: {
        slug: 'plumbing',
        labelEn: 'Plumbing and sanitary installations',
        labelAr: 'السباكة والتركيبات الصحية',
        icon: 'Wrench',
        sortOrder: 1,
        isLeaf: true,
        isActive: true,
      },
    });
    await h.prisma.city.upsert({
      where: { id: 'geonames-170654' },
      update: {},
      create: {
        id: 'geonames-170654',
        cityKey: 'damascus',
        labelEn: 'Damascus',
        labelAr: 'دمشق',
        countryCode: 'SY',
        latitude: 33.5102,
        longitude: 36.29128,
        source: 'geonames',
        sourceId: '170654',
        aliases: ['دمشق'],
      },
    });
    await h.prisma.platformSetting.upsert({
      where: { key: 'platform_supported_markets' },
      update: {},
      create: {
        key: 'platform_supported_markets',
        value: [
          {
            countryCode: 'SY',
            enabled: true,
            displayNameKey: 'market.SY',
            defaultTimezone: 'Asia/Damascus',
            bounds: { south: 32.3, west: 35.6, north: 37.4, east: 42.4 },
          },
        ],
      },
    });
    await h.prisma.verificationRequirementPolicy.create({
      data: {
        version: h.key('synthetic-identity'),
        country: null,
        providerType: null,
        categoryId: null,
        requirements: { documents: ['INDIVIDUAL_IDENTITY'], verificationRequired: true },
        publishedAt: new Date(),
      },
    });

    async function login(actor: R24ActorName): Promise<R24HttpSession> {
      const account = runtime.actors[actor];
      const session = runtime.session();
      const challenge = await post<{ challengeId: string }>(
        session,
        '/v1/auth/login',
        { email: account.email, password: passwords.get(account.email) },
        200,
      );
      const code = mailbox.lastSentTo(account.email)?.text?.match(/\b\d{6}\b/u)?.[0];
      assert(code, 'The actual test mail adapter must have delivered an OTP.');
      await post(session, '/v1/auth/verify-otp', { challengeId: challenge.challengeId, code }, 200);
      return session;
    }
    // First attempts only: no inherited R24 login retry can hide a failure.
    const owner = await login('owner');
    const reviewer = await login('reviewer');
    const recorder = await login('noPermission');
    const outsider = await login('otherProvider');

    async function drainOutbox() {
      for (let batch = 0; batch < 12; batch += 1)
        if ((await runtime.app.get(OutboxWorker).runOnce()) === 0) return;
      throw new Error('R35 due work did not drain within twelve real worker batches.');
    }

    async function purchase(effect: RefundEffect): Promise<Purchase> {
      const label = randomUUID();
      const accounts = await Promise.all(
        ['clearing', 'revenue'].map((kind) =>
          runtime.app
            .get(LedgerService)
            .openAccount(
              { kind: 'SYSTEM', system: 'r35.synthetic.fixture' },
              { key: label + '-' + kind, ownerType: 'PLATFORM', currency: 'XTS' },
            ),
        ),
      );
      const plan = await runtime.prisma.subscriptionPlanVersion.create({
        data: {
          planKey: label,
          version: 1,
          billingInterval: 'MONTHLY',
          priceMinor: 1000n,
          currency: 'XTS',
          publishedAt: new Date(Date.now() - 60_000),
          entitlements: [{ key: 'r35.requests', value: { kind: 'LIMIT', limit: 2 } }],
        },
      });
      const policyVersion = 'r35-synthetic-' + label;
      await runtime.prisma.moneyManualInstructionVersion.create({
        data: {
          planVersionId: plan.id,
          method: 'CASH_OFFICE',
          adapterId: MANUAL_ADAPTER_ID,
          mode: 'SANDBOX',
          accountReference: 'SYNTHETIC-NO-TRANSFER-' + label,
          currency: 'XTS',
          debitAccountId: accounts[0].account.id,
          creditAccountId: accounts[1].account.id,
          configVersion: policyVersion,
          instructions: {
            en: 'R35 synthetic operator simulation. Never transfer real money.',
            ar: 'محاكاة اختبارية فقط. لا تحوّل أموالاً حقيقية.',
          },
          market: 'SYNTHETIC_TEST',
          minorUnitScale: 0,
          policyVersion,
          referencePolicy: 'EXACT_TRIM',
          maxAmountMinor: 1000n,
          receiptMaxBytes: 128 * 1024,
          uploadTtlSeconds: 1800,
          quoteTtlSeconds: 3600,
          retentionDays: 7,
          validFrom: new Date(Date.now() - 60_000),
          validUntil: new Date(Date.now() + 7_200_000),
          approvedAt: new Date(Date.now() - 120_000),
          enabled: true,
        },
      });
      await runtime.prisma.moneyApprovedRefundPolicy.create({
        data: {
          version: policyVersion,
          planVersionId: plan.id,
          method: 'CASH_OFFICE',
          mode: 'SANDBOX',
          currency: 'XTS',
          approvalReference: 'SYNTHETIC-FIXTURE-NOT-COMMERCIAL-APPROVAL',
          approvedAt: new Date(Date.now() - 120_000),
          validFrom: new Date(Date.now() - 60_000),
          validUntil: new Date(Date.now() + 7_200_000),
          entitlementEffect: effect,
          rules: {
            version: policyVersion,
            approvalReference: 'SYNTHETIC-FIXTURE-NOT-COMMERCIAL-APPROVAL',
            planVersionId: plan.id,
            method: 'CASH_OFFICE',
            mode: 'SANDBOX',
            currency: 'XTS',
            reasonCodes: ['R35_SYNTHETIC_REFUND'],
            refundWindowSeconds: 7200,
            allowPartial: false,
            requireRequesterReviewerSeparation: true,
            requireOriginalReviewerSeparation: true,
            feeTreatment: 'NO_DEDUCTION',
            taxTreatment: 'NO_ADJUSTMENT',
            proRataTreatment: 'NONE',
            entitlementPolicyVersion: policyVersion,
          },
        },
      });
      const intent = await post<PaymentIntentWireV1>(
        owner,
        '/v1/money/intents',
        { ...VERSION, method: 'CASH_OFFICE', planVersionId: plan.id },
        201,
      );
      const path = '/v1/money/manual/intents/' + intent.id;
      const initial = await owner.request<ManualPaymentDetailV1>(path);
      assert.equal(initial.status, 200);
      const bytes = await sharp(randomBytes(48), { raw: { width: 4, height: 4, channels: 3 } })
        .png()
        .toBuffer();
      const reservation = await post<ManualReceiptReservationV1>(
        owner,
        path + '/receipts',
        {
          contentType: 'image/png',
          sizeBytes: bytes.length,
          expectedVersion: initial.body.version,
          filename: 'r35-synthetic-receipt.png',
        },
        201,
      );
      const contentPath = '/v1/money/manual/receipts/' + reservation.mediaAssetId + '/content';
      assert.equal(
        (
          await owner.request(contentPath, {
            method: 'PUT',
            rawBody: bytes,
            headers: { 'content-type': 'image/png' },
          })
        ).status,
        200,
      );
      const finalized = await post<ManualPaymentDetailV1>(
        owner,
        '/v1/money/manual/receipts/' + reservation.mediaAssetId + '/finalize',
        undefined,
        200,
      );
      assert.equal(finalized.receipts[0]?.scanStatus, 'CLEAN');
      await post(owner, path + '/submit', { expectedVersion: finalized.version }, 200);
      const inspected = await reviewer.request<Uint8Array>(contentPath, {
        responseType: 'bytes',
        headers: { origin: 'http://127.0.0.1:5324' },
      });
      assert.equal(inspected.status, 200);
      assert.deepEqual(Buffer.from(inspected.body), bytes);
      assert.match(inspected.headers.get('cache-control') ?? '', /no-store/u);
      const reviewPath = '/v1/money/manual/review/intents/' + intent.id;
      const settlement = await post<{ id: string }>(
        recorder,
        reviewPath + '/settlements',
        {
          reference: 'R35-SYNTHETIC-' + label,
          amount: intent.total,
          occurredAt: new Date().toISOString(),
          evidenceSource: 'SANDBOX_OPERATOR_SIMULATION',
        },
        201,
      );
      const state = await reviewer.request<ManualReviewDetailV1>(reviewPath);
      assert.equal(state.status, 200);
      const key = runtime.key('approval');
      const body = {
        expectedVersion: state.body.version,
        receiptVersionId: reservation.receiptVersionId,
        inspectionId: inspected.headers.get('x-receipt-inspection-id'),
        action: 'APPROVE',
        settlementId: settlement.id,
        providerMessage: 'R35 synthetic operator confirmation.',
      };
      for (let delivery = 0; delivery < 2; delivery += 1)
        assert.equal(
          (await post<ManualReviewDetailV1>(reviewer, reviewPath + '/decisions', body, 202, key))
            .status,
          'APPROVED',
        );
      const confirmation = await runtime.prisma.moneyPaymentConfirmation.findUniqueOrThrow({
        where: { paymentIntentId: intent.id },
        include: { period: true },
      });
      assert(confirmation.period);
      const period = confirmation.period;
      const active = await owner.request<MoneyMyPlanWireV1>(
        '/v1/money/my-plan?subscriptionId=' + period.subscriptionId,
      );
      assert.equal(active.status, 200);
      assert.equal(active.body.status, 'ACTIVE');
      const event = await runtime.prisma.moneyExternalEvent.findFirstOrThrow({
        where: { paymentIntentId: intent.id, status: 'PROCESSED' },
      });
      await runtime.app.get(MoneyCommandService).processExternalEvent(event.id);
      assert.equal(
        await runtime.prisma.subscriptionPeriod.count({
          where: { paymentConfirmationId: confirmation.id },
        }),
        1,
      );
      await drainOutbox();
      return {
        intent,
        planVersionId: plan.id,
        confirmationId: confirmation.id,
        subscriptionId: period.subscriptionId,
        periodId: period.id,
        receiptAssetId: reservation.mediaAssetId,
        receiptVersionId: reservation.receiptVersionId,
        policyVersion,
        effect,
      };
    }

    async function refund(item: Purchase) {
      const request = await post<{ id: string }>(
        owner,
        '/v1/money/refund-requests',
        {
          ...VERSION,
          paymentConfirmationId: item.confirmationId,
          amount: item.intent.total,
          reasonCode: 'R35_SYNTHETIC_REFUND',
        },
        202,
      );
      const reservation = await post<{ id: string }>(
        recorder,
        '/v1/money/review/refund-requests/' + request.id + '/reserve',
        VERSION,
        201,
      );
      await drainOutbox();
      const evidence = {
        amount: item.intent.total,
        externalOperationId: 'r35-synthetic-' + randomUUID(),
        evidenceSource: 'SANDBOX_OPERATOR_SIMULATION',
      };
      const endpoint = '/v1/money/manual/review/refunds/' + reservation.id + '/evidence';
      await post(recorder, endpoint, { ...evidence, type: 'DISPATCH' }, 201);
      await post(
        reviewer,
        endpoint,
        {
          ...evidence,
          type: 'CONFIRM_SUCCEEDED',
          reference: 'R35-SYNTHETIC-RECEIVED-' + randomUUID(),
        },
        201,
      );
      // Evidence is not yet a confirmed terminal observation.
      assert.equal(
        (
          await owner.request<MoneyMyPlanWireV1>(
            '/v1/money/my-plan?subscriptionId=' + item.subscriptionId,
          )
        ).body.status,
        'ACTIVE',
      );
      const key = runtime.key('refund-query');
      for (let delivery = 0; delivery < 2; delivery += 1)
        await post(
          recorder,
          '/v1/money/review/refunds/' + reservation.id + '/query',
          VERSION,
          202,
          key,
        );
      await drainOutbox();
      return { requestId: request.id, refundId: reservation.id };
    }

    async function browserAccount(actor: R24ActorName): Promise<BrowserAccount> {
      assert(options.privateDir);
      const a = runtime.actors[actor];
      const otpFile = join(options.privateDir, 'otp-' + actor + '.json');
      if (!mailFiles.has(a.email)) {
        await writeFile(
          otpFile,
          JSON.stringify({ id: '', code: '', createdAt: null, transport: 'REAL_AUTH_TEST_MAIL' }),
          { flag: 'wx', mode: 0o600 },
        );
        mailFiles.set(a.email, otpFile);
      }
      return {
        email: a.email,
        password: passwords.get(a.email)!,
        userId: a.userId,
        profileId: a.providerProfileId ?? '',
        otpFile,
      };
    }
    async function register(engine: Engine, kind: 'provider' | 'seeker'): Promise<BrowserAccount> {
      assert(options.privateDir);
      // Pace real public requests; only four registrations are created, within
      // the unchanged five-per-hour IP ceiling. No 429 retry or Redis reset.
      await new Promise((resolve) => setTimeout(resolve, 13_000));
      const email = `r35-${engine}-${kind}-${randomUUID()}@example.test`;
      const password = 'R35!' + randomBytes(24).toString('base64url') + 'a7';
      const otpFile = join(options.privateDir, `otp-${engine}-${kind}.json`);
      await writeFile(
        otpFile,
        JSON.stringify({ id: '', code: '', createdAt: null, transport: 'REAL_AUTH_TEST_MAIL' }),
        { flag: 'wx', mode: 0o600 },
      );
      mailFiles.set(email, otpFile);
      const session = runtime.session();
      const challenge = await post<{ challengeId: string }>(
        session,
        '/v1/auth/register',
        {
          email,
          password,
          firstName: 'Synthetic',
          lastName: 'R35',
          legalAcceptance: {
            termsVersion: CURRENT_LEGAL_DOCUMENTS.TERMS_OF_SERVICE.version,
            privacyVersion: CURRENT_LEGAL_DOCUMENTS.PRIVACY_NOTICE.version,
            locale: 'en',
          },
        },
        202,
      );
      // Registration deliberately returns before its committed mail intent is
      // dispatched. Observe that one real delivery; do not retry registration,
      // resend an OTP, synthesize a code or clear any rate-limit state.
      const deliveryDeadline = Date.now() + 10_000;
      let code: string | undefined;
      while (Date.now() < deliveryDeadline) {
        code = mailbox.lastSentTo(email)?.text?.match(/\b\d{6}\b/u)?.[0];
        if (code) break;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      assert(code, 'The actual registration mail must arrive within its delivery bound.');
      await post(session, '/v1/auth/verify-otp', { challengeId: challenge.challengeId, code }, 200);
      const me = await session.request<{ id: string }>('/v1/auth/me');
      assert.equal(me.status, 200);
      let profileId = '';
      if (kind === 'provider') {
        const upgrade = await post<{ profile: { id: string } }>(
          session,
          '/v1/me/provider/upgrade',
          {},
          200,
        );
        profileId = upgrade.profile.id;
        await post(session, '/v1/auth/refresh', undefined, 200);
      } else {
        await post(
          session,
          '/v1/me/addresses',
          {
            label: 'Home',
            type: 'HOME',
            line1: '12 Synthetic R35 Street',
            city: 'Damascus',
            country: 'Syria',
            isDefault: true,
          },
          201,
        );
      }
      return { email, password, userId: me.body.id, profileId, otpFile };
    }

    let credentialsFile: string | undefined;
    if (options.browsers) {
      const common = {
        payer: await browserAccount('owner'),
        admin: await browserAccount('reviewer'),
        recorder: await browserAccount('noPermission'),
        outsider: await browserAccount('otherProvider'),
      };
      const projects = {} as Record<Engine, BrowserProject>;
      const seeker = await register('chromium', 'seeker');
      for (const engine of ENGINES) {
        const provider = await register(engine, 'provider');
        assert.equal(
          await runtime.prisma.providerWorkAccessGrant.count({
            where: { providerProfileId: provider.profileId },
          }),
          0,
        );
        projects[engine] = {
          accounts: { ...common, provider, seeker },
          purchases: {
            SUSPEND_SUBSCRIPTION: await purchase('SUSPEND_SUBSCRIPTION'),
            CANCEL_SUBSCRIPTION: await purchase('CANCEL_SUBSCRIPTION'),
          },
        };
      }
      credentialsFile = join(options.privateDir!, 'credentials.json');
      await writeFile(
        credentialsFile,
        JSON.stringify({
          schemaVersion: 1,
          scope: 'SYNTHETIC_REAL_INFRASTRUCTURE',
          apiUrl: runtime.url,
          authCookiePrefix: 'hsm',
          projects,
        }),
        { flag: 'wx', mode: 0o600 },
      );
      // Exercise registered real worker entry points, not a clean verdict or an
      // outbox response double. The fixture owns the scheduling boundary only.
      const tick = () => {
        if (stopped) return;
        pumping = (async () => {
          try {
            await runtime.app.get(EvidenceScanJob).runOnce();
            await drainOutbox();
          } catch {
            workerFailure = true;
            stopped = true;
          }
          if (!stopped) {
            pump = setTimeout(tick, 500);
            pump.unref();
          }
        })();
      };
      tick();
    }
    return {
      h: runtime,
      owner,
      reviewer,
      recorder,
      outsider,
      login,
      purchase,
      refund,
      drainOutbox,
      credentialsFile,
      dispose,
      async evidence() {
        if (workerFailure) throw new Error('R35 actual scan/outbox worker failed.');
        return {
          application: 'REAL_APPMODULE',
          database: 'NEW_MIGRATED_DATABASE',
          redis: 'REAL_REDIS',
          scanner: 'REAL_CLAMAV',
          moneyPorts: 'NO_REPLACEMENTS',
          authentication: 'REAL_COOKIE_AND_GENERATED_TEST_MAIL_OTP',
          policies: 'SYNTHETIC_XTS_NOT_COMMERCIAL_APPROVAL',
          stripe: 'NOT_TESTED',
          hostedAcceptance: 'NOT_RUN',
          persisted: {
            registrations: await runtime.prisma.user.count(),
            acceptedApplications: await runtime.prisma.providerProfile.count({
              where: { onboardingState: 'ACCEPTED' },
            }),
            bookings: await runtime.prisma.booking.count(),
            completedBookings: await runtime.prisma.booking.count({
              where: { status: 'COMPLETED' },
            }),
            reviews: await runtime.prisma.bookingReview.count(),
            conversations: await runtime.prisma.conversation.count(),
            messages: await runtime.prisma.message.count(),
            confirmations: await runtime.prisma.moneyPaymentConfirmation.count(),
            subscriptionPeriods: await runtime.prisma.subscriptionPeriod.count(),
            successfulRefunds: await runtime.prisma.moneyRefund.count({
              where: { status: 'SUCCEEDED' },
            }),
          },
        };
      },
    };
  } catch (error) {
    await dispose();
    throw error;
  }
}
export type R35Fixture = Awaited<ReturnType<typeof createR35Fixture>>;
