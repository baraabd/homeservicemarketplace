/* eslint-disable @typescript-eslint/no-require-imports --
 * The Prisma client is required LAZILY inside beforeAll: with RUN_DB_INTEGRATION
 * unset this spec is skipped, and a top-level import would still load the
 * generated client and open its pool on every hermetic run. The sibling
 * integration specs use the same pattern.
 */

export {};

import { Test } from '@nestjs/testing';
import { APP_FILTER } from '@nestjs/core';
import { CanActivate, ExecutionContext, INestApplication, VersioningType } from '@nestjs/common';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { envSchema } from '../../src/config/env.schema';
import { makeTestSecret } from '../support/test-secrets';
import { ensureLocalRootMarker } from '../../src/infrastructure/storage/storage-root';
import { localRestrictedContent } from '../../src/infrastructure/storage/local-restricted-object';
import request from 'supertest';

import { acquireAdvisoryLocks, fixturePrefix, type HeldLock } from '../support/db-isolation';

// Sprint 9B.3 — the restricted evidence upload lifecycle, end to end.
//
// Real Postgres, real routing, real guards' shape, and the REAL local
// restricted storage adapter writing to a temp root. The only stub is identity:
// who is calling. Everything the tests are actually about — ownership, IDOR,
// signature checking, size counting, idempotency, supersession, the
// unreadability of PENDING — is exercised against the real implementations,
// because every one of those has already been got wrong somewhere in this
// codebase by a test that mocked the thing under test.
//
// Gated by RUN_DB_INTEGRATION=1.

const shouldRun = process.env.RUN_DB_INTEGRATION === '1';
const d = shouldRun ? describe : describe.skip;

jest.setTimeout(180_000);

/** Who is calling. `null` means unauthenticated. */
let currentUser: { id: string } | null = null;

class StubJwtGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    if (!currentUser) return false;
    ctx.switchToHttp().getRequest().user = currentUser;
    return true;
  }
}

/** CSRF is asserted by its own suite; here it would only obscure the subject. */
class PassGuard implements CanActivate {
  canActivate(): boolean {
    return true;
  }
}

const PDF = Buffer.from('%PDF-1.4\n%âãÏÓ\ntest evidence body\n');
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('png-body'),
]);
/** A Windows executable that a caller renames to .png and declares as one. */
const EXE = Buffer.concat([Buffer.from('MZ'), Buffer.from('\0'.repeat(64))]);
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>');

d('Restricted evidence upload (real Postgres, real storage)', () => {
  /* eslint-disable @typescript-eslint/no-explicit-any */
  let prisma: any;
  let app: INestApplication;
  let http: any;
  /* eslint-enable @typescript-eslint/no-explicit-any */

  const P = fixturePrefix('evidence-upload');
  const CASE_A = `${P}case-a`;
  const CASE_B = `${P}case-b`;
  const USER_A = `${P}user-a`;
  const USER_B = `${P}user-b`;
  const PP_A = `${P}pp-a`;
  const PP_B = `${P}pp-b`;
  const CATEGORY = `${P}cat-elec`;
  const POLICY = `2099.02-${P.replace(/-$/, '')}-v1`;

  let storageRoot: string;
  let workspaceConfig: Record<string, unknown> | undefined;
  let lifecycleLock: HeldLock;

  const REQUIREMENTS = {
    policyVersion: POLICY,
    verificationRequired: true,
    requirements: [
      { kind: 'INDIVIDUAL_IDENTITY', serviceCategoryId: null, fromVersion: POLICY },
      { kind: 'CATEGORY_LICENSE', serviceCategoryId: CATEGORY, fromVersion: POLICY },
    ],
  };

  async function seedCase(
    caseId: string,
    userId: string,
    profileId: string,
    state = 'DRAFT',
  ): Promise<void> {
    await prisma.user.create({
      data: { id: userId, email: `${userId}@evidence.test`, firstName: 'E', lastName: 'U' },
    });
    await prisma.providerProfile.create({
      data: {
        id: profileId,
        userId,
        displayName: `Ev ${profileId}`,
        initials: 'EV',
        status: 'DRAFT',
      },
    });
    await prisma.verificationCase.create({
      data: {
        id: caseId,
        providerProfileId: profileId,
        state,
        policyVersion: POLICY,
        requirementsSnapshot: REQUIREMENTS,
      },
    });
  }

  async function cleanup(): Promise<void> {
    await prisma.verificationDocument.deleteMany({ where: { caseId: { startsWith: P } } });
    await prisma.mediaAsset.deleteMany({
      where: { id: { startsWith: '' }, ownerUserId: { startsWith: P } },
    });
    await prisma.verificationCase.deleteMany({ where: { id: { startsWith: P } } });
    await prisma.providerProfile.deleteMany({ where: { id: { startsWith: P } } });
    await prisma.user.deleteMany({ where: { id: { startsWith: P } } });
    await prisma.serviceCategory.deleteMany({ where: { id: CATEGORY } });
    await prisma.verificationRequirementPolicy.deleteMany({ where: { version: POLICY } });
  }

  /** Prepare, returning the raw response so a test can assert on failures too. */
  const prepare = (body: Record<string, unknown>) =>
    request(http).post('/v1/me/provider/verification/evidence/prepare').send(body);

  const putContent = (assetId: string, bytes: Buffer, contentType: string) =>
    request(http)
      .put(`/v1/me/provider/verification/evidence/${assetId}/content`)
      .set('Content-Type', contentType)
      .send(bytes);

  const finalize = (assetId: string) =>
    request(http).post(`/v1/me/provider/verification/evidence/${assetId}/finalize`).send({});

  async function preparePdf(): Promise<string> {
    const res = await prepare({
      kind: 'INDIVIDUAL_IDENTITY',
      declaredMimeType: 'application/pdf',
      sizeBytes: PDF.length,
      filename: 'passport.pdf',
    });
    expect(res.status).toBe(200);
    return res.body.assetId as string;
  }

  beforeAll(async () => {
    // A global scan sweep must not decide a newly finalized test document.
    lifecycleLock = await acquireAdvisoryLocks([
      { resource: 'providerLifecycle', mode: 'shared' },
      { resource: 'mediaAssets', mode: 'shared' },
    ]);

    const db =
      require('@homeservicemarketplace/database') as typeof import('@homeservicemarketplace/database');
    prisma = db.prisma;

    storageRoot = mkdtempSync(join(tmpdir(), 'hsm-evidence-it-'));

    const { PrismaService } = require('../../src/infrastructure/prisma/prisma.service');
    const { AppConfigService } = require('../../src/config/app-config.service');
    const {
      EvidenceUploadController,
    } = require('../../src/modules/provider/verification/media/evidence-upload.controller');
    const {
      EvidenceUploadService,
    } = require('../../src/modules/provider/verification/media/evidence-upload.service');
    const {
      VerificationSettingsService,
    } = require('../../src/modules/provider/verification/verification-settings.service');
    const {
      PlatformSettingRepository,
    } = require('../../src/infrastructure/persistence/settings/platform-setting.repository');
    const {
      LocalDiskRestrictedStorageAdapter,
    } = require('../../src/infrastructure/storage/local-disk-restricted-storage.adapter');
    const {
      RESTRICTED_OBJECT_STORAGE,
    } = require('../../src/infrastructure/storage/restricted-object-storage.port');
    const { TransactionRunner } = require('../../src/infrastructure/prisma/transaction.runner');
    const { AuditService } = require('../../src/modules/iam/audit/audit.service');
    const {
      AuditEventRepository,
    } = require('../../src/infrastructure/persistence/iam/audit-event.repository');
    const { AllExceptionsFilter } = require('../../src/infrastructure/http/all-exceptions.filter');
    const { JwtAuthGuard } = require('../../src/modules/iam/authentication/guards/jwt-auth.guard');
    const { CsrfGuard } = require('../../src/modules/iam/authentication/guards/csrf.guard');
    const {
      ProviderCapabilityService,
    } = require('../../src/modules/provider/capability/provider-capability.service');

    const prismaSvc = { client: prisma, isReady: () => true, ping: async () => true };
    // Real config values, except the storage root, which points at a temp dir
    // so the suite writes real files without touching a developer's tree.
    const config = {
      get: (k: string) => {
        if (workspaceConfig) return workspaceConfig[k];
        return k === 'RESTRICTED_STORAGE_DIR' ? storageRoot : undefined;
      },
    };

    const moduleRef = await Test.createTestingModule({
      controllers: [EvidenceUploadController],
      providers: [
        EvidenceUploadService,
        VerificationSettingsService,
        PlatformSettingRepository,
        TransactionRunner,
        AuditService,
        AuditEventRepository,
        { provide: PrismaService, useValue: prismaSvc },
        // Sprint 9B.8 — ProviderCapabilityGuard now gates evidence upload, and
        // needs this service. A SET rather than a blanket allow: this suite
        // exercises the real upload flow, and a guard stubbed to pass would
        // stop it proving the route is gated at all.
        {
          provide: ProviderCapabilityService,
          useValue: {
            can: async (_u: string, c: string) => c === 'MANAGE_VERIFICATION',
          },
        },
        { provide: AppConfigService, useValue: config },
        // The REAL filter, so the tests assert the status codes a client actually
        // receives rather than the exceptions the service happens to throw.
        { provide: AllExceptionsFilter, useValue: new AllExceptionsFilter(config) },
        { provide: APP_FILTER, useExisting: AllExceptionsFilter },
        {
          provide: RESTRICTED_OBJECT_STORAGE,
          useValue: new LocalDiskRestrictedStorageAdapter(config),
        },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useClass(StubJwtGuard)
      .overrideGuard(CsrfGuard)
      .useClass(PassGuard)
      .compile();

    app = moduleRef.createNestApplication();
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    await app.init();
    http = app.getHttpServer();

    await cleanup();
    await prisma.verificationRequirementPolicy.create({
      data: {
        version: POLICY,
        // XA, not ZZ: verification-constraints.integration.spec.ts owns the ZZ
        // scope, and verification_policy_one_live_per_scope_uniq is GLOBAL —
        // two suites publishing a live policy for the same country collide by
        // design. Country is how policies are namespaced, so a distinct test
        // country is the correct fixture isolation rather than a lock.
        country: 'XA',
        requirements: { documents: ['INDIVIDUAL_IDENTITY'], verificationRequired: true },
        publishedAt: new Date('2099-01-01T00:00:00Z'),
      },
    });
    await prisma.serviceCategory.create({
      data: { id: CATEGORY, slug: CATEGORY, labelEn: 'Elec', labelAr: 'Elec', icon: 'bolt' },
    });
  });

  beforeEach(async () => {
    await prisma.verificationDocument.deleteMany({ where: { caseId: { startsWith: P } } });
    await prisma.mediaAsset.deleteMany({ where: { ownerUserId: { startsWith: P } } });
    await prisma.verificationCase.deleteMany({ where: { id: { startsWith: P } } });
    await prisma.providerProfile.deleteMany({ where: { id: { startsWith: P } } });
    await prisma.user.deleteMany({ where: { id: { startsWith: P } } });

    await seedCase(CASE_A, USER_A, PP_A);
    await seedCase(CASE_B, USER_B, PP_B);
    currentUser = { id: USER_A };
  });

  afterAll(async () => {
    await cleanup();
    await app?.close();
    rmSync(storageRoot, { recursive: true, force: true });
    await prisma.$disconnect();
    await lifecycleLock.release();
  });

  // ── authentication and ownership ────────────────────────────────────────

  describe('authentication and ownership', () => {
    it('refuses an unauthenticated prepare', async () => {
      currentUser = null;
      await prepare({
        kind: 'INDIVIDUAL_IDENTITY',
        declaredMimeType: 'application/pdf',
        sizeBytes: 10,
      }).expect(403);
    });

    it('lets the owning provider prepare', async () => {
      const res = await prepare({
        kind: 'INDIVIDUAL_IDENTITY',
        declaredMimeType: 'application/pdf',
        sizeBytes: PDF.length,
      });
      expect(res.status).toBe(200);
      expect(res.body.assetId).toEqual(expect.any(String));
      // Never a location, a key, or a token.
      expect(JSON.stringify(res.body)).not.toContain('verification/');
    });

    it('refuses a user with no verification case, indistinguishably', async () => {
      await prisma.verificationCase.deleteMany({ where: { id: CASE_A } });
      const res = await prepare({
        kind: 'INDIVIDUAL_IDENTITY',
        declaredMimeType: 'application/pdf',
        sizeBytes: 10,
      });
      expect(res.status).toBe(404);
      expect(JSON.stringify(res.body)).not.toContain(CASE_A);
    });

    it('gives another provider the same 404 for an asset that is not theirs', async () => {
      const assetId = await preparePdf();

      currentUser = { id: USER_B };
      const res = await putContent(assetId, PDF, 'application/pdf');
      expect(res.status).toBe(404);

      const fin = await finalize(assetId);
      expect(fin.status).toBe(404);
    });

    it('answers an unknown asset id with the same 404 as a foreign one', async () => {
      const foreign = await preparePdf();
      currentUser = { id: USER_B };

      const unknown = await finalize(`${P}no-such-asset`);
      const notMine = await finalize(foreign);

      expect(unknown.status).toBe(404);
      expect(notMine.status).toBe(404);
      // Byte-identical bodies: the pair is the enumeration oracle to close.
      expect(unknown.body).toEqual(notMine.body);
    });
  });

  // ── requirement and category rules ──────────────────────────────────────

  describe('requirement rules', () => {
    it('refuses a kind the case does not require', async () => {
      const res = await prepare({
        kind: 'BUSINESS_REGISTRATION',
        declaredMimeType: 'application/pdf',
        sizeBytes: 10,
      });
      expect(res.status).toBe(400);
      expect(res.body.error.details.reason).toBe('NOT_REQUIRED');
    });

    it('requires a category for CATEGORY_LICENSE', async () => {
      const res = await prepare({
        kind: 'CATEGORY_LICENSE',
        declaredMimeType: 'application/pdf',
        sizeBytes: 10,
      });
      expect(res.status).toBe(400);
    });

    it('accepts CATEGORY_LICENSE with the required category', async () => {
      const res = await prepare({
        kind: 'CATEGORY_LICENSE',
        serviceCategoryId: CATEGORY,
        declaredMimeType: 'application/pdf',
        sizeBytes: PDF.length,
      });
      expect(res.status).toBe(200);
    });

    it('refuses a category the requirements do not name', async () => {
      const res = await prepare({
        kind: 'CATEGORY_LICENSE',
        serviceCategoryId: `${P}other-cat`,
        declaredMimeType: 'application/pdf',
        sizeBytes: 10,
      });
      expect(res.status).toBe(400);
    });

    it('refuses a category on a kind that does not use one', async () => {
      const res = await prepare({
        kind: 'INDIVIDUAL_IDENTITY',
        serviceCategoryId: CATEGORY,
        declaredMimeType: 'application/pdf',
        sizeBytes: 10,
      });
      expect(res.status).toBe(400);
    });

    it('refuses evidence on a case under review', async () => {
      await prisma.verificationCase.update({
        where: { id: CASE_A },
        data: { state: 'IN_REVIEW' },
      });
      const res = await prepare({
        kind: 'INDIVIDUAL_IDENTITY',
        declaredMimeType: 'application/pdf',
        sizeBytes: 10,
      });
      expect(res.status).toBe(404);
    });
  });

  // ── prepare idempotency and limits ──────────────────────────────────────

  describe('prepare idempotency', () => {
    it('returns the same preparation for a retried request', async () => {
      const first = await preparePdf();
      const res = await prepare({
        kind: 'INDIVIDUAL_IDENTITY',
        declaredMimeType: 'application/pdf',
        sizeBytes: PDF.length,
      });
      expect(res.status).toBe(200);
      expect(res.body.assetId).toBe(first);
      expect(res.body.created).toBe(false);
    });

    it('renews an expired preparation without resurrecting its old capability', async () => {
      const first = await preparePdf();
      await prisma.mediaAsset.update({
        where: { id: first },
        data: { uploadExpiresAt: new Date(Date.now() - 10_000) },
      });
      const replacement = await preparePdf();
      expect(replacement).not.toBe(first);
      await putContent(first, PDF, 'application/pdf').expect(404);
      await putContent(replacement, PDF, 'application/pdf').expect(200);
      await finalize(replacement).expect(200);
    });

    it('recovers from storage failure and a different retry without replacing the original key', async () => {
      const first = await preparePdf();
      const old = await prisma.mediaAsset.findUnique({ where: { id: first } });
      // Simulate a filesystem outage for this case only.
      const blocked = dirname(join(storageRoot, old.storageKey));
      await mkdir(dirname(blocked), { recursive: true });
      await rm(blocked, { recursive: true, force: true });
      await writeFile(blocked, 'storage unavailable');
      try {
        const outage = await putContent(first, PDF, 'application/pdf').expect(503);
        expect(outage.body.error.details.reason).toMatch(/^MEDIA_STORAGE_/);
        expect(outage.text).not.toContain(storageRoot);
      } finally {
        await rm(blocked);
      }
      expect(await preparePdf()).toBe(first);
      const changed = Buffer.concat([PDF.subarray(0, -1), Buffer.from('x')]);
      const conflict = await putContent(first, changed, 'application/pdf').expect(409);
      expect(conflict.body.error.details.reason).toBe('CONTENT_ALREADY_STORED');
      const retry = {
        kind: 'INDIVIDUAL_IDENTITY',
        declaredMimeType: 'application/pdf',
        sizeBytes: changed.length,
        replacePreparedAssetId: first,
      };
      currentUser = { id: USER_B };
      await prepare(retry).expect(404);
      currentUser = { id: USER_A };
      const prepared = await prepare(retry).expect(200);
      expect(prepared.body.assetId).not.toBe(first);
      await prepare(retry).expect(404);
      await finalize(first).expect(404);
      await putContent(prepared.body.assetId, changed, 'application/pdf').expect(200);
      await finalize(prepared.body.assetId).expect(200);
      await prepare({ ...retry, replacePreparedAssetId: prepared.body.assetId }).expect(404);
      expect(await prisma.mediaAsset.findUnique({ where: { id: first } })).toMatchObject({
        verificationCaseId: null,
        storageKey: old.storageKey,
        deletedAt: null,
        uploadCompletedAt: null,
        uploadExpiresAt: expect.any(Date),
      });
      expect(await prisma.verificationDocument.count({ where: { caseId: CASE_A } })).toBe(1);
    });

    it('restarts an unclaimed slot when switching from an invalid PDF to a camera image', async () => {
      const first = await preparePdf();
      await putContent(first, EXE, 'application/pdf').expect(400);
      const next = await prepare({
        kind: 'INDIVIDUAL_IDENTITY',
        declaredMimeType: 'image/png',
        filename: 'identity.png',
        sizeBytes: PNG.length,
      }).expect(200);
      const id = next.body.assetId;
      expect(id).not.toBe(first);
      await putContent(first, PDF, 'application/pdf').expect(404);
      await putContent(id, PNG, 'image/png').expect(200);
      await finalize(id).expect(200);
      expect(await prisma.mediaAsset.findUnique({ where: { id } })).toMatchObject({
        originalFilename: 'identity.png',
        storageKey: expect.stringMatching(/\.png$/),
        declaredMimeType: 'image/png',
        detectedMimeType: 'image/png',
      });
    });

    it.each([
      { mode: 'launcher', native: true },
      { mode: 'direct', native: undefined },
      { mode: 'direct-retry', native: false },
    ])('stores an identity once across two private stores ($mode)', async ({ mode, native }) => {
      const repo = join(storageRoot, mode);
      const api = join(repo, 'apps', 'api');
      const primary = join(repo, '.restricted-uploads');
      const legacy = join(api, '.restricted-uploads');
      await mkdir(api, { recursive: true });
      await writeFile(
        join(repo, 'package.json'),
        JSON.stringify({ name: 'homeservicemarketplace' }),
      );
      await writeFile(join(repo, 'pnpm-workspace.yaml'), 'packages: []');
      await ensureLocalRootMarker(primary, 'restricted');
      await ensureLocalRootMarker(legacy, 'restricted');
      const previous = join(legacy, 'verification', 'previous', 'old.png');
      await mkdir(dirname(previous), { recursive: true });
      await writeFile(previous, PNG);
      const local = {
        NODE_ENV: 'development',
        APP_ENV: 'dev',
        STORAGE_DRIVER: 'local',
        DATABASE_URL: 'postgresql://127.0.0.1:5432/local',
        JWT_ACCESS_SECRET: makeTestSecret('identity-local-recovery'),
      };
      const { default: sharp } = await import('sharp');
      // The XMP padding makes this synthetic PNG match the reported 641,201-byte upload.
      const image = await sharp({
        create: { width: 533, height: 400, channels: 3, background: '#376589' },
      })
        .withXmp('<x:xmpmeta xmlns:x="adobe:ns:meta/">' + ' '.repeat(50) + '</x:xmpmeta>')
        .png({ compressionLevel: 0 })
        .toBuffer();
      const cwd = jest.spyOn(process, 'cwd').mockReturnValue(api);
      try {
        workspaceConfig = envSchema.parse({ ...local, NATIVE_LOCAL_MEDIA: native });
        const input = {
          kind: 'INDIVIDUAL_IDENTITY',
          declaredMimeType: 'image/png',
          filename: 'identity.png',
          sizeBytes: image.length,
        };
        const {
          body: { assetId },
        } = await prepare(input).expect(200);
        const { storageKey } = await prisma.mediaAsset.findUniqueOrThrow({
          where: { id: assetId },
        });
        if (mode === 'launcher') {
          const obstruction = join(primary, 'verification');
          await writeFile(obstruction, 'occupied');
          const outage = await putContent(assetId, image, 'image/png').expect(503);
          expect(outage.text).not.toContain(repo);
          await rm(obstruction);
        } else if (mode === 'direct-retry') {
          // Explicit single-store mode reproduces the old ambiguous-root refusal.
          for (let attempt = 0; attempt < 4; attempt++) {
            const outage = await putContent(assetId, image, 'image/png').expect(503);
            expect(outage.body.error.details.reason).toBe('MEDIA_STORAGE_MISCONFIGURED');
            expect(outage.text).not.toContain(repo);
            expect((await prepare(input).expect(200)).body.assetId).toBe(assetId);
          }
          // Reopen using the actual direct-start defaults, with both stores intact.
          workspaceConfig = envSchema.parse(local);
        }
        const retry = await prepare(input).expect(200);
        expect(retry.body.assetId).toBe(assetId);
        await putContent(assetId, image, 'image/png').expect(200);
        cwd.mockReturnValue(repo);
        await putContent(assetId, image, 'image/png').expect(200);
        const saved = await finalize(assetId).expect(200);
        expect(saved.body.scanState).toBe('PENDING');
        expect((await finalize(assetId).expect(200)).body.documentId).toBe(saved.body.documentId);
        expect(await prisma.verificationDocument.count({ where: { caseId: CASE_A } })).toBe(1);
        const content = await localRestrictedContent(join(primary, storageKey));
        expect((await readFile(content!)).equals(image)).toBe(true);
        expect(await readFile(previous)).toEqual(PNG);
        expect(await localRestrictedContent(join(legacy, storageKey))).toBeNull();
        expect(existsSync(join(repo, '.media-uploads'))).toBe(false);
      } finally {
        workspaceConfig = undefined;
        cwd.mockRestore();
      }
    });

    it('two concurrent prepares produce exactly one preparation', async () => {
      const [a, b] = await Promise.all([
        prepare({
          kind: 'INDIVIDUAL_IDENTITY',
          declaredMimeType: 'application/pdf',
          sizeBytes: PDF.length,
        }),
        prepare({
          kind: 'INDIVIDUAL_IDENTITY',
          declaredMimeType: 'application/pdf',
          sizeBytes: PDF.length,
        }),
      ]);
      expect(a.status).toBe(200);
      expect(b.status).toBe(200);
      expect(a.body.assetId).toBe(b.body.assetId);
      expect([a.body.created, b.body.created].sort()).toEqual([false, true]);

      const open = await prisma.mediaAsset.count({
        where: { verificationCaseId: CASE_A, uploadCompletedAt: null, deletedAt: null },
      });
      expect(open).toBe(1);
    });

    it('refuses a declared size over the ceiling before any byte moves', async () => {
      const res = await prepare({
        kind: 'INDIVIDUAL_IDENTITY',
        declaredMimeType: 'application/pdf',
        sizeBytes: 999 * 1024 * 1024,
      });
      expect(res.status).toBe(413);
    });

    it.each(['image/svg+xml', 'video/mp4', 'application/zip'])(
      'refuses the disallowed format %s',
      async (declaredMimeType) => {
        const res = await prepare({
          kind: 'INDIVIDUAL_IDENTITY',
          declaredMimeType,
          sizeBytes: 100,
        });
        expect(res.status).toBe(400);
      },
    );
  });

  // ── content ─────────────────────────────────────────────────────────────

  describe('content upload', () => {
    it('accepts a real PDF and records SERVER-derived facts', async () => {
      const assetId = await preparePdf();
      const res = await putContent(assetId, PDF, 'application/pdf');
      expect(res.status).toBe(200);
      expect(res.body.sizeBytes).toBe(PDF.length);
      expect(res.body.detectedMimeType).toBe('application/pdf');

      const asset = await prisma.mediaAsset.findUnique({ where: { id: assetId } });
      expect(asset.sizeBytes).toBe(PDF.length);
      expect(asset.detectedMimeType).toBe('application/pdf');
      expect(asset.sha256).toMatch(/^[0-9a-f]{64}$/);
      // Still not complete, and still unreadable.
      expect(asset.uploadCompletedAt).toBeNull();
      expect(asset.scanState).toBe('PENDING');
    });

    it('records the COUNTED size, not the one declared at prepare', async () => {
      // prepare() declared PDF.length; only 12 bytes are actually sent. What is
      // stored must be what ARRIVED, so a client that under- or over-states its
      // size at prepare cannot influence the recorded facts.
      //
      // Note what is deliberately NOT claimed: that the server can read past a
      // short Content-Length. It cannot — Content-Length IS the HTTP framing,
      // so a truncated declaration truncates the body at the protocol level and
      // no application code can see the missing bytes. The defence is that the
      // server COUNTS what it received rather than trusting any declared
      // number, and that finalize then refuses when the stored object does not
      // match what was recorded.
      const assetId = await preparePdf();
      const truncated = PDF.subarray(0, 12);

      const res = await putContent(assetId, truncated, 'application/pdf');
      expect(res.status).toBe(200);
      expect(res.body.sizeBytes).toBe(truncated.length);

      const asset = await prisma.mediaAsset.findUnique({ where: { id: assetId } });
      expect(asset.sizeBytes).toBe(truncated.length);
      expect(asset.sizeBytes).not.toBe(PDF.length);
    });

    it('refuses an executable renamed and declared as a PNG', async () => {
      const res0 = await prepare({
        kind: 'INDIVIDUAL_IDENTITY',
        declaredMimeType: 'image/png',
        sizeBytes: EXE.length,
        filename: 'photo.png',
      });
      const res = await putContent(res0.body.assetId, EXE, 'image/png');
      expect(res.status).toBe(400);
    });

    it('refuses a PDF declared as a PNG', async () => {
      const res0 = await prepare({
        kind: 'INDIVIDUAL_IDENTITY',
        declaredMimeType: 'image/png',
        sizeBytes: PDF.length,
      });
      const res = await putContent(res0.body.assetId, PDF, 'image/png');
      expect(res.status).toBe(400);
    });

    it('refuses SVG even when the bytes are a valid SVG', async () => {
      const assetId = await preparePdf();
      const res = await putContent(assetId, SVG, 'image/svg+xml');
      expect(res.status).toBe(400);
    });

    it('refuses bytes that exceed the cap MID-STREAM, whatever was declared', async () => {
      // Sprint 9B.13. The declared-size check above happens before a byte
      // moves and is trivially defeated: declare 1 KB, send 70. The cap that
      // actually protects the disk is the one counted while the stream runs,
      // and nothing asserted it at the HTTP boundary.
      //
      // The limit is lowered to the schema's own floor (64 KiB) rather than
      // pushing 10 MB through supertest — the behaviour under test is "counts
      // and stops", not "is slow".
      await prisma.platformSetting.upsert({
        where: { key: 'verification_evidence_max_bytes' },
        update: { value: 64 * 1024 },
        create: { key: 'verification_evidence_max_bytes', value: 64 * 1024 },
      });

      try {
        const prepared = await prepare({
          kind: 'INDIVIDUAL_IDENTITY',
          declaredMimeType: 'application/pdf',
          sizeBytes: 1024,
        });
        expect(prepared.status).toBe(200);
        const assetId = prepared.body.assetId;

        // A real PDF header so the refusal is about SIZE and not about type.
        const oversized = Buffer.concat([PDF, Buffer.alloc(70 * 1024, 0x20)]);
        const res = await putContent(assetId, oversized, 'application/pdf');

        expect(res.status).toBe(413);
        expect(res.body.error.details.reason).toBe('TOO_LARGE');

        // Nothing was kept: not the object, and not a completed asset row that
        // finalize could later attach to a case.
        const asset = await prisma.mediaAsset.findUnique({ where: { id: assetId } });
        expect(asset.uploadCompletedAt).toBeNull();
        expect(existsSync(join(storageRoot, asset.storageKey))).toBe(false);
      } finally {
        await prisma.platformSetting.deleteMany({
          where: { key: 'verification_evidence_max_bytes' },
        });
      }
    });

    it('refuses a zero-byte upload', async () => {
      const assetId = await preparePdf();
      const res = await putContent(assetId, Buffer.alloc(0), 'application/pdf');
      expect(res.status).toBe(400);
    });

    it('accepts a PNG when that is what was prepared', async () => {
      const res0 = await prepare({
        kind: 'INDIVIDUAL_IDENTITY',
        declaredMimeType: 'image/png',
        sizeBytes: PNG.length,
      });
      const res = await putContent(res0.body.assetId, PNG, 'image/png');
      expect(res.status).toBe(200);
      expect(res.body.detectedMimeType).toBe('image/png');
    });

    it('leaves NO object behind when validation rejects the bytes', async () => {
      const res0 = await prepare({
        kind: 'INDIVIDUAL_IDENTITY',
        declaredMimeType: 'image/png',
        sizeBytes: EXE.length,
      });
      await putContent(res0.body.assetId, EXE, 'image/png');

      // Finalize must then fail on a missing object, which is the observable
      // proof that no partial bytes were promoted.
      const fin = await finalize(res0.body.assetId);
      expect(fin.status).toBe(404);
    });

    it('neutralises a path-traversal filename without affecting the key', async () => {
      const res0 = await prepare({
        kind: 'INDIVIDUAL_IDENTITY',
        declaredMimeType: 'application/pdf',
        sizeBytes: PDF.length,
        filename: '../../../etc/passwd',
      });
      const asset = await prisma.mediaAsset.findUnique({ where: { id: res0.body.assetId } });
      expect(asset.originalFilename).not.toContain('..');
      expect(asset.originalFilename).not.toContain('/');
      expect(asset.storageKey.startsWith('verification/')).toBe(true);
    });

    it('neutralises a Unicode direction override in the filename', async () => {
      const res0 = await prepare({
        kind: 'INDIVIDUAL_IDENTITY',
        declaredMimeType: 'application/pdf',
        sizeBytes: PDF.length,
        filename: 'photo‮gnp.exe',
      });
      const asset = await prisma.mediaAsset.findUnique({ where: { id: res0.body.assetId } });
      expect(asset.originalFilename).not.toContain('‮');
    });

    it('collapses a double extension in the display name', async () => {
      const res0 = await prepare({
        kind: 'INDIVIDUAL_IDENTITY',
        declaredMimeType: 'application/pdf',
        sizeBytes: PDF.length,
        filename: 'passport.pdf.exe',
      });
      const asset = await prisma.mediaAsset.findUnique({ where: { id: res0.body.assetId } });
      expect(asset.originalFilename).toBe('passport_pdf.exe');
    });

    it('refuses a second content PUT after finalize', async () => {
      const assetId = await preparePdf();
      await putContent(assetId, PDF, 'application/pdf').expect(200);
      await finalize(assetId).expect(200);

      const again = await putContent(assetId, PDF, 'application/pdf');
      expect(again.status).toBe(409);
    });

    it('refuses legacy same-length different bytes on retry and direct finalize without changing the object', async () => {
      const assetId = await preparePdf();
      const prepared = await prisma.mediaAsset.findUnique({ where: { id: assetId } });
      // Simulate a pre-fix crash: a physical object exists before any SHA claim.
      // It has a valid signature and equal size, but is a different document.
      const stale = Buffer.from(PDF);
      stale[stale.length - 2] ^= 1;
      const objectPath = join(storageRoot, prepared.storageKey);
      await mkdir(dirname(objectPath), { recursive: true });
      await writeFile(objectPath, stale);
      expect(prepared.sha256).toBeNull();

      const put = await putContent(assetId, PDF, 'application/pdf');
      expect(put.status).toBe(409);
      expect(put.body.error.details.reason).toBe('OBJECT_MISMATCH');
      const fin = await finalize(assetId);
      expect(fin.status).toBe(409);
      expect(fin.body.error.details.reason).toBe('OBJECT_MISMATCH');
      expect(await prisma.verificationDocument.count({ where: { mediaAssetId: assetId } })).toBe(0);
      const pending = await prisma.mediaAsset.findUnique({ where: { id: assetId } });
      expect(pending.uploadCompletedAt).toBeNull();
      expect(pending.scanState).toBe('PENDING');
      expect(await readFile(objectPath)).toEqual(stale);
      for (const response of [put, fin]) {
        expect(JSON.stringify(response.body)).not.toContain(prepared.storageKey);
        expect(JSON.stringify(response.body)).not.toContain(pending.sha256);
      }
    });
  });

  // ── finalize ────────────────────────────────────────────────────────────

  describe('finalize', () => {
    it('creates the document and completes the asset', async () => {
      const assetId = await preparePdf();
      await putContent(assetId, PDF, 'application/pdf').expect(200);

      const res = await finalize(assetId);
      expect(res.status).toBe(200);
      expect(res.body.created).toBe(true);
      expect(res.body.scanState).toBe('PENDING');

      const doc = await prisma.verificationDocument.findUnique({
        where: { mediaAssetId: assetId },
      });
      expect(doc.caseId).toBe(CASE_A);
      expect(doc.kind).toBe('INDIVIDUAL_IDENTITY');

      const asset = await prisma.mediaAsset.findUnique({ where: { id: assetId } });
      expect(asset.uploadCompletedAt).not.toBeNull();
      // Never fabricated.
      expect(asset.scanState).toBe('PENDING');
    });

    it('is idempotent: a replay returns the same document', async () => {
      const assetId = await preparePdf();
      await putContent(assetId, PDF, 'application/pdf').expect(200);

      const first = await finalize(assetId);
      const second = await finalize(assetId);

      expect(second.status).toBe(200);
      expect(second.body.documentId).toBe(first.body.documentId);
      expect(second.body.created).toBe(false);

      expect(await prisma.verificationDocument.count({ where: { caseId: CASE_A } })).toBe(1);
    });

    it('two concurrent finalizes create exactly one document', async () => {
      const assetId = await preparePdf();
      await putContent(assetId, PDF, 'application/pdf').expect(200);

      const [a, b] = await Promise.all([finalize(assetId), finalize(assetId)]);
      expect([a.status, b.status]).toEqual([200, 200]);
      expect(a.body.documentId).toBe(b.body.documentId);
      expect(await prisma.verificationDocument.count({ where: { caseId: CASE_A } })).toBe(1);
    });

    it('refuses when the object was never uploaded', async () => {
      const assetId = await preparePdf();
      const res = await finalize(assetId);
      expect(res.status).toBe(404);
      expect(await prisma.verificationDocument.count({ where: { caseId: CASE_A } })).toBe(0);
    });

    it('refuses when the stored object no longer matches the recorded size', async () => {
      const assetId = await preparePdf();
      await putContent(assetId, PDF, 'application/pdf').expect(200);
      // Simulate a truncated or replaced object.
      await prisma.mediaAsset.update({
        where: { id: assetId },
        data: { sizeBytes: PDF.length + 100 },
      });

      const res = await finalize(assetId);
      expect(res.status).toBe(409);
      expect(await prisma.verificationDocument.count({ where: { caseId: CASE_A } })).toBe(0);
    });

    it('supersedes an earlier document in the same slot without deleting it', async () => {
      const first = await preparePdf();
      await putContent(first, PDF, 'application/pdf').expect(200);
      await finalize(first).expect(200);

      const second = await preparePdf();
      await putContent(second, PDF, 'application/pdf').expect(200);
      await finalize(second).expect(200);

      const docs = await prisma.verificationDocument.findMany({
        where: { caseId: CASE_A },
        orderBy: { createdAt: 'asc' },
      });
      expect(docs).toHaveLength(2);
      expect(docs[0].supersededAt).not.toBeNull();
      expect(docs[1].supersededAt).toBeNull();
    });
  });

  // ── audit and privacy ───────────────────────────────────────────────────

  describe('audit and privacy', () => {
    it('records prepare and attach as their own events', async () => {
      const assetId = await preparePdf();
      await putContent(assetId, PDF, 'application/pdf').expect(200);
      await finalize(assetId).expect(200);

      const types = (
        await prisma.auditEvent.findMany({
          where: { userId: USER_A },
          select: { type: true },
        })
      ).map((r: { type: string }) => r.type);

      expect(types).toContain('VERIFICATION_EVIDENCE_PREPARED');
      expect(types).toContain('VERIFICATION_EVIDENCE_ATTACHED');
    });

    it('writes no storage key, filename or hash into audit metadata', async () => {
      const assetId = await preparePdf();
      await putContent(assetId, PDF, 'application/pdf').expect(200);
      await finalize(assetId).expect(200);

      const asset = await prisma.mediaAsset.findUnique({ where: { id: assetId } });
      const rows = await prisma.auditEvent.findMany({ where: { userId: USER_A } });
      const text = JSON.stringify(rows);

      expect(text).not.toContain(asset.storageKey);
      expect(text).not.toContain('passport.pdf');
      expect(text).not.toContain(asset.sha256);
    });

    it('never returns the storage key from any endpoint', async () => {
      const p = await prepare({
        kind: 'INDIVIDUAL_IDENTITY',
        declaredMimeType: 'application/pdf',
        sizeBytes: PDF.length,
      });
      const c = await putContent(p.body.assetId, PDF, 'application/pdf');
      const f = await finalize(p.body.assetId);

      const asset = await prisma.mediaAsset.findUnique({ where: { id: p.body.assetId } });
      for (const res of [p, c, f]) {
        expect(JSON.stringify(res.body)).not.toContain(asset.storageKey);
        expect(JSON.stringify(res.body)).not.toContain('.restricted-uploads');
      }
    });
  });

  // ── the restricted namespace ────────────────────────────────────────────

  describe('storage boundary', () => {
    it('writes only under the restricted namespace', async () => {
      const assetId = await preparePdf();
      await putContent(assetId, PDF, 'application/pdf').expect(200);

      const asset = await prisma.mediaAsset.findUnique({ where: { id: assetId } });
      expect(asset.storageKey).toMatch(/^verification\//);
      expect(asset.visibility).toBe('RESTRICTED');
    });

    it('is refused by the public media restricted-key check', async () => {
      const {
        isRestrictedKey,
      } = require('../../src/modules/provider/verification/media/evidence-keys');
      const assetId = await preparePdf();
      const asset = await prisma.mediaAsset.findUnique({ where: { id: assetId } });
      expect(isRestrictedKey(asset.storageKey)).toBe(true);
    });
  });
});
