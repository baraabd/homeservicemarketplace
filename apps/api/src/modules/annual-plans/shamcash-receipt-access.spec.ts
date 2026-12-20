import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { UnconfiguredMalwareScanner } from '../provider/verification/media/malware-scanner.port';
import { MANUAL_RECEIPT_PREFIX } from './annual-image';
import { ShamCashReceiptService } from './shamcash-receipt.service';

function fixture(manual = false) {
  const bytes = Buffer.from('receipt pixels');
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const mediaAsset = {
    id: 'media',
    ownerUserId: 'owner',
    storageKey: (manual ? MANUAL_RECEIPT_PREFIX : 'financial-receipts/annual/') + 'media.png',
    sizeBytes: bytes.length,
    sha256,
    declaredMimeType: 'image/png',
    detectedMimeType: 'image/png',
    scanState: manual ? 'PENDING' : 'CLEAN',
    scannedAt: manual ? null : new Date(),
    scanSignature: null,
  };
  const receipt = {
    id: 'revision',
    mediaAsset,
    paymentIntent: {
      providerProfile: { userId: 'owner' },
      shamCashSubmission: { methodId: 'shamcash', receiptDigest: sha256 },
    },
  };
  const inspection = {
    findFirst: jest.fn().mockResolvedValue(null),
    create: jest.fn().mockResolvedValue({ id: 'inspection' }),
  };
  const membership = jest.fn().mockResolvedValue({ roleId: 'admin' });
  const lookup = jest.fn().mockResolvedValue(receipt);
  const tx = {
    userRole: { findFirst: membership },
    moneyManualReceiptVersion: { findFirst: lookup },
    moneyManualReceiptInspection: inspection,
  };
  const audit = jest.fn();
  const openReadStream = jest.fn(async () => Readable.from([bytes]));
  const service = new ShamCashReceiptService(
    { run: (fn: (value: typeof tx) => unknown) => fn(tx) } as never,
    { record: audit } as never,
    { openReadStream } as never,
    new UnconfiguredMalwareScanner(),
  );
  return { service, bytes, receipt, membership, lookup, inspection, openReadStream, audit };
}

describe('Annual receipt access across private storage reads', () => {
  it.each([
    { manual: true, reason: 'MANUAL_REVIEW_REQUIRED' },
    { manual: false, reason: 'INSPECTION_REQUIRED' },
  ])('checks $reason before fetching bytes for OCR', async ({ manual, reason }) => {
    const { service, openReadStream, inspection } = fixture(manual);
    await expect(service.inspect('reviewer', 'payment', 'analysis')).rejects.toMatchObject({
      status: 409,
      details: { reason },
    });
    expect(openReadStream).not.toHaveBeenCalled();
    expect(inspection.create).not.toHaveBeenCalled();
  });

  it('only analyzes a clean receipt inspected by the same reviewer for the same digest', async () => {
    const { service, receipt, inspection, bytes } = fixture();
    inspection.findFirst.mockResolvedValue({ id: 'inspection' });
    await expect(service.inspect('reviewer', 'payment', 'analysis')).resolves.toEqual({
      bytes,
      contentType: 'image/png',
    });
    expect(inspection.findFirst).toHaveBeenCalledWith({
      where: {
        reviewerUserId: 'reviewer',
        receiptId: 'revision',
        sha256: receipt.mediaAsset.sha256,
      },
      select: { id: true },
    });
    expect(inspection.create).not.toHaveBeenCalled();
  });

  it('keeps an owner preview distinct from a financial inspection', async () => {
    const { service, openReadStream, inspection, bytes } = fixture(true);
    await expect(service.readOwn('other', 'payment')).rejects.toMatchObject({ status: 404 });
    await expect(service.inspect('owner', 'payment')).rejects.toMatchObject({ status: 404 });
    expect(openReadStream).not.toHaveBeenCalled();
    await expect(service.readOwn('owner', 'payment')).resolves.toMatchObject({ bytes });
    expect(inspection.create).not.toHaveBeenCalled();
  });

  it('stops a preview when reviewer membership ends during the read', async () => {
    const { service, membership, inspection, openReadStream, audit } = fixture();
    membership.mockResolvedValueOnce({ roleId: 'admin' }).mockResolvedValueOnce(null);
    await expect(service.inspect('reviewer', 'payment')).rejects.toMatchObject({ status: 404 });
    expect(openReadStream).toHaveBeenCalledTimes(1);
    expect(inspection.create).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it('does not inspect a replaced asset even if the image digest is unchanged', async () => {
    const { service, receipt, lookup, inspection, audit } = fixture();
    lookup.mockResolvedValueOnce(receipt).mockResolvedValueOnce({
      ...receipt,
      mediaAsset: {
        ...receipt.mediaAsset,
        id: 'replacement',
        storageKey: 'financial-receipts/annual/replacement.png',
      },
    });
    await expect(service.inspect('reviewer', 'payment')).rejects.toMatchObject({ status: 404 });
    expect(inspection.create).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });
});
