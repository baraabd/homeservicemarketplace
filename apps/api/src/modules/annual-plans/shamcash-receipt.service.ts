import type { AuthenticatedUser } from '../iam/authentication/types/authenticated-user';
import { activeWorker } from '../staff-work/work-policy';
import { Injectable, Inject, Optional } from '@nestjs/common';
import type { PrismaTx } from '@homeservicemarketplace/database';
import { createHash, randomUUID } from 'node:crypto';

import { AppConfigService } from '../../config/app-config.service';
import { TransactionRunner } from '../../infrastructure/prisma/transaction.runner';
import {
  RestrictedObjectStoragePort,
  RESTRICTED_OBJECT_STORAGE,
} from '../../infrastructure/storage/restricted-object-storage.port';
import { AppError } from '../../shared/errors/app-error';
import { TechnicalIncidentsService } from '../technical-monitor/technical-incidents.service';
import { AnnualReceiptScanner } from './annual-receipt-scanner';
import { AuditService } from '../iam/audit/audit.service';
import { hasCurrentAdminMembership } from '../iam/authorization/current-admin';
import { readReceiptBytes, writeReceiptBytes } from '../money/manual-review/receipt-upload.service';
import {
  invalidAnnualImage,
  isAnnualReceiptReadable,
  MANUAL_RECEIPT_PREFIX,
  canRenderPrivateReceipt,
  renderAnnualImage,
  validateAnnualImage,
} from './annual-image';
import { activeAnnualProvider } from './annual-provider';
import {
  MALWARE_SCANNER_PORT,
  MalwareScannerPort,
} from '../provider/verification/media/malware-scanner.port';
import {
  conflict,
  annualRails,
  annualBindingScope,
  MAX_RECEIPT_BYTES,
  missingProof,
} from './shamcash.policy';

export interface ReceiptUpload {
  buffer: Buffer;
  mimetype: string;
  originalname: string;
}
export interface StoredReceipt {
  id: string;
  storageKey: string;
  sizeBytes: number;
  sha256: string;
  declaredMimeType: string;
}

type ReceiptReadPurpose = 'preview' | 'analysis' | 'owner' | AuthenticatedUser;

function unavailable(reason: string) {
  return new AppError('DEPENDENCY_UNAVAILABLE', 'Private receipt processing is unavailable.', 503, {
    reason,
  });
}

@Injectable()
export class ShamCashReceiptService {
  private readonly screening: AnnualReceiptScanner;

  constructor(
    private readonly transactions: TransactionRunner,
    private readonly audit: AuditService,
    @Inject(RESTRICTED_OBJECT_STORAGE) private readonly objects: RestrictedObjectStoragePort,
    @Inject(MALWARE_SCANNER_PORT) scanner: MalwareScannerPort,
    @Optional() private readonly config?: AppConfigService,
    @Optional() incidents?: TechnicalIncidentsService,
  ) {
    this.screening = new AnnualReceiptScanner(scanner, incidents);
  }

  get manualReviewEnabled() {
    return canRenderPrivateReceipt(this.config, this.objects);
  }

  get scannerConfigured() {
    return this.screening.configured;
  }

  checkScanner() {
    return this.screening.check();
  }

  private async needsReview(assetId: string, bytes: Buffer, allowFallback: boolean) {
    const result = await this.screening.inspect(assetId, bytes);
    if (result === 'INFECTED') throw invalidAnnualImage();
    if (result === 'CLEAN') return false;
    if (!allowFallback || !this.manualReviewEnabled) throw unavailable('SCANNER_UNAVAILABLE');
    return true;
  }

  /** No external scanner or object-store work inside the payment transaction. */
  async store(file: ReceiptUpload | undefined, allowFallback = false): Promise<StoredReceipt> {
    if (!file || !Buffer.isBuffer(file.buffer)) throw invalidAnnualImage();
    const mime = validateAnnualImage({
      declaredMime: file.mimetype,
      bytes: file.buffer,
      filename: file.originalname,
      maxBytes: MAX_RECEIPT_BYTES,
    });
    const id = randomUUID();
    let manual = await this.needsReview(id, file.buffer, allowFallback);
    // Always decode and reconstruct. The original is never persisted, even
    // when the scanner goes offline between the two representations.
    const evidence = await renderAnnualImage(file.buffer, mime, MAX_RECEIPT_BYTES);
    if (!manual && !evidence.equals(file.buffer))
      manual = await this.needsReview(id, evidence, allowFallback);
    const prefix = manual ? MANUAL_RECEIPT_PREFIX : 'financial-receipts/annual/';
    const receipt = {
      id,
      storageKey: prefix + id + (mime === 'image/png' ? '.png' : '.jpg'),
      declaredMimeType: mime,
      sizeBytes: evidence.length,
      sha256: createHash('sha256').update(evidence).digest('hex'),
    };
    try {
      await writeReceiptBytes(this.objects, receipt.storageKey, receipt.declaredMimeType, evidence);
    } catch {
      throw unavailable('STORAGE_UNAVAILABLE');
    }
    return receipt;
  }

  async discardUncommitted(receipt: StoredReceipt) {
    // An ambiguous commit response must never delete evidence from a successful payment.
    const linked = await this.transactions.run((tx) =>
      tx.mediaAsset.findUnique({
        where: { id: receipt.id },
        select: { id: true },
      }),
    );
    if (!linked) await this.objects.deleteObject(receipt.storageKey);
  }

  async bind(tx: PrismaTx, userId: string, paymentIntentId: string, receipt: StoredReceipt) {
    // Database requires the intent and immutable receipt owner binding before finalization.
    await tx.mediaAsset.create({
      data: {
        ...receipt,
        ownerUserId: userId,
        purpose: 'FINANCIAL_RECEIPT',
        visibility: 'RESTRICTED',
      },
    });
    const submittedAt = new Date();
    const version = await tx.moneyManualReceiptVersion.create({
      data: {
        paymentIntentId,
        revision: 1,
        submittedAt,
        mediaAssetId: receipt.id,
      },
    });
    const manual = receipt.storageKey.startsWith(MANUAL_RECEIPT_PREFIX);
    await tx.mediaAsset.update({
      where: { id: receipt.id },
      data: {
        uploadCompletedAt: submittedAt,
        scanState: manual ? 'PENDING' : 'CLEAN',
        scannedAt: manual ? null : submittedAt,
        detectedMimeType: receipt.declaredMimeType,
      },
    });
    const metadata = { paymentIntentId, receiptVersionId: version.id };
    await this.audit.record(
      {
        type: 'MONEY_RECEIPT_UPLOADED',
        userId,
        metadata: manual ? { ...metadata, reason: 'ANNUAL_RENDERED_IMAGE' } : metadata,
      },
      tx,
    );
    if (!manual) await this.audit.record({ type: 'MONEY_RECEIPT_SCANNED', userId, metadata }, tx);
  }

  private async readable(tx: PrismaTx, userId: string, purpose: ReceiptReadPurpose, id: string) {
    const own = purpose === 'owner';
    if (typeof purpose !== 'string') {
      await activeWorker(tx, purpose, 'staff:finance:inspect');
      if (purpose.id !== userId) throw missingProof();
    } else if (!own && !(await hasCurrentAdminMembership(tx, userId))) throw missingProof();
    const receipt = await tx.moneyManualReceiptVersion.findFirst({
      where: {
        paymentIntentId: id,
        revision: 1,
        submittedAt: { not: null },
        paymentIntent: {
          ...(own ? { providerProfile: { ...activeAnnualProvider, userId } } : {}),
          method: { in: [...annualRails] },
          binding: annualBindingScope(),
          shamCashSubmission:
            typeof purpose === 'string'
              ? { isNot: null }
              : { status: 'pending_review', settlement: { recordedByUserId: { not: userId } } },
        },
        mediaAsset: {
          visibility: 'RESTRICTED',
          purpose: 'FINANCIAL_RECEIPT',
          scanState: { in: ['CLEAN', 'PENDING'] },
          uploadCompletedAt: { not: null },
          deletedAt: null,
          erasureStartedAt: null,
          detectedMimeType: { in: ['image/png', 'image/jpeg'] },
        },
      },
      include: {
        mediaAsset: true,
        paymentIntent: {
          select: {
            providerProfile: { select: { userId: true } },
            shamCashSubmission: { select: { methodId: true, receiptDigest: true } },
          },
        },
      },
    });
    const asset = receipt?.mediaAsset;
    const proof = receipt?.paymentIntent.shamCashSubmission;
    if (
      !asset?.sha256 ||
      !asset.detectedMimeType ||
      !asset.ownerUserId ||
      !proof ||
      proof.receiptDigest !== asset.sha256 ||
      !isAnnualReceiptReadable(asset, proof.methodId) ||
      (asset.ownerUserId === userId) !== own ||
      receipt?.paymentIntent.providerProfile.userId !== asset.ownerUserId
    )
      throw missingProof();
    // Authorize OCR before opening a private stream and again before releasing
    // its bytes. Recognition never counts as a financial inspection.
    if (purpose === 'analysis') {
      if (asset.scanState !== 'CLEAN') throw conflict('MANUAL_REVIEW_REQUIRED');
      const viewed = await tx.moneyManualReceiptInspection.findFirst({
        where: { reviewerUserId: userId, receiptId: receipt.id, sha256: asset.sha256 },
        select: { id: true },
      });
      if (!viewed) throw conflict('INSPECTION_REQUIRED');
    }
    return {
      receiptId: receipt.id,
      asset,
      contentType: asset.detectedMimeType,
      sha256: asset.sha256,
    };
  }

  inspectStaff(worker: AuthenticatedUser, id: string) {
    return this.read(worker.id, id, worker);
  }

  async inspect(reviewerUserId: string, id: string, purpose: 'preview' | 'analysis' = 'preview') {
    return this.read(reviewerUserId, id, purpose);
  }

  readOwn(userId: string, id: string) {
    return this.read(userId, id, 'owner');
  }

  private async read(userId: string, id: string, purpose: ReceiptReadPurpose) {
    const initial = await this.transactions.run((tx) => this.readable(tx, userId, purpose, id));
    const bytes = await readReceiptBytes(this.objects, initial.asset).catch(() => {
      throw missingProof();
    });
    await this.transactions.run(async (tx) => {
      // Re-read live membership and the evidence after a possibly slow private storage read.
      const current = await this.readable(tx, userId, purpose, id);
      if (
        current.sha256 !== initial.sha256 ||
        current.receiptId !== initial.receiptId ||
        current.asset.id !== initial.asset.id ||
        current.asset.ownerUserId !== initial.asset.ownerUserId ||
        current.asset.storageKey !== initial.asset.storageKey ||
        current.asset.sizeBytes !== initial.asset.sizeBytes ||
        current.asset.scanState !== initial.asset.scanState ||
        current.contentType !== initial.contentType
      )
        throw missingProof();
      if (purpose === 'analysis') return;
      // A provider opening their own proof can never satisfy reviewer inspection.
      if (purpose === 'owner') {
        await this.audit.record(
          {
            type: 'MONEY_RECEIPT_VIEWED',
            userId,
            metadata: {
              paymentIntentId: id,
              receiptVersionId: current.receiptId,
              purpose: 'OWNER',
            },
          },
          tx,
        );
        return;
      }
      const inspection = await tx.moneyManualReceiptInspection.create({
        data: { reviewerUserId: userId, receiptId: current.receiptId, sha256: current.sha256 },
      });
      await this.audit.record(
        {
          type: 'MONEY_RECEIPT_VIEWED',
          userId,
          metadata: {
            paymentIntentId: id,
            receiptVersionId: current.receiptId,
            receiptInspectionId: inspection.id,
          },
        },
        tx,
      );
    });
    return { bytes, contentType: initial.contentType };
  }
}
