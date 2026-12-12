import { INestApplication, Logger, VersioningType } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import fsPromises, { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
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

/** Real HTTP parser, signed upload and local filesystem. Storage failures must
 * remain recoverable dependency errors, never false upload success or absence. */
describe('local media storage faults over HTTP', () => {
  let app: INestApplication;
  let adapter: LocalDiskStorageAdapter;
  let fixture: string;
  let root: string;
  const key = 'portfolio-staging/provider-ref/retained-image.png';
  const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  beforeEach(async () => {
    fixture = await mkdtemp(join(tmpdir(), 'hsm-local-upload-fault-'));
    root = join(fixture, 'public');
    const values: Record<string, unknown> = {
      STORAGE_DRIVER: 'local',
      LOCAL_STORAGE_DIR: root,
      PUBLIC_API_URL: 'http://localhost:4000',
      JWT_ACCESS_SECRET: makeTestSecret('local-upload-faults'),
      NODE_ENV: 'test',
    };
    const config = {
      get: (name: string) => values[name],
      isProduction: false,
    } as unknown as AppConfigService;
    adapter = new LocalDiskStorageAdapter(config);
    const moduleRef = await Test.createTestingModule({
      controllers: [MediaController],
      providers: [
        { provide: AppConfigService, useValue: config },
        { provide: STORAGE_PORT, useValue: adapter },
        { provide: LocalDiskStorageAdapter, useValue: adapter },
        {
          provide: PublicMediaLedgerService,
          useValue: { reserve: jest.fn().mockResolvedValue({}) },
        },
        { provide: PublicMediaReadService, useValue: {} },
        { provide: RequestMediaService, useValue: {} },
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
      req.user = { id: 'presign-provider' };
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

  async function uploadPath(storageKey = key) {
    const upload = await adapter.presignUpload({
      key: storageKey,
      contentType: 'image/png',
      sizeBytes: bytes.length,
    });
    const url = new URL(upload.uploadUrl);
    return url.pathname + url.search;
  }

  const put = (path: string) =>
    request(app.getHttpServer()).put(path).set('Content-Type', 'image/png').send(bytes);

  const presign = () =>
    request(app.getHttpServer())
      .post('/v1/media/presigned-url')
      .send({
        purpose: 'portfolio',
        items: [{ contentType: 'image/png', sizeBytes: bytes.length }],
      });

  it('returns a diagnostic for a presign root conflict and recovers without changing stored bytes', async () => {
    await ensureLocalRootMarker(root, 'restricted');
    const response = await presign();
    expect(response.status).toBe(503);
    expect(response.body.error).toMatchObject({
      code: 'DEPENDENCY_UNAVAILABLE',
      details: { reason: 'MEDIA_STORAGE_MISCONFIGURED' },
    });
    expect(response.text).not.toContain(root);
    expect(await fsPromises.readdir(root)).not.toContain('portfolio-staging');
    // Repair only this disposable fixture. Production roots must be selected
    // deliberately; the application never erases a conflicting identity.
    await rm(root, { force: true, recursive: true });
    const recovered = await presign();
    expect(recovered.status).toBe(200);
    expect(recovered.body.items).toHaveLength(1);
    expect(new URL(recovered.body.items[0].uploadUrl).pathname).toContain('/portfolio-staging/');
  });

  it.each([
    ['EACCES', 'MEDIA_STORAGE_ACCESS_DENIED'],
    ['EROFS', 'MEDIA_STORAGE_ACCESS_DENIED'],
    ['ENOSPC', 'MEDIA_STORAGE_UNAVAILABLE'],
    ['EIO', 'MEDIA_STORAGE_UNAVAILABLE'],
  ])(
    'retains the safe presign diagnostic for %s without returning a private path',
    async (code, reason) => {
      const probe = jest
        .spyOn(fsPromises, 'mkdir')
        .mockRejectedValueOnce(Object.assign(new Error(`private filesystem ${root}`), { code }));
      const response = await presign();
      expect(response.status).toBe(503);
      expect(response.body.error.details).toEqual({ reason });
      expect(response.text).not.toContain(root);
      probe.mockRestore();
      expect((await presign()).status).toBe(200);
    },
  );

  it('stores the signed portfolio bytes and preserves them when the grant is replayed', async () => {
    const path = await uploadPath();
    expect(await put(path)).toHaveProperty('status', 204);
    expect(await readFile(join(root, key))).toEqual(bytes);
    expect(await put(path)).toHaveProperty('status', 409);
    expect(await readFile(join(root, key))).toEqual(bytes);
  });

  it('rejects a root reserved for identity evidence without creating portfolio directories', async () => {
    const path = await uploadPath();
    // Presigning provisions the public root. Replace this disposable fixture
    // afterward to exercise a stale grant against a changed storage namespace.
    await rm(root, { recursive: true, force: true });
    await ensureLocalRootMarker(root, 'restricted');
    const response = await put(path);
    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe('DEPENDENCY_UNAVAILABLE');
    expect(await fsPromises.readdir(root)).not.toContain('portfolio-staging');
    expect(response.text).not.toContain(root);
    expect(response.text).not.toContain(key);
  });

  it('reports a non-directory root as unavailable and recovers after the root is repaired', async () => {
    const path = await uploadPath();
    // Change only the test-owned root after issuing the grant, before the PUT.
    await rm(root, { recursive: true, force: true });
    await writeFile(root, 'not a storage directory');
    const response = await put(path);
    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe('DEPENDENCY_UNAVAILABLE');
    expect(await readFile(root, 'utf8')).toBe('not a storage directory');
    await rm(root);
    expect(await put(path)).toHaveProperty('status', 204);
    expect(await readFile(join(root, key))).toEqual(bytes);
  });

  it.each(['EACCES', 'EPERM', 'EROFS', 'EIO', 'ENOSPC'])(
    'reports %s during a write as a sanitized storage failure, then permits a fresh retry',
    async (code) => {
      const path = await uploadPath();
      await ensureLocalRootMarker(root, 'public');
      const log = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      const write = jest
        .spyOn(fsPromises, 'open')
        .mockRejectedValueOnce(
          Object.assign(new Error(`private filesystem path ${root}/${key}`), { code }),
        );
      const response = await put(path);
      expect(response.status).toBe(503);
      expect(response.body.error.code).toBe('DEPENDENCY_UNAVAILABLE');
      expect(response.text).not.toContain(root);
      expect(response.text).not.toContain(key);
      expect(JSON.stringify(log.mock.calls)).not.toContain(root);
      expect(JSON.stringify(log.mock.calls)).not.toContain(key);
      write.mockRestore();
      expect(await put(path)).toHaveProperty('status', 204);
      expect(await readFile(join(root, key))).toEqual(bytes);
    },
  );

  it('preserves invalid-signature, invalid-size and invalid-type rejection before filesystem writes', async () => {
    const path = await uploadPath();
    const write = jest.spyOn(fsPromises, 'open');
    expect(await put(path.replace(/sig=[a-f0-9]+/, `sig=${'0'.repeat(64)}`))).toHaveProperty(
      'status',
      401,
    );
    expect(
      await request(app.getHttpServer())
        .put(path)
        .set('Content-Type', 'image/png')
        .send(Buffer.from('wrong size')),
    ).toHaveProperty('status', 400);
    expect(
      await request(app.getHttpServer()).put(path).set('Content-Type', 'image/jpeg').send(bytes),
    ).toHaveProperty('status', 400);
    expect(write).not.toHaveBeenCalled();
  });

  it('distinguishes an absent public file from a non-directory storage root', async () => {
    const path = '/v1/media/files/requests/ref/missing.png';
    expect(await request(app.getHttpServer()).get(path)).toHaveProperty('status', 404);
    await writeFile(root, 'not a storage directory');
    const response = await request(app.getHttpServer()).get(path);
    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe('DEPENDENCY_UNAVAILABLE');
  });
});
