import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { Prisma } from '@homeservicemarketplace/database';
import type { TransactionRunner } from '../../infrastructure/prisma/transaction.runner';
import type { RestrictedObjectStoragePort } from '../../infrastructure/storage/restricted-object-storage.port';
import type { AuditService } from '../iam/audit/audit.service';
import { SubscriptionActivationService } from '../money/domain/subscription-activation.service';
import type { LedgerService } from '../money/ledger/ledger.service';
import type { OutboxRepository } from '../../infrastructure/outbox/outbox.repository';
import {
  DeterministicTestScanner,
  UnconfiguredMalwareScanner,
} from '../provider/verification/media/malware-scanner.port';
import { isAnnualProofMismatch } from './shamcash.repository';
import { ShamCashReceiptService } from './shamcash-receipt.service';
import {
  annualCode,
  changeSchedule,
  decisionInput,
  proofInput,
  settlementInput,
} from './shamcash.policy';

describe('Annual plan payments', () => {
  const now = new Date('2027-01-02T00:00:00Z');
  const expiresAt = new Date('2027-05-01T00:00:00Z');
  const current = { planCode: 'pro_plus' as const, expiresAt };
  it('recognizes only the annual evidence guard violation, never another database failure', () => {
    const message = 'Annual proof lacks matching receipt, payment or decision';
    const failure = (text: string) =>
      new Prisma.PrismaClientUnknownRequestError(text, { clientVersion: 'test' });
    expect(isAnnualProofMismatch(failure('code: "23514", message: "' + message + '"'))).toBe(true);
    expect(isAnnualProofMismatch(failure('23514: a different check'))).toBe(false);
    expect(isAnnualProofMismatch(failure('23505: ' + message))).toBe(false);
    expect(isAnnualProofMismatch(new Error('23514: ' + message))).toBe(false);
  });

  it('preserves paid time on renewal or downgrade and starts expired terms immediately', () => {
    for (const plan of ['pro', 'pro_plus'] as const) {
      expect(changeSchedule(current, plan, now)).toEqual({
        replaceCurrent: false,
        startsAt: expiresAt,
      });
      expect(changeSchedule(current, plan, expiresAt)).toEqual({
        replaceCurrent: false,
        startsAt: expiresAt,
      });
    }
    expect(changeSchedule(current, 'business', now)).toEqual({
      replaceCurrent: true,
      startsAt: now,
    });
    expect(changeSchedule(null, 'pro', now)).toEqual({ replaceCurrent: false, startsAt: now });
    expect(annualCode('annual-pro-plus')).toBe('pro_plus');
    expect(() => annualCode('annual-basic')).toThrow();
    expect(() => annualCode('other-pro-plus')).toThrow();
  });

  it('refuses browser-supplied prices and review fields, invalid amounts or a missing rejection reason', () => {
    const input = {
      planCode: 'pro',
      planVersion: '2',
      gatewayVersion: '3',
      transactionRef: ' test-12 ',
    };
    expect(proofInput.parse(input)).toMatchObject({
      planVersion: 2,
      gatewayVersion: 3,
      transactionRef: 'TEST-12',
    });
    for (const patch of [
      { planCode: 'basic' },
      { transactionRef: '  ' },
      { planVersion: '-1' },
      { amountSyp: 1 },
      { status: 'approved' },
      { reviewerUserId: 'admin' },
    ]) {
      expect(proofInput.safeParse({ ...input, ...patch }).success).toBe(false);
    }
    expect(settlementInput.safeParse({ amountSyp: 1_800_000, transactionRef: 'REF' }).success).toBe(
      true,
    );
    expect(settlementInput.safeParse({ amountUsd: 80, transactionRef: 'REF' }).success).toBe(false);
    for (const amountSyp of [
      0,
      1.32,
      1_000_000_001,
      -1,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      '10',
    ]) {
      expect(settlementInput.safeParse({ amountSyp, transactionRef: 'REF' }).success).toBe(false);
    }
    expect(decisionInput.safeParse({ decision: 'reject', adminNote: '   ' }).success).toBe(false);
    expect(decisionInput.safeParse({ decision: 'approve', settlementId: 'forged' }).success).toBe(
      false,
    );
  });

  it.each(['jpeg', 'png'] as const)(
    'only stores scanned, re-encoded %s pixels and binds their digest',
    async (format) => {
      const buffer = await sharp({
        create: { width: 18, height: 24, channels: 3, background: '#126732' },
      })
        .withMetadata({ orientation: 6 })
        .toFormat(format)
        .toBuffer();
      const file = { mimetype: 'image/' + format, originalname: 'proof.' + format, buffer };
      const scanner = {
        scannerId: 'fixture',
        isRealScanner: true,
        scan: jest.fn(async (_input: { assetId: string; bytes: Uint8Array }) => ({
          scannerId: 'fixture',
          state: 'CLEAN' as const,
        })),
      };
      const putObjectFromBuffer = jest.fn(async ({ body }: { body: Buffer }) => Buffer.from(body));
      const service = new ShamCashReceiptService(
        {} as TransactionRunner,
        {} as AuditService,
        { putObjectFromBuffer } as unknown as RestrictedObjectStoragePort,
        scanner,
      );
      const stored = await service.store(file);
      const staged: Buffer = await putObjectFromBuffer.mock.results[0]!.value;
      expect(staged).not.toEqual(buffer);
      expect(scanner.scan).toHaveBeenNthCalledWith(1, {
        assetId: stored.id,
        bytes: buffer,
        signal: expect.any(AbortSignal),
      });
      expect(scanner.scan).toHaveBeenNthCalledWith(2, {
        assetId: stored.id,
        bytes: staged,
        signal: expect.any(AbortSignal),
      });
      const metadata = await sharp(staged).metadata();
      expect(metadata).toMatchObject({ format, width: 24, height: 18 });
      expect(metadata.exif).toBeUndefined();
      expect(stored).toMatchObject({
        sizeBytes: staged.length,
        declaredMimeType: file.mimetype,
        sha256: createHash('sha256').update(staged).digest('hex'),
      });
      scanner.scan
        .mockResolvedValueOnce({ scannerId: 'fixture', state: 'CLEAN' })
        .mockRejectedValueOnce(new Error('scanner unavailable'));
      await expect(service.store(file)).rejects.toMatchObject({ status: 503 });
      expect(putObjectFromBuffer).toHaveBeenCalledTimes(1);
    },
  );

  it('never sends a malformed image or an untrusted verdict to private storage', async () => {
    const putObjectFromBuffer = jest.fn();
    const file = {
      mimetype: 'image/jpeg',
      originalname: 'proof.jpeg',
      buffer: Buffer.from('ffd8ffe0ab00ffd9', 'hex'),
    };
    for (const scanner of [new UnconfiguredMalwareScanner(), new DeterministicTestScanner()]) {
      const service = new ShamCashReceiptService(
        {} as TransactionRunner,
        {} as AuditService,
        { putObjectFromBuffer } as unknown as RestrictedObjectStoragePort,
        scanner,
      );
      expect(service.scannerConfigured).toBe(false);
      await expect(service.store(file)).rejects.toMatchObject({ status: 503 });
      await expect(service.store({ ...file, buffer: Buffer.from('broken') })).rejects.toMatchObject(
        { status: 400 },
      );
      await expect(service.store({ ...file, mimetype: 'image/png' })).rejects.toMatchObject({
        status: 400,
      });
    }
    expect(putObjectFromBuffer).not.toHaveBeenCalled();
  });

  it('does not backdate an annual period before the independent confirmation', async () => {
    const run = jest.fn();
    const service = new SubscriptionActivationService(
      { run } as unknown as TransactionRunner,
      {} as LedgerService,
      {} as OutboxRepository,
    );
    await expect(
      service.confirmAndActivate({
        paymentIntentId: 'payment',
        idempotencyKey: 'annual_payment_example',
        source: 'MANUAL_REVIEW',
        externalConfirmationId: 'manual',
        amountMinor: 100n,
        currency: 'SYP',
        confirmedAt: expiresAt,
        periodStartsAt: now,
        receiptMediaAssetId: 'asset',
        reviewerUserId: 'reviewer',
        ledgerAccounts: { debitAccountId: 'cash', creditAccountId: 'income' },
      }),
    ).rejects.toMatchObject({ status: 400 });
    expect(run).not.toHaveBeenCalled();
  });
});
