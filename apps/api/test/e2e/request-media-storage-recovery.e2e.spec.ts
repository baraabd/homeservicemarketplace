import { INestApplication, Logger, VersioningType } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import fsPromises, { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';

import { AppConfigService } from '../../src/config/app-config.service';
import { AllExceptionsFilter } from '../../src/infrastructure/http/all-exceptions.filter';
import { buildRequestBodyParser } from '../../src/infrastructure/http/request-body';
import { LocalDiskStorageAdapter } from '../../src/infrastructure/storage/local-disk-storage.adapter';
import { ensureLocalRootMarker } from '../../src/infrastructure/storage/storage-root';
import { STORAGE_PORT } from '../../src/infrastructure/storage/storage.port';
import { MediaController } from '../../src/modules/media/media.controller';
import { PortfolioMediaService } from '../../src/modules/media/portfolio-media.service';
import { PublicMediaLedgerService } from '../../src/modules/media/public-media-ledger.service';
import { PublicMediaReadService } from '../../src/modules/media/public-media-read.service';
import { RequestMediaService } from '../../src/modules/media/request-media.service';
import { CsrfGuard } from '../../src/modules/iam/authentication/guards/csrf.guard';
import { JwtAuthGuard } from '../../src/modules/iam/authentication/guards/jwt-auth.guard';
import { makeTestSecret } from '../support/test-secrets';

// Real HTTP and disk storage with an isolated reservation ledger. Authentication
// is supplied by the fixture; the existing real-service suite covers ownership.
describe('request media storage recovery over HTTP', () => {
  let app: INestApplication;
  let fixture: string;
  let root: string;
  let rows: Array<Record<string, unknown> & { id: string }>;
  const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  beforeEach(async () => {
    fixture = await mkdtemp(join(tmpdir(), 'hsm-request-upload-recovery-'));
    root = join(fixture, 'public');
    rows = [];
    const values: Record<string, unknown> = {
      STORAGE_DRIVER: 'local',
      LOCAL_STORAGE_DIR: root,
      PUBLIC_API_URL: 'http://localhost:4000',
      JWT_ACCESS_SECRET: makeTestSecret('request-upload-recovery'),
      NODE_ENV: 'test',
    };
    const config = { get: (name: string) => values[name], isProduction: false } as AppConfigService;
    const adapter = new LocalDiskStorageAdapter(config);
    const mediaAsset = {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row = { ...data, id: `c${String(rows.length + 1).padStart(24, '0')}` };
        rows.push(row);
        return { id: row.id };
      },
      findMany: async ({ where }: { where: { ownerUserId: string; id: { in: string[] } } }) =>
        rows.filter((row) => row.ownerUserId === where.ownerUserId && where.id.in.includes(row.id)),
      updateMany: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: Record<string, unknown>;
      }) => {
        const row = rows.find((entry) => entry.id === where.id);
        if (!row) return { count: 0 };
        Object.assign(row, data);
        return { count: 1 };
      },
    };
    const service = new RequestMediaService({ client: { mediaAsset } } as never, config, adapter);
    const moduleRef = await Test.createTestingModule({
      controllers: [MediaController],
      providers: [
        { provide: AppConfigService, useValue: config },
        { provide: STORAGE_PORT, useValue: adapter },
        { provide: LocalDiskStorageAdapter, useValue: adapter },
        { provide: PublicMediaLedgerService, useValue: {} },
        { provide: PublicMediaReadService, useValue: {} },
        { provide: RequestMediaService, useValue: service },
        { provide: PortfolioMediaService, useValue: {} },
        { provide: APP_FILTER, useFactory: () => new AllExceptionsFilter(config) },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(CsrfGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = moduleRef.createNestApplication({ logger: false, bodyParser: false });
    app.use((req: { user?: { id: string } }, _res: unknown, next: () => void) => {
      req.user = { id: 'request-owner' };
      next();
    });
    app.use(buildRequestBodyParser());
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    await app.init();
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await app?.close();
    await rm(fixture, { recursive: true, force: true });
  });

  const presign = () =>
    request(app.getHttpServer())
      .post('/v1/media/presigned-url')
      .send({
        items: [{ contentType: 'image/png', sizeBytes: bytes.length }],
      });

  async function uploadAndFinalize() {
    const reserved = await presign();
    expect(reserved.status).toBe(200);
    const item = reserved.body.items[0] as { uploadUrl: string; assetId: string };
    const url = new URL(item.uploadUrl);
    const uploaded = await request(app.getHttpServer())
      .put(url.pathname + url.search)
      .set('Content-Type', 'image/png')
      .set('If-None-Match', '*')
      .send(bytes);
    expect(uploaded.status).toBe(204);
    const finalized = await request(app.getHttpServer())
      .post('/v1/media/request-attachments/finalize')
      .send({ assetIds: [item.assetId] });
    expect(finalized.status).toBe(200);
    expect(finalized.body.items).toEqual([expect.objectContaining({ assetId: item.assetId })]);
    const row = rows.find((entry) => entry.id === item.assetId)!;
    expect(row.uploadCompletedAt).toBeInstanceOf(Date);
    expect(await readFile(join(root, row.storageKey as string))).toEqual(bytes);
  }

  it('refuses a restricted root without changing its identity or existing bytes', async () => {
    await ensureLocalRootMarker(root, 'restricted');
    await writeFile(join(root, 'retained-private-evidence'), 'retain this');
    const before = await readdir(root);
    const response = await presign();
    expect(response.status).toBe(503);
    expect(response.body.error).toMatchObject({
      code: 'DEPENDENCY_UNAVAILABLE',
      details: { reason: 'MEDIA_STORAGE_MISCONFIGURED' },
    });
    expect(await readdir(root)).toEqual(before);
    expect(await readFile(join(root, 'retained-private-evidence'), 'utf8')).toBe('retain this');
    expect(response.text).not.toContain(root);
    expect(rows[0].uploadCompletedAt).toBeNull();
  });

  it('recovers after a non-directory test root is repaired and completes the real upload', async () => {
    await writeFile(root, 'test root conflict');
    const response = await presign();
    expect(response.status).toBe(503);
    expect(response.body.error.details).toEqual({ reason: 'MEDIA_STORAGE_MISCONFIGURED' });
    expect(await readFile(root, 'utf8')).toBe('test root conflict');
    // Only the disposable fixture is repaired; production never deletes or
    // redirects an authoritative storage root to hide a conflict.
    await rm(root);
    await uploadAndFinalize();
  });

  it.each([
    ['EACCES', 'MEDIA_STORAGE_ACCESS_DENIED'],
    ['EROFS', 'MEDIA_STORAGE_ACCESS_DENIED'],
    ['ENOSPC', 'MEDIA_STORAGE_UNAVAILABLE'],
    ['EIO', 'MEDIA_STORAGE_UNAVAILABLE'],
  ])('recovers from %s with no raw storage details in HTTP or logs', async (code, reason) => {
    const log = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const probe = jest
      .spyOn(fsPromises, 'mkdir')
      .mockRejectedValueOnce(Object.assign(new Error(`private filesystem ${root}`), { code }));
    const response = await presign();
    expect(response.status).toBe(503);
    expect(response.body.error.details).toEqual({ reason });
    expect(response.text).not.toContain(root);
    expect(JSON.stringify(log.mock.calls)).not.toContain(root);
    expect(rows[0].uploadCompletedAt).toBeNull();
    probe.mockRestore();
    await uploadAndFinalize();
  });
});
