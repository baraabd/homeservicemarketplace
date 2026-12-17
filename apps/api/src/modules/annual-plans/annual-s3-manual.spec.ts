import { Readable } from 'node:stream';
import { buffer } from 'node:stream/consumers';
import { GetObjectCommand, PutObjectCommand, type S3Client } from '@aws-sdk/client-s3';
import sharp from 'sharp';
import type { AppConfigService } from '../../config/app-config.service';
import { S3RestrictedStorageAdapter } from '../../infrastructure/storage/s3-restricted-storage.adapter';
import { readReceiptBytes } from '../money/manual-review/receipt-upload.service';
import { UnconfiguredMalwareScanner } from '../provider/verification/media/malware-scanner.port';
import { AnnualQrStorage } from './annual-qr-storage';
import { ShamCashReceiptService } from './shamcash-receipt.service';

function fixture(overrides: Record<string, unknown> = {}) {
  const values: Record<string, unknown> = {
    STORAGE_DRIVER: 's3',
    S3_BUCKET: 'public',
    S3_PORTFOLIO_BUCKET: 'portfolio',
    S3_RESTRICTED_BUCKET: 'restricted',
    ANNUAL_SHAMCASH_MANUAL_REVIEW: true,
    ...overrides,
  };
  const config = { get: (name: string) => values[name] } as AppConfigService;
  const bytes = new Map<string, Buffer>();
  const send = jest.fn(async (command: GetObjectCommand | PutObjectCommand) => {
    const key = command.input.Key!;
    expect(command.input.Bucket).toBe('restricted');
    if (command instanceof PutObjectCommand) {
      expect(command.input).toMatchObject({ ACL: 'private', IfNoneMatch: '*' });
      bytes.set(key, await buffer(command.input.Body as Readable));
      return {};
    }
    if (key === '.hsm-storage-root.json') {
      const marker = {
        schema: 'hsm.storage-root/v1',
        namespace: 'restricted',
        rootId: '01234567-89ab-4def-abcd-0123456789ab',
        createdAt: new Date().toISOString(),
      };
      return { Body: { transformToString: async () => JSON.stringify(marker) } };
    }
    const body = bytes.get(key)!;
    return { Body: Readable.from([body]), ContentLength: body.length };
  });
  class Storage extends S3RestrictedStorageAdapter {
    protected createClient() {
      return { send } as unknown as S3Client;
    }
  }
  const objects = new Storage(config);
  const scanner = new UnconfiguredMalwareScanner();
  const receipts = new ShamCashReceiptService({} as never, {} as never, objects, scanner, config);
  return { receipts, objects, send, qr: new AnnualQrStorage('s3', objects, scanner) };
}

describe('Manual ShamCash on restricted S3', () => {
  it('uses the protected adapter for immutable receipts and QR images', async () => {
    const { receipts, objects, qr } = fixture();
    const source = await sharp({
      create: { width: 18, height: 24, channels: 3, background: '#126732' },
    })
      .withMetadata()
      .jpeg()
      .toBuffer();
    const file = { buffer: source, mimetype: 'image/jpeg', originalname: 'proof.jpg' };
    const saved = await receipts.store(file, true);
    const image = await readReceiptBytes(objects, saved);
    expect(image).not.toEqual(source);
    expect((await sharp(image).metadata()).exif).toBeUndefined();
    const result = await qr.upload(
      'data:image/jpeg;base64,' + source.toString('base64'),
      undefined,
      true,
    );
    expect(result.value).toMatch(/^s3-annual-qr:/u);
    expect(result.uri).toEqual('data:image/jpeg;base64,' + image.toString('base64'));
  });

  it('can fall back for receipt uploads without the legacy QR switch', () => {
    expect(fixture({ ANNUAL_SHAMCASH_MANUAL_REVIEW: false }).receipts.manualReviewEnabled).toBe(
      true,
    );
  });

  it.each([
    { S3_RESTRICTED_BUCKET: '' },
    { S3_RESTRICTED_BUCKET: 'public' },
    { S3_RESTRICTED_BUCKET: 'portfolio' },
    { S3_ENDPOINT: 'http://example.test' },
    { S3_ENDPOINT: 'https://test@example.test' },
  ])('refuses unprotected S3 profiles %o', (overrides) => {
    const { receipts, send } = fixture(overrides);
    expect(receipts.manualReviewEnabled).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });
});
