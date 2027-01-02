import { Readable } from 'node:stream';
import sharp from 'sharp';
import type { AppConfigService } from '../../config/app-config.service';
import type { PrismaService } from '../../infrastructure/prisma/prisma.service';
import type { RestrictedObjectStoragePort } from '../../infrastructure/storage/restricted-object-storage.port';
import { ShamCashReceiptService } from './shamcash-receipt.service';
import { AnnualCatalogService } from './annual-catalog.service';
import { gatewaySchema, methodSchema } from './annual-plan-policy';
import { qrReference } from './annual-qr-reference';

jest.mock('./annual-plan-resolver', () => ({
  ...jest.requireActual('./annual-plan-resolver'),
  readAnnualPlans: async () => [],
  resolveAnnualMembership: async () => ({}),
}));

const qrImageUrl =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAD0lEQVQIHQEEAPv/AAAAAAAEAAEvUrSNAAAAAElFTkSuQmCC';
const bytes = Buffer.from(qrImageUrl.split(',')[1], 'base64');
const config = {
  version: 1,
  enabled: true,
  recipientLabel: 'Marketplace',
  qrImageUrl,
  instructionsAr: '',
  instructionsEn: '',
};
const method = {
  ...config,
  id: '',
  version: 0,
  countryCode: 'SY',
  nameAr: 'تحويل',
  nameEn: 'Transfer',
  kind: 'QR',
  checkoutUrl: '',
  officeAddress: '',
  officePhotos: [],
};
const reason = 'Update QR image';

function fixture(driver = 'b2', manual = false) {
  let stored: Buffer = bytes;
  let inTransaction = false;
  const objects = {
    putObjectFromBuffer: jest.fn(async ({ body }: { body: Buffer }) => {
      stored = body;
      expect(inTransaction).toBe(false);
    }),
    openReadStream: jest.fn(async () => {
      expect(inTransaction).toBe(false);
      return Readable.from([stored]);
    }),
    deleteObject: jest.fn(async () => {
      expect(inTransaction).toBe(false);
    }),
  };
  const scanner = {
    scan: jest.fn().mockResolvedValue({ state: 'CLEAN', scannerId: 'clamd' }),
    scannerId: 'clamd',
    isRealScanner: true,
  };
  const db = {
    $queryRaw: jest.fn().mockResolvedValue([{ ready: true }]),
    userRole: { findFirst: jest.fn().mockResolvedValue({ roleId: 'admin' }) },
    storeMembership: { findFirst: jest.fn().mockResolvedValue(null) },
    providerProfile: {
      findFirst: jest.fn().mockResolvedValue({ id: 'provider', serviceAreaCountryCode: 'SY' }),
    },
    shamCashGatewayConfig: {
      findUnique: jest.fn().mockResolvedValue({ version: 1, value: config }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    annualPaymentMethod: {
      create: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn(),
    },
    annualPlanAudit: { create: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
  };
  const client = {
    ...db,
    $transaction: async (run: (tx: typeof db) => Promise<unknown>) => {
      inTransaction = true;
      try {
        return await run(db);
      } finally {
        inTransaction = false;
      }
    },
  };
  const flags: Record<string, unknown> = {
    STORAGE_DRIVER: driver,
    ANNUAL_SHAMCASH_MANUAL_REVIEW: manual,
  };
  const env = { get: (name: string) => flags[name] } as AppConfigService;
  const service = new AnnualCatalogService(
    { client } as unknown as PrismaService,
    env,
    { checkScanner: async () => scanner.isRealScanner } as ShamCashReceiptService,
    objects as unknown as RestrictedObjectStoragePort,
    scanner,
  );
  return { service, db, objects, scanner };
}

describe('private annual QR destinations', () => {
  it('never hydrates external payment destinations during a store commitment', async () => {
    const { service, db, objects } = fixture();
    db.storeMembership.findFirst.mockResolvedValue({ id: 'store' });
    expect(await service.providerCatalog('provider')).toMatchObject({
      storeLocked: true,
      methods: [],
      shamCash: { enabled: false, qrImageUrl: '' },
    });
    expect(db.annualPaymentMethod.findMany).not.toHaveBeenCalled();
    expect(objects.openReadStream).not.toHaveBeenCalled();
  });

  it('scans and verifies a private image, redacts audits and reads only for entitled catalogs', async () => {
    const { service, db, objects, scanner } = fixture();
    const response = await service.updateGateway('admin', { config, reason });
    expect(response).toEqual({ ...config, version: 2 });
    const { data } = db.shamCashGatewayConfig.updateMany.mock.calls[0][0];
    const asset = qrReference(data.value.qrImageUrl);
    expect(asset?.storageKey).toMatch(/^financial-receipts\/annual-qr\/[a-f0-9-]+\.png$/u);
    expect(scanner.scan).toHaveBeenCalledWith({ assetId: expect.any(String), bytes });
    expect(objects.putObjectFromBuffer).toHaveBeenCalledWith({
      key: asset?.storageKey,
      body: bytes,
      contentType: 'image/png',
      sizeBytes: bytes.length,
    });
    expect(objects.openReadStream).toHaveBeenCalledWith(asset?.storageKey, {
      sizeBytes: bytes.length,
    });
    expect(JSON.stringify(db.annualPlanAudit.create.mock.calls)).not.toMatch(
      /data:image|b2-annual-qr/u,
    );
    expect(gatewaySchema.safeParse(data.value).success).toBe(false);
    expect(methodSchema.safeParse({ ...method, qrImageUrl: data.value.qrImageUrl }).success).toBe(
      false,
    );
    db.shamCashGatewayConfig.findUnique.mockResolvedValue(data);
    objects.openReadStream.mockClear();
    db.providerProfile.findFirst.mockResolvedValueOnce({
      id: 'provider',
      serviceAreaCountryCode: 'SA',
    });
    expect((await service.providerCatalog('provider')).shamCash.qrImageUrl).toBe('');
    expect(objects.openReadStream).not.toHaveBeenCalled();
    const visible = await service.providerCatalog('provider');
    expect(visible.shamCash).toEqual(response);
    expect(visible.methods[0].qrImageUrl).toBe(qrImageUrl);
    expect(objects.openReadStream).toHaveBeenCalledTimes(1);
    expect((await service.adminCatalog()).shamCash).toEqual(response);
    await service.updateGateway('admin', { config: response, reason });
    expect(objects.putObjectFromBuffer).toHaveBeenCalledTimes(1);
    await service.updateGateway('admin', {
      config: { ...response, qrImageUrl: 'https://example.test/qr.png' },
      reason,
    });
    expect(objects.deleteObject).toHaveBeenCalledWith(asset?.storageKey);
  });

  it('keeps new country-specific methods private and verifies each catalog read', async () => {
    const { service, db, objects } = fixture();
    const created = await service.saveMethod('admin', { method, reason });
    const { data } = db.annualPaymentMethod.create.mock.calls[0][0];
    expect(qrReference(data.value.qrImageUrl)).not.toBeNull();
    db.annualPaymentMethod.findMany.mockResolvedValue([data]);
    expect((await service.adminCatalog()).methods).toEqual([created]);
    objects.openReadStream.mockResolvedValueOnce(Readable.from([Buffer.alloc(bytes.length)]));
    await expect(service.adminCatalog()).rejects.toMatchObject({ status: 503 });
  });

  it('deletes only an uncommitted upload if the admin loses a revision race', async () => {
    const { service, db, objects } = fixture();
    db.shamCashGatewayConfig.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.updateGateway('admin', { config, reason })).rejects.toMatchObject({
      status: 409,
    });
    expect(objects.deleteObject).toHaveBeenCalledTimes(1);
    expect(db.annualPlanAudit.create).not.toHaveBeenCalled();
  });

  it('keeps an image linked after a lost commit response and redacts legacy audit rows', async () => {
    const { service, db, objects } = fixture();
    db.shamCashGatewayConfig.updateMany.mockImplementationOnce(
      async ({ data }: { data: unknown }) => {
        db.shamCashGatewayConfig.findUnique.mockResolvedValue(data);
        throw new Error('lost response');
      },
    );
    await expect(service.updateGateway('admin', { config, reason })).rejects.toThrow(
      'lost response',
    );
    expect(objects.deleteObject).not.toHaveBeenCalled();
    const { data } = db.shamCashGatewayConfig.updateMany.mock.calls[0][0];
    db.annualPlanAudit.findMany.mockResolvedValue([
      {
        previous: {
          ...config,
          sypPerUsd: 12000,
          instructionsEn: 'Pay USD 80',
          instructionsAr: 'حوّل ٨٠ دولار',
        },
        next: data.value,
        createdAt: new Date(),
      },
      { previous: null, next: { code: 'pro', annualPriceUsd: 80 }, createdAt: new Date() },
    ]);
    const catalog = await service.adminCatalog();
    expect(catalog.shamCash.qrImageUrl).toEqual(qrImageUrl);
    expect(JSON.stringify(catalog.history)).not.toMatch(
      /data:image|b2-annual-qr|annualPriceUsd|sypPerUsd/u,
    );
    expect(catalog.history[0].previous).toMatchObject({ instructionsEn: '', instructionsAr: '' });
    expect(catalog.history[1].next).toEqual({ code: 'pro' });
  });

  it('never sends unapproved images to storage or publishes a truncated upload', async () => {
    const { service, db, objects, scanner } = fixture();
    db.userRole.findFirst.mockResolvedValueOnce(null);
    const save = () => service.updateGateway('admin', { config, reason });
    await expect(save()).rejects.toMatchObject({ status: 403 });
    expect(scanner.scan).not.toHaveBeenCalled();
    scanner.scan
      .mockResolvedValueOnce({ state: 'INFECTED' })
      .mockResolvedValueOnce({ state: 'UNAVAILABLE' });
    await expect(save()).rejects.toMatchObject({ status: 400 });
    await expect(save()).rejects.toMatchObject({ status: 503 });
    expect(objects.putObjectFromBuffer).not.toHaveBeenCalled();
    objects.openReadStream.mockResolvedValueOnce(Readable.from([bytes.subarray(1)]));
    await expect(save()).rejects.toMatchObject({ status: 503 });
    expect(objects.deleteObject).toHaveBeenCalledTimes(1);
    expect(db.shamCashGatewayConfig.updateMany).not.toHaveBeenCalled();
  });

  it('renders only the ShamCash QR without a scanner under an explicit manual policy', async () => {
    const { service, db, objects, scanner } = fixture('b2', true);
    scanner.isRealScanner = false;
    const source = await sharp(bytes).withMetadata({ orientation: 6 }).png().toBuffer();
    const image = 'data:image/png;base64,' + source.toString('base64');
    const saved = await service.updateGateway('admin', {
      config: { ...config, qrImageUrl: image },
      reason,
    });
    const output = objects.putObjectFromBuffer.mock.calls[0][0].body;
    expect(output).not.toEqual(source);
    expect((await sharp(output).metadata()).exif).toBeUndefined();
    expect(saved.qrImageUrl).toEqual('data:image/png;base64,' + output.toString('base64'));
    db.shamCashGatewayConfig.findUnique.mockResolvedValue(
      db.shamCashGatewayConfig.updateMany.mock.calls[0][0].data,
    );
    db.$queryRaw.mockResolvedValueOnce([{ ready: false }]);
    objects.openReadStream.mockClear();
    const hidden = await service.providerCatalog('provider');
    expect(hidden.shamCash).toMatchObject({
      enabled: false,
      qrImageUrl: '',
      recipientLabel: '',
    });
    expect(hidden.methods).toEqual([]);
    expect(objects.openReadStream).not.toHaveBeenCalled();
    expect((await service.providerCatalog('provider')).shamCash).toEqual(saved);
    expect(await service.adminCatalog()).toMatchObject({
      manualReviewBlocked: false,
      manualReviewEnabled: true,
      scannerReady: false,
    });
    await expect(service.saveMethod('admin', { method, reason })).rejects.toMatchObject({
      status: 503,
    });
    expect(scanner.scan).not.toHaveBeenCalled();
    expect(objects.putObjectFromBuffer).toHaveBeenCalledTimes(1);
  });

  it('blocks malformed QR bytes before manual publication', async () => {
    const { service, objects } = fixture('b2', true);
    const image = 'data:image/png;base64,' + bytes.subarray(0, 40).toString('base64');
    await expect(
      service.updateGateway('admin', { config: { ...config, qrImageUrl: image }, reason }),
    ).rejects.toMatchObject({ status: 400 });
    expect(objects.putObjectFromBuffer).not.toHaveBeenCalled();
  });

  it('preserves legacy inline images with non-B2 drivers', async () => {
    const { service, db, objects } = fixture('local');
    await service.updateGateway('admin', { config, reason });
    expect(db.shamCashGatewayConfig.updateMany.mock.calls[0][0].data.value.qrImageUrl).toEqual(
      qrImageUrl,
    );
    expect(objects.putObjectFromBuffer).not.toHaveBeenCalled();
  });
});
