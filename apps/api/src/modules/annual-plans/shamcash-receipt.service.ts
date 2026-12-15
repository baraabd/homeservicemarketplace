import { Injectable, Inject } from '@nestjs/common';
import type { PrismaTx } from '@homeservicemarketplace/database';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { TransactionRunner } from '../../infrastructure/prisma/transaction.runner';
import {
  RestrictedObjectStoragePort,
  RESTRICTED_OBJECT_STORAGE,
} from '../../infrastructure/storage/restricted-object-storage.port';
import { AppError } from '../../shared/errors/app-error';
import { AuditService } from '../iam/audit/audit.service';
import { hasCurrentAdminMembership } from '../iam/authorization/current-admin';
import { readReceiptBytes } from '../money/manual-review/receipt-upload.service';
import { validateEvidenceBytes } from '../provider/verification/media/evidence-validation';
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

function invalid() {
  return new AppError('VALIDATION_ERROR', 'A valid JPEG or PNG receipt is required.', 400, {
    reason: 'INVALID_RECEIPT',
  });
}
function unavailable(reason: string) {
  return new AppError('DEPENDENCY_UNAVAILABLE', 'Private receipt processing is unavailable.', 503, {
    reason,
  });
}

@Injectable()
export class ShamCashReceiptService {
  constructor(
    private readonly transactions: TransactionRunner,
    private readonly audit: AuditService,
    @Inject(RESTRICTED_OBJECT_STORAGE) private readonly objects: RestrictedObjectStoragePort,
    @Inject(MALWARE_SCANNER_PORT) private readonly scanner: MalwareScannerPort,
  ) {}

  get ready() {
    return this.scanner.isRealScanner && this.scanner.scannerId !== 'deterministic-test';
  }

  private async requireClean(assetId: string, bytes: Buffer) {
    const result = await this.scanner.scan({ assetId, bytes }).catch(() => null);
    if (result?.state === 'INFECTED') throw invalid();
    if (result?.state !== 'CLEAN' || result.scannerId !== this.scanner.scannerId)
      throw unavailable('SCANNER_UNAVAILABLE');
  }

  /** No external scanner or object-store work inside the payment transaction. */
  async store(file: ReceiptUpload | undefined): Promise<StoredReceipt> {
    if (!file || !Buffer.isBuffer(file.buffer)) throw invalid();
    const validation = validateEvidenceBytes({
      declaredMime: file.mimetype,
      bytes: file.buffer,
      filename: file.originalname,
      maxBytes: MAX_RECEIPT_BYTES,
    });
    if (!validation.ok || validation.detected === 'application/pdf') throw invalid();
    if (!this.ready) throw unavailable('SCANNER_UNAVAILABLE');
    const id = randomUUID();
    await this.requireClean(id, file.buffer);
    const sharp = await import('sharp').then((mod) => mod.default).catch(() => null);
    if (!sharp) throw unavailable('DECODER_UNAVAILABLE');

    // Only the server-rendered, single-frame receipt becomes immutable evidence.
    // Preserve orientation but discard original metadata and embedded content.
    const image = sharp(file.buffer, {
      limitInputPixels: 16_000_000,
      failOn: 'warning',
      animated: true,
    });
    const extension = validation.detected === 'image/png' ? 'png' : 'jpg';
    const metadata = await image.metadata().catch(() => null);
    if (
      !metadata ||
      (metadata.pages ?? 1) !== 1 ||
      metadata.format !== (extension === 'png' ? 'png' : 'jpeg')
    )
      throw invalid();
    const pixels = image.timeout({ seconds: 3 }).autoOrient();
    const encoded =
      extension === 'png' ? pixels.png() : pixels.jpeg({ quality: 95, chromaSubsampling: '4:4:4' });
    const evidence = await encoded.toBuffer().catch(() => null);
    if (!evidence?.length || evidence.length > MAX_RECEIPT_BYTES) throw invalid();
    if (!evidence.equals(file.buffer)) await this.requireClean(id, evidence);

    const receipt = {
      id,
      storageKey: 'financial-receipts/annual/' + id + '.' + extension,
      declaredMimeType: validation.detected,
      sizeBytes: evidence.length,
      sha256: createHash('sha256').update(evidence).digest('hex'),
    };
    const directory = await mkdtemp(join(tmpdir(), 'hsm-shamcash-'));
    try {
      const sourcePath = join(directory, 'receipt');
      await writeFile(sourcePath, evidence, { mode: 0o600, flag: 'wx' });
      await this.objects
        .putObjectFromFile({
          key: receipt.storageKey,
          sourcePath,
          sizeBytes: receipt.sizeBytes,
          contentType: receipt.declaredMimeType,
        })
        .catch(() => {
          throw unavailable('STORAGE_UNAVAILABLE');
        });
    } finally {
      await rm(directory, { force: true, recursive: true });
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
    await tx.mediaAsset.update({
      where: { id: receipt.id },
      data: {
        uploadCompletedAt: submittedAt,
        scanState: 'CLEAN',
        scannedAt: submittedAt,
        detectedMimeType: receipt.declaredMimeType,
      },
    });
    for (const type of ['MONEY_RECEIPT_UPLOADED', 'MONEY_RECEIPT_SCANNED'] as const) {
      await this.audit.record(
        { type, userId, metadata: { paymentIntentId, receiptVersionId: version.id } },
        tx,
      );
    }
  }

  private async readable(tx: PrismaTx, reviewerUserId: string, id: string) {
    if (!(await hasCurrentAdminMembership(tx, reviewerUserId))) throw missingProof();
    const receipt = await tx.moneyManualReceiptVersion.findFirst({
      where: {
        paymentIntentId: id,
        revision: 1,
        submittedAt: { not: null },
        paymentIntent: {
          method: { in: [...annualRails] },
          binding: annualBindingScope(),
          shamCashSubmission: { isNot: null },
        },
        mediaAsset: {
          visibility: 'RESTRICTED',
          purpose: 'FINANCIAL_RECEIPT',
          scanState: 'CLEAN',
          uploadCompletedAt: { not: null },
          deletedAt: null,
          erasureStartedAt: null,
          detectedMimeType: { in: ['image/png', 'image/jpeg'] },
        },
      },
      include: {
        mediaAsset: true,
        paymentIntent: { select: { providerProfile: { select: { userId: true } } } },
      },
    });
    const asset = receipt?.mediaAsset;
    if (
      !asset?.sha256 ||
      !asset.detectedMimeType ||
      !asset.ownerUserId ||
      asset.ownerUserId === reviewerUserId ||
      receipt?.paymentIntent.providerProfile.userId !== asset.ownerUserId
    )
      throw missingProof();
    return {
      receiptId: receipt.id,
      asset,
      contentType: asset.detectedMimeType,
      sha256: asset.sha256,
    };
  }

  async inspect(reviewerUserId: string, id: string, purpose: 'preview' | 'analysis' = 'preview') {
    const initial = await this.transactions.run((tx) => this.readable(tx, reviewerUserId, id));
    const bytes = await readReceiptBytes(this.objects, initial.asset).catch(() => {
      throw missingProof();
    });
    await this.transactions.run(async (tx) => {
      // Re-read live membership and the evidence after a possibly slow private storage read.
      const current = await this.readable(tx, reviewerUserId, id);
      if (current.sha256 !== initial.sha256 || current.receiptId !== initial.receiptId)
        throw missingProof();
      if (purpose === 'analysis') {
        // Recognition is never a substitute for opening the image. A failed
        // OCR request must not record a financial inspection for approval.
        const viewed = await tx.moneyManualReceiptInspection.findFirst({
          where: { reviewerUserId, receiptId: current.receiptId, sha256: current.sha256 },
          select: { id: true },
        });
        if (!viewed) throw conflict('INSPECTION_REQUIRED');
        return;
      }
      const inspection = await tx.moneyManualReceiptInspection.create({
        data: { reviewerUserId, receiptId: current.receiptId, sha256: current.sha256 },
      });
      await this.audit.record(
        {
          type: 'MONEY_RECEIPT_VIEWED',
          userId: reviewerUserId,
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
