import { Injectable, Inject, Logger } from '@nestjs/common';
import type { PrismaTx } from '@homeservicemarketplace/database';

import { lockAuthAccount } from '../../../infrastructure/persistence/iam/auth-account-lock';
import { lockPlatformSettings } from '../../../infrastructure/persistence/settings/platform-setting-lock';
import { PrismaService } from '../../../infrastructure/prisma/prisma.service';
import { TransactionRunner } from '../../../infrastructure/prisma/transaction.runner';
import {
  RESTRICTED_OBJECT_STORAGE,
  RestrictedObjectStoragePort,
} from '../../../infrastructure/storage/restricted-object-storage.port';
import { AppError } from '../../../shared/errors/app-error';
import { renderPrivateImage } from '../../../shared/render-private-image';
import { AuditService } from '../../iam/audit/audit.service';
import { hasCurrentAdminMembership } from '../../iam/authorization/current-admin';
import { JoiningIdentityService } from '../../provider/verification/case/joining-identity.service';
import { readStoredEvidence } from '../../provider/verification/media/evidence-storage';
import { validateEvidenceBytes } from '../../provider/verification/media/evidence-validation';
import {
  IDENTITY_SCAN_MODE_KEY,
  readIdentityScanMode,
} from '../../provider/verification/media/identity-scan-mode';
import {
  manualDocumentSelect,
  manualMediaSelect,
  canInspectManualImage,
  manualReviewStatus,
} from '../../provider/verification/media/manual-identity-policy';
import { VerificationSettingsService } from '../../provider/verification/verification-settings.service';

export const MANUAL_REVIEW_PERMISSIONS = [
  'verification:decide',
  'verification:evidence:view',
] as const;
const PREVIEW_TTL_MS = 10 * 60_000;
const hidden = () => new AppError('NOT_FOUND', 'Document unavailable.', 404);
const invalidImage = () =>
  new AppError('VALIDATION_ERROR', 'A valid static identity image is required.', 422);

@Injectable()
export class ManualIdentityReviewService {
  private readonly log = new Logger(ManualIdentityReviewService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly transactions: TransactionRunner,
    @Inject(RESTRICTED_OBJECT_STORAGE) private readonly objects: RestrictedObjectStoragePort,
    private readonly settings: VerificationSettingsService,
    private readonly joining: JoiningIdentityService,
    private readonly audit: AuditService,
  ) {}

  private async load(db: PrismaTx, actorId: string, id: string) {
    if (!(await hasCurrentAdminMembership(db, actorId, MANUAL_REVIEW_PERMISSIONS)))
      throw new AppError('FORBIDDEN', 'Review access required.', 403);
    if ((await readIdentityScanMode(db)) !== 'MANUAL') throw hidden();
    const doc = await db.verificationDocument.findUnique({
      where: { id },
      select: {
        ...manualDocumentSelect,
        caseId: true,
        updatedAt: true,
        case: {
          select: { state: true, providerProfile: { select: { userId: true, deletedAt: true } } },
        },
        mediaAsset: {
          select: {
            ...manualMediaSelect,
            storageKey: true,
            originalFilename: true,
            updatedAt: true,
          },
        },
      },
    });
    const owner = doc?.case.providerProfile;
    if (!doc || !owner?.userId || owner.deletedAt || owner.userId === actorId) throw hidden();
    const status = manualReviewStatus(doc, doc.caseId, owner.userId, new Date());
    if (!canInspectManualImage(doc.case.state, status)) throw hidden();
    return { doc, status };
  }

  /** Lock in the same order as the wizard, then recheck the full eligibility
   * predicate. Neither network I/O nor image decoding occurs under a lock. */
  private async locked(tx: PrismaTx, actorId: string, id: string) {
    await lockAuthAccount(tx, actorId);
    await lockPlatformSettings(tx, [IDENTITY_SCAN_MODE_KEY]);
    await tx.$queryRaw`SELECT p.id FROM "ProviderProfile" p
      JOIN "VerificationCase" c ON c."providerProfileId"=p.id
      JOIN "VerificationDocument" d ON d."caseId"=c.id WHERE d.id=${id} FOR UPDATE OF p`;
    await tx.$queryRaw`SELECT c.id FROM "VerificationCase" c JOIN "VerificationDocument" d
        ON d."caseId"=c.id WHERE d.id=${id} FOR UPDATE OF c`;
    await tx.$queryRaw`SELECT d.id FROM "VerificationDocument" d JOIN "MediaAsset" a
        ON a.id=d."mediaAssetId" WHERE d.id=${id} FOR UPDATE OF d,a`;
    return this.load(tx, actorId, id);
  }

  async preview(actorId: string, id: string): Promise<Buffer> {
    try {
      return await this.renderPreview(actorId, id);
    } catch (error) {
      // Log denied attempts outside any transaction that just rolled back.
      // An audit outage must neither disclose the file nor reveal its existence.
      await this.recordDenial(actorId, id);
      throw error;
    }
  }

  private async recordDenial(actorId: string, id: string) {
    try {
      const doc = await this.prisma.client.verificationDocument.findUnique({
        where: { id },
        select: { caseId: true, mediaAssetId: true },
      });
      if (doc)
        await this.prisma.client.verificationAccessLog.create({
          data: {
            ...doc,
            actorUserId: actorId,
            action: 'MANUAL_PREVIEW',
            outcome: 'DENIED_MANUAL_PREVIEW',
          },
        });
    } catch {
      this.log.error({ msg: 'evidence.audit.write_failed', outcome: 'DENIED_MANUAL_PREVIEW' });
    }
  }

  private async renderPreview(actorId: string, id: string) {
    const { doc } = await this.load(this.prisma.client, actorId, id);
    const asset = doc.mediaAsset;
    const { maxBytes } = await this.settings.evidenceLimits();
    if (asset.sizeBytes > maxBytes) throw invalidImage();
    const bytes = await readStoredEvidence(this.objects, asset);
    const checked = validateEvidenceBytes({
      bytes,
      maxBytes,
      declaredMime: asset.detectedMimeType ?? '',
      filename: asset.originalFilename,
    });
    if (!checked.ok || checked.detected === 'application/pdf') throw invalidImage();
    const rendered = await renderPrivateImage(
      bytes,
      checked.detected,
      maxBytes,
      invalidImage,
      'image/jpeg',
    );
    await this.transactions.run(async (tx) => {
      const { doc: current } = await this.locked(tx, actorId, id);
      if (
        current.mediaAssetId !== doc.mediaAssetId ||
        current.caseId !== doc.caseId ||
        current.mediaAsset.sha256 !== asset.sha256 ||
        current.mediaAsset.storageKey !== asset.storageKey ||
        current.updatedAt.getTime() !== doc.updatedAt.getTime() ||
        current.mediaAsset.updatedAt.getTime() !== asset.updatedAt.getTime()
      )
        throw hidden();
      await tx.verificationAccessLog.create({
        data: {
          actorUserId: actorId,
          caseId: doc.caseId,
          mediaAssetId: doc.mediaAssetId,
          action: 'MANUAL_PREVIEW',
          outcome: 'GRANTED_REVIEWER',
          createdAt: new Date(),
        },
      });
    });
    return rendered;
  }

  async confirm(actorId: string, id: string) {
    return this.transactions.run(async (tx) => {
      const { doc, status } = await this.locked(tx, actorId, id);
      if (status === 'CONFIRMED') return { confirmed: true };
      const now = new Date();
      const preview = await tx.verificationAccessLog.findFirst({
        where: {
          actorUserId: actorId,
          caseId: doc.caseId,
          mediaAssetId: doc.mediaAssetId,
          action: 'MANUAL_PREVIEW',
          outcome: 'GRANTED_REVIEWER',
          createdAt: {
            gte: new Date(
              Math.max(
                now.getTime() - PREVIEW_TTL_MS,
                doc.updatedAt.getTime(),
                doc.mediaAsset.updatedAt.getTime(),
              ),
            ),
            lte: now,
          },
        },
        select: { id: true },
      });
      if (!preview)
        throw new AppError('CONFLICT', 'Open the current preview before confirming.', 409);
      await tx.verificationDocument.update({
        where: { id },
        data: {
          manualReviewedAt: now,
          manualReviewerId: actorId,
          manualReviewAssetId: doc.mediaAssetId,
        },
      });
      await this.audit.record(
        {
          type: 'VERIFICATION_IMAGE_REVIEWED',
          userId: actorId,
          metadata: { caseId: doc.caseId, assetId: doc.mediaAssetId },
        },
        tx,
      );
      if (doc.case.state === 'DRAFT') await this.joining.resumeSubmission(tx, doc.caseId);
      return { confirmed: true };
    });
  }
}
