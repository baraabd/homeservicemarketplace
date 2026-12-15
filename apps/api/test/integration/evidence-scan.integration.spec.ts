/* eslint-disable @typescript-eslint/no-require-imports --
 * Lazy Prisma require: with RUN_DB_INTEGRATION unset this spec is skipped, and
 * a top-level import would still open the client's pool on every hermetic run.
 */

export {};

import { createHash } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { APP_FILTER } from '@nestjs/core';
import {
  CanActivate,
  ExecutionContext,
  INestApplication,
  Logger,
  VersioningType,
} from '@nestjs/common';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import request from 'supertest';

import { acquireAdvisoryLocks, fixturePrefix, type HeldLock } from '../support/db-isolation';

// Sprint 9B.4 — the scan lifecycle against a real database and real bytes.
//
// The unit suite proves the control flow with doubles. This proves the part
// that only a database can: that the conditional claim actually excludes a
// second worker, that the audit and outbox rows really land in the same
// transaction as the state change, and — the assertion the whole sprint exists
// for — that a QUARANTINED document is refused by the REAL read route.
//
// A quarantine that is enforced only by a unit test is not a quarantine.
//
// Gated by RUN_DB_INTEGRATION=1.

const shouldRun = process.env.RUN_DB_INTEGRATION === '1';
const d = shouldRun ? describe : describe.skip;

jest.setTimeout(180_000);

let currentUser: { id: string } | null = null;
let reviewerPermission = false;

class StubJwtGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    if (!currentUser) return false;
    ctx.switchToHttp().getRequest().user = currentUser;
    return true;
  }
}

const PDF_HEAD = Buffer.from('%PDF-1.4\n');
const PDF_TAIL = Buffer.from('\ntrailer\n%%EOF\n');
const CLEAN_PDF = Buffer.concat([PDF_HEAD, Buffer.from('ordinary evidence'), PDF_TAIL]);
const TRUNCATED_PDF = Buffer.concat([PDF_HEAD, Buffer.from('cut off here')]);

d('Evidence scanning (real Postgres, real bytes)', () => {
  /* eslint-disable @typescript-eslint/no-explicit-any */
  let prisma: any;
  let app: INestApplication;
  let http: any;
  let scanService: any;
  let makeService: (scanner: unknown) => any;
  /* eslint-enable @typescript-eslint/no-explicit-any */

  const P = fixturePrefix('evidence-scan');
  const OWNER = `${P}owner`;
  const PP = `${P}pp`;
  const CASE_ID = `${P}case`;
  const POLICY = `2099.07-${P.replace(/-$/, '')}-v1`;

  let storageRoot: string;
  let locks: HeldLock | undefined;
  let EICAR_PDF: Buffer;

  const readDoc = (docId: string) =>
    request(http).get(`/v1/verification/documents/${docId}/content`);

  /** Create a finished, unscanned evidence asset with the given bytes. */
  async function seedAsset(id: string, bytes: Buffer, filename = 'passport.pdf'): Promise<string> {
    const key = `verification/${CASE_ID}/${id}.pdf`;
    const abs = join(storageRoot, key);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, bytes);

    await prisma.mediaAsset.create({
      data: {
        id,
        visibility: 'RESTRICTED',
        storageKey: key,
        declaredMimeType: 'application/pdf',
        detectedMimeType: 'application/pdf',
        sizeBytes: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        scanState: 'PENDING',
        ownerUserId: OWNER,
        originalFilename: filename,
        verificationCaseId: CASE_ID,
        uploadCompletedAt: new Date(),
      },
    });
    return id;
  }

  async function attachDocument(assetId: string, docId: string): Promise<string> {
    await prisma.verificationDocument.create({
      data: {
        id: docId,
        caseId: CASE_ID,
        kind: 'INDIVIDUAL_IDENTITY',
        mediaAssetId: assetId,
        uploadedByUserId: OWNER,
      },
    });
    return docId;
  }

  const stateOf = async (id: string): Promise<string> =>
    (await prisma.mediaAsset.findUnique({ where: { id } })).scanState;

  /**
   * Everything this suite creates EXCEPT the policy.
   *
   * VerificationCase.policyVersion is a foreign key to the policy row, so
   * deleting the policy between tests makes every later case create fail with
   * a constraint violation. The policy is created once in beforeAll and lives
   * for the whole suite; only the fixtures hanging off it are recycled.
   */
  async function cleanupFixtures(): Promise<void> {
    await prisma.auditEvent.deleteMany({ where: { userId: { startsWith: P } } });
    // ALL evidence.scanned rows, not just this suite's fixtures.
    //
    // scanPending() is a GLOBAL sweep — correct in production, where every
    // PENDING asset should be scanned, and cross-contaminating here: running it
    // also scans OTHER suites' fixtures and enqueues events under THEIR asset
    // ids, which their cleanup never deletes. Those orphans then sit PENDING in
    // a queue outbox.integration.spec.ts consumes, and surface there as a
    // stalled drain.
    //
    // This suite is the only thing in the test run that invokes the sweep, so
    // every evidence.scanned row is its doing whether or not the asset was
    // its own. Scoping by event type rather than by fixture prefix is what
    // makes the ownership true.
    await prisma.outboxEvent.deleteMany({ where: { eventType: 'evidence.scanned' } });
    await prisma.verificationAccessLog.deleteMany({ where: { caseId: { startsWith: P } } });
    await prisma.verificationDocument.deleteMany({ where: { caseId: { startsWith: P } } });
    await prisma.mediaAsset.deleteMany({ where: { ownerUserId: { startsWith: P } } });
    await prisma.verificationCase.deleteMany({ where: { id: { startsWith: P } } });
    await prisma.providerProfile.deleteMany({ where: { id: { startsWith: P } } });
    await prisma.user.deleteMany({ where: { id: { startsWith: P } } });
  }

  /** The fixtures AND the policy. Only safe when no case references it. */
  async function cleanup(): Promise<void> {
    await cleanupFixtures();
    await prisma.verificationRequirementPolicy.deleteMany({ where: { version: POLICY } });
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
      { resource: 'mediaAssets' as const, mode: 'exclusive' as const },
    ]);

    // SHARED on the outbox, because this suite is a PRODUCER.
    //
    // Scanning enqueues evidence.scanned rows. outbox.integration.spec.ts runs
    // real workers that claim whatever is PENDING and due — by design, since a
    // queue consumer cannot be selective — and it asserts table-wide totals.
    // Left unlocked, its workers dead-letter this suite's events (no handler is
    // registered in ITS module) and its counts include rows it never enqueued.
    //
    // That suite takes the same lock EXCLUSIVE, so shared here is exactly the
    // mutual exclusion needed: many producers may run together, but never
    // alongside the consumer. Taken after providerLifecycle, in the same order
    // as every other suite, so the two cannot deadlock.
    // LAST in the canonical order. EXCLUSIVE: this suite RUNS a global media sweep.

    const db =
      require('@homeservicemarketplace/database') as typeof import('@homeservicemarketplace/database');
    prisma = db.prisma;

    storageRoot = mkdtempSync(join(tmpdir(), 'hsm-scan-it-'));

    const { PrismaService } = require('../../src/infrastructure/prisma/prisma.service');
    const { AppConfigService } = require('../../src/config/app-config.service');
    const {
      EvidenceReadController,
    } = require('../../src/modules/provider/verification/media/evidence-read.controller');
    const {
      EvidenceReadService,
    } = require('../../src/modules/provider/verification/media/evidence-read.service');
    const {
      EvidenceScanService,
    } = require('../../src/modules/provider/verification/media/evidence-scan.service');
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
    const {
      MALWARE_SCANNER_PORT,
      DeterministicTestScanner,
      EICAR_TEST_SIGNATURE,
    } = require('../../src/modules/provider/verification/media/malware-scanner.port');
    const {
      PermissionResolverService,
    } = require('../../src/modules/iam/authorization/services/permission-resolver.service');
    const { TransactionRunner } = require('../../src/infrastructure/prisma/transaction.runner');
    const { AuditService } = require('../../src/modules/iam/audit/audit.service');
    const {
      AuditEventRepository,
    } = require('../../src/infrastructure/persistence/iam/audit-event.repository');
    const { OutboxRepository } = require('../../src/infrastructure/outbox/outbox.repository');
    const { AllExceptionsFilter } = require('../../src/infrastructure/http/all-exceptions.filter');
    const { JwtAuthGuard } = require('../../src/modules/iam/authentication/guards/jwt-auth.guard');

    EICAR_PDF = Buffer.concat([PDF_HEAD, Buffer.from(EICAR_TEST_SIGNATURE), PDF_TAIL]);

    const config = {
      get: (k: string) => (k === 'RESTRICTED_STORAGE_DIR' ? storageRoot : undefined),
    };

    const moduleRef = await Test.createTestingModule({
      controllers: [EvidenceReadController],
      providers: [
        EvidenceReadService,
        EvidenceScanService,
        VerificationSettingsService,
        PlatformSettingRepository,
        TransactionRunner,
        AuditService,
        AuditEventRepository,
        OutboxRepository,
        { provide: PrismaService, useValue: { client: prisma, isReady: () => true } },
        { provide: AppConfigService, useValue: config },
        {
          provide: RESTRICTED_OBJECT_STORAGE,
          useValue: new LocalDiskRestrictedStorageAdapter(config),
        },
        { provide: MALWARE_SCANNER_PORT, useValue: new DeterministicTestScanner() },
        {
          provide: PermissionResolverService,
          useValue: {
            resolveFreshForUser: async (): Promise<Set<string>> =>
              new Set(reviewerPermission ? ['verification:evidence:view'] : []),
          },
        },
        { provide: AllExceptionsFilter, useValue: new AllExceptionsFilter(config) },
        { provide: APP_FILTER, useExisting: AllExceptionsFilter },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useClass(StubJwtGuard)
      .compile();

    app = moduleRef.createNestApplication();
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    await app.init();
    http = app.getHttpServer();
    scanService = moduleRef.get(EvidenceScanService);

    // A second service instance with a different scanner, for the cases where
    // the scanner's ANSWER is the thing under test.
    makeService = (scanner: unknown) =>
      new EvidenceScanService(
        { client: prisma },
        new LocalDiskRestrictedStorageAdapter(config),
        scanner,
        moduleRef.get(AuditService),
        moduleRef.get(TransactionRunner),
        moduleRef.get(VerificationSettingsService),
        moduleRef.get(OutboxRepository),
      );

    await cleanup();
    await prisma.verificationRequirementPolicy.create({
      data: {
        version: POLICY,
        // XE: XA/XB/XC/XD are taken by the sibling suites, and the
        // live-policy-per-scope index is global.
        country: 'XE',
        requirements: { documents: ['INDIVIDUAL_IDENTITY'], verificationRequired: true },
        publishedAt: new Date('2099-01-01T00:00:00Z'),
      },
    });
  });

  beforeEach(async () => {
    await cleanupFixtures();
    await prisma.user.create({
      data: { id: OWNER, email: `${OWNER}@scan.test`, firstName: 'S', lastName: 'U' },
    });
    await prisma.providerProfile.create({
      data: { id: PP, userId: OWNER, displayName: 'Scan', initials: 'SC', status: 'DRAFT' },
    });
    await prisma.verificationCase.create({
      data: { id: CASE_ID, providerProfileId: PP, state: 'SUBMITTED', policyVersion: POLICY },
    });
    currentUser = { id: OWNER };
    reviewerPermission = false;
  });

  afterAll(async () => {
    await cleanup();
    await app?.close();
    rmSync(storageRoot, { recursive: true, force: true });
    await prisma.$disconnect();
    await locks?.release();
  });

  // ── the happy path, end to end ──────────────────────────────────────────

  it('clears an ordinary document and makes it readable through the REAL route', async () => {
    const id = await seedAsset(`${P}a1`, CLEAN_PDF);
    const doc = await attachDocument(id, `${P}d1`);

    // Unreadable before the scan. This is the guarantee the upload path leans
    // on entirely.
    expect((await readDoc(doc)).status).toBe(404);

    const out = await scanService.scanPending();
    expect(out.cleared).toBe(1);
    expect(await stateOf(id)).toBe('CLEAN');

    const res = await readDoc(doc);
    expect(res.status).toBe(200);
    expect(Buffer.from(res.body)).toEqual(CLEAN_PDF);
  });

  it('refuses replaced bytes and retries the original upload after storage recovery', async () => {
    const id = await seedAsset(`${P}restored`, CLEAN_PDF);
    const doc = await attachDocument(id, `${P}restored-doc`);
    const path = join(storageRoot, 'verification', CASE_ID, `${id}.pdf`);
    const changed = Buffer.from(CLEAN_PDF);
    changed[PDF_HEAD.length] ^= 1;
    writeFileSync(path, changed);

    const now = new Date();
    await scanService.scanPending({ now });
    expect(await stateOf(id)).toBe('SCAN_FAILED');
    expect((await readDoc(doc)).status).toBe(404);

    writeFileSync(path, CLEAN_PDF);
    await scanService.scanPending({ now: new Date(now.getTime() + 301_000) });
    expect(await stateOf(id)).toBe('CLEAN');
    expect((await readDoc(doc)).status).toBe(200);
  });

  // ── quarantine, enforced by the route and not just the rule ─────────────

  it('quarantines an infected document and the route still refuses it', async () => {
    const id = await seedAsset(`${P}a2`, EICAR_PDF);
    const doc = await attachDocument(id, `${P}d2`);

    const out = await scanService.scanPending();

    expect(out.quarantined).toBe(1);
    expect(await stateOf(id)).toBe('QUARANTINED');

    // The assertion the sprint exists for.
    expect((await readDoc(doc)).status).toBe(404);

    // Even for a reviewer who holds the permission: quarantine is about the
    // FILE, not about who is asking.
    currentUser = { id: `${P}reviewer` };
    reviewerPermission = true;
    expect((await readDoc(doc)).status).toBe(404);
  });

  it('records the signature but never the bytes', async () => {
    const id = await seedAsset(`${P}a3`, EICAR_PDF);
    await scanService.scanPending();

    const row = await prisma.mediaAsset.findUnique({ where: { id } });
    expect(row.scanSignature).toBe('EICAR-Test-File');
    expect(row.scannedAt).toBeInstanceOf(Date);
  });

  // ── rejection is not quarantine ─────────────────────────────────────────

  it('REJECTS a truncated document rather than quarantining it', async () => {
    // The distinction that keeps an innocent provider's broken upload out of
    // the malware retention window.
    const id = await seedAsset(`${P}a4`, TRUNCATED_PDF);
    const doc = await attachDocument(id, `${P}d4`);

    const out = await scanService.scanPending();

    expect(out.rejected).toBe(1);
    expect(await stateOf(id)).toBe('REJECTED');
    expect((await readDoc(doc)).status).toBe(404);
  });

  // ── fail closed ─────────────────────────────────────────────────────────

  it('leaves evidence PENDING and unreadable when no scanner is configured', async () => {
    const {
      UnconfiguredMalwareScanner,
    } = require('../../src/modules/provider/verification/media/malware-scanner.port');

    const id = await seedAsset(`${P}a5`, CLEAN_PDF);
    const doc = await attachDocument(id, `${P}d5`);

    const out = await makeService(new UnconfiguredMalwareScanner()).scanPending();

    expect(out.cleared).toBe(0);
    expect(await stateOf(id)).toBe('PENDING');
    expect((await readDoc(doc)).status).toBe(404);
  });

  it('records SCAN_FAILED when the scanner errors, and never CLEAN', async () => {
    const id = await seedAsset(`${P}a6`, CLEAN_PDF);

    const failing = {
      scannerId: 'failing',
      isRealScanner: true,
      scan: async () => ({ state: 'FAILED', scannerId: 'failing', reason: 'timeout' }),
    };
    await makeService(failing).scanPending();

    expect(await stateOf(id)).toBe('SCAN_FAILED');
  });

  it('backs off each failed retry so an older failure cannot starve a new upload', async () => {
    const failedId = await seedAsset(`${P}retry-old`, CLEAN_PDF);
    await prisma.mediaAsset.update({
      where: { id: failedId },
      data: { createdAt: new Date('2000-01-01T00:00:00Z') },
    });
    const calls: string[] = [];
    const scanner = {
      scannerId: 'retry-regression',
      isRealScanner: true,
      scan: async ({ assetId }: { assetId: string }) => {
        calls.push(assetId);
        return assetId === failedId
          ? { state: 'FAILED', scannerId: 'retry-regression', reason: 'timeout' }
          : { state: 'CLEAN', scannerId: 'retry-regression' };
      },
    };
    const service = makeService(scanner);
    const firstAttempt = new Date();
    const retry = new Date(firstAttempt.getTime() + 301_000);

    await service.scanPending({ limit: 1, now: firstAttempt });
    await service.scanPending({ limit: 1, now: retry });
    expect(await stateOf(failedId)).toBe('SCAN_FAILED');
    expect((await prisma.mediaAsset.findUnique({ where: { id: failedId } })).scannedAt).toEqual(
      retry,
    );

    const newId = await seedAsset(`${P}retry-new`, CLEAN_PDF);
    await prisma.mediaAsset.update({
      where: { id: newId },
      data: { createdAt: new Date('2000-01-01T00:00:01Z') },
    });
    const next = await service.scanPending({ limit: 1, now: new Date(retry.getTime() + 1_000) });

    expect(next.cleared).toBe(1);
    expect(await stateOf(newId)).toBe('CLEAN');
    expect(calls).toEqual([failedId, failedId, newId]);
    expect(
      await prisma.auditEvent.count({
        where: { userId: OWNER, type: 'VERIFICATION_EVIDENCE_SCAN_FAILED' },
      }),
    ).toBe(1);
    expect(await prisma.outboxEvent.count({ where: { aggregateId: failedId } })).toBe(1);
  });

  it('advances new uploads and rotates failed attempts even when each sweep exceeds the cooldown', async () => {
    const firstId = await seedAsset(`${P}slow-first`, CLEAN_PDF);
    const secondId = await seedAsset(`${P}slow-second`, CLEAN_PDF);
    const pendingId = await seedAsset(`${P}slow-pending`, CLEAN_PDF);
    for (const [index, id] of [firstId, secondId, pendingId].entries()) {
      const earlier = new Date(Date.UTC(2000, 0, 1, 0, 0, index));
      await prisma.mediaAsset.update({
        where: { id },
        data: {
          createdAt: earlier,
          ...(id === pendingId ? {} : { scanState: 'SCAN_FAILED', scannedAt: earlier }),
        },
      });
    }
    const calls: string[] = [];
    const service = makeService({
      scannerId: 'slow-retry',
      isRealScanner: true,
      scan: async ({ assetId }: { assetId: string }) => {
        calls.push(assetId);
        return assetId === pendingId
          ? { state: 'CLEAN', scannerId: 'slow-retry' }
          : { state: 'FAILED', scannerId: 'slow-retry', reason: 'timeout' };
      },
    });
    const started = new Date();
    // The previously attempted row is eligible again at EVERY tick. Creation
    // order alone repeatedly selects firstId and strands both later rows.
    // Advancing injected time models slow sweeps without minutes of test sleep.
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const result = await service.scanPending({
        limit: 1,
        now: new Date(started.getTime() + attempt * 301_000),
      });
      expect(result.examined).toBe(1);
    }

    expect(calls).toEqual([pendingId, firstId, secondId, firstId]);
    expect(await stateOf(pendingId)).toBe('CLEAN');
    expect(await stateOf(firstId)).toBe('SCAN_FAILED');
    expect(await stateOf(secondId)).toBe('SCAN_FAILED');
  });

  it('claims a repeated failed attempt once when two workers retry together', async () => {
    const id = await seedAsset(`${P}retry-race`, CLEAN_PDF);
    await prisma.mediaAsset.update({
      where: { id },
      data: { createdAt: new Date('2000-01-01T00:00:00Z') },
    });
    const failure = { state: 'FAILED', scannerId: 'retry-race', reason: 'timeout' };
    const firstAttempt = new Date();
    await makeService({
      scannerId: 'retry-race',
      isRealScanner: true,
      scan: async () => failure,
    }).scanPending({ limit: 1, now: firstAttempt });

    let arrivals = 0;
    let release!: () => void;
    const bothScanning = new Promise<void>((resolve) => {
      release = resolve;
    });
    const service = makeService({
      scannerId: 'retry-race',
      isRealScanner: true,
      scan: async () => {
        if (++arrivals === 2) release();
        await bothScanning;
        return failure;
      },
    });
    const retry = new Date(firstAttempt.getTime() + 301_000);
    const [first, second] = await Promise.all([
      service.scanPending({ limit: 1, now: retry }),
      service.scanPending({ limit: 1, now: retry }),
    ]);

    expect(first.failed + second.failed).toBe(1);
    expect(first.skipped + second.skipped).toBe(1);
    expect(await stateOf(id)).toBe('SCAN_FAILED');
    expect((await prisma.mediaAsset.findUnique({ where: { id } })).scannedAt).toEqual(retry);
    expect(
      await prisma.auditEvent.count({
        where: { userId: OWNER, type: 'VERIFICATION_EVIDENCE_SCAN_FAILED' },
      }),
    ).toBe(1);
    expect(await prisma.outboxEvent.count({ where: { aggregateId: id } })).toBe(1);
  });

  it('never releases a quarantined document, however often a scanner clears it', async () => {
    const id = await seedAsset(`${P}a7`, EICAR_PDF);
    await scanService.scanPending();
    expect(await stateOf(id)).toBe('QUARANTINED');

    const optimistic = {
      scannerId: 'optimistic',
      isRealScanner: true,
      scan: async () => ({ state: 'CLEAN', scannerId: 'optimistic' }),
    };
    await makeService(optimistic).scanPending();
    await makeService(optimistic).scanPending();

    expect(await stateOf(id)).toBe('QUARANTINED');
  });

  // ── idempotence and races ───────────────────────────────────────────────

  it('is idempotent: a second sweep does not touch an asset it already cleared', async () => {
    const id = await seedAsset(`${P}a8`, CLEAN_PDF);

    const first = await scanService.scanPending();
    expect(first.cleared).toBe(1);

    const afterFirst = await prisma.mediaAsset.findUnique({ where: { id } });
    await scanService.scanPending();
    const afterSecond = await prisma.mediaAsset.findUnique({ where: { id } });

    // The claim is about THIS asset, not about the whole database being empty.
    //
    // scanPending() is a global sweep by design, so asserting the second sweep
    // examined ZERO rows asserts that no other suite has a PENDING asset in
    // flight — which is not this test's business and is false whenever the
    // suites overlap. Idempotence means the asset already judged is not judged
    // again: same state, same timestamp, and no second announcement.
    expect(afterSecond.scanState).toBe('CLEAN');
    expect(afterSecond.scannedAt.toISOString()).toBe(afterFirst.scannedAt.toISOString());

    const events = await prisma.outboxEvent.findMany({ where: { aggregateId: id } });
    expect(events).toHaveLength(1);
  });

  it('two concurrent sweeps write once and report once', async () => {
    const id = await seedAsset(`${P}a9`, CLEAN_PDF);

    const [a, b] = await Promise.all([scanService.scanPending(), scanService.scanPending()]);

    expect(a.cleared + b.cleared).toBe(1);
    expect(await stateOf(id)).toBe('CLEAN');

    // And exactly one audit row, because the audit write shares the
    // transaction with the claim.
    const audits = await prisma.auditEvent.findMany({
      where: { userId: OWNER, type: 'VERIFICATION_EVIDENCE_SCAN_CLEARED' },
    });
    expect(audits).toHaveLength(1);
  });

  // ── what it writes down ─────────────────────────────────────────────────

  it('writes an audit row and an outbox event in the same transaction', async () => {
    const id = await seedAsset(`${P}a10`, EICAR_PDF);
    await scanService.scanPending();

    const audits = await prisma.auditEvent.findMany({ where: { userId: OWNER } });
    expect(audits.map((a: { type: string }) => a.type)).toEqual([
      'VERIFICATION_EVIDENCE_SCAN_QUARANTINED',
    ]);

    const events = await prisma.outboxEvent.findMany({ where: { aggregateId: id } });
    expect(events).toHaveLength(1);
    expect(events[0].eventType).toBe('evidence.scanned');
    expect(events[0].payload).toMatchObject({ scanState: 'QUARANTINED' });
  });

  it('puts no storage key, filename or hash into the audit metadata', async () => {
    const id = await seedAsset(`${P}a11`, CLEAN_PDF, 'SENTINELNAME-passport.pdf');
    await scanService.scanPending();

    const audits = await prisma.auditEvent.findMany({ where: { userId: OWNER } });
    const text = JSON.stringify(audits.map((a: { metadata: unknown }) => a.metadata));
    expect(text).not.toContain('SENTINELNAME');
    expect(text).not.toContain(`verification/${CASE_ID}/${id}.pdf`);
    expect(text).not.toContain('a'.repeat(64));
  });

  it('logs counts only, naming no document', async () => {
    const captured: string[] = [];
    const record = (...args: unknown[]): void => {
      for (const a of args) captured.push(typeof a === 'string' ? a : JSON.stringify(a));
    };
    Logger.overrideLogger({
      log: record,
      error: record,
      warn: record,
      debug: record,
      verbose: record,
      fatal: record,
    });

    try {
      const id = await seedAsset(`${P}a12`, CLEAN_PDF, 'SENTINELLOG-passport.pdf');
      await scanService.scanPending();

      const text = captured.join('\n');
      expect(text).not.toContain('SENTINELLOG');
      expect(text).not.toContain(`verification/${CASE_ID}/${id}.pdf`);
      expect(text).not.toContain(OWNER);
    } finally {
      Logger.overrideLogger(false);
    }
  });
});
