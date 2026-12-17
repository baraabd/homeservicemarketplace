import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type AddressInfo, type Server } from 'node:net';
import { Readable } from 'node:stream';
import {
  GetBucketAclCommand,
  GetObjectCommand,
  PutObjectCommand,
  type S3Client,
} from '@aws-sdk/client-s3';
import sharp from 'sharp';
import type { AppConfigService } from '../../config/app-config.service';
import { B2Objects } from '../../infrastructure/storage/b2-objects';
import { B2RestrictedStorageAdapter } from '../../infrastructure/storage/b2-storage.adapter';
import type { B2VersionStore } from '../../infrastructure/storage/b2-version-store';
import { readReceiptBytes } from '../money/manual-review/receipt-upload.service';
import { UnconfiguredMalwareScanner } from '../provider/verification/media/malware-scanner.port';
import { isAnnualReceiptReadable } from './annual-image';
import { ClamAvMalwareScanner } from '../provider/verification/media/clamav-scanner.adapter';
import { ShamCashReceiptService, type ReceiptUpload } from './shamcash-receipt.service';

// Keep this regression runnable without a B2 account, a database or a Docker daemon.
// The real ClamAV adapter speaks INSTREAM to a loopback peer. Only the B2 command
// transport and version persistence are simulated.
describe('Annual receipt scanning with a private B2 bucket', () => {
  const clean = 'stream: OK\0';
  let receipt: ReceiptUpload;
  let server: Server;
  let scans: Buffer[];
  let replies: string[];
  let scanner: ClamAvMalwareScanner;
  const config = {
    get: (name: string) => (name === 'STORAGE_DRIVER' ? 'b2' : undefined),
  } as AppConfigService;

  beforeAll(async () => {
    const image = await sharp({
      create: { width: 20, height: 12, channels: 3, background: '#126732' },
    })
      .withMetadata({ orientation: 6 })
      .png()
      .toBuffer();
    receipt = { buffer: image, mimetype: 'image/png', originalname: 'receipt.png' };
    server = createServer((socket) => {
      // These small PNGs fit a single clamd frame. Wait for its terminating zero.
      const command = Buffer.from('zINSTREAM\0');
      let wire = Buffer.alloc(0);
      socket.on('data', (data: Buffer) => {
        wire = Buffer.concat([wire, data]);
        if (wire.length < command.length + 4) return;
        const end = command.length + 4 + wire.readUInt32BE(command.length);
        if (wire.length < end + 4) return;
        if (!wire.subarray(0, command.length).equals(command) || wire.readUInt32BE(end) !== 0) {
          socket.destroy();
          return;
        }
        scans.push(wire.subarray(command.length + 4, end));
        socket.end(replies.shift() ?? '');
      });
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const values: Record<string, unknown> = {
      CLAMAV_HOST: '127.0.0.1',
      CLAMAV_PORT: (server.address() as AddressInfo).port,
      CLAMAV_TIMEOUT_MS: 2000,
    };
    // Standalone protocol peer. The remote gateway suite covers mutual TLS.
    scanner = new ClamAvMalwareScanner({ get: (name: string) => values[name] } as AppConfigService);
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  beforeEach(() => {
    scans = [];
    replies = [];
  });

  function fixture() {
    const versions: B2VersionStore = {
      begin: jest.fn().mockResolvedValue('claimed'),
      commit: jest.fn().mockResolvedValue(true),
      lookup: jest.fn().mockResolvedValue('scanned-version'),
      reserve: jest.fn(),
      release: jest.fn(),
      retire: jest.fn(),
      hasBinding: jest.fn(),
    };
    let stored: Buffer;
    const send = jest.fn(
      async (command: GetBucketAclCommand | PutObjectCommand | GetObjectCommand) => {
        if (command instanceof GetBucketAclCommand) {
          return {
            Owner: { ID: 'owner' },
            Grants: [{ Permission: 'FULL_CONTROL', Grantee: { ID: 'owner' } }],
          };
        }
        if (command instanceof PutObjectCommand && Buffer.isBuffer(command.input.Body)) {
          stored = command.input.Body;
          return { VersionId: 'scanned-version' };
        }
        if (command instanceof GetObjectCommand) {
          return {
            VersionId: command.input.VersionId,
            ContentLength: stored.length,
            Body: Readable.from(stored),
          };
        }
        throw new Error('Unexpected B2 command');
      },
    );
    const store = new B2Objects(async () => ({
      client: { send } as unknown as S3Client,
      bucket: 'private-bucket',
      bucketId: 'bucket-id',
      versions,
    }));
    const objects = new B2RestrictedStorageAdapter(config, {} as never, undefined, store);
    const service = new ShamCashReceiptService({} as never, {} as never, objects, scanner, config);
    return { service, objects, send, versions };
  }

  it('scans both representations and reads the exact private version with a matching digest', async () => {
    const { service, objects, send, versions } = fixture();
    replies.push(clean, clean);
    const saved = await service.store(receipt);
    expect(scans).toHaveLength(2);
    expect(scans[0]).toEqual(receipt.buffer);
    expect(scans[1]).not.toEqual(receipt.buffer);
    expect(saved.storageKey).toMatch(/^financial-receipts\/annual\//u);
    const digest = createHash('sha256')
      .update('hsm/restricted/' + saved.storageKey)
      .digest('hex');
    const key = 'hsm/restricted/' + digest;
    const put = send.mock.calls.find(([command]) => command instanceof PutObjectCommand);
    expect(put?.[0].input).toMatchObject({
      Bucket: 'private-bucket',
      Key: key,
      ACL: 'private',
      CacheControl: 'private, no-store',
      ContentLength: saved.sizeBytes,
    });
    expect(versions.commit).toHaveBeenCalledWith(digest, expect.any(String), 'scanned-version');
    expect(await readReceiptBytes(objects, saved)).toEqual(scans[1]);
    expect(versions.lookup).toHaveBeenCalledWith(digest);
    const get = send.mock.calls.find(([command]) => command instanceof GetObjectCommand);
    expect(get?.[0].input).toMatchObject({
      Bucket: 'private-bucket',
      Key: key,
      VersionId: 'scanned-version',
    });
    await expect(
      readReceiptBytes(objects, { ...saved, sha256: '0'.repeat(64) }),
    ).rejects.toMatchObject({ status: 404 });
  });

  function manualFixture(driver = 'b2') {
    const { objects, send } = fixture();
    const flags: Record<string, unknown> = {
      STORAGE_DRIVER: driver,
      ANNUAL_SHAMCASH_MANUAL_REVIEW: true,
    };
    const audit = { record: jest.fn() };
    const service = new ShamCashReceiptService(
      {} as never,
      audit as never,
      objects,
      new UnconfiguredMalwareScanner(),
      { get: (name: string) => flags[name] } as AppConfigService,
    );
    return { service, audit, objects, send };
  }

  it('retains only a normalized ShamCash image and never claims the manual image was scanned', async () => {
    const { service, audit, objects } = manualFixture();
    expect(service.scannerConfigured).toBe(false);
    expect(service.manualReviewEnabled).toBe(true);
    const saved = await service.store(receipt, true);
    const rendered = await readReceiptBytes(objects, saved);
    expect(rendered).not.toEqual(receipt.buffer);
    const metadata = await sharp(rendered).metadata();
    expect(metadata).toMatchObject({ width: 12, height: 20 });
    expect(metadata.exif).toBeUndefined();
    const db = {
      mediaAsset: { create: jest.fn(), update: jest.fn() },
      moneyManualReceiptVersion: { create: jest.fn().mockResolvedValue({ id: 'revision' }) },
    };
    await service.bind(db as never, 'owner', 'payment', saved);
    expect(db.mediaAsset.update.mock.calls[0][0].data).toMatchObject({
      scanState: 'PENDING',
      scannedAt: null,
    });
    expect(audit.record).toHaveBeenCalledTimes(1);
    expect(audit.record.mock.calls[0][0].type).toBe('MONEY_RECEIPT_UPLOADED');
    const asset = {
      ...saved,
      scanState: 'PENDING' as const,
      scanSignature: null,
      scannedAt: null,
      detectedMimeType: 'image/png',
    };
    expect(isAnnualReceiptReadable(asset, 'shamcash')).toBe(true);
    expect(isAnnualReceiptReadable(asset, 'different')).toBe(false);
    expect(isAnnualReceiptReadable({ ...asset, id: 'other' }, 'shamcash')).toBe(false);
    expect(isAnnualReceiptReadable({ ...asset, scanState: 'QUARANTINED' }, 'shamcash')).toBe(false);
    expect(isAnnualReceiptReadable({ ...asset, scannedAt: new Date() }, 'shamcash')).toBe(false);
  });

  it('blocks unauthorized fallback, malformed images and local storage with no scanner', async () => {
    const { service, send } = manualFixture();
    const local = manualFixture('local');
    expect(local.service.manualReviewEnabled).toBe(false);
    await expect(local.service.store(receipt, true)).rejects.toMatchObject({ status: 503 });
    await expect(service.store(receipt, false)).rejects.toMatchObject({ status: 503 });
    const png = receipt.buffer;
    const animationChunk = Buffer.concat([Buffer.alloc(4), Buffer.from('acTL'), Buffer.alloc(4)]);
    const animated = Buffer.concat([png.subarray(0, 8), animationChunk, png.subarray(8)]);
    for (const buffer of [png.subarray(0, 16), Buffer.concat([png, Buffer.alloc(1)]), animated]) {
      await expect(service.store({ ...receipt, buffer }, true)).rejects.toMatchObject({
        status: 400,
      });
    }
    expect(send).not.toHaveBeenCalled();
    expect(local.send).not.toHaveBeenCalled();
  });

  it.each([
    ['interrupted', ''],
    ['failed', 'stream: scanner ERROR\0'],
  ])(
    'keeps one normalized private version on an %s scan and automatically resumes scanning',
    async (_reason, reply) => {
      const { service, objects, send } = fixture();
      replies.push(reply, clean, clean);
      const pending = await service.store(receipt, true);
      expect(await service.checkScanner()).toBe(false);
      expect(pending.storageKey).toMatch(/^financial-receipts\/annual-rendered\//u);
      const rendered = await readReceiptBytes(objects, pending);
      expect(rendered).not.toEqual(receipt.buffer);
      expect((await sharp(rendered).metadata()).exif).toBeUndefined();
      expect(send.mock.calls.filter(([cmd]) => cmd instanceof PutObjectCommand)).toHaveLength(1);
      const scanned = await service.store(receipt, true);
      expect(scanned.storageKey).toMatch(/^financial-receipts\/annual\//u);
      expect(await service.checkScanner()).toBe(true);
      expect(scans).toHaveLength(3);
    },
  );

  it('refuses to store a clean receipt when B2 bucket privacy cannot be verified', async () => {
    const { service, send, versions } = fixture();
    replies.push(clean, clean);
    send.mockRejectedValueOnce(new Error('bucket ACL unavailable'));
    await expect(service.store(receipt)).rejects.toMatchObject({
      status: 503,
      details: { reason: 'STORAGE_UNAVAILABLE' },
    });
    expect(scans).toHaveLength(2);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toBeInstanceOf(GetBucketAclCommand);
    expect(versions.begin).not.toHaveBeenCalled();
  });

  it.each([
    { step: 'original', answers: ['stream: Test FOUND\0'], status: 400, reason: 'INVALID_RECEIPT' },
    {
      step: 're-encoded',
      answers: [clean, 'stream: Test FOUND\0'],
      status: 400,
      reason: 'INVALID_RECEIPT',
    },
    { step: 'interrupted', answers: [clean, ''], status: 503, reason: 'SCANNER_UNAVAILABLE' },
  ])('does not contact B2 when the $step scan fails', async ({ answers, status, reason }) => {
    const { service, send } = fixture();
    replies.push(...answers);
    await expect(service.store(receipt, status === 400)).rejects.toMatchObject({
      status,
      details: { reason },
    });
    expect(scans).toHaveLength(answers.length);
    expect(send).not.toHaveBeenCalled();
  });
});
