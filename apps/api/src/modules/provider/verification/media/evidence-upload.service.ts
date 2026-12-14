import { Inject, Injectable, Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform, type Readable } from 'node:stream';
import type {
  PrismaTx,
  VerificationCaseState,
  VerificationDocumentKind,
} from '@homeservicemarketplace/database';

import { PrismaService } from '../../../../infrastructure/prisma/prisma.service';
import { TransactionRunner } from '../../../../infrastructure/prisma/transaction.runner';
import {
  RESTRICTED_OBJECT_STORAGE,
  RestrictedObjectStoragePort,
  RestrictedObjectAlreadyExistsError,
  type RestrictedObjectMetadata,
} from '../../../../infrastructure/storage/restricted-object-storage.port';
import { mediaStorageReason } from '../../../../infrastructure/storage/storage-diagnostics';
import { AppError } from '../../../../shared/errors/app-error';
import { AuditService } from '../../../iam/audit/audit.service';
import { VerificationSettingsService } from '../verification-settings.service';
import { buildEvidenceKey, newAssetId } from './evidence-keys';
import {
  EvidenceUploadError,
  INITIAL_EVIDENCE_SCAN_STATE,
  assertEvidenceSlotAvailable,
  assertPrepareAllowed,
  decideFinalize,
} from './evidence-upload-policy';
import {
  SIGNATURE_PROBE_BYTES,
  safeDisplayFilename,
  verifyEvidenceSignature,
  type EvidenceMimeType,
} from './file-signature';

// Sprint 9B.3 — the restricted evidence WRITE path.
//
// docs/adr/0009-restricted-identity-media.md
//
// Three steps, and the split is not ceremony:
//
//   prepare   reserves a slot and mints a server-side key, so the expensive
//             checks (case state, requirement match, limits) happen before a
//             byte is transferred.
//   content   streams the bytes under a hard cap, decides what they ACTUALLY
//             are, and promotes them to the restricted namespace.
//   finalize  proves the stored bytes match their claimed length and digest,
//             then links a VerificationDocument in one transaction.
//
// Every method takes a USER id. Ownership is derived through
// case.providerProfile.userId — never from a caller-supplied provider or case
// id — so an IDOR is not something to remember to check, it is unrepresentable.
//
// EVERY denial answers 404 with the same body. A caller must not be able to
// tell a case that is not theirs from one that does not exist; anything finer
// is an enumeration oracle over exactly the set we least want enumerated.

/** Case states in which a provider may still add evidence. Mirrors the
 *  `submit` edge of VERIFICATION_CASE_TRANSITIONS: those are the states a
 *  provider can act from. */
const EVIDENCE_ACCEPTING_STATES: readonly VerificationCaseState[] = Object.freeze([
  'DRAFT',
  'ACTION_REQUIRED',
]);

const STORED_CONTENT_TIMEOUT_MS = 5_000;

export interface PrepareInput {
  kind: VerificationDocumentKind;
  serviceCategoryId?: string | null;
  declaredMime: string;
  sizeBytes: number;
  filename?: string | null;
  replacePreparedAssetId?: string;
}

export interface PreparedUpload {
  assetId: string;
  expiresAt: string;
  maxBytes: number;
  /** False when an existing open preparation was returned instead. */
  created: boolean;
}

export interface FinalizedUpload {
  documentId: string;
  assetId: string;
  kind: VerificationDocumentKind;
  serviceCategoryId: string | null;
  scanState: string;
  /** False when an already-finalized upload was returned instead. */
  created: boolean;
}

/** One 404, used for every denial. */
function notFound(): AppError {
  return new AppError('NOT_FOUND', 'Not found.', 404);
}

@Injectable()
export class EvidenceUploadService {
  private readonly log = new Logger(EvidenceUploadService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tx: TransactionRunner,
    private readonly audit: AuditService,
    private readonly settings: VerificationSettingsService,
    @Inject(RESTRICTED_OBJECT_STORAGE)
    private readonly objects: RestrictedObjectStoragePort,
  ) {}

  // ── 1. prepare ─────────────────────────────────────────────────────────

  async prepare(userId: string, input: PrepareInput): Promise<PreparedUpload> {
    const kase = await this.ownOpenCase(userId);

    if (!EVIDENCE_ACCEPTING_STATES.includes(kase.state)) {
      // A case under review or already decided does not take new evidence.
      // Same 404 as everything else: the caller learns nothing about state.
      throw notFound();
    }

    const requirement = matchRequirement(kase.requirementsSnapshot, {
      kind: input.kind,
      serviceCategoryId: input.serviceCategoryId ?? null,
    });
    if (!requirement) {
      throw new AppError(
        'VALIDATION_ERROR',
        'That document is not required for this verification.',
        400,
        { reason: 'NOT_REQUIRED' },
      );
    }

    const limits = await this.settings.evidenceLimits();
    const liveDocumentCount = await countOtherLiveDocuments(
      this.prisma.client,
      kase.id,
      input.kind,
      requirement.serviceCategoryId,
    );

    try {
      assertPrepareAllowed({
        declaredMime: input.declaredMime,
        sizeBytes: input.sizeBytes,
        liveDocumentCount,
        limits,
      });
    } catch (err) {
      throw toAppError(err);
    }

    const assetId = newAssetId();
    const expiresAt = new Date(Date.now() + limits.uploadTtlSeconds * 1000);
    // Built entirely from server values. The declared type only chooses the
    // extension; content validation at the next step refuses any mismatch, so
    // a lie here cannot survive to a stored object.
    const storageKey = buildEvidenceKey({
      caseId: kase.id,
      assetId,
      detectedMime: input.declaredMime as EvidenceMimeType,
    });

    try {
      const asset = await this.tx.run(async (trx: PrismaTx) => {
        await trx.$queryRaw`SELECT "id" FROM "VerificationCase" WHERE "id" = ${kase.id} FOR UPDATE`;
        const current = await trx.verificationCase.findUnique({
          where: { id: kase.id },
          select: { state: true },
        });
        if (!current || !EVIDENCE_ACCEPTING_STATES.includes(current.state)) throw notFound();
        // The partial index reserves the slot even after expiry or a failed
        // transport. Release only this owner's unfinalized slot under the same
        // case lock as finalize. A fresh key prevents any replacement of
        // already claimed bytes. Detached assets are no longer addressable by
        // case, but remain in the expired-preparation sweep until physical
        // deletion is confirmed. Never stamp deletedAt here.
        const now = new Date();
        const released = await trx.mediaAsset.updateMany({
          where: {
            verificationCaseId: kase.id,
            pendingDocumentKind: input.kind,
            pendingServiceCategoryId: requirement.serviceCategoryId,
            ownerUserId: userId,
            visibility: 'RESTRICTED',
            purpose: null,
            uploadCompletedAt: null,
            deletedAt: null,
            erasureStartedAt: null,
            retainUntil: null,
            scanState: 'PENDING',
            verificationDocument: null,
            ...(input.replacePreparedAssetId
              ? { id: input.replacePreparedAssetId, sha256: { not: null } }
              : { uploadExpiresAt: { lte: now } }),
          },
          data: { verificationCaseId: null, uploadExpiresAt: now, retainUntil: now },
        });
        if (input.replacePreparedAssetId && released.count !== 1) throw notFound();

        const created = await trx.mediaAsset.create({
          data: {
            id: assetId,
            visibility: 'RESTRICTED',
            storageKey,
            declaredMimeType: input.declaredMime,
            // The DECLARED length. Replaced by the counted one at content time;
            // this is only here so the row is well-formed before bytes exist.
            sizeBytes: input.sizeBytes,
            scanState: INITIAL_EVIDENCE_SCAN_STATE,
            ownerUserId: userId,
            originalFilename: safeDisplayFilename(input.filename ?? null),
            verificationCaseId: kase.id,
            uploadExpiresAt: expiresAt,
            pendingDocumentKind: input.kind,
            pendingServiceCategoryId: requirement.serviceCategoryId,
          },
          select: { id: true, uploadExpiresAt: true },
        });

        await this.audit.record(
          {
            type: 'VERIFICATION_EVIDENCE_PREPARED',
            userId,
            metadata: { caseId: kase.id, providerProfileId: kase.providerProfileId },
          },
          trx,
        );
        return created;
      });

      return {
        assetId: asset.id,
        expiresAt: (asset.uploadExpiresAt ?? expiresAt).toISOString(),
        maxBytes: limits.maxBytes,
        created: true,
      };
    } catch (err) {
      if ((err as { code?: string })?.code !== 'P2002') throw err;

      // The slot is already held by an open preparation. That is the ordinary
      // retry, so return the existing one rather than erroring — the partial
      // unique index is what makes this deterministic under concurrency.
      const existing = await this.prisma.client.mediaAsset.findFirst({
        where: {
          verificationCaseId: kase.id,
          pendingDocumentKind: input.kind,
          pendingServiceCategoryId: requirement.serviceCategoryId,
          uploadCompletedAt: null,
          deletedAt: null,
        },
        select: { id: true, uploadExpiresAt: true },
      });
      if (!existing) throw err;

      return {
        assetId: existing.id,
        expiresAt: (existing.uploadExpiresAt ?? new Date()).toISOString(),
        maxBytes: limits.maxBytes,
        created: false,
      };
    }
  }

  // ── 2. content ─────────────────────────────────────────────────────────

  /**
   * Stream the bytes in, decide what they actually are, and promote them.
   *
   * Nothing the client said is trusted: not the declared type, not
   * Content-Length, not the filename, not the extension. The size is COUNTED,
   * the type comes from the leading bytes, and the hash is computed from what
   * arrived.
   *
   * Bytes land in a staging file first, so a truncated or rejected upload never
   * exists under the real key. Only a fully validated file is promoted.
   */
  async acceptContent(
    userId: string,
    assetId: string,
    body: Readable,
    declaredMime: string,
  ): Promise<{ sizeBytes: number; detectedMime: string }> {
    const asset = await this.ownPreparedAsset(userId, assetId);
    const limits = await this.settings.evidenceLimits();

    if (asset.uploadCompletedAt !== null) {
      // Already finalized. Re-uploading would replace bytes a reviewer may have
      // already judged, so it is refused rather than treated as a retry.
      throw new AppError('CONFLICT', 'This upload is already complete.', 409, {
        reason: 'ALREADY_FINALIZED',
      });
    }
    if (asset.uploadExpiresAt && asset.uploadExpiresAt.getTime() < Date.now()) {
      throw new AppError('CONFLICT', 'This upload window has expired.', 409, {
        reason: 'UPLOAD_EXPIRED',
      });
    }

    const stagingDir = await mkdtemp(join(tmpdir(), 'hsm-evidence-'));
    const stagingPath = join(stagingDir, 'upload.bin');

    let received = 0;
    const hash = createHash('sha256');
    const probe: Buffer[] = [];
    let probeBytes = 0;
    let tooLarge = false;

    // A Transform rather than a buffer: the cap is enforced as bytes pass, so
    // an oversized upload is cut off mid-flight instead of being accumulated
    // and measured afterwards. Content-Length is never consulted — it is a
    // client claim, and this is the number that actually matters.
    const meter = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        received += chunk.length;
        if (received > limits.maxBytes) {
          tooLarge = true;
          cb(new Error('too-large'));
          return;
        }
        hash.update(chunk);
        if (probeBytes < SIGNATURE_PROBE_BYTES) {
          probe.push(chunk.subarray(0, SIGNATURE_PROBE_BYTES - probeBytes));
          probeBytes += Math.min(chunk.length, SIGNATURE_PROBE_BYTES - probeBytes);
        }
        cb(null, chunk);
      },
    });

    try {
      await pipeline(body, meter, createWriteStream(stagingPath, { flags: 'wx', mode: 0o600 }));
    } catch {
      await this.discard(stagingDir);
      if (tooLarge) {
        throw new AppError('VALIDATION_ERROR', 'That file is too large.', 413, {
          reason: 'TOO_LARGE',
        });
      }
      this.log.warn({ msg: 'evidence.upload.stream_failed', assetId });
      throw new AppError('VALIDATION_ERROR', 'The upload did not complete.', 400, {
        reason: 'STREAM_FAILED',
      });
    }

    if (received === 0) {
      await this.discard(stagingDir);
      throw new AppError('VALIDATION_ERROR', 'The uploaded file is empty.', 400, {
        reason: 'EMPTY_FILE',
      });
    }

    // What the bytes ACTUALLY are, compared with what was claimed. Both halves
    // matter: trusting the claim stores an executable as image/png; trusting
    // only the bytes lets a caller mislabel a PDF as a photo in the reviewer UI.
    const verdict = verifyEvidenceSignature(declaredMime, Buffer.concat(probe));
    if (!verdict.ok) {
      await this.discard(stagingDir);
      throw new AppError('VALIDATION_ERROR', 'That file type is not accepted.', 400, {
        reason: verdict.code,
      });
    }

    const sha256 = hash.digest('hex');

    try {
      // Claim the exact content ONCE, after receiving it but before publishing
      // bytes. The old unconditional post-PUT update could change CLEAN media
      // when another upload finalized while this request was still streaming.
      // A failed transport remains retryable with these same bytes; finalize
      // still requires a complete object, and the scanner only sees completed
      // uploads. No storage operation holds a database transaction open.
      const claimed = await this.prisma.client.mediaAsset.updateMany({
        where: {
          id: asset.id,
          storageKey: asset.storageKey,
          visibility: 'RESTRICTED',
          sha256: null,
          scanState: 'PENDING',
          uploadCompletedAt: null,
          deletedAt: null,
          erasureStartedAt: null,
          retainUntil: null,
          OR: [{ uploadExpiresAt: null }, { uploadExpiresAt: { gt: new Date() } }],
          verificationCase: {
            state: { in: [...EVIDENCE_ACCEPTING_STATES] },
            providerProfile: { userId, deletedAt: null },
          },
        },
        data: {
          detectedMimeType: verdict.detected,
          sizeBytes: received,
          sha256,
        },
      });

      if (claimed.count !== 1) {
        const current = await this.ownPreparedAsset(userId, assetId);
        if (current.uploadCompletedAt !== null) {
          throw new AppError('CONFLICT', 'This upload is already complete.', 409, {
            reason: 'ALREADY_FINALIZED',
          });
        }
        if (
          current.scanState !== 'PENDING' ||
          current.retainUntil ||
          !EVIDENCE_ACCEPTING_STATES.includes(current.verificationCase!.state)
        )
          throw notFound();
        if (current.uploadExpiresAt && current.uploadExpiresAt <= new Date()) {
          throw new AppError('CONFLICT', 'This upload window has expired.', 409, {
            reason: 'UPLOAD_EXPIRED',
          });
        }
        if (current.sha256 !== sha256 || current.sizeBytes !== received) {
          throw new AppError(
            'CONFLICT',
            'This upload already contains different evidence. Retry with the same file.',
            409,
            {
              reason: 'CONTENT_ALREADY_STORED',
            },
          );
        }
      }

      let createdObject = true;
      try {
        await this.objects.putObjectFromFile({
          key: asset.storageKey,
          sourcePath: stagingPath,
          contentType: verdict.detected,
          sizeBytes: received,
        });
      } catch (error) {
        if (error instanceof RestrictedObjectAlreadyExistsError) {
          createdObject = false;
          await this.verifyStoredContent(asset.storageKey, received, sha256);
          // An identical pending retry may adopt the winner's complete object.
          // A legacy object may predate its database content claim: equal length
          // alone does not establish that its bytes match the claimed digest.
          // Never delete an existing object from this losing request's error path.
        } else {
          throw new AppError(
            'DEPENDENCY_UNAVAILABLE',
            'Storage is unavailable. Try again shortly.',
            503,
            { reason: mediaStorageReason(error) },
          );
        }
      }

      // Cleanup can fence an abandoned upload while physical promotion is in
      // flight. Deny the retired version and remove bytes only if THIS request
      // created them. A retry that lost to an existing object must never erase
      // its winner. This compensation does not replace crash reconciliation.
      const live = await this.prisma.client.mediaAsset.findUnique({
        where: { id: asset.id },
        select: { deletedAt: true, erasureStartedAt: true, retainUntil: true },
      });
      if (
        !live ||
        live.deletedAt ||
        live.erasureStartedAt ||
        (live.retainUntil && live.retainUntil <= new Date())
      ) {
        if (createdObject) {
          await this.objects.deleteObject(asset.storageKey).catch(() => {
            this.log.error({ msg: 'evidence.upload.retired_object_cleanup_failed', assetId });
          });
        }
        throw notFound();
      }
    } finally {
      await this.discard(stagingDir);
    }

    // Size and type only. No key, no filename, no hash — a hash is a stable
    // correlation identifier for a document, which is exactly what an audit
    // log should not hand out.
    this.log.log({ msg: 'evidence.upload.stored', bytes: received, type: verdict.detected });

    return { sizeBytes: received, detectedMime: verdict.detected };
  }

  // ── 3. finalize ────────────────────────────────────────────────────────

  async finalize(userId: string, assetId: string): Promise<FinalizedUpload> {
    const asset = await this.ownPreparedAsset(userId, assetId);

    const existingDocument = await this.prisma.client.verificationDocument.findUnique({
      where: { mediaAssetId: asset.id },
      select: { id: true, kind: true, serviceCategoryId: true },
    });

    const limits = await this.settings.evidenceLimits();
    const ttlSeconds = asset.uploadExpiresAt
      ? Math.max(
          0,
          Math.round((asset.uploadExpiresAt.getTime() - asset.createdAt.getTime()) / 1000),
        )
      : limits.uploadTtlSeconds;

    // One bounded budget covers metadata and content verification. Storage
    // reads happen before the document transaction, never while holding locks.
    const storageDeadline = Date.now() + STORED_CONTENT_TIMEOUT_MS;
    const head = await this.withStorageDeadline(
      () => this.objects.head(asset.storageKey),
      storageDeadline,
    );

    let decision;
    try {
      decision = decideFinalize({
        asset: {
          uploadCompletedAt: asset.uploadCompletedAt,
          createdAt: asset.createdAt,
          deletedAt: asset.deletedAt,
        },
        objectExists: head !== null,
        hasDocument: existingDocument !== null,
        now: new Date(),
        ttlSeconds,
      });
    } catch (err) {
      // INCONSISTENT_STATE is the one refusal that can be a LIE.
      //
      // decideFinalize refuses when `uploadCompletedAt !== hasDocument`, which
      // is right for a genuinely corrupt row. But those two facts are read by
      // two separate queries — Prisma's `include` issues its own query too, so
      // there is no single-statement snapshot to hide behind — and a concurrent
      // finalize commits between them. The loser then sees a combination that
      // existed in NO committed state, and a provider whose upload actually
      // succeeded is told it is broken.
      //
      // The document and the uploadCompletedAt stamp are written in ONE
      // transaction, so committed state always has both or neither. Re-reading
      // them inside a transaction therefore distinguishes the two cases: a
      // document that is really there means the upload really finalized, and
      // the honest answer is the winner's result.
      if ((err as { code?: string })?.code === 'INCONSISTENT_STATE') {
        const settled = await this.tx.run(async (trx: PrismaTx) => {
          const [row, doc] = await Promise.all([
            trx.mediaAsset.findUnique({
              where: { id: asset.id },
              select: { uploadCompletedAt: true },
            }),
            trx.verificationDocument.findUnique({
              where: { mediaAssetId: asset.id },
              select: { id: true, kind: true, serviceCategoryId: true },
            }),
          ]);
          return { completed: row?.uploadCompletedAt ?? null, doc };
        });

        if (settled.doc && settled.completed) {
          return {
            documentId: settled.doc.id,
            assetId: asset.id,
            kind: settled.doc.kind,
            serviceCategoryId: settled.doc.serviceCategoryId,
            scanState: asset.scanState,
            created: false,
          };
        }
      }
      throw toAppError(err);
    }

    if (decision.action === 'ALREADY_FINALIZED') {
      // The exact idempotent replay: same document, same answer.
      return {
        documentId: existingDocument!.id,
        assetId: asset.id,
        kind: existingDocument!.kind,
        serviceCategoryId: existingDocument!.serviceCategoryId,
        scanState: asset.scanState,
        created: false,
      };
    }

    // A rejected collision still has a pending database content claim. Prove
    // the actual bytes again so calling finalize directly cannot adopt a stale
    // same-length object after that PUT was refused. Finalized replays above
    // retain their existing result without rereading the document body.
    await this.verifyStoredContent(
      asset.storageKey,
      asset.sizeBytes,
      asset.sha256,
      head!,
      storageDeadline,
    );

    if (!asset.pendingDocumentKind) throw notFound();

    try {
      const document = await this.tx.run(async (trx: PrismaTx) => {
        await trx.$queryRaw`SELECT "id" FROM "VerificationCase" WHERE "id" = ${asset.verificationCaseId} FOR UPDATE`;
        const current = await trx.verificationCase.findUnique({
          where: { id: asset.verificationCaseId! },
          select: { state: true },
        });
        if (!current || !EVIDENCE_ACCEPTING_STATES.includes(current.state)) throw notFound();
        // A new prepare can detach an expired or conflicted asset while
        // this request is hashing. Never revive that asset after it lost
        // the slot. The case lock excludes replacement until commit.
        const locked = await trx.mediaAsset.findUnique({
          where: { id: asset.id },
          select: {
            verificationCaseId: true,
            deletedAt: true,
            erasureStartedAt: true,
            retainUntil: true,
          },
        });
        if (
          !locked ||
          locked.verificationCaseId !== asset.verificationCaseId ||
          locked.deletedAt ||
          locked.erasureStartedAt ||
          locked.retainUntil
        )
          throw notFound();

        // A different slot could have been filled since preparation. Count
        // again under the lock before changing the current evidence.
        const otherLiveDocuments = await countOtherLiveDocuments(
          trx,
          asset.verificationCaseId!,
          asset.pendingDocumentKind!,
          asset.pendingServiceCategoryId,
        );
        assertEvidenceSlotAvailable(otherLiveDocuments, limits);

        // Supersede an earlier live document in the same slot. The old row
        // stays: what was originally shown is part of the record.
        await trx.verificationDocument.updateMany({
          where: {
            caseId: asset.verificationCaseId!,
            kind: asset.pendingDocumentKind!,
            serviceCategoryId: asset.pendingServiceCategoryId,
            supersededAt: null,
          },
          data: { supersededAt: new Date() },
        });

        const created = await trx.verificationDocument.create({
          data: {
            caseId: asset.verificationCaseId!,
            kind: asset.pendingDocumentKind!,
            serviceCategoryId: asset.pendingServiceCategoryId,
            mediaAssetId: asset.id,
            uploadedByUserId: userId,
          },
          select: { id: true, kind: true, serviceCategoryId: true },
        });

        // Only NOW is the upload complete — after the object was proven present
        // and the link exists. Scan state stays PENDING: 9B.4's scanner is the
        // only thing allowed to move it, and CLEAN is the only readable state.
        await trx.mediaAsset.update({
          where: { id: asset.id, deletedAt: null, erasureStartedAt: null },
          data: { uploadCompletedAt: new Date() },
        });

        await this.audit.record(
          {
            type: 'VERIFICATION_EVIDENCE_ATTACHED',
            userId,
            // Ids and enum values only. No filename, no hash, no storage key:
            // a hash is a stable correlation identifier for a document, which
            // is exactly what a long-retained audit table must not hand out.
            metadata: { caseId: asset.verificationCaseId! },
          },
          trx,
        );

        return created;
      });

      return {
        documentId: document.id,
        assetId: asset.id,
        kind: document.kind,
        serviceCategoryId: document.serviceCategoryId,
        scanState: asset.scanState,
        created: true,
      };
    } catch (err) {
      if (err instanceof EvidenceUploadError) throw toAppError(err);
      if ((err as { code?: string })?.code === 'P2002') {
        // Two finalize calls raced. The loser reports the winner's result
        // rather than a duplicate-key error.
        const winner = await this.prisma.client.verificationDocument.findUnique({
          where: { mediaAssetId: asset.id },
          select: { id: true, kind: true, serviceCategoryId: true },
        });
        if (winner) {
          return {
            documentId: winner.id,
            assetId: asset.id,
            kind: winner.kind,
            serviceCategoryId: winner.serviceCategoryId,
            scanState: asset.scanState,
            created: false,
          };
        }
      }
      throw err;
    }
  }

  // ── internals ──────────────────────────────────────────────────────────

  /** A pending retry may adopt only the exact immutable content it claimed.
   * Hash incrementally under both a byte cap and a deadline; backend metadata
   * is insufficient for objects left behind by an older upload implementation. */
  private async verifyStoredContent(
    key: string,
    sizeBytes: number,
    sha256: string | null,
    knownHead?: RestrictedObjectMetadata,
    deadline = Date.now() + STORED_CONTENT_TIMEOUT_MS,
  ): Promise<void> {
    const matches = await this.withStorageDeadline(async (ownStream) => {
      const head = knownHead ?? (await this.objects.head(key));
      if (
        !head ||
        head.sizeBytes !== sizeBytes ||
        !Number.isSafeInteger(sizeBytes) ||
        sizeBytes <= 0 ||
        !sha256 ||
        !/^[a-f0-9]{64}$/.test(sha256)
      )
        return false;

      const stream = ownStream(await this.objects.openReadStream(key));
      const hash = createHash('sha256');
      let received = 0;
      for await (const chunk of stream) {
        if (!(chunk instanceof Uint8Array)) return false;
        received += chunk.byteLength;
        if (received > sizeBytes) return false;
        hash.update(chunk);
      }
      return received === sizeBytes && hash.digest('hex') === sha256;
    }, deadline);

    if (!matches) {
      throw new AppError('CONFLICT', 'The uploaded file is incomplete.', 409, {
        reason: 'OBJECT_MISMATCH',
      });
    }
  }

  /** Own acquired streams even when open resolves after the request timed out.
   * Neither storage coordinates nor backend exception details escape here. */
  private async withStorageDeadline<T>(
    operation: (ownStream: (stream: Readable) => Readable) => Promise<T>,
    deadline: number,
  ): Promise<T> {
    let settled = false;
    let stream: Readable | undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new Error('evidence-storage-timeout');
      const expired = new Promise<never>((_resolve, reject) => {
        timeout = setTimeout(() => reject(new Error('evidence-storage-timeout')), remaining);
      });
      return await Promise.race([
        operation((opened) => {
          // A late backend stream can fail after the caller has already gone.
          // The iterator still observes read failures on the active path.
          opened.on('error', () => undefined);
          if (settled) {
            opened.destroy();
            throw new Error('evidence-storage-timeout');
          }
          stream = opened;
          return opened;
        }),
        expired,
      ]);
    } catch {
      throw new AppError(
        'DEPENDENCY_UNAVAILABLE',
        'Storage is unavailable. Try again shortly.',
        503,
      );
    } finally {
      settled = true;
      if (timeout) clearTimeout(timeout);
      stream?.destroy();
    }
  }

  /** The caller's own open case. 404 for "no profile", "no case" and "not
   *  yours" alike. */
  private async ownOpenCase(userId: string) {
    const kase = await this.prisma.client.verificationCase.findFirst({
      where: {
        providerProfile: { userId, deletedAt: null },
        state: { in: ['DRAFT', 'SUBMITTED', 'IN_REVIEW', 'ACTION_REQUIRED'] },
      },
      select: {
        id: true,
        state: true,
        providerProfileId: true,
        requirementsSnapshot: true,
      },
      orderBy: { createdAt: 'desc' },
    });
    if (!kase) throw notFound();
    return kase;
  }

  /**
   * A prepared asset the caller owns.
   *
   * Ownership derives through the CASE, not through ownerUserId: the case is
   * the thing a provider owns, and routing every check through it means a
   * future reviewer-side path cannot accidentally authorise by uploader.
   */
  private async ownPreparedAsset(userId: string, assetId: string) {
    const asset = await this.prisma.client.mediaAsset.findFirst({
      where: {
        id: assetId,
        visibility: 'RESTRICTED',
        verificationCase: { providerProfile: { userId, deletedAt: null } },
      },
      select: {
        id: true,
        storageKey: true,
        sizeBytes: true,
        sha256: true,
        scanState: true,
        createdAt: true,
        deletedAt: true,
        erasureStartedAt: true,
        retainUntil: true,
        uploadCompletedAt: true,
        uploadExpiresAt: true,
        verificationCaseId: true,
        pendingDocumentKind: true,
        pendingServiceCategoryId: true,
        verificationCase: { select: { state: true } },
      },
    });
    if (!asset || !asset.verificationCaseId || asset.deletedAt || asset.erasureStartedAt)
      throw notFound();
    return asset;
  }

  /** Remove a staging directory. Never throws: this runs on failure paths, and
   *  a cleanup error must not replace the error that caused it. */
  private async discard(dir: string): Promise<void> {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** A replacement supersedes exactly one (kind, category) slot. It consumes
 * no additional capacity, even when the live document limit is one. */
function countOtherLiveDocuments(
  db: Pick<PrismaTx, 'verificationDocument'>,
  caseId: string,
  kind: VerificationDocumentKind,
  serviceCategoryId: string | null,
) {
  return db.verificationDocument.count({
    where: {
      caseId,
      supersededAt: null,
      OR: [
        { kind: { not: kind } },
        { serviceCategoryId: { not: serviceCategoryId } },
        // A SQL inequality against a category excludes NULL, so include
        // uncategorized documents explicitly when replacing a licence.
        ...(serviceCategoryId === null ? [] : [{ serviceCategoryId: null }]),
      ],
    },
  });
}

/** Does the case's IMMUTABLE requirement snapshot ask for this document? */
function matchRequirement(
  snapshot: unknown,
  want: { kind: VerificationDocumentKind; serviceCategoryId: string | null },
): { serviceCategoryId: string | null } | null {
  const requirements = (snapshot as { requirements?: unknown } | null)?.requirements;
  if (!Array.isArray(requirements)) return null;

  for (const raw of requirements) {
    const req = raw as { kind?: unknown; serviceCategoryId?: unknown };
    if (req.kind !== want.kind) continue;
    const reqCategory = (req.serviceCategoryId as string | null) ?? null;

    // CATEGORY_LICENSE carries the trade it satisfies; every other kind must
    // NOT carry one. Both directions are checked, so a category cannot be
    // smuggled onto a kind that ignores it.
    if (want.kind === 'CATEGORY_LICENSE') {
      if (want.serviceCategoryId === null) return null;
      if (reqCategory !== want.serviceCategoryId) continue;
    } else if (want.serviceCategoryId !== null) {
      return null;
    }
    return { serviceCategoryId: reqCategory };
  }
  return null;
}

function toAppError(err: unknown): AppError {
  if (err instanceof EvidenceUploadError) {
    const status =
      err.code === 'TOO_LARGE'
        ? 413
        : err.code === 'UPLOAD_EXPIRED' || err.code === 'INCONSISTENT_STATE'
          ? 409
          : err.code === 'OBJECT_MISSING' || err.code === 'ASSET_DELETED'
            ? 404
            : 400;
    const code = status === 409 ? 'CONFLICT' : status === 404 ? 'NOT_FOUND' : 'VALIDATION_ERROR';
    // OBJECT_MISSING and ASSET_DELETED answer the generic 404 body, so a
    // caller cannot distinguish them from "no such asset".
    return status === 404
      ? notFound()
      : new AppError(code, err.message, status, { reason: err.code });
  }
  if (err instanceof AppError) return err;
  throw err;
}
