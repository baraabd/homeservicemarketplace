/* eslint-disable @typescript-eslint/no-require-imports -- Database services load only inside the DB gate. */
import { Test } from '@nestjs/testing';
import { APP_FILTER, Reflector } from '@nestjs/core';
import {
  CanActivate,
  ExecutionContext,
  INestApplication,
  UnauthorizedException,
  ValidationPipe,
  VersioningType,
} from '@nestjs/common';
import request from 'supertest';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { PrismaClient, Prisma } from '@homeservicemarketplace/database';
import type {
  AdminProviderReview,
  ApproveAdminProviderReviewRequest,
} from '@homeservicemarketplace/contracts';
import { IDENTITY_SCAN_MODE_KEY } from '../../src/modules/provider/verification/media/identity-scan-mode';
import { acquireAdvisoryLocks, fixturePrefix, type HeldLock } from '../support/db-isolation';

// Real HTTP, repositories, permissions, PostgreSQL transactions and capability
// policy. The harness supplies the authenticated principal and bypasses CSRF;
// it does not exercise token issuance or browser cookies. No production guard
// or decision service is replaced. Fixtures do not pretend to be onboarding.
const dbDescribe = process.env.RUN_DB_INTEGRATION === '1' ? describe : describe.skip;
jest.setTimeout(180_000);
let actor: { id: string; roles: string[] } | null = null;
class PrincipalGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    if (!actor) throw new UnauthorizedException({ code: 'UNAUTHORIZED' });
    context.switchToHttp().getRequest().user = actor;
    return true;
  }
}
class CsrfHarnessGuard implements CanActivate {
  canActivate() {
    return true;
  }
}

dbDescribe('Admin provider review workspace (real PostgreSQL and HTTP)', () => {
  const prefix = fixturePrefix('admin-review');
  const owner = `${prefix}owner`;
  const reviewer = `${prefix}reviewer`;
  const roleId = `${prefix}role`;
  const profileId = `${prefix}provider`;
  const caseId = `${prefix}case`;
  const submissionId = `${prefix}submission`;
  const categoryId = `${prefix}category`;
  const applicationId = `${prefix}application`;
  const assetId = `${prefix}asset`;
  const policy = `2026.09-${prefix}-v1`;
  const documentId = `${prefix}document`;
  const evidenceKey = `verification/${caseId}/${assetId}.pdf`;
  const evidenceBytes = Buffer.from('%PDF-1.4\nSynthetic identity review fixture only.\n%%EOF\n');
  const keys = ['user:read:any', 'verification:decide', 'verification:evidence:view'];
  let prisma: PrismaClient;
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let locks: HeldLock | undefined;
  let outbox: import('../../src/infrastructure/outbox/outbox.repository').OutboxRepository;
  let capture: typeof import('../../src/modules/provider/onboarding/review/provider-review-snapshot').readProviderReviewSnapshot;
  let joining: import('../../src/modules/provider/verification/case/joining-identity.service').JoiningIdentityService;
  let storageRoot: string;
  let evidenceStorage: import('../../src/infrastructure/storage/local-disk-restricted-storage.adapter').LocalDiskRestrictedStorageAdapter;

  const asAdmin = () => {
    actor = { id: reviewer, roles: ['admin'] };
  };
  const getReview = () => request(http).get(`/v1/admin/providers/${profileId}/review`);
  const approve = (body: ApproveAdminProviderReviewRequest) =>
    request(http).post(`/v1/admin/providers/${profileId}/review/approve`).send(body);
  const command = (
    review: AdminProviderReview,
    idempotencyKey = `${prefix}decision`,
  ): ApproveAdminProviderReviewRequest => ({
    submissionId: review.submission!.id,
    expectedRevision: review.revision,
    idempotencyKey,
    reasonCode: 'DOCUMENTS_COMPLETE_AND_LEGIBLE',
  });
  const read = async (): Promise<AdminProviderReview> => (await getReview().expect(200)).body;
  const persisted = () =>
    Promise.all([
      prisma.providerProfile.findUniqueOrThrow({ where: { id: profileId } }),
      prisma.providerOnboardingSubmission.findUniqueOrThrow({ where: { id: submissionId } }),
      prisma.verificationCase.findUniqueOrThrow({ where: { id: caseId } }),
      prisma.providerWorkAccessGrant.findMany({ where: { providerProfileId: profileId } }),
      prisma.notification.findMany({ where: { userId: owner } }),
      prisma.outboxEvent.findMany({ where: { aggregateId: { startsWith: prefix } } }),
    ]);

  function createUser(id: string) {
    return prisma.user.create({
      data: {
        id,
        email: `${id}@review.test`,
        firstName: 'Review',
        lastName: 'Fixture',
        status: 'ACTIVE',
        isActive: true,
        emailVerifiedAt: new Date('2026-01-01T00:00:00Z'),
      },
    });
  }

  async function cleanup() {
    if (!prisma) return;
    await prisma.notification.deleteMany({ where: { userId: { startsWith: prefix } } });
    await prisma.platformSettingHistory.deleteMany({
      where: { key: IDENTITY_SCAN_MODE_KEY, changedBy: reviewer },
    });
    await prisma.platformSetting.deleteMany({
      where: { key: IDENTITY_SCAN_MODE_KEY, updatedBy: reviewer },
    });
    await prisma.auditEvent.deleteMany({ where: { userId: { startsWith: prefix } } });
    await prisma.outboxEvent.deleteMany({ where: { aggregateId: { startsWith: prefix } } });
    await prisma.verificationDecision.deleteMany({ where: { caseId: { startsWith: prefix } } });
    await prisma.verificationDocument.deleteMany({ where: { caseId: { startsWith: prefix } } });
    await prisma.mediaAsset.deleteMany({ where: { ownerUserId: { startsWith: prefix } } });
    await prisma.providerWorkAccessGrant.deleteMany({ where: { providerProfileId: profileId } });
    await prisma.verificationCase.deleteMany({ where: { providerProfileId: profileId } });
    await prisma.providerProfile.deleteMany({ where: { id: profileId } });
    await prisma.userRole.deleteMany({ where: { userId: { startsWith: prefix } } });
    await prisma.rolePermission.deleteMany({ where: { roleId } });
    await prisma.role.deleteMany({ where: { id: roleId } });
    await prisma.user.deleteMany({ where: { id: { startsWith: prefix } } });
    await prisma.serviceCategory.deleteMany({ where: { id: categoryId } });
  }

  beforeAll(async () => {
    locks = await acquireAdvisoryLocks([
      // Renewal publishes a country-scoped policy for the real SY market.
      // Keep other provider fixtures out until that policy is retired again;
      // the old invented country could not affect their policy resolution.
      { resource: 'providerLifecycle', mode: 'exclusive' },
      { resource: 'outbox', mode: 'shared' },
      { resource: 'seed', mode: 'shared' },
      { resource: 'workAccessGrants', mode: 'shared' },
      { resource: 'mediaAssets', mode: 'shared' },
    ]);
    prisma = (
      require('@homeservicemarketplace/database') as typeof import('@homeservicemarketplace/database')
    ).prisma;
    const { PrismaService } = require('../../src/infrastructure/prisma/prisma.service');
    const { TransactionRunner } = require('../../src/infrastructure/prisma/transaction.runner');
    const { OutboxRepository } = require('../../src/infrastructure/outbox/outbox.repository');
    const {
      ProviderProfileRepository,
    } = require('../../src/infrastructure/persistence/bids/provider-profile.repository');
    const { RoleRepository } = require('../../src/infrastructure/persistence/iam/role.repository');
    const {
      ProviderCategoryApplicationRepository,
    } = require('../../src/infrastructure/persistence/services/provider-category-application.repository');
    const {
      AuditEventRepository,
    } = require('../../src/infrastructure/persistence/iam/audit-event.repository');
    const {
      PlatformSettingRepository,
    } = require('../../src/infrastructure/persistence/settings/platform-setting.repository');
    const { AuditService } = require('../../src/modules/iam/audit/audit.service');
    const { AdminAuditService } = require('../../src/modules/admin/admin-audit.service');
    const {
      AdminProviderReviewController,
    } = require('../../src/modules/admin/provider-review/provider-review.controller');
    const {
      AdminProviderReviewService,
    } = require('../../src/modules/admin/provider-review/provider-review.service');
    const {
      AdminProviderReviewHistoryService,
    } = require('../../src/modules/admin/provider-review/provider-review-history.service');
    const {
      AdminProviderReviewRepository,
    } = require('../../src/modules/admin/provider-review/provider-review.repository');
    const {
      AdminVerificationCaseService,
    } = require('../../src/modules/admin/verification/admin-verification-case.service');
    const {
      IdentityScanSettingsController,
    } = require('../../src/modules/admin/verification/identity-scan-settings.controller');
    const {
      IdentityScanSettingsService,
    } = require('../../src/modules/admin/verification/identity-scan-settings.service');
    const {
      PlatformSettingHistoryRepository,
    } = require('../../src/infrastructure/persistence/settings/platform-setting-history.repository');
    const {
      MALWARE_SCANNER_PORT,
      UnconfiguredMalwareScanner,
    } = require('../../src/modules/provider/verification/media/malware-scanner.port');
    const {
      ManualIdentityReviewController,
    } = require('../../src/modules/admin/verification/manual-identity-review.controller');
    const {
      ManualIdentityReviewService,
    } = require('../../src/modules/admin/verification/manual-identity-review.service');
    const {
      JoiningIdentityService,
    } = require('../../src/modules/provider/verification/case/joining-identity.service');
    const {
      EvidenceReadController,
    } = require('../../src/modules/provider/verification/media/evidence-read.controller');
    const {
      EvidenceReadService,
    } = require('../../src/modules/provider/verification/media/evidence-read.service');
    const {
      EvidenceAvailabilityService,
    } = require('../../src/modules/provider/verification/media/evidence-availability.service');
    const {
      RESTRICTED_OBJECT_STORAGE,
    } = require('../../src/infrastructure/storage/restricted-object-storage.port');
    const {
      LocalDiskRestrictedStorageAdapter,
    } = require('../../src/infrastructure/storage/local-disk-restricted-storage.adapter');
    const {
      AdminVerificationCaseCommandsController,
    } = require('../../src/modules/admin/verification/admin-verification-case-commands.controller');
    const {
      AdminVerificationQueueService,
    } = require('../../src/modules/admin/verification/admin-verification-queue.service');
    const {
      AdminCategoryApplicationsController,
    } = require('../../src/modules/admin/category-applications/admin-category-applications.controller');
    const {
      AdminCategoryApplicationsService,
    } = require('../../src/modules/admin/category-applications/admin-category-applications.service');
    const {
      VerificationCaseWorkflowService,
    } = require('../../src/modules/provider/verification/case/verification-case-workflow.service');
    const {
      ProviderVerificationCaseService,
    } = require('../../src/modules/provider/verification/case/provider-verification-case.service');
    const {
      ProviderVerificationCaseController,
    } = require('../../src/modules/provider/verification/case/provider-verification-case.controller');
    const {
      VerificationSettingsService,
    } = require('../../src/modules/provider/verification/verification-settings.service');
    const {
      ProviderCapabilityService,
    } = require('../../src/modules/provider/capability/provider-capability.service');
    const {
      PermissionResolverService,
    } = require('../../src/modules/iam/authorization/services/permission-resolver.service');
    const { SecurityEventsBus } = require('../../src/shared/security-events/security-events.bus');
    const { JwtAuthGuard } = require('../../src/modules/iam/authentication/guards/jwt-auth.guard');
    const { CsrfGuard } = require('../../src/modules/iam/authentication/guards/csrf.guard');
    const { RedisService } = require('../../src/infrastructure/redis/redis.service');
    const { AppConfigService } = require('../../src/config/app-config.service');
    const { AllExceptionsFilter } = require('../../src/infrastructure/http/all-exceptions.filter');
    capture =
      require('../../src/modules/provider/onboarding/review/provider-review-snapshot').readProviderReviewSnapshot;
    const config = {
      isProduction: false,
      get: (key: string) =>
        ['WORK_ACCESS_ENFORCED', 'VERIFICATION_ENFORCED'].includes(key) ? true : undefined,
    };
    storageRoot = await mkdtemp(join(tmpdir(), 'hsm-admin-review-evidence-'));
    evidenceStorage = new LocalDiskRestrictedStorageAdapter({
      get: (key: string) => (key === 'RESTRICTED_STORAGE_DIR' ? storageRoot : undefined),
    });
    const moduleRef = await Test.createTestingModule({
      controllers: [
        AdminProviderReviewController,
        AdminCategoryApplicationsController,
        ProviderVerificationCaseController,
        AdminVerificationCaseCommandsController,
        IdentityScanSettingsController,
        ManualIdentityReviewController,
        EvidenceReadController,
      ],
      providers: [
        AdminProviderReviewService,
        AdminProviderReviewHistoryService,
        AdminProviderReviewRepository,
        AdminVerificationCaseService,
        AdminVerificationQueueService,
        IdentityScanSettingsService,
        PlatformSettingHistoryRepository,
        { provide: MALWARE_SCANNER_PORT, useClass: UnconfiguredMalwareScanner },
        ManualIdentityReviewService,
        JoiningIdentityService,
        EvidenceReadService,
        EvidenceAvailabilityService,
        AdminCategoryApplicationsService,
        ProviderCategoryApplicationRepository,
        VerificationCaseWorkflowService,
        ProviderVerificationCaseService,
        VerificationSettingsService,
        ProviderCapabilityService,
        PermissionResolverService,
        RoleRepository,
        ProviderProfileRepository,
        AdminAuditService,
        AuditService,
        AuditEventRepository,
        PlatformSettingRepository,
        TransactionRunner,
        OutboxRepository,
        SecurityEventsBus,
        Reflector,
        { provide: PrismaService, useValue: { client: prisma, isReady: () => true } },
        { provide: RESTRICTED_OBJECT_STORAGE, useValue: evidenceStorage },
        { provide: AppConfigService, useValue: config },
        { provide: 'AppConfigService', useValue: config },
        // Any accidental cache use fails this suite: sensitive permissions must
        // come from current membership, even with a stale admin role claim.
        {
          provide: RedisService,
          useValue: {
            getClient: () => {
              throw new Error('Unexpected permission cache access');
            },
          },
        },
        { provide: AllExceptionsFilter, useValue: new AllExceptionsFilter(config) },
        { provide: APP_FILTER, useExisting: AllExceptionsFilter },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useClass(PrincipalGuard)
      .overrideGuard(CsrfGuard)
      .useClass(CsrfHarnessGuard)
      .compile();
    app = moduleRef.createNestApplication();
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();
    http = app.getHttpServer();
    outbox = app.get(OutboxRepository);
    joining = app.get(JoiningIdentityService);
    await cleanup();
    await prisma.verificationRequirementPolicy.deleteMany({ where: { version: policy } });
    await prisma.verificationRequirementPolicy.create({
      data: {
        version: policy,
        country: 'SY',
        providerType: 'INDIVIDUAL',
        requirements: { documents: ['INDIVIDUAL_IDENTITY'], verificationRequired: true },
        // Case tests use the exact stamped policy. Retirement keeps this fixture
        // out of the live-policy unique index and other suites' policy resolver.
        publishedAt: new Date('2026-01-01T00:00:00Z'),
        retiredAt: new Date('2026-01-02T00:00:00Z'),
      },
    });
  });

  beforeEach(async () => {
    jest.restoreAllMocks();
    await cleanup();
    await rm(storageRoot, { recursive: true, force: true });
    await mkdir(dirname(join(storageRoot, evidenceKey)), { recursive: true });
    await writeFile(join(storageRoot, evidenceKey), evidenceBytes);
    await prisma.verificationRequirementPolicy.update({
      where: { version: policy },
      data: { retiredAt: new Date('2026-01-02T00:00:00Z') },
    });
    for (const id of [owner, reviewer]) await createUser(id);
    await prisma.role.create({ data: { id: roleId, name: roleId } });
    for (const key of keys) {
      const permission = await prisma.permission.upsert({
        where: { key },
        update: {},
        create: { key },
      });
      await prisma.rolePermission.create({ data: { roleId, permissionId: permission.id } });
    }
    await prisma.userRole.create({ data: { userId: reviewer, roleId } });
    await prisma.serviceCategory.create({
      data: {
        id: categoryId,
        slug: categoryId,
        labelEn: 'Home electrical work',
        labelAr: 'الأعمال الكهربائية المنزلية',
        icon: 'bolt',
      },
    });
    await prisma.providerProfile.create({
      data: {
        id: profileId,
        userId: owner,
        displayName: 'Reviewed Electrician',
        initials: 'RE',
        providerType: 'INDIVIDUAL',
        status: 'PENDING_REVIEW',
        onboardingState: 'SUBMITTED',
        verificationState: 'PENDING',
        standingState: 'GOOD',
        phoneNumber: '+963900000111',
        headline: 'Residential electrical maintenance',
        bio: 'Experienced residential electrician with detailed references and a complete service application.',
        serviceAreaCountry: 'Syria',
        serviceAreaCountryCode: 'SY',
        serviceAreaCity: 'Aleppo',
        serviceAreaCityId: 'geonames-170063',
        serviceAreaRadiusKm: 20,
        primaryServiceCategoryId: categoryId,
        yearsOfExperience: 7,
        transportModes: ['CAR'],
        acceptedConsentVersion: 'v1',
        consentAcceptedAt: new Date('2026-01-01T00:00:00Z'),
        submittedForReviewAt: new Date(),
      },
    });
    await prisma.providerProfileServiceCategory.create({
      data: { providerProfileId: profileId, serviceCategoryId: categoryId },
    });
    await prisma.providerAvailabilityInterval.create({
      data: {
        providerProfileId: profileId,
        dayOfWeek: 1,
        startMinute: 540,
        endMinute: 1020,
        timezone: 'Asia/Damascus',
      },
    });
    await prisma.verificationCase.create({
      data: {
        id: caseId,
        providerProfileId: profileId,
        policyVersion: policy,
        state: 'SUBMITTED',
        country: 'SY',
        providerType: 'INDIVIDUAL',
        submittedAt: new Date(),
        requirementsSnapshot: {
          policyVersion: policy,
          verificationRequired: true,
          subjectScope: {
            countryCode: 'SY',
            providerType: 'INDIVIDUAL',
            categoryIds: [categoryId],
          },
          requirements: [
            { kind: 'INDIVIDUAL_IDENTITY', serviceCategoryId: null, fromVersion: policy },
          ],
        },
      },
    });
    await prisma.mediaAsset.create({
      data: {
        id: assetId,
        ownerUserId: owner,
        verificationCaseId: caseId,
        visibility: 'RESTRICTED',
        storageKey: evidenceKey,
        declaredMimeType: 'application/pdf',
        detectedMimeType: 'application/pdf',
        sizeBytes: evidenceBytes.length,
        sha256: createHash('sha256').update(evidenceBytes).digest('hex'),
        scanState: 'CLEAN',
        uploadCompletedAt: new Date(),
      },
    });
    await prisma.verificationDocument.create({
      data: {
        id: documentId,
        caseId,
        mediaAssetId: assetId,
        kind: 'INDIVIDUAL_IDENTITY',
        uploadedByUserId: owner,
      },
    });
    const snapshot = await prisma.$transaction((tx) => capture(tx, profileId));
    await prisma.providerOnboardingSubmission.create({
      data: {
        id: submissionId,
        providerProfileId: profileId,
        policyVersion: 'onboarding-v1',
        snapshot: {},
        reviewSnapshot: snapshot as unknown as Prisma.InputJsonValue,
        submittedByUserId: owner,
      },
    });
    asAdmin();
  });

  afterAll(async () => {
    await cleanup();
    if (prisma)
      await prisma.verificationRequirementPolicy.deleteMany({ where: { version: policy } });
    await app?.close();
    await prisma?.$disconnect();
    await locks?.release();
    if (storageRoot) await rm(storageRoot, { recursive: true, force: true });
  });

  it('returns complete submitted metadata without evidence credentials and keeps it immutable', async () => {
    const review = await read();
    expect(review.availableActions).toEqual(expect.arrayContaining(['approve', 'requestChanges']));
    expect(review.submission?.snapshot).toMatchObject({
      schemaVersion: 1,
      profile: { yearsOfExperience: 7, phoneVerifiedAt: null },
      services: { primarySpecialtyId: categoryId },
      workArea: { countryCode: 'SY', city: 'Aleppo', radiusKm: 20 },
      availability: {
        intervals: [{ dayOfWeek: 1, startMinute: 540, endMinute: 1020, timezone: 'Asia/Damascus' }],
      },
      consent: { acceptedVersion: 'v1' },
      portfolio: [],
    });
    expect(JSON.stringify(review)).not.toContain('storageKey');
    expect(JSON.stringify(review)).not.toContain(`verification/${caseId}`);
    expect(review.canWork).toBe(false);
    await prisma.providerProfile.update({
      where: { id: profileId },
      data: { displayName: 'Changed after submission' },
    });
    const changed = await read();
    expect(changed.submission?.snapshot).toEqual(review.submission?.snapshot);
    expect(changed.current.profile.displayName).toBe('Changed after submission');
    expect(changed.blockers).toContainEqual({
      code: 'SUBMITTED_CONTENT_CHANGED',
      taskId: 'REVIEW_SUBMISSION',
    });
    await approve(command(review)).expect(409);
  });

  it('requires explicit specialty moderation, then rejects the previously viewed revision', async () => {
    await prisma.providerProfileServiceCategory.deleteMany({
      where: { providerProfileId: profileId },
    });
    await prisma.providerCategoryApplication.create({
      data: {
        id: applicationId,
        providerProfileId: profileId,
        serviceCategoryId: categoryId,
        status: 'PENDING',
      },
    });
    const snapshot = await prisma.$transaction((tx) => capture(tx, profileId));
    await prisma.providerOnboardingSubmission.update({
      where: { id: submissionId },
      data: { reviewSnapshot: snapshot as unknown as Prisma.InputJsonValue },
    });
    const before = await read();
    expect(before.availableActions).not.toContain('approve');
    expect(before.blockers.some((blocker) => blocker.code === 'CATEGORY_REVIEW_REQUIRED')).toBe(
      true,
    );
    await approve(command(before)).expect(409);
    await request(http)
      .patch(`/v1/admin/category-applications/${applicationId}/review`)
      .send({ action: 'APPROVE' })
      .expect(200);
    await approve(command(before)).expect(409);
    const current = await read();
    expect(current.availableActions).toContain('approve');
    await approve(command(current)).expect(200);
  });

  describe('manual identity review', () => {
    const settings = '/v1/admin/verification/scan-settings';
    const document = `/v1/admin/verification/documents/${documentId}`;
    const preview = () => request(http).get(`${document}/manual-preview`);
    const confirm = () => request(http).post(`${document}/manual-confirm`).send({});
    const download = () => request(http).get(`/v1/verification/documents/${documentId}/content`);
    const updateMode = (mode: string) => request(http).put(settings).send({ mode });
    const grantAdmin = (id: string) =>
      prisma.userRole.create({
        data: { user: { connect: { id } }, role: { connect: { name: 'admin' } } },
      });

    beforeEach(async () => {
      // The providerLifecycle lock isolates the mode change. Only exercise
      // the unset default and clean up records belonging to our reviewer.
      expect(
        await prisma.platformSetting.findUnique({ where: { key: IDENTITY_SCAN_MODE_KEY } }),
      ).toBeNull();
      await grantAdmin(reviewer);
    });

    async function preparePendingImage() {
      const { default: sharp } = await import('sharp');
      const image = await sharp({
        create: { width: 64, height: 40, channels: 3, background: '#735577' },
      })
        .withMetadata()
        .png()
        .toBuffer();
      const storageKey = evidenceKey.replace('.pdf', '.png');
      await writeFile(join(storageRoot, storageKey), image);
      await prisma.mediaAsset.update({
        where: { id: assetId },
        data: {
          storageKey,
          originalFilename: 'identity.png',
          declaredMimeType: 'image/png',
          detectedMimeType: 'image/png',
          sizeBytes: image.length,
          sha256: createHash('sha256').update(image).digest('hex'),
          scanState: 'PENDING',
        },
      });
      await prisma.providerProfile.update({
        where: { id: profileId },
        data: { onboardingState: 'DOCUMENTS_REQUIRED' },
      });
      // Use the wizard's actual attachment command so the submit intent is
      // bound to this owner, submission and image before any admin action.
      await prisma.$transaction(async (tx) => {
        await tx.verificationCase.update({
          where: { id: caseId },
          data: { state: 'DRAFT', submittedAt: null },
        });
        await tx.verificationRequirementPolicy.update({
          where: { version: policy },
          data: { retiredAt: null },
        });
        await joining.attach(tx, owner, profileId, submissionId, documentId);
      });
    }

    async function openManualPreview() {
      await preparePendingImage();
      await updateMode('MANUAL').expect(200);
      await preview().expect(200);
    }

    it('requires an explicit, authorized mode change and rejects an unavailable ClamAV', async () => {
      await request(http)
        .get(settings)
        .expect(200, { mode: 'CLAMAV', configured: false, ready: null });
      await request(http)
        .post(`${settings}/test`)
        .send({})
        .expect(200, { mode: 'CLAMAV', configured: false, ready: false });
      await updateMode('OFF').expect(400);
      await updateMode('MANUAL').expect(200);
      await updateMode('CLAMAV').expect(503);
      await request(http)
        .get(settings)
        .expect(200, { mode: 'MANUAL', configured: false, ready: null });
      expect(
        await prisma.platformSettingHistory.findMany({
          where: { key: IDENTITY_SCAN_MODE_KEY, changedBy: reviewer },
          select: { previousValue: true, newValue: true },
        }),
      ).toEqual([{ previousValue: 'CLAMAV', newValue: 'MANUAL' }]);
      await prisma.userRole.deleteMany({ where: { userId: reviewer, role: { name: 'admin' } } });
      await request(http).get(settings).expect(403);
      await updateMode('MANUAL').expect(403);
    });

    it('resumes the pending joining request after a sanitized preview and allows separate final approval without clearing the original', async () => {
      await preparePendingImage();
      await preview().expect(404);
      await updateMode('MANUAL').expect(200);
      actor = { id: owner, roles: ['provider'] };
      await preview().expect(403);
      await confirm().expect(403);
      asAdmin();
      const draft = await read();
      expect(draft.availableActions).not.toContain('approve');
      expect(draft.verification?.documents[0]).toMatchObject({
        manualReview: 'AVAILABLE',
        scanState: 'PENDING',
        viewable: false,
      });
      await confirm().expect(409);
      const response = await preview()
        .expect(200)
        .expect('Content-Type', /image\/jpeg/)
        .expect('Cache-Control', /no-store/)
        .expect('X-Content-Type-Options', 'nosniff');
      const { default: sharp } = await import('sharp');
      const metadata = await sharp(response.body).metadata();
      expect(metadata).toMatchObject({ format: 'jpeg', width: 64, height: 40 });
      expect(metadata.exif).toBeUndefined();
      await download().expect(404);
      await confirm().expect(200, { confirmed: true });
      await confirm().expect(200, { confirmed: true });
      expect(
        await prisma.auditEvent.count({
          where: { userId: reviewer, type: 'VERIFICATION_IMAGE_REVIEWED' },
        }),
      ).toBe(1);
      const review = await read();
      expect(review.verification).toMatchObject({
        state: 'SUBMITTED',
        documents: [{ manualReview: 'CONFIRMED', scanState: 'PENDING', viewable: false }],
      });
      expect(review.canWork).toBe(false);
      expect(review.availableActions).toContain('approve');
      const result = await approve(command(review)).expect(200);
      expect(result.body.review.canWork).toBe(true);
      const [profile, , kase, grants] = await persisted();
      expect(profile).toMatchObject({
        status: 'ACTIVE',
        onboardingState: 'ACCEPTED',
        verificationState: 'VERIFIED',
      });
      expect(kase.state).toBe('VERIFIED');
      expect(grants).toMatchObject([{ caseId, status: 'ACTIVE' }]);
      expect(
        await prisma.verificationDocument.findUniqueOrThrow({
          where: { id: documentId },
          include: { mediaAsset: true },
        }),
      ).toMatchObject({
        manualReviewerId: reviewer,
        manualReviewAssetId: assetId,
        manualReviewedAt: expect.any(Date),
        mediaAsset: { scanState: 'PENDING', scannedAt: null },
      });
      await download().expect(404);
    });

    it('requires a recent preview by the same reviewer, even for another authorized administrator', async () => {
      await openManualPreview();
      const other = await createUser(`${prefix}second-reviewer`);
      await grantAdmin(other.id);
      actor = { id: other.id, roles: ['admin'] };
      await confirm().expect(409);
      asAdmin();
      const log = await prisma.verificationAccessLog.findFirstOrThrow({
        where: {
          caseId,
          actorUserId: reviewer,
          mediaAssetId: assetId,
          action: 'MANUAL_PREVIEW',
          outcome: 'GRANTED_REVIEWER',
        },
      });
      await prisma.verificationAccessLog.update({
        where: { id: log.id },
        data: { createdAt: new Date(Date.now() - 11 * 60_000) },
      });
      await confirm().expect(409);
      expect((await read()).verification?.state).toBe('DRAFT');
    });

    it('never submits a withdrawn application on late confirmation', async () => {
      await openManualPreview();
      await prisma.providerProfile.update({
        where: { id: profileId },
        data: { onboardingState: 'DRAFT', status: 'DRAFT', submittedForReviewAt: null },
      });
      await confirm().expect(200);
      const [, submission, kase, grants] = await persisted();
      expect(kase).toMatchObject({ state: 'DRAFT', submittedAt: null });
      expect(submission.decidedAt).toBeNull();
      expect(grants).toHaveLength(0);
    });

    it('invalidates an outstanding manual approval when the policy falls back to ClamAV', async () => {
      await openManualPreview();
      await confirm().expect(200);
      const ready = await read();
      expect(ready.availableActions).toContain('approve');
      await prisma.platformSetting.delete({
        where: { key: IDENTITY_SCAN_MODE_KEY, updatedBy: reviewer },
      });
      await preview().expect(404);
      await approve(command(ready)).expect(409);
      const blocked = await read();
      expect(blocked.availableActions).not.toContain('approve');
      expect(blocked.verification?.documents[0].manualReview).toBeUndefined();
      await approve(command(blocked)).expect(409);
      const [, , kase, grants] = await persisted();
      expect(kase.state).toBe('SUBMITTED');
      expect(grants).toHaveLength(0);
    });

    it('refuses confirmation if the file enters quarantine after the preview', async () => {
      await openManualPreview();
      await prisma.mediaAsset.update({
        where: { id: assetId },
        data: { scanState: 'QUARANTINED' },
      });
      await confirm().expect(404);
      await preview().expect(404);
      await download().expect(404);
      const [, , kase, grants] = await persisted();
      expect(kase.state).toBe('DRAFT');
      expect(grants).toHaveLength(0);
    });
  });

  it('commits application, identity, grant, audit and notification together and replays exactly once', async () => {
    const input = {
      ...command(await read()),
      note: 'Internal risk assessment must remain private.',
    };
    const first = await approve(input).expect(200);
    expect(first.body).toMatchObject({
      changed: true,
      review: {
        canWork: true,
        provider: {
          providerStatus: 'ACTIVE',
          onboardingState: 'ACCEPTED',
          verificationState: 'VERIFIED',
        },
      },
    });
    expect(first.body.review.capabilities.allowed).toContain('SUBMIT_BID');
    const second = await approve(input).expect(200);
    expect(second.body.changed).toBe(false);
    const [profile, submission, kase, grants, notifications, events] = await persisted();
    expect(profile.status).toBe('ACTIVE');
    expect(submission.reviewedRevision).toBe(input.expectedRevision);
    expect(submission.decisionIdempotencyKey).toBe(input.idempotencyKey);
    expect(kase.state).toBe('VERIFIED');
    expect(grants).toHaveLength(1);
    expect(grants[0]).toMatchObject({ caseId, status: 'ACTIVE', revokedAt: null });
    expect(notifications).toHaveLength(1);
    expect(JSON.stringify(notifications)).not.toContain(input.note);
    expect(events.filter((event) => event.eventType === 'provider.review.decided')).toHaveLength(1);
    expect(
      await prisma.auditEvent.count({
        where: { userId: reviewer, type: 'ADMIN_PROVIDER_APPROVED' },
      }),
    ).toBe(1);
    await approve({ ...input, note: 'Different content with the same receipt' }).expect(409);
  });

  it('persists actionable task feedback separately from private reviewer notes without granting work', async () => {
    const review = await read();
    const { reasonCode: _reason, ...base } = command(review);
    const response = await request(http)
      .post(`/v1/admin/providers/${profileId}/review/request-changes`)
      .send({
        ...base,
        note: 'Private investigator note',
        feedback: [
          {
            taskId: 'WORK_AREA',
            field: 'serviceAreaCity',
            reasonCode: 'DETAIL_REQUIRED',
            providerMessage: 'Please confirm the city and service area.',
          },
        ],
      })
      .expect(200);
    expect(response.body.review.submission.feedback.items[0]).toMatchObject({
      taskId: 'WORK_AREA',
      providerMessage: 'Please confirm the city and service area.',
    });
    expect(JSON.stringify(response.body)).not.toContain('Private investigator note');
    const [profile, submission, kase, grants, notifications] = await persisted();
    expect(profile).toMatchObject({ status: 'REJECTED', onboardingState: 'RETURNED' });
    expect(submission.decisionNote).toBe('Private investigator note');
    expect(kase.state).toBe('SUBMITTED');
    expect(grants).toHaveLength(0);
    expect(notifications).toHaveLength(1);
    expect(JSON.stringify(notifications)).not.toContain('Private investigator note');
    expect((await read()).canWork).toBe(false);
    const history = await request(http)
      .get(`/v1/admin/providers/${profileId}/review/history`)
      .expect(200);
    expect(history.body.items[0]).toMatchObject({
      kind: 'CHANGES_REQUESTED',
      actor: { id: reviewer },
      submission: { id: submissionId, policyVersion: 'onboarding-v1' },
      privateNote: 'Private investigator note',
      feedback: { items: [expect.objectContaining({ field: 'serviceAreaCity' })] },
    });
    expect(JSON.stringify(history.body)).not.toMatch(
      /storageKey|decisionRequestHash|idempotencyKey/,
    );
  });

  it('paginates the unified history and denies another profile cursor without exposing audit metadata', async () => {
    const input = command(await read());
    await approve(input).expect(200);
    const first = await request(http)
      .get(`/v1/admin/providers/${profileId}/review/history?limit=1`)
      .expect(200);
    expect(first.body.items).toHaveLength(1);
    expect(first.body.nextCursor).toBeTruthy();
    const next = await request(http)
      .get(`/v1/admin/providers/${profileId}/review/history`)
      .query({ limit: 1, cursor: first.body.nextCursor })
      .expect(200);
    expect(next.body.items).toHaveLength(1);
    expect(next.body.items[0].id).not.toBe(first.body.items[0].id);
    expect(new Set([first.body.items[0].kind, next.body.items[0].kind])).toEqual(
      new Set(['APPROVED', 'IDENTITY_APPROVED']),
    );
    await request(http)
      .get(`/v1/admin/providers/${profileId}/review/history?cursor=foreign-event`)
      .expect(400);
    await request(http).get(`/v1/admin/providers/${profileId}/review/history?limit=0`).expect(400);
  });

  it.each(['SUBMITTED', 'IN_REVIEW'] as const)(
    'returns %s identity evidence for provider correction in the same decision',
    async (state) => {
      await prisma.verificationCase.update({ where: { id: caseId }, data: { state } });
      const { reasonCode: _reason, ...base } = command(await read());
      await request(http)
        .post(`/v1/admin/providers/${profileId}/review/request-changes`)
        .send({
          ...base,
          note: 'Internal reviewer context remains private',
          feedback: [
            {
              taskId: 'BASICS_IDENTITY',
              field: 'verificationDocuments',
              reasonCode: 'DOCUMENT_ILLEGIBLE',
              providerMessage: 'Replace the blurred identity document with a clear copy.',
            },
          ],
        })
        .expect(200);
      const [profile, submission, kase, grants, notifications] = await persisted();
      expect(profile.onboardingState).toBe('RETURNED');
      expect(submission.decision).toBe('RETURNED');
      expect(kase.state).toBe('ACTION_REQUIRED');
      expect(grants).toHaveLength(0);
      expect(notifications).toHaveLength(1);
      expect(
        await prisma.verificationDecision.count({ where: { caseId, outcome: 'ACTION_REQUIRED' } }),
      ).toBe(1);
      actor = { id: owner, roles: ['provider'] };
      const own = await request(http).get('/v1/me/provider/verification/case').expect(200);
      // ACTION_REQUIRED is the upload service's evidence-accepting state. The
      // real owner read also offers submit, so the returned case can leave it.
      expect(own.body.case).toMatchObject({
        id: caseId,
        state: 'ACTION_REQUIRED',
        availableActions: ['submit'],
      });
      const resumed = await request(http)
        .post('/v1/me/provider/verification/case')
        .send({})
        .expect(200);
      expect(resumed.body.created).toBe(false);
      expect(resumed.body.case.documents).toEqual(own.body.case.documents);
      expect(resumed.body.case.documents).toHaveLength(1);
      expect(resumed.body.case.latestDecision).toEqual(own.body.case.latestDecision);
      expect(resumed.body.case.latestDecision.reasonCode).toBe('OTHER');
      expect(JSON.stringify(own.body)).not.toContain('Internal reviewer context remains private');
    },
  );

  it('reopens verification for an evidence correction after identity approval and closes the previous grant', async () => {
    await prisma.verificationCase.update({
      where: { id: caseId },
      data: { state: 'VERIFIED', decidedAt: new Date() },
    });
    await prisma.providerProfile.update({
      where: { id: profileId },
      data: { verificationState: 'VERIFIED', verified: true },
    });
    await prisma.providerWorkAccessGrant.create({
      data: {
        id: `${prefix}previous-grant`,
        providerProfileId: profileId,
        caseId,
        status: 'ACTIVE',
        reason: 'Verified evidence fixture',
        source: 'VERIFIED_DOCUMENTS',
        grantedAt: new Date(),
        grantedByUserId: reviewer,
      },
    });
    const { reasonCode: _reason, ...base } = command(await read());
    await request(http)
      .post(`/v1/admin/providers/${profileId}/review/request-changes`)
      .send({
        ...base,
        feedback: [
          {
            taskId: 'BASICS_IDENTITY',
            field: 'identityDocument',
            reasonCode: 'DOCUMENT_ILLEGIBLE',
            providerMessage: 'Upload a legible replacement identity document.',
          },
        ],
      })
      .expect(200);
    const [profile, submission, kase, grants, notifications] = await persisted();
    expect(profile).toMatchObject({ onboardingState: 'RETURNED', verificationState: 'EXPIRED' });
    expect(submission.decision).toBe('RETURNED');
    expect(kase.state).toBe('EXPIRED');
    expect(grants).toHaveLength(1);
    expect(grants[0].status).toBe('EXPIRED');
    expect(grants[0].revokedAt).toBeNull(); // Renewal expires access; it is not a revocation sanction.
    expect(notifications).toHaveLength(1);
    // The exclusive lifecycle lock isolates this temporary SY policy while
    // the normal provider create endpoint starts a fresh pinned case. Other
    // cases remain judged against their original immutable policy snapshots.
    await prisma.verificationRequirementPolicy.update({
      where: { version: policy },
      data: { retiredAt: null },
    });
    actor = { id: owner, roles: ['provider'] };
    const next = await request(http)
      .post('/v1/me/provider/verification/case')
      .send({ idempotencyKey: `${prefix}replacement` })
      .expect(200);
    expect(next.body.created).toBe(true);
    expect(next.body.case.id).not.toBe(caseId);
    expect(next.body.case).toMatchObject({
      state: 'DRAFT',
      policyVersion: policy,
      availableActions: ['submit'],
    });
    expect(
      await prisma.providerWorkAccessGrant.count({
        where: { providerProfileId: profileId, status: 'ACTIVE', revokedAt: null },
      }),
    ).toBe(0);
  });

  it.each(['PENDING', 'QUARANTINED', 'SCAN_FAILED'] as const)(
    'refuses approval while evidence is %s',
    async (scanState) => {
      await prisma.mediaAsset.update({ where: { id: assetId }, data: { scanState } });
      const review = await read();
      expect(review.availableActions).not.toContain('approve');
      expect(review.permissions.canViewEvidence).toBe(true);
      expect(review.verification?.documents[0]?.viewable).toBe(false);
      await approve(command(review)).expect(409);
      expect(
        await prisma.providerWorkAccessGrant.count({ where: { providerProfileId: profileId } }),
      ).toBe(0);
    },
  );

  it.each(['expired retention', 'erasing evidence'] as const)(
    'does not advertise final approval for clean but %s',
    async (condition) => {
      await prisma.mediaAsset.update({
        where: { id: assetId },
        data:
          condition === 'expired retention'
            ? { retainUntil: new Date(Date.now() - 1) }
            : { erasureStartedAt: new Date() },
      });
      const review = await read();
      expect(review.availableActions).not.toContain('approve');
      expect(review.blockers).toContainEqual({
        code: 'EVIDENCE_NOT_READY',
        taskId: 'BASICS_IDENTITY',
      });
      expect(review.verification?.documents[0]).toMatchObject({
        scanState: 'CLEAN',
        viewable: false,
      });
      expect(review.verification?.availableActions).not.toContain('approve');
      const response = await approve(command(review)).expect(409);
      expect(response.body.error.details.reason).toBe('REVIEW_BLOCKED');
      expect(
        await prisma.providerWorkAccessGrant.count({ where: { providerProfileId: profileId } }),
      ).toBe(0);
      expect(
        (
          await prisma.providerOnboardingSubmission.findUniqueOrThrow({
            where: { id: submissionId },
          })
        ).decidedAt,
      ).toBeNull();
    },
  );

  it('refuses both case approval and final activation when the clean identity object is physically missing', async () => {
    await evidenceStorage.deleteObject(evidenceKey);
    expect(await evidenceStorage.head(evidenceKey)).toBeNull();
    const review = await read();
    expect(review.verification?.documents[0].scanState).toBe('CLEAN');
    const final = await approve(command(review)).expect(409);
    expect(final.body.error.details.reason).toBe('EVIDENCE_OBJECT_UNAVAILABLE');
    const identity = await request(http)
      .post(`/v1/admin/verification/cases/${caseId}/approve`)
      .send({ reasonCode: 'DOCUMENTS_COMPLETE_AND_LEGIBLE', expectedState: 'SUBMITTED' })
      .expect(409);
    expect(identity.body.error.details.reason).toBe('EVIDENCE_OBJECT_UNAVAILABLE');
    expect(JSON.stringify([final.body, identity.body])).not.toContain(evidenceKey);
    const [profile, submission, kase, grants, notifications] = await persisted();
    expect(profile.status).toBe('PENDING_REVIEW');
    expect(submission.decidedAt).toBeNull();
    expect(kase.state).toBe('SUBMITTED');
    expect(grants).toHaveLength(0);
    expect(notifications).toHaveLength(0);
    const { reasonCode: _reason, ...base } = command(review);
    await request(http)
      .post(`/v1/admin/providers/${profileId}/review/request-changes`)
      .send({
        ...base,
        feedback: [
          {
            taskId: 'BASICS_IDENTITY',
            field: 'identityDocument',
            reasonCode: 'DOCUMENT_MISSING',
            providerMessage: 'Upload a fresh identity document so it can be reviewed.',
          },
        ],
      })
      .expect(200);
    expect((await prisma.verificationCase.findUniqueOrThrow({ where: { id: caseId } })).state).toBe(
      'ACTION_REQUIRED',
    );
  });

  it('refuses a truncated identity object before publishing an approval or grant', async () => {
    await writeFile(join(storageRoot, evidenceKey), evidenceBytes.subarray(0, 1));
    const response = await approve(command(await read())).expect(409);
    expect(response.body.error.details.reason).toBe('EVIDENCE_OBJECT_UNAVAILABLE');
    expect(
      await prisma.providerWorkAccessGrant.count({ where: { providerProfileId: profileId } }),
    ).toBe(0);
  });

  it('refuses a country change, even when the earlier evidence remains clean', async () => {
    await prisma.providerProfile.update({
      where: { id: profileId },
      data: { serviceAreaCountryCode: 'SE' },
    });
    const review = await read();
    expect(review.availableActions).not.toContain('approve');
    await approve(command(review)).expect(409);
  });

  it('rejects evidence replacement even when the case state is unchanged', async () => {
    const viewed = await read();
    await prisma.mediaAsset.update({ where: { id: assetId }, data: { sha256: 'b'.repeat(64) } });
    expect((await prisma.verificationCase.findUniqueOrThrow({ where: { id: caseId } })).state).toBe(
      'SUBMITTED',
    );
    await approve(command(viewed)).expect(409);
    const refreshed = await read();
    expect(refreshed.revision).not.toBe(viewed.revision);
    expect(
      await prisma.providerWorkAccessGrant.count({ where: { providerProfileId: profileId } }),
    ).toBe(0);
  });

  it('validates correction tasks and non-empty messages before writing a decision', async () => {
    const { reasonCode: _reason, ...base } = command(await read());
    for (const feedback of [
      [],
      [{ taskId: 'WORK_AREA', reasonCode: 'DETAIL_REQUIRED', providerMessage: '   ' }],
      [
        {
          taskId: 'UNKNOWN_TASK',
          reasonCode: 'DETAIL_REQUIRED',
          providerMessage: 'Change this detail.',
        },
      ],
    ]) {
      await request(http)
        .post(`/v1/admin/providers/${profileId}/review/request-changes`)
        .send({ ...base, feedback })
        .expect(400);
    }
    expect(
      (await prisma.providerOnboardingSubmission.findUniqueOrThrow({ where: { id: submissionId } }))
        .decidedAt,
    ).toBeNull();
    expect(await prisma.notification.count({ where: { userId: owner } })).toBe(0);
  });

  it('sees permission removal immediately despite a stale admin role claim', async () => {
    const review = await read();
    const permission = await prisma.permission.findUniqueOrThrow({
      where: { key: 'verification:decide' },
    });
    await prisma.rolePermission.delete({
      where: { roleId_permissionId: { roleId, permissionId: permission.id } },
    });
    const readOnly = await read();
    expect(readOnly.availableActions).toEqual([]);
    await approve(command(review)).expect(403);
    await prisma.userRole.deleteMany({ where: { userId: reviewer } });
    await getReview().expect(403);
  });

  it('refuses anonymous, non-admin, self-review and restricted accounts', async () => {
    const input = command(await read());
    actor = null;
    await getReview().expect(401);
    actor = { id: reviewer, roles: ['provider'] };
    await getReview().expect(403);
    await prisma.userRole.create({ data: { userId: owner, roleId } });
    actor = { id: owner, roles: ['admin'] };
    expect((await read()).blockers).toContainEqual({ code: 'SELF_REVIEW' });
    await approve(input).expect(409);
    asAdmin();
    await prisma.user.update({
      where: { id: owner },
      data: { status: 'SUSPENDED', isActive: false },
    });
    await approve(command(await read())).expect(409);
    expect(
      await prisma.providerWorkAccessGrant.count({ where: { providerProfileId: profileId } }),
    ).toBe(0);
  });

  it('rolls back every state and durable side effect when the last outbox write fails', async () => {
    const input = command(await read());
    const original = outbox.enqueue.bind(outbox);
    jest.spyOn(outbox, 'enqueue').mockImplementation(async (event, tx) => {
      if (event.eventType === 'provider.review.decided')
        throw new Error('Synthetic late transaction failure');
      return original(event, tx);
    });
    await approve(input).expect(500);
    const [profile, submission, kase, grants, notifications, events] = await persisted();
    expect(profile).toMatchObject({ status: 'PENDING_REVIEW', onboardingState: 'SUBMITTED' });
    expect(submission.decidedAt).toBeNull();
    expect(kase.state).toBe('SUBMITTED');
    expect(grants).toHaveLength(0);
    expect(notifications).toHaveLength(0);
    expect(events).toHaveLength(0);
    expect(await prisma.verificationDecision.count({ where: { caseId } })).toBe(0);
    expect(await prisma.auditEvent.count({ where: { userId: reviewer } })).toBe(0);
  });

  it('allows one winner when two reviewers decide the same submitted revision concurrently', async () => {
    const review = await read();
    const responses = await Promise.all([
      approve(command(review, `${prefix}race-a`)),
      approve(command(review, `${prefix}race-b`)),
    ]);
    expect(responses.map((response) => response.status).sort()).toEqual([200, 409]);
    expect(
      await prisma.providerWorkAccessGrant.count({ where: { providerProfileId: profileId } }),
    ).toBe(1);
    expect(await prisma.notification.count({ where: { userId: owner } })).toBe(1);
    expect(
      await prisma.auditEvent.count({
        where: { userId: reviewer, type: 'ADMIN_PROVIDER_APPROVED' },
      }),
    ).toBe(1);
  });

  it('does not fabricate a complete historic application or allow cross-provider submission IDs', async () => {
    const review = await read();
    await approve({ ...command(review), submissionId: `${prefix}unknown-submission` }).expect(404);
    await prisma.providerOnboardingSubmission.update({
      where: { id: submissionId },
      data: {
        reviewSnapshot: (
          require('@homeservicemarketplace/database') as typeof import('@homeservicemarketplace/database')
        ).Prisma.DbNull,
      },
    });
    const historic = await read();
    expect(historic.submission?.snapshot).toBeNull();
    expect(historic.blockers).toContainEqual({ code: 'SNAPSHOT_UNAVAILABLE' });
    await approve(command(historic)).expect(409);
  });
});
