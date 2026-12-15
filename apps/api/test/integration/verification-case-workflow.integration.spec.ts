/* eslint-disable @typescript-eslint/no-require-imports --
 * Lazy Prisma require: with RUN_DB_INTEGRATION unset this spec is skipped, and
 * a top-level import would still open the client's pool on every hermetic run.
 */

export {};

import { Test } from '@nestjs/testing';
import { APP_FILTER, Reflector } from '@nestjs/core';
import { CanActivate, ExecutionContext, INestApplication, VersioningType } from '@nestjs/common';
import request from 'supertest';

import { acquireAdvisoryLocks, fixturePrefix, type HeldLock } from '../support/db-isolation';
import {
  MemoryRestrictedEvidenceStorage,
  RESTRICTED_IDENTITY_PNG,
} from '../support/memory-restricted-evidence';

// Sprint 9B.5 — the case workflow over real HTTP against a real database.
//
// The unit suite proves the control flow with doubles. This proves what only a
// database can:
//
//   - the state change, the decision row, the audit entry, the outbox event and
//     the notification really are ONE transaction
//   - the conditional claim really does exclude a second writer
//   - the full loop works: submit -> request action -> resubmit
//
// Gated by RUN_DB_INTEGRATION=1.

const shouldRun = process.env.RUN_DB_INTEGRATION === '1';
const d = shouldRun ? describe : describe.skip;

jest.setTimeout(180_000);

let currentUser: { id: string } | null = null;
let permissions = new Set<string>();

class StubJwtGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    if (!currentUser) return false;
    ctx.switchToHttp().getRequest().user = currentUser;
    return true;
  }
}
class PassGuard implements CanActivate {
  canActivate(): boolean {
    return true;
  }
}

d('Verification case workflow (real Postgres, real routes)', () => {
  /* eslint-disable @typescript-eslint/no-explicit-any */
  let prisma: any;
  let app: INestApplication;
  let http: any;
  /** Captured so a test can make the LAST write in the decision transaction
   *  fail, and prove the rest is rolled back. */
  let outboxRepo: any;
  let auditService: any;
  /* eslint-enable @typescript-eslint/no-explicit-any */

  const P = fixturePrefix('case-workflow');
  const OWNER = `${P}owner`;
  const REVIEWER = `${P}reviewer`;
  const PP = `${P}pp`;
  const CASE_ID = `${P}case`;
  const POLICY = `2099.08-${P.replace(/-$/, '')}-v1`;
  const CATEGORY = `${P}cat`;
  const restrictedStorage = new MemoryRestrictedEvidenceStorage();
  let locks: HeldLock | undefined;
  const REQS = {
    policyVersion: POLICY,
    verificationRequired: true,
    requirements: [{ kind: 'INDIVIDUAL_IDENTITY', serviceCategoryId: null, fromVersion: POLICY }],
  };

  const submit = (body: Record<string, unknown> = {}) =>
    request(http).post('/v1/me/provider/verification/case/submit').send(body);
  const assign = (caseId: string, body: Record<string, unknown> = {}) =>
    request(http).post(`/v1/admin/verification/cases/${caseId}/assign`).send(body);
  const requestAction = (caseId: string, body: Record<string, unknown>) =>
    request(http).post(`/v1/admin/verification/cases/${caseId}/request-action`).send(body);

  const stateOf = async (): Promise<string> =>
    (await prisma.verificationCase.findUnique({ where: { id: CASE_ID } })).state;

  async function seedCase(state = 'DRAFT', cleanEvidence = true): Promise<void> {
    await prisma.verificationCase.create({
      data: {
        id: CASE_ID,
        providerProfileId: PP,
        state,
        policyVersion: POLICY,
        requirementsSnapshot: REQS,
      },
    });
    const assetId = `${P}asset`;
    const storageKey = `verification/${CASE_ID}/${assetId}.png`;
    const stored = restrictedStorage.seed(storageKey);
    await prisma.mediaAsset.create({
      data: {
        id: assetId,
        visibility: 'RESTRICTED',
        storageKey,
        declaredMimeType: 'image/png',
        detectedMimeType: 'image/png',
        ...stored,
        scanState: cleanEvidence ? 'CLEAN' : 'PENDING',
        ownerUserId: OWNER,
        verificationCaseId: CASE_ID,
        uploadCompletedAt: new Date(),
      },
    });
    await prisma.verificationDocument.create({
      data: {
        id: `${P}doc`,
        caseId: CASE_ID,
        kind: 'INDIVIDUAL_IDENTITY',
        mediaAssetId: assetId,
        uploadedByUserId: OWNER,
      },
    });
  }

  /** Fixtures only — never the policy, which cases reference by foreign key. */
  async function cleanupFixtures(): Promise<void> {
    restrictedStorage.reset();
    const noticeIds = (
      await prisma.notification.findMany({
        where: { userId: { startsWith: P } },
        select: { id: true },
      })
    ).map((row: { id: string }) => row.id);
    await prisma.outboxEvent.deleteMany({
      where: { aggregateType: 'Notification', aggregateId: { in: noticeIds } },
    });
    await prisma.notification.deleteMany({ where: { userId: { startsWith: P } } });
    await prisma.auditEvent.deleteMany({ where: { userId: { startsWith: P } } });
    await prisma.outboxEvent.deleteMany({ where: { aggregateId: { startsWith: P } } });
    await prisma.verificationDecision.deleteMany({ where: { caseId: { startsWith: P } } });
    await prisma.verificationDocument.deleteMany({ where: { caseId: { startsWith: P } } });
    await prisma.mediaAsset.deleteMany({ where: { ownerUserId: { startsWith: P } } });
    await prisma.verificationCase.deleteMany({ where: { id: { startsWith: P } } });
    await prisma.providerProfile.deleteMany({ where: { id: { startsWith: P } } });
    await prisma.user.deleteMany({ where: { id: { startsWith: P } } });
    await prisma.serviceCategory.deleteMany({ where: { id: CATEGORY } });
  }

  beforeAll(async () => {
    // Sprint 09B.29 Phase 5B — taken as ONE SET, atomically.
    //
    // Acquiring these one after another is hold-and-wait: the second
    // acquisition can queue for up to the whole budget while the first is
    // already held, so every suite waiting on the first is blocked by a
    // suite that is doing no work. That is what took CI down — see
    // `acquireAdvisoryLocks` in test/support/db-isolation.ts.
    //
    // The set is sorted into the canonical order by the helper, so the
    // order written here cannot be wrong.
    locks = await acquireAdvisoryLocks([
      { resource: 'providerLifecycle' as const, mode: 'shared' as const },
      { resource: 'outbox' as const, mode: 'shared' as const },
      { resource: 'workAccessGrants' as const, mode: 'shared' as const },
      { resource: 'mediaAssets' as const, mode: 'shared' as const },
    ]);
    // SHARED on the outbox: this suite PRODUCES verification.case.* events, and
    // outbox.integration.spec.ts runs real workers that claim whatever is due.
    // Sprint 9B.21 — SHARED on the grant table, and acquired LAST.
    //
    // work-access-enforcement drives the expiry sweep, which scans every
    // ACTIVE grant TABLE-WIDE and can expire one. Holding this shared keeps
    // that suite out while this one has grants alive, while letting every
    // suite here still run beside each other.
    //
    // Last, because the order providerLifecycle -> outbox -> workAccessGrants
    // is the same in every suite. Two suites taking two locks in opposite
    // orders is a deadlock, and a deadlocked CI job looks like a hang.
    // LAST in the canonical order. SHARED: this suite creates MediaAsset rows a global sweep would reach.

    const db =
      require('@homeservicemarketplace/database') as typeof import('@homeservicemarketplace/database');
    prisma = db.prisma;

    const { PrismaService } = require('../../src/infrastructure/prisma/prisma.service');
    const {
      ProviderCapabilityService,
    } = require('../../src/modules/provider/capability/provider-capability.service');
    const { TransactionRunner } = require('../../src/infrastructure/prisma/transaction.runner');
    const { OutboxRepository } = require('../../src/infrastructure/outbox/outbox.repository');
    const { AuditService } = require('../../src/modules/iam/audit/audit.service');
    const {
      AuditEventRepository,
    } = require('../../src/infrastructure/persistence/iam/audit-event.repository');
    const {
      PlatformSettingRepository,
    } = require('../../src/infrastructure/persistence/settings/platform-setting.repository');
    const {
      VerificationSettingsService,
    } = require('../../src/modules/provider/verification/verification-settings.service');
    const {
      VerificationCaseWorkflowService,
    } = require('../../src/modules/provider/verification/case/verification-case-workflow.service');
    const {
      EvidenceAvailabilityService,
    } = require('../../src/modules/provider/verification/media/evidence-availability.service');
    const {
      RESTRICTED_OBJECT_STORAGE,
    } = require('../../src/infrastructure/storage/restricted-object-storage.port');
    const {
      ProviderVerificationCaseController,
    } = require('../../src/modules/provider/verification/case/provider-verification-case.controller');
    const {
      ProviderVerificationCaseService,
    } = require('../../src/modules/provider/verification/case/provider-verification-case.service');
    const {
      AdminVerificationCaseCommandsController,
    } = require('../../src/modules/admin/verification/admin-verification-case-commands.controller');
    // Sprint 9B.6 added read routes to that controller, so it now needs the
    // queue and detail services too.
    const {
      AdminVerificationQueueService,
    } = require('../../src/modules/admin/verification/admin-verification-queue.service');
    const {
      AdminVerificationCaseService,
    } = require('../../src/modules/admin/verification/admin-verification-case.service');
    const {
      AdminVerificationSubmissionRequestController,
    } = require('../../src/modules/admin/verification/admin-verification-submission-request.controller');
    const {
      AdminVerificationSubmissionRequestService,
    } = require('../../src/modules/admin/verification/admin-verification-submission-request.service');
    const {
      NotificationsService,
    } = require('../../src/modules/notifications/notifications.service');
    const {
      NotificationRepository,
    } = require('../../src/infrastructure/persistence/notifications/notification.repository');
    const {
      EvidenceReadController,
    } = require('../../src/modules/provider/verification/media/evidence-read.controller');
    const {
      EvidenceReadService,
    } = require('../../src/modules/provider/verification/media/evidence-read.service');
    const { AllExceptionsFilter } = require('../../src/infrastructure/http/all-exceptions.filter');
    const { JwtAuthGuard } = require('../../src/modules/iam/authentication/guards/jwt-auth.guard');
    const { CsrfGuard } = require('../../src/modules/iam/authentication/guards/csrf.guard');
    const {
      PermissionsGuard,
    } = require('../../src/modules/iam/authorization/guards/permissions.guard');
    const {
      PermissionResolverService,
    } = require('../../src/modules/iam/authorization/services/permission-resolver.service');

    const { AppConfigService } = require('../../src/config/app-config.service');
    const config = { get: () => undefined, isProduction: false };

    const moduleRef = await Test.createTestingModule({
      controllers: [
        ProviderVerificationCaseController,
        AdminVerificationCaseCommandsController,
        AdminVerificationSubmissionRequestController,
        EvidenceReadController,
      ],
      providers: [
        VerificationCaseWorkflowService,
        EvidenceAvailabilityService,
        { provide: RESTRICTED_OBJECT_STORAGE, useValue: restrictedStorage },
        AdminVerificationQueueService,
        AdminVerificationCaseService,
        AdminVerificationSubmissionRequestService,
        NotificationsService,
        NotificationRepository,
        EvidenceReadService,
        VerificationSettingsService,
        PlatformSettingRepository,
        ProviderVerificationCaseService,
        TransactionRunner,
        AuditService,
        AuditEventRepository,
        OutboxRepository,
        {
          provide: PermissionResolverService,
          useValue: { resolveFreshForUser: async () => new Set(permissions) },
        },
        { provide: PrismaService, useValue: { client: prisma, isReady: () => true } },
        // Sprint 9B.8 — ProviderCapabilityGuard now gates these routes and
        // needs this service. A SET rather than a blanket allow: these suites
        // exercise the real provider flows, and a guard stubbed to pass would
        // stop them proving the routes are gated at all.
        {
          provide: ProviderCapabilityService,
          useValue: {
            can: async (_u: string, c: string) => new Set(['MANAGE_VERIFICATION']).has(c),
          },
        },
        { provide: AppConfigService, useValue: config },
        { provide: AllExceptionsFilter, useValue: new AllExceptionsFilter(config) },
        { provide: APP_FILTER, useExisting: AllExceptionsFilter },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useClass(StubJwtGuard)
      .overrideGuard(CsrfGuard)
      .useClass(PassGuard)
      .overrideGuard(PermissionsGuard)
      .useValue({
        canActivate: (ctx: ExecutionContext) => {
          const required =
            new Reflector().getAllAndOverride<string[]>('iam:permissions', [
              ctx.getHandler(),
              ctx.getClass(),
            ]) ?? [];
          return required.every((key) => permissions.has(key));
        },
      })
      .compile();

    app = moduleRef.createNestApplication();
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    await app.init();
    http = app.getHttpServer();
    outboxRepo = app.get(OutboxRepository);
    auditService = app.get(AuditService);

    await cleanupFixtures();
    await prisma.verificationRequirementPolicy.deleteMany({ where: { version: POLICY } });
    await prisma.verificationRequirementPolicy.create({
      data: {
        version: POLICY,
        // XF: XA-XE are taken by the sibling suites and the
        // live-policy-per-scope index is global.
        country: 'XF',
        requirements: { documents: ['INDIVIDUAL_IDENTITY'], verificationRequired: true },
        publishedAt: new Date('2099-01-01T00:00:00Z'),
      },
    });
  });

  beforeEach(async () => {
    await cleanupFixtures();
    for (const [id, email] of [
      [OWNER, `${OWNER}@wf.test`],
      [REVIEWER, `${REVIEWER}@wf.test`],
    ]) {
      await prisma.user.create({
        data: {
          id,
          email,
          firstName: 'W',
          lastName: 'F',
          emailVerifiedAt: new Date('2026-01-01T00:00:00Z'),
        },
      });
    }
    await prisma.providerProfile.create({
      data: {
        id: PP,
        userId: OWNER,
        displayName: 'Workflow Provider Services',
        headline: 'Experienced provider serving the test region',
        bio: 'A sufficiently long biography for the onboarding policy to consider this profile complete for submission.',
        phoneNumber: '+963900000111',
        serviceAreaCity: 'Aleppo',
        serviceAreaCountry: 'SY',
        serviceAreaRadiusKm: 25,
        initials: 'WP',
        status: 'DRAFT',
      },
    });
    // The onboarding policy requires at least one service category, and this
    // suite's submissions must clear it — otherwise every submit is a 422 about
    // the profile rather than a test of the workflow.
    await prisma.serviceCategory.create({
      data: { id: CATEGORY, slug: CATEGORY, labelEn: 'WF', labelAr: 'WF', icon: 'bolt' },
    });
    await prisma.providerProfileServiceCategory.create({
      data: { providerProfileId: PP, serviceCategoryId: CATEGORY },
    });
    currentUser = { id: OWNER };
    permissions = new Set();
  });

  afterAll(async () => {
    await cleanupFixtures();
    await prisma.verificationRequirementPolicy.deleteMany({ where: { version: POLICY } });
    await app?.close();
    await prisma.$disconnect();
    await locks?.release();
  });

  // ── the loop ────────────────────────────────────────────────────────────

  it('completes the legacy draft loop: one reminder, owner submission, private preview, then reviewer approval', async () => {
    await seedCase('DRAFT');
    await prisma.providerProfile.update({
      where: { id: PP },
      data: { status: 'ACTIVE', onboardingState: 'ACCEPTED' },
    });
    await prisma.mediaAsset.update({
      where: { id: `${P}asset` },
      data: { detectedMimeType: null, originalFilename: null },
    });
    const before = await prisma.verificationCase.findUnique({
      where: { id: CASE_ID },
      include: { documents: true, grants: true },
    });
    currentUser = { id: REVIEWER };
    permissions = new Set(['verification:decide', 'verification:evidence:view']);
    const remind = () =>
      request(http)
        .post(`/v1/admin/verification/cases/${CASE_ID}/request-submission`)
        .send({ expectedState: 'DRAFT', expectedSubmittedAt: null });
    const attempts = await Promise.all([remind(), remind()]);
    expect(attempts.map((result) => result.status)).toEqual([200, 200]);
    expect(attempts.map((result) => result.body.sent).sort()).toEqual([false, true]);
    expect(
      await prisma.verificationCase.findUnique({
        where: { id: CASE_ID },
        include: { documents: true, grants: true },
      }),
    ).toEqual(before);
    const notices = await prisma.notification.findMany({ where: { userId: OWNER } });
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({
      resourceId: CASE_ID,
      deepLink: '/provider/verification',
      type: 'VERIFICATION_ACTION_REQUIRED',
    });
    expect(
      await prisma.outboxEvent.count({
        where: { aggregateId: notices[0].id, eventType: 'notification.created' },
      }),
    ).toBe(1);
    expect(
      await prisma.auditEvent.count({
        where: { userId: REVIEWER, type: 'VERIFICATION_CASE_SUBMISSION_REQUESTED' },
      }),
    ).toBe(1);
    const readAt = new Date();
    await prisma.notification.update({
      where: { id: notices[0].id },
      data: { readAt, deletedAt: readAt },
    });
    expect((await remind()).body.sent).toBe(false);
    expect(await prisma.notification.findUnique({ where: { id: notices[0].id } })).toMatchObject({
      readAt,
      deletedAt: readAt,
    });
    const projected = await request(http).get(`/v1/admin/verification/cases/${CASE_ID}`);
    expect(projected.body.submissionRequest).toMatchObject({
      canRequest: false,
      requestedAt: expect.any(String),
    });
    expect(projected.body.availableActions).not.toContain('approve');

    currentUser = { id: OWNER };
    permissions = new Set();
    expect((await submit({ expectedState: 'DRAFT' })).status).toBe(200);
    currentUser = { id: REVIEWER };
    permissions = new Set(['verification:decide', 'verification:evidence:view']);
    const preview = await request(http).get(`/v1/verification/documents/${P}doc/content`);
    expect(preview.status).toBe(200);
    expect(preview.headers['content-type']).toBe('image/png');
    expect(preview.headers['cache-control']).toContain('no-store');
    expect(preview.body).toEqual(RESTRICTED_IDENTITY_PNG);
    expect(
      await prisma.verificationAccessLog.count({
        where: { mediaAssetId: `${P}asset`, actorUserId: REVIEWER, outcome: 'GRANTED_REVIEWER' },
      }),
    ).toBe(1);
    expect((await remind()).status).toBe(409);
    const approved = await request(http)
      .post(`/v1/admin/verification/cases/${CASE_ID}/approve`)
      .send({ reasonCode: 'DOCUMENTS_COMPLETE_AND_LEGIBLE', expectedState: 'SUBMITTED' });
    expect(approved.status).toBe(200);
    expect(await stateOf()).toBe('VERIFIED');
    expect(
      await prisma.providerWorkAccessGrant.count({
        where: { providerProfileId: PP, status: 'ACTIVE' },
      }),
    ).toBe(1);
  });

  it('rolls back the completion notification and its live outbox event when audit fails', async () => {
    await seedCase('DRAFT');
    currentUser = { id: REVIEWER };
    permissions = new Set(['verification:decide']);
    const record = jest
      .spyOn(auditService, 'record')
      .mockRejectedValueOnce(new Error('Synthetic audit outage'));
    const response = await request(http)
      .post(`/v1/admin/verification/cases/${CASE_ID}/request-submission`)
      .send({ expectedState: 'DRAFT', expectedSubmittedAt: null });
    record.mockRestore();
    expect(response.status).toBe(500);
    expect(await stateOf()).toBe('DRAFT');
    expect(await prisma.notification.count({ where: { userId: OWNER } })).toBe(0);
    expect(await prisma.auditEvent.count({ where: { userId: REVIEWER } })).toBe(0);
    expect(
      await prisma.outboxEvent.count({
        where: { payload: { path: ['actorUserId'], equals: REVIEWER } },
      }),
    ).toBe(0);
  });

  it('runs the whole loop: submit, return, resubmit', async () => {
    await seedCase('DRAFT');

    const first = await submit();
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ state: 'SUBMITTED', changed: true });

    currentUser = { id: REVIEWER };
    permissions = new Set(['verification:decide', 'verification:evidence:view']);
    expect((await assign(CASE_ID)).status).toBe(200);
    expect(await stateOf()).toBe('IN_REVIEW');

    const returned = await requestAction(CASE_ID, {
      reasonCode: 'DOCUMENT_ILLEGIBLE',
      note: 'The identity page is out of focus.',
    });
    expect(returned.status).toBe(200);
    expect(await stateOf()).toBe('ACTION_REQUIRED');

    // The provider fixes it and sends it back through the SAME edge.
    currentUser = { id: OWNER };
    const again = await submit();
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ state: 'SUBMITTED', changed: true });
  });

  // ── atomicity ───────────────────────────────────────────────────────────

  it('writes the decision, the audit row, the event and the notification together', async () => {
    await seedCase('SUBMITTED');
    currentUser = { id: REVIEWER };
    permissions = new Set(['verification:decide', 'verification:evidence:view']);

    await requestAction(CASE_ID, { reasonCode: 'DOCUMENT_MISSING' });

    const [decisions, audits, events, notes] = await Promise.all([
      prisma.verificationDecision.findMany({ where: { caseId: CASE_ID } }),
      prisma.auditEvent.findMany({ where: { userId: REVIEWER } }),
      prisma.outboxEvent.findMany({ where: { aggregateId: CASE_ID } }),
      prisma.notification.findMany({ where: { userId: OWNER } }),
    ]);

    expect(decisions).toHaveLength(1);
    expect(decisions[0]).toMatchObject({
      outcome: 'ACTION_REQUIRED',
      reasonCode: 'DOCUMENT_MISSING',
      fromState: 'SUBMITTED',
      toState: 'ACTION_REQUIRED',
      decidedByUserId: REVIEWER,
    });
    expect(audits.map((a: { type: string }) => a.type)).toEqual([
      'VERIFICATION_CASE_ACTION_REQUESTED',
    ]);
    expect(events).toHaveLength(1);
    expect(events[0].eventType).toBe('verification.case.action_required');
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({
      type: 'VERIFICATION_ACTION_REQUIRED',
      resourceType: 'VERIFICATION_CASE',
      resourceId: CASE_ID,
    });
  });

  it('keeps the reviewer note off the notification', async () => {
    await seedCase('SUBMITTED');
    currentUser = { id: REVIEWER };
    permissions = new Set(['verification:decide', 'verification:evidence:view']);

    await requestAction(CASE_ID, {
      reasonCode: 'OTHER',
      note: 'SENTINELNOTE the passport photo is unreadable',
    });

    const notes = await prisma.notification.findMany({ where: { userId: OWNER } });
    expect(JSON.stringify(notes)).not.toContain('SENTINELNOTE');

    // It IS on the case, which is access-controlled.
    const kase = await prisma.verificationCase.findUnique({ where: { id: CASE_ID } });
    expect(kase.reviewerNotes).toContain('SENTINELNOTE');
  });

  // ── idempotence and concurrency ─────────────────────────────────────────

  it('is idempotent: a repeated submission changes nothing', async () => {
    await seedCase('DRAFT');

    const first = await submit();
    const second = await submit();

    expect(first.body.changed).toBe(true);
    expect(second.status).toBe(200);
    expect(second.body).toMatchObject({ state: 'SUBMITTED', changed: false });

    const audits = await prisma.auditEvent.findMany({ where: { userId: OWNER } });
    expect(audits).toHaveLength(1);
  });

  it('two concurrent submissions produce exactly one transition', async () => {
    await seedCase('DRAFT');

    const [a, b] = await Promise.all([submit(), submit()]);

    expect([a.status, b.status]).toEqual([200, 200]);
    expect([a.body.changed, b.body.changed].filter(Boolean)).toHaveLength(1);

    const audits = await prisma.auditEvent.findMany({ where: { userId: OWNER } });
    const events = await prisma.outboxEvent.findMany({ where: { aggregateId: CASE_ID } });
    expect(audits).toHaveLength(1);
    expect(events).toHaveLength(1);
  });

  it('refuses a caller working from a stale view', async () => {
    await seedCase('ACTION_REQUIRED');
    const res = await submit({ expectedState: 'DRAFT' });
    expect(res.status).toBe(409);
    expect(await stateOf()).toBe('ACTION_REQUIRED');
  });

  // ── authorization ───────────────────────────────────────────────────────

  it('refuses a reviewer without the permission', async () => {
    await seedCase('SUBMITTED');
    currentUser = { id: REVIEWER };
    permissions = new Set();
    expect((await assign(CASE_ID)).status).toBe(403);
    expect(await stateOf()).toBe('SUBMITTED');
  });

  it('refuses a reviewer acting on their own case', async () => {
    await seedCase('SUBMITTED');
    await prisma.providerProfile.update({ where: { id: PP }, data: { userId: REVIEWER } });
    currentUser = { id: REVIEWER };
    permissions = new Set(['verification:decide', 'verification:evidence:view']);

    const res = await assign(CASE_ID);
    expect(res.status).toBe(403);
    expect(await stateOf()).toBe('SUBMITTED');
  });

  it('answers a case that is not yours exactly as one that does not exist', async () => {
    await seedCase('DRAFT');
    currentUser = { id: REVIEWER };
    // The reviewer has no provider profile, so there is no case to submit.
    const res = await submit();
    expect(res.status).toBe(404);
  });

  // ── readiness ───────────────────────────────────────────────────────────

  it.each(['DRAFT', 'ACTION_REQUIRED'])(
    'submits %s identity evidence with a current pending specialty without approving work',
    async (state) => {
      await prisma.providerProfileServiceCategory.deleteMany({ where: { providerProfileId: PP } });
      const onboardingState = state === 'ACTION_REQUIRED' ? 'RETURNED' : 'DRAFT';
      await prisma.providerProfile.update({ where: { id: PP }, data: { onboardingState } });
      const application = await prisma.providerCategoryApplication.create({
        data: { providerProfileId: PP, serviceCategoryId: CATEGORY, status: 'PENDING' },
      });
      await seedCase(state);

      const res = await submit({ expectedState: state });

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ state: 'SUBMITTED', changed: true });
      expect(await stateOf()).toBe('SUBMITTED');
      expect(
        await prisma.providerCategoryApplication.findUnique({ where: { id: application.id } }),
      ).toMatchObject({ status: 'PENDING', supersededAt: null });
      expect(await prisma.providerProfile.findUnique({ where: { id: PP } })).toMatchObject({
        status: 'DRAFT',
        onboardingState,
      });
      expect(
        await prisma.providerProfileServiceCategory.count({ where: { providerProfileId: PP } }),
      ).toBe(0);
      expect(await prisma.providerWorkAccessGrant.count({ where: { providerProfileId: PP } })).toBe(
        0,
      );
      expect(await prisma.verificationDecision.count({ where: { caseId: CASE_ID } })).toBe(0);
      // The route harness supplies MANAGE_VERIFICATION only. Independently
      // read the real capability policy to prove submission did not grant work.
      const {
        ProviderCapabilityService,
      } = require('../../src/modules/provider/capability/provider-capability.service');
      const capabilities = await new ProviderCapabilityService(
        { client: prisma },
        { get: () => true },
      ).for(OWNER);
      expect(capabilities.allowed).not.toContain('VIEW_MARKETPLACE');
      expect(capabilities.allowed).not.toContain('SUBMIT_BID');
    },
  );

  it.each([
    ['missing', null, null],
    ['rejected', 'REJECTED', null],
    ['superseded pending', 'PENDING', new Date('2026-01-01T00:00:00Z')],
    ['approved application without membership', 'APPROVED', null],
  ])(
    'does not count a %s specialty application as current pending evidence of provider input',
    async (_label, status, supersededAt) => {
      await prisma.providerProfileServiceCategory.deleteMany({ where: { providerProfileId: PP } });
      if (status) {
        await prisma.providerCategoryApplication.create({
          data: { providerProfileId: PP, serviceCategoryId: CATEGORY, status, supersededAt },
        });
      }
      await seedCase('DRAFT');

      const res = await submit();

      expect(res.status).toBe(422);
      expect(res.body.error.details.blockers).toContainEqual({
        code: 'ONBOARDING_INCOMPLETE',
        field: 'serviceCategories',
      });
      expect(await stateOf()).toBe('DRAFT');
      expect(await prisma.auditEvent.count({ where: { userId: OWNER } })).toBe(0);
      expect(await prisma.outboxEvent.count({ where: { aggregateId: CASE_ID } })).toBe(0);
    },
  );

  it('refuses submission while the evidence has not cleared scanning', async () => {
    await seedCase('DRAFT', false);

    const res = await submit();

    expect(res.status).toBe(422);
    expect(JSON.stringify(res.body)).toContain('EVIDENCE_NOT_CLEAN');
    expect(await stateOf()).toBe('DRAFT');
  });

  it('offers approve now that the atomic transaction exists', async () => {
    await seedCase('SUBMITTED');
    currentUser = { id: REVIEWER };
    permissions = new Set(['verification:decide', 'verification:evidence:view']);

    const res = await assign(CASE_ID);
    expect(res.body.availableActions).toContain('approve');
    expect(res.body.availableActions).toContain('requestAction');
    // Still withheld: no scheduler drives the system actor's edge.
    expect(res.body.availableActions).not.toContain('expire');
  });

  // ── the review queue, over real HTTP ────────────────────────────────────

  describe('the review queue', () => {
    const queue = (qs = '') => request(http).get(`/v1/admin/verification/cases${qs}`);

    it('refuses a caller without verification:decide', async () => {
      await seedCase('SUBMITTED');
      currentUser = { id: REVIEWER };
      permissions = new Set();
      expect((await queue()).status).toBe(403);
    });

    it('lists a live case for a permitted reviewer, with server-computed actions', async () => {
      await seedCase('SUBMITTED');
      currentUser = { id: REVIEWER };
      permissions = new Set(['verification:decide', 'verification:evidence:view']);

      const res = await queue();
      expect(res.status).toBe(200);

      const mine = res.body.items.find((i: { id: string }) => i.id === CASE_ID);
      expect(mine).toMatchObject({ state: 'SUBMITTED', providerProfileId: PP });
      expect(mine.availableActions).toEqual(
        expect.arrayContaining(['assign', 'requestAction', 'reject']),
      );
      expect(mine.availableActions).toContain('approve');
      // Still withheld: the system actor's edge has no scheduler.
      expect(mine.availableActions).not.toContain('expire');
    });

    it('hides the actions on a case the reviewer is the subject of', async () => {
      await seedCase('SUBMITTED');
      await prisma.providerProfile.update({ where: { id: PP }, data: { userId: REVIEWER } });
      currentUser = { id: REVIEWER };
      permissions = new Set(['verification:decide', 'verification:evidence:view']);

      const mine = (await queue()).body.items.find((i: { id: string }) => i.id === CASE_ID);
      expect(mine.availableActions).toEqual([]);
      expect(mine.blockedReason).toBe('SELF_REVIEW');
    });

    it('excludes terminal cases from the default view', async () => {
      await seedCase('REJECTED');
      currentUser = { id: REVIEWER };
      permissions = new Set(['verification:decide', 'verification:evidence:view']);

      const ids = (await queue()).body.items.map((i: { id: string }) => i.id);
      expect(ids).not.toContain(CASE_ID);

      // ...but returns it when asked for explicitly.
      const asked = (await queue('?state=REJECTED')).body.items.map((i: { id: string }) => i.id);
      expect(asked).toContain(CASE_ID);
    });

    it('refuses an unknown state rather than quietly ignoring the filter', async () => {
      currentUser = { id: REVIEWER };
      permissions = new Set(['verification:decide', 'verification:evidence:view']);
      expect((await queue('?state=NONSENSE')).status).toBe(400);
    });

    it('carries no storage key, filename or hash', async () => {
      await seedCase('SUBMITTED');
      currentUser = { id: REVIEWER };
      permissions = new Set(['verification:decide', 'verification:evidence:view']);

      const text = JSON.stringify((await queue()).body);
      expect(text).not.toMatch(/storageKey|sha256|\.pdf/);
    });

    it('serves ONE specific case by id, and its audit trail', async () => {
      await seedCase('SUBMITTED');
      currentUser = { id: REVIEWER };
      permissions = new Set(['verification:decide', 'verification:evidence:view']);

      const detail = await request(http).get(`/v1/admin/verification/cases/${CASE_ID}`);
      expect(detail.status).toBe(200);
      expect(detail.body).toMatchObject({ id: CASE_ID, state: 'SUBMITTED' });

      await requestAction(CASE_ID, { reasonCode: 'DOCUMENT_MISSING' });

      const audit = await request(http).get(`/v1/admin/verification/cases/${CASE_ID}/audit`);
      expect(audit.status).toBe(200);
      expect(audit.body.items.map((i: { type: string }) => i.type)).toContain(
        'VERIFICATION_CASE_ACTION_REQUESTED',
      );
    });

    it('answers an unknown case id with 404', async () => {
      currentUser = { id: REVIEWER };
      permissions = new Set(['verification:decide', 'verification:evidence:view']);
      const res = await request(http).get(`/v1/admin/verification/cases/${P}no-such-case`);
      expect(res.status).toBe(404);
    });
  });

  // ── rejection, end to end ───────────────────────────────────────────────

  describe('rejection', () => {
    it('closes the case, records the decision and tells the provider', async () => {
      await seedCase('IN_REVIEW');
      currentUser = { id: REVIEWER };
      permissions = new Set(['verification:decide', 'verification:evidence:view']);

      const res = await request(http)
        .post(`/v1/admin/verification/cases/${CASE_ID}/reject`)
        .send({ reasonCode: 'SUSPECTED_FORGERY', note: 'SENTINELREJECT altered document' });

      expect(res.status).toBe(200);
      expect(await stateOf()).toBe('REJECTED');
      expect(res.body.availableActions).toEqual([]);

      const decisions = await prisma.verificationDecision.findMany({ where: { caseId: CASE_ID } });
      expect(decisions[0]).toMatchObject({ outcome: 'REJECTED', reasonCode: 'SUSPECTED_FORGERY' });

      const notes = await prisma.notification.findMany({ where: { userId: OWNER } });
      expect(notes[0].type).toBe('VERIFICATION_REJECTED');
      // Neither the prose nor the reason reaches a row that is listed and pushed.
      const text = JSON.stringify(notes);
      expect(text).not.toContain('SENTINELREJECT');
      expect(text).not.toContain('SUSPECTED_FORGERY');
      expect(restrictedStorage.headCalls).toEqual([]);
      expect(restrictedStorage.readCalls).toEqual([]);
    });

    it('refuses without a reason', async () => {
      await seedCase('IN_REVIEW');
      currentUser = { id: REVIEWER };
      permissions = new Set(['verification:decide', 'verification:evidence:view']);

      const res = await request(http)
        .post(`/v1/admin/verification/cases/${CASE_ID}/reject`)
        .send({});
      expect(res.status).toBe(400);
      expect(await stateOf()).toBe('IN_REVIEW');
    });

    it('refuses identity approval without current evidence access permission', async () => {
      await seedCase('IN_REVIEW');
      currentUser = { id: REVIEWER };
      permissions = new Set(['verification:decide']);
      const res = await request(http)
        .post(`/v1/admin/verification/cases/${CASE_ID}/approve`)
        .send({ reasonCode: 'DOCUMENTS_COMPLETE_AND_LEGIBLE' });
      expect(res.status).toBe(403);
      expect(await stateOf()).toBe('IN_REVIEW');
    });

    it('rechecks a document that was quarantined after submission', async () => {
      await seedCase('IN_REVIEW');
      currentUser = { id: REVIEWER };
      permissions = new Set(['verification:decide', 'verification:evidence:view']);
      await prisma.mediaAsset.update({
        where: { id: `${P}asset` },
        data: { scanState: 'QUARANTINED' },
      });
      const res = await request(http)
        .post(`/v1/admin/verification/cases/${CASE_ID}/approve`)
        .send({ reasonCode: 'DOCUMENTS_COMPLETE_AND_LEGIBLE' });
      expect(res.status).toBe(409);
      expect(res.body.error.details.reason).toBe('EVIDENCE_NOT_READY');
      expect(await stateOf()).toBe('IN_REVIEW');
      expect(await prisma.providerWorkAccessGrant.count({ where: { providerProfileId: PP } })).toBe(
        0,
      );
    });

    it('requires the observed state when renewing a draft scope and preserves its historical snapshot', async () => {
      await seedCase('DRAFT');
      currentUser = { id: REVIEWER };
      permissions = new Set(['verification:decide']);
      const before = await prisma.verificationCase.findUnique({ where: { id: CASE_ID } });
      const missing = await request(http)
        .post(`/v1/admin/verification/cases/${CASE_ID}/reverify`)
        .send({ reasonCode: 'OTHER' });
      expect(missing.status).toBe(400);
      expect(await stateOf()).toBe('DRAFT');
      const changed = await request(http)
        .post(`/v1/admin/verification/cases/${CASE_ID}/reverify`)
        .send({
          reasonCode: 'OTHER',
          expectedState: 'DRAFT',
          note: 'SENTINEL private case context',
        });
      expect(changed.status).toBe(200);
      const after = await prisma.verificationCase.findUnique({ where: { id: CASE_ID } });
      expect(after.state).toBe('EXPIRED');
      expect(after.requirementsSnapshot).toEqual(before.requirementsSnapshot);
      expect(await prisma.verificationDocument.count({ where: { caseId: CASE_ID } })).toBe(1);
      const notice = await prisma.notification.findFirstOrThrow({ where: { userId: OWNER } });
      expect(notice).toMatchObject({
        type: 'VERIFICATION_ACTION_REQUIRED',
        resourceId: CASE_ID,
        deepLink: '/provider/verification',
      });
      expect(JSON.stringify(notice)).not.toContain('SENTINEL');
      expect(
        await prisma.outboxEvent.count({
          where: { aggregateId: notice.id, eventType: 'notification.created' },
        }),
      ).toBe(1);
      const replay = await request(http)
        .post(`/v1/admin/verification/cases/${CASE_ID}/reverify`)
        .send({ reasonCode: 'OTHER', expectedState: 'DRAFT' });
      expect(replay.status).toBe(200);
      expect(replay.body.changed).toBe(false);
      expect(await prisma.notification.count({ where: { userId: OWNER } })).toBe(1);
      permissions = new Set();
      await request(http)
        .post(`/v1/admin/verification/cases/${CASE_ID}/reverify`)
        .send({ reasonCode: 'OTHER', expectedState: 'DRAFT' })
        .expect(403);
    });

    it('rolls back a fresh-verification request if its notification event cannot be persisted', async () => {
      await seedCase('DRAFT');
      currentUser = { id: REVIEWER };
      permissions = new Set(['verification:decide']);
      const before = await prisma.providerProfile.findUnique({ where: { id: PP } });
      const enqueue = outboxRepo.enqueue.bind(outboxRepo);
      const failNotificationEvent = jest
        .spyOn(outboxRepo, 'enqueue')
        .mockImplementation(async (...args: unknown[]) => {
          if ((args[0] as { eventType: string }).eventType === 'notification.created')
            throw new Error('Synthetic notification outbox outage');
          return enqueue(...args);
        });
      try {
        await request(http)
          .post(`/v1/admin/verification/cases/${CASE_ID}/reverify`)
          .send({ reasonCode: 'OTHER', expectedState: 'DRAFT' })
          .expect(500);
      } finally {
        failNotificationEvent.mockRestore();
      }
      expect(await stateOf()).toBe('DRAFT');
      expect(await prisma.providerProfile.findUnique({ where: { id: PP } })).toEqual(before);
      expect(await prisma.notification.count({ where: { userId: OWNER } })).toBe(0);
      expect(await prisma.verificationDecision.count({ where: { caseId: CASE_ID } })).toBe(0);
      expect(await prisma.auditEvent.count({ where: { userId: REVIEWER } })).toBe(0);
      expect(await prisma.outboxEvent.count({ where: { aggregateId: CASE_ID } })).toBe(0);
      expect(await prisma.verificationDocument.count({ where: { caseId: CASE_ID } })).toBe(1);
    });

    it('approves atomically: case, decision, provider state and grant together', async () => {
      // Until Sprint 9B.7 this asserted the route 404'd, because approval was
      // deliberately unbuilt. It is built now, and what matters is that all of
      // it lands together.
      await seedCase('IN_REVIEW');
      currentUser = { id: REVIEWER };
      permissions = new Set(['verification:decide', 'verification:evidence:view']);

      const res = await request(http)
        .post(`/v1/admin/verification/cases/${CASE_ID}/approve`)
        .send({ reasonCode: 'DOCUMENTS_COMPLETE_AND_LEGIBLE' });

      expect(res.status).toBe(200);
      expect(await stateOf()).toBe('VERIFIED');

      const profile = await prisma.providerProfile.findUnique({ where: { id: PP } });
      expect(profile.verificationState).toBe('VERIFIED');
      expect(profile.verified).toBe(true);
      // The ACCOUNT axis is untouched: approving documents says nothing about
      // whether the account is in good standing.
      expect(profile.standingState).toBeNull();

      const grants = await prisma.providerWorkAccessGrant.findMany({
        where: { providerProfileId: PP },
      });
      expect(grants).toHaveLength(1);
      expect(grants[0]).toMatchObject({
        status: 'ACTIVE',
        source: 'VERIFIED_DOCUMENTS',
        caseId: CASE_ID,
        grantedByUserId: REVIEWER,
      });

      const decisions = await prisma.verificationDecision.findMany({ where: { caseId: CASE_ID } });
      expect(decisions[0]).toMatchObject({ outcome: 'APPROVED', toState: 'VERIFIED' });
      expect(restrictedStorage.headCalls).toEqual([`verification/${CASE_ID}/${P}asset.png`]);
      expect(restrictedStorage.readCalls).toEqual([]);
    });

    it.each(['missing', 'truncated'] as const)(
      'does not approve %s stored evidence even when its database scan verdict is CLEAN',
      async (failure) => {
        await seedCase('IN_REVIEW');
        currentUser = { id: REVIEWER };
        permissions = new Set(['verification:decide', 'verification:evidence:view']);
        const key = `verification/${CASE_ID}/${P}asset.png`;
        if (failure === 'missing') await restrictedStorage.deleteObject(key);
        else restrictedStorage.objects.set(key, restrictedStorage.objects.get(key)!.subarray(0, 8));

        const res = await request(http)
          .post(`/v1/admin/verification/cases/${CASE_ID}/approve`)
          .send({ reasonCode: 'DOCUMENTS_COMPLETE_AND_LEGIBLE' });

        expect(res.status).toBe(409);
        expect(res.body.error.details.reason).toBe('EVIDENCE_OBJECT_UNAVAILABLE');
        expect(await stateOf()).toBe('IN_REVIEW');
        expect(await prisma.verificationDecision.count({ where: { caseId: CASE_ID } })).toBe(0);
        expect(
          await prisma.providerWorkAccessGrant.count({ where: { providerProfileId: PP } }),
        ).toBe(0);
        expect(await prisma.notification.count({ where: { userId: OWNER } })).toBe(0);
        expect((await prisma.mediaAsset.findUnique({ where: { id: `${P}asset` } })).scanState).toBe(
          'CLEAN',
        );
        expect(restrictedStorage.headCalls).toEqual([key]);
        expect(restrictedStorage.readCalls).toEqual([]);
      },
    );

    it('replays an existing approval without probing evidence storage again', async () => {
      await seedCase('IN_REVIEW');
      currentUser = { id: REVIEWER };
      permissions = new Set(['verification:decide', 'verification:evidence:view']);
      const call = () =>
        request(http)
          .post(`/v1/admin/verification/cases/${CASE_ID}/approve`)
          .send({ reasonCode: 'DOCUMENTS_COMPLETE_AND_LEGIBLE' });
      expect((await call()).status).toBe(200);
      const probes = [...restrictedStorage.headCalls];
      await restrictedStorage.deleteObject(`verification/${CASE_ID}/${P}asset.png`);

      const replay = await call();
      expect(replay.status).toBe(200);
      expect(replay.body.changed).toBe(false);
      expect(restrictedStorage.headCalls).toEqual(probes);
      expect(restrictedStorage.readCalls).toEqual([]);
      expect(await prisma.verificationDecision.count({ where: { caseId: CASE_ID } })).toBe(1);
      expect(await prisma.providerWorkAccessGrant.count({ where: { providerProfileId: PP } })).toBe(
        1,
      );
    });

    it('two concurrent approvals produce ONE decision and ONE grant', async () => {
      // The database is the real guarantee: provider_work_access_grant_one_live_per_reason
      // makes the second insert fail, and the conditional case claim makes the
      // second transaction lose. Neither alone is enough.
      await seedCase('IN_REVIEW');
      currentUser = { id: REVIEWER };
      permissions = new Set(['verification:decide', 'verification:evidence:view']);

      const call = () =>
        request(http)
          .post(`/v1/admin/verification/cases/${CASE_ID}/approve`)
          .send({ reasonCode: 'DOCUMENTS_COMPLETE_AND_LEGIBLE' });

      await Promise.all([call(), call()]);

      expect(await stateOf()).toBe('VERIFIED');
      expect(await prisma.verificationDecision.count({ where: { caseId: CASE_ID } })).toBe(1);
      expect(await prisma.providerWorkAccessGrant.count({ where: { providerProfileId: PP } })).toBe(
        1,
      );
    });

    it('revocation closes the grant immediately', async () => {
      await seedCase('IN_REVIEW');
      currentUser = { id: REVIEWER };
      permissions = new Set(['verification:decide', 'verification:evidence:view']);

      await request(http)
        .post(`/v1/admin/verification/cases/${CASE_ID}/approve`)
        .send({ reasonCode: 'DOCUMENTS_COMPLETE_AND_LEGIBLE' });

      const res = await request(http)
        .post(`/v1/admin/verification/cases/${CASE_ID}/revoke`)
        .send({ reasonCode: 'TRUST_AND_SAFETY_ACTION' });

      expect(res.status).toBe(200);
      const grants = await prisma.providerWorkAccessGrant.findMany({
        where: { providerProfileId: PP },
      });
      expect(grants[0].status).toBe('REVOKED');
      expect(grants[0].revokedAt).not.toBeNull();

      const profile = await prisma.providerProfile.findUnique({ where: { id: PP } });
      expect(profile.verificationState).toBe('EXPIRED');
      expect(profile.verified).toBe(false);
    });

    // ── Sprint 9B.13 — the refusals nothing asserted yet ──────────────────

    it('refuses an ILLEGAL transition rather than performing it', async () => {
      // `ILLEGAL_TRANSITION` is raised by the workflow and was named in no test
      // at all: every concurrency test drove `expectedState`, which is a
      // DIFFERENT guard. That one asks "is the case where you think it is";
      // this one asks "is this verb meaningful here at all".
      //
      // Revoking a case that was never approved is the clean example. There is
      // nothing to revoke, no replay to fall back on, and a reviewer who
      // reaches it has a stale tab or a bad script.
      await seedCase('SUBMITTED');
      currentUser = { id: REVIEWER };
      permissions = new Set(['verification:decide', 'verification:evidence:view']);

      const res = await request(http)
        .post(`/v1/admin/verification/cases/${CASE_ID}/revoke`)
        .send({ reasonCode: 'TRUST_AND_SAFETY_ACTION' });

      expect(res.status).toBe(409);
      expect(res.body.error.details.reason).toBe('ILLEGAL_TRANSITION');
      // And nothing moved: a refused transition is not a partial one.
      expect(await stateOf()).toBe('SUBMITTED');
      expect(await prisma.verificationDecision.count({ where: { caseId: CASE_ID } })).toBe(0);
      expect(await prisma.providerWorkAccessGrant.count({ where: { providerProfileId: PP } })).toBe(
        0,
      );
    });

    it('re-approving a VERIFIED case REPLAYS rather than deciding twice', async () => {
      // The other half of the same boundary, and the reason the test above
      // uses revoke: approve on VERIFIED is deliberately idempotent, because a
      // reviewer whose response was dropped must be able to retry without
      // producing a second decision or a second grant. An error there would
      // teach people to refresh and re-decide, which is worse.
      await seedCase('IN_REVIEW');
      currentUser = { id: REVIEWER };
      permissions = new Set(['verification:decide', 'verification:evidence:view']);

      const first = await request(http)
        .post(`/v1/admin/verification/cases/${CASE_ID}/approve`)
        .send({ reasonCode: 'DOCUMENTS_COMPLETE_AND_LEGIBLE' });
      expect(first.status).toBe(200);
      expect(first.body.changed).toBe(true);

      const replayed = await request(http)
        .post(`/v1/admin/verification/cases/${CASE_ID}/approve`)
        .send({ reasonCode: 'DOCUMENTS_COMPLETE_AND_LEGIBLE' });

      expect(replayed.status).toBe(200);
      expect(replayed.body.changed).toBe(false);
      expect(await prisma.verificationDecision.count({ where: { caseId: CASE_ID } })).toBe(1);
      expect(await prisma.providerWorkAccessGrant.count({ where: { providerProfileId: PP } })).toBe(
        1,
      );
    });

    it('an approval and a revocation racing each other leave ONE coherent outcome', async () => {
      // Two reviewers, opposite intents, same instant. Whichever lands second
      // must either fail or apply to the state the first one produced — what
      // must not happen is an approved case with a revoked grant, or a revoked
      // case still holding live access.
      await seedCase('IN_REVIEW');
      currentUser = { id: REVIEWER };
      permissions = new Set(['verification:decide', 'verification:evidence:view']);

      await request(http)
        .post(`/v1/admin/verification/cases/${CASE_ID}/approve`)
        .send({ reasonCode: 'DOCUMENTS_COMPLETE_AND_LEGIBLE' });

      const [again, revoked] = await Promise.all([
        request(http)
          .post(`/v1/admin/verification/cases/${CASE_ID}/approve`)
          .send({ reasonCode: 'DOCUMENTS_COMPLETE_AND_LEGIBLE' }),
        request(http)
          .post(`/v1/admin/verification/cases/${CASE_ID}/revoke`)
          .send({ reasonCode: 'TRUST_AND_SAFETY_ACTION' }),
      ]);

      // The re-approval is a REPLAY, not a second approval, and the revocation
      // lands. Both answer 200; what matters is what they left behind.
      expect(again.status).toBe(200);
      expect(revoked.status).toBe(200);

      const grants = await prisma.providerWorkAccessGrant.findMany({
        where: { providerProfileId: PP },
      });
      // One grant, revoked. Never two, and never a live one left behind.
      expect(grants).toHaveLength(1);
      expect(grants[0].status).toBe('REVOKED');

      const profile = await prisma.providerProfile.findUnique({ where: { id: PP } });
      expect(profile.verified).toBe(false);

      // TWO decisions, not one: the approval and the revocation are both real
      // judgements and both belong on the permanent record. What must not
      // exist is a second APPROVAL from the replayed call.
      const decisions = await prisma.verificationDecision.findMany({ where: { caseId: CASE_ID } });
      expect(decisions.map((row: { outcome: string }) => row.outcome).sort()).toEqual([
        'APPROVED',
        'REVOKED',
      ]);
    });

    it('rolls the WHOLE decision back when any part of it fails', async () => {
      // The claim "case, decision, provider state, grant, audit and outbox land
      // together" is only worth making if the failure path is checked too.
      // Otherwise a half-applied approval — a verified case with no grant, or a
      // grant with no decision — is indistinguishable from success in the data.
      //
      // The failure is induced at the LAST write in the transaction, so
      // everything before it has already been staged and must be undone.
      await seedCase('IN_REVIEW');
      currentUser = { id: REVIEWER };
      permissions = new Set(['verification:decide', 'verification:evidence:view']);

      const outbox = outboxRepo;
      const enqueue = jest
        .spyOn(outbox, 'enqueue')
        .mockRejectedValueOnce(new Error('induced failure inside the transaction'));

      const res = await request(http)
        .post(`/v1/admin/verification/cases/${CASE_ID}/approve`)
        .send({ reasonCode: 'DOCUMENTS_COMPLETE_AND_LEGIBLE' });
      enqueue.mockRestore();

      expect(res.status).toBeGreaterThanOrEqual(500);

      // NOTHING survived: not the state change, not the decision, not the
      // grant, not the provider flags.
      expect(await stateOf()).toBe('IN_REVIEW');
      expect(await prisma.verificationDecision.count({ where: { caseId: CASE_ID } })).toBe(0);
      expect(await prisma.providerWorkAccessGrant.count({ where: { providerProfileId: PP } })).toBe(
        0,
      );
      const profile = await prisma.providerProfile.findUnique({ where: { id: PP } });
      expect(profile.verified).toBe(false);
      expect(profile.verificationState).not.toBe('VERIFIED');

      // And the case is still decidable afterwards — a rolled-back attempt
      // must not leave it wedged.
      const retry = await request(http)
        .post(`/v1/admin/verification/cases/${CASE_ID}/approve`)
        .send({ reasonCode: 'DOCUMENTS_COMPLETE_AND_LEGIBLE' });
      expect(retry.status).toBe(200);
      expect(await stateOf()).toBe('VERIFIED');
    });
  });

  // ── Sprint 9B.11 — what the provider's own case surface carries ─────────
  //
  // The provider surface could previously say WHAT was required but never what
  // had happened to what was supplied. A provider whose passport is being
  // scanned, was quarantined, or was rejected saw the same screen as one who
  // uploaded nothing — the difference between "wait" and "act".
  // ── Sprint 9B.24 — the actions the provider is OFFERED ──────────────────

  describe('the provider is told what they may do, and derives nothing', () => {
    // The D-3 lesson, on the provider side. The reviewer surface has received
    // server-computed actions since 9B.5; the provider surface was deriving
    // its buttons from the case state, which is a second copy of the
    // transition table waiting to disagree with the first.

    it('offers submit from DRAFT', async () => {
      await seedCase('DRAFT');
      currentUser = { id: OWNER };

      const res = await request(http).get('/v1/me/provider/verification/case');
      expect(res.body.case.availableActions).toEqual(['submit']);
    });

    it('offers submit again from ACTION_REQUIRED, because resubmission is the same edge', async () => {
      await seedCase('ACTION_REQUIRED');
      currentUser = { id: OWNER };

      const res = await request(http).get('/v1/me/provider/verification/case');
      expect(res.body.case.availableActions).toEqual(['submit']);
    });

    it.each(['SUBMITTED', 'IN_REVIEW', 'VERIFIED', 'REJECTED', 'EXPIRED'])(
      'offers the provider NOTHING from %s',
      async (state) => {
        // Every one of these is somebody else's move, or nobody's. A button
        // here is a request the server will refuse.
        await seedCase(state);
        currentUser = { id: OWNER };

        const res = await request(http).get('/v1/me/provider/verification/case');
        expect(res.body.case.availableActions).toEqual([]);
      },
    );

    it('NEVER offers a reviewer action, whatever the state', async () => {
      // The security property. approve/reject/requestAction/revoke/reverify are
      // reviewer verbs; a provider surface that named one — even disabled —
      // would be describing a decision they might make about themselves.
      const REVIEWER_VERBS = ['approve', 'reject', 'requestAction', 'revoke', 'reverify', 'assign'];
      for (const state of ['DRAFT', 'SUBMITTED', 'IN_REVIEW', 'ACTION_REQUIRED', 'VERIFIED']) {
        // Children first: the asset points at the case, so removing the case
        // first orphans the delete that was supposed to clear it and the next
        // seedCase collides on the asset's primary key.
        await prisma.verificationDocument.deleteMany({ where: { caseId: CASE_ID } });
        await prisma.mediaAsset.deleteMany({ where: { id: `${P}asset` } });
        await prisma.verificationCase.deleteMany({ where: { id: CASE_ID } });
        await seedCase(state);
        currentUser = { id: OWNER };

        const res = await request(http).get('/v1/me/provider/verification/case');
        for (const verb of REVIEWER_VERBS) {
          expect(res.body.case.availableActions).not.toContain(verb);
        }
      }
    });

    it('carries both timestamps, so "what I did" and "has anything happened" are separable', async () => {
      await seedCase('SUBMITTED');
      await prisma.verificationCase.update({
        where: { id: CASE_ID },
        data: { submittedAt: new Date('2026-08-01T00:00:00Z') },
      });
      currentUser = { id: OWNER };

      const res = await request(http).get('/v1/me/provider/verification/case');
      expect(res.body.case.submittedAt).toBe('2026-08-01T00:00:00.000Z');
      expect(typeof res.body.case.updatedAt).toBe('string');
    });

    it('keeps verification and work access as two separate facts', async () => {
      // The acceptance criterion. A VERIFIED case says the DOCUMENTS passed.
      // It says nothing about whether the provider may work, which is the
      // grant — and the case view must not imply otherwise.
      await seedCase('VERIFIED');
      currentUser = { id: OWNER };

      const res = await request(http).get('/v1/me/provider/verification/case');
      expect(res.body.case.state).toBe('VERIFIED');
      const raw = JSON.stringify(res.body);
      // No grant, no access, no capability travels on this response at all.
      expect(raw).not.toMatch(/workAccess/i);
      expect(raw).not.toMatch(/grant/i);
      expect(raw).not.toMatch(/canWork/i);
    });
  });

  describe('the provider view of their own case', () => {
    it('carries each uploaded document and its scan verdict', async () => {
      await seedCase('SUBMITTED');
      currentUser = { id: OWNER };

      const res = await request(http).get('/v1/me/provider/verification/case');

      expect(res.status).toBe(200);
      expect(res.body.case.documents).toHaveLength(1);
      expect(res.body.case.documents[0]).toMatchObject({
        kind: 'INDIVIDUAL_IDENTITY',
        scanState: 'CLEAN',
        superseded: false,
      });
      expect(typeof res.body.case.documents[0].uploadedAt).toBe('string');
    });

    it.each(['PENDING', 'QUARANTINED', 'SCAN_FAILED', 'REJECTED'])(
      'surfaces a %s scan verdict verbatim',
      async (scanState) => {
        // Three different things to say to the person waiting: still checking,
        // malware found, refused before scanning. Collapsing them into one
        // "not ready" would tell a provider to wait when they must act.
        await seedCase('SUBMITTED');
        await prisma.mediaAsset.updateMany({
          where: { verificationCaseId: CASE_ID },
          data: { scanState },
        });
        currentUser = { id: OWNER };

        const res = await request(http).get('/v1/me/provider/verification/case');
        expect(res.body.case.documents[0].scanState).toBe(scanState);
      },
    );

    it('carries the latest decision as a CODE', async () => {
      await seedCase('IN_REVIEW');
      currentUser = { id: REVIEWER };
      permissions = new Set(['verification:decide', 'verification:evidence:view']);
      await request(http)
        .post(`/v1/admin/verification/cases/${CASE_ID}/request-action`)
        .send({ reasonCode: 'DOCUMENT_ILLEGIBLE', note: 'the scan is blurry, ask again' });

      currentUser = { id: OWNER };
      const res = await request(http).get('/v1/me/provider/verification/case');

      expect(res.body.case.latestDecision).toMatchObject({
        outcome: 'ACTION_REQUIRED',
        reasonCode: 'DOCUMENT_ILLEGIBLE',
      });
    });

    it('NEVER carries the reviewer’s prose', async () => {
      // The reason CODE is a stable, translatable fact the provider can act on.
      // The reviewer's note is internal writing about a person, and Sprint
      // 9B.5 already keeps it off the notification for the same reason.
      const secret = 'internal note: claimant seems evasive';
      await seedCase('IN_REVIEW');
      currentUser = { id: REVIEWER };
      permissions = new Set(['verification:decide', 'verification:evidence:view']);
      await request(http)
        .post(`/v1/admin/verification/cases/${CASE_ID}/request-action`)
        .send({ reasonCode: 'DOCUMENT_ILLEGIBLE', note: secret });

      currentUser = { id: OWNER };
      const raw = JSON.stringify(
        (await request(http).get('/v1/me/provider/verification/case')).body,
      );

      expect(raw).not.toContain(secret);
      expect(raw).not.toContain('reviewerNotes');
      expect(raw).not.toContain('evasive');
    });

    it('carries no reviewer identity, storage key or internal id', async () => {
      await seedCase('SUBMITTED');
      currentUser = { id: OWNER };
      const raw = JSON.stringify(
        (await request(http).get('/v1/me/provider/verification/case')).body,
      );

      for (const forbidden of [
        'reviewerNotes',
        'assignedToUserId',
        'storageKey',
        'mediaAssetId',
        REVIEWER,
      ]) {
        expect(raw).not.toContain(forbidden);
      }
    });

    it('is null before any decision', async () => {
      await seedCase('DRAFT');
      currentUser = { id: OWNER };
      const res = await request(http).get('/v1/me/provider/verification/case');
      expect(res.body.case.latestDecision).toBeNull();
    });
  });

  // ── Sprint 9B.12 — what a REVIEWER needs that was not on the surface ────
  describe('the reviewer view of work access', () => {
    it('reports no grant as null rather than as a false one', async () => {
      await seedCase('SUBMITTED');
      currentUser = { id: REVIEWER };
      permissions = new Set(['verification:decide', 'verification:evidence:view']);

      const res = await request(http).get(`/v1/admin/verification/cases/${CASE_ID}`);
      expect(res.status).toBe(200);
      expect(res.body.workAccess).toBeNull();
    });

    it('reports a live grant as active, with its source', async () => {
      await seedCase('VERIFIED');
      await prisma.providerWorkAccessGrant.create({
        data: {
          providerProfileId: PP,
          status: 'ACTIVE',
          source: 'VERIFIED_DOCUMENTS',
          reason: 'TEST',
          grantedAt: new Date(Date.now() - 1000),
          expiresAt: new Date(Date.now() + 86_400_000),
        },
      });
      currentUser = { id: REVIEWER };
      permissions = new Set(['verification:decide', 'verification:evidence:view']);

      const res = await request(http).get(`/v1/admin/verification/cases/${CASE_ID}`);
      expect(res.body.workAccess).toMatchObject({ active: true, source: 'VERIFIED_DOCUMENTS' });
    });

    it('reports an ACTIVE row whose expiry has PASSED as inactive', async () => {
      // The read-time predicate, on the reviewer's screen. Showing "ACTIVE"
      // for access that is already gone would have a reviewer revoke
      // something that lapsed last week — or decline to, believing it live.
      await seedCase('VERIFIED');
      await prisma.providerWorkAccessGrant.create({
        data: {
          providerProfileId: PP,
          status: 'ACTIVE',
          source: 'VERIFIED_DOCUMENTS',
          reason: 'TEST',
          grantedAt: new Date(Date.now() - 2 * 86_400_000),
          expiresAt: new Date(Date.now() - 86_400_000),
        },
      });
      currentUser = { id: REVIEWER };
      permissions = new Set(['verification:decide', 'verification:evidence:view']);

      const res = await request(http).get(`/v1/admin/verification/cases/${CASE_ID}`);
      expect(res.body.workAccess.active).toBe(false);
      // The raw column still says ACTIVE — which is exactly why the computed
      // answer has to be the one on screen.
      expect(res.body.workAccess.status).toBe('ACTIVE');
    });

    it('reports a revoked grant as inactive', async () => {
      await seedCase('VERIFIED');
      await prisma.providerWorkAccessGrant.create({
        data: {
          providerProfileId: PP,
          status: 'REVOKED',
          source: 'VERIFIED_DOCUMENTS',
          reason: 'TEST',
          grantedAt: new Date(Date.now() - 1000),
          revokedAt: new Date(),
        },
      });
      currentUser = { id: REVIEWER };
      permissions = new Set(['verification:decide', 'verification:evidence:view']);

      const res = await request(http).get(`/v1/admin/verification/cases/${CASE_ID}`);
      expect(res.body.workAccess.active).toBe(false);
      expect(res.body.workAccess.revokedAt).not.toBeNull();
    });
  });

  describe('the queue date filter', () => {
    beforeEach(async () => {
      await seedCase('SUBMITTED');
      await prisma.verificationCase.update({
        where: { id: CASE_ID },
        data: { submittedAt: new Date('2026-06-15T12:00:00Z') },
      });
      currentUser = { id: REVIEWER };
      permissions = new Set(['verification:decide', 'verification:evidence:view']);
    });

    const queue = (q: string) => request(http).get(`/v1/admin/verification/cases?${q}`);
    const ids = (body: { items: Array<{ id: string }> }) => body.items.map((i) => i.id);

    it('includes a case inside the window', async () => {
      const res = await queue('submittedFrom=2026-06-01&submittedTo=2026-06-30');
      expect(ids(res.body)).toContain(CASE_ID);
    });

    it('excludes a case before the window', async () => {
      const res = await queue('submittedFrom=2026-07-01');
      expect(ids(res.body)).not.toContain(CASE_ID);
    });

    it('excludes a case after the window', async () => {
      const res = await queue('submittedTo=2026-06-01');
      expect(ids(res.body)).not.toContain(CASE_ID);
    });

    it('refuses an unparseable date rather than ignoring it', async () => {
      // A filter that silently does nothing shows a list that does not match
      // what was asked for, and it looks like an answer.
      const res = await queue('submittedFrom=last-tuesday');
      expect(res.status).toBe(400);
      expect(res.body?.error?.details?.reason).toBe('UNPARSEABLE_DATE');
    });

    it('refuses an inverted range rather than returning nothing', async () => {
      // An empty queue reads as "no work", not as "you typed the dates the
      // wrong way round".
      const res = await queue('submittedFrom=2026-07-01&submittedTo=2026-06-01');
      expect(res.status).toBe(400);
      expect(res.body?.error?.details?.reason).toBe('INVERTED_DATE_RANGE');
    });

    it('narrows rather than widens when combined with a state filter', async () => {
      const res = await queue('state=REJECTED&submittedFrom=2026-06-01');
      expect(ids(res.body)).not.toContain(CASE_ID);
    });
  });
});
