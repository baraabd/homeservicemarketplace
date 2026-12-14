import { INestApplication, ValidationPipe, VersioningType } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';

import { AppConfigService } from '../../src/config/app-config.service';
import { AllExceptionsFilter } from '../../src/infrastructure/http/all-exceptions.filter';
import { buildRequestBodyParser } from '../../src/infrastructure/http/request-body';
import { LocalDiskStorageAdapter } from '../../src/infrastructure/storage/local-disk-storage.adapter';
import {
  ensureLocalRootMarker,
  readLocalRootMarker,
} from '../../src/infrastructure/storage/storage-root';
import { STORAGE_PORT } from '../../src/infrastructure/storage/storage.port';
import { CsrfGuard } from '../../src/modules/iam/authentication/guards/csrf.guard';
import { JwtAuthGuard } from '../../src/modules/iam/authentication/guards/jwt-auth.guard';
import { MediaController } from '../../src/modules/media/media.controller';
import { PortfolioMediaService } from '../../src/modules/media/portfolio-media.service';
import { PublicMediaLedgerService } from '../../src/modules/media/public-media-ledger.service';
import { PublicMediaReadService } from '../../src/modules/media/public-media-read.service';
import {
  PresignedRequestAttachment,
  RequestMediaService,
} from '../../src/modules/media/request-media.service';
import { makeTestSecret } from '../support/test-secrets';

// Real controller, validation, signed upload, filesystem and HTTP read. The
// temporary project has the same root/API layout as a native checkout, with
// NO explicit LOCAL_STORAGE_DIR. Authentication and the reservation database
// are isolated fixtures; r06-request-media.integration covers real DB claims.
describe('project-local image storage over HTTP', () => {
  let app: INestApplication;
  let workspace: string;
  let apiDirectory: string;
  let publicRoot: string;
  let legacyRoot: string;
  let cwd: jest.SpyInstance;
  let rows: Array<Record<string, unknown> & { id: string }>;
  let adapter: LocalDiskStorageAdapter;
  let values: Record<string, unknown>;

  // Complete 2 x 2 PNG, including IHDR, compressed pixels and CRCs. Using a
  // whole image proves disk/HTTP byte preservation, not just an eight-byte stub.
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP4P5MBiBggFAAwqgZh/f2SsQAAAABJRU5ErkJggg==',
    'base64',
  );

  async function startApi(): Promise<void> {
    const config = { get: (name: string) => values[name], isProduction: false } as AppConfigService;
    adapter = new LocalDiskStorageAdapter(config);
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
        where: { id: string; ownerUserId: string; uploadCompletedAt: null };
        data: Record<string, unknown>;
      }) => {
        const row = rows.find(
          (entry) =>
            entry.id === where.id &&
            entry.ownerUserId === where.ownerUserId &&
            entry.uploadCompletedAt === where.uploadCompletedAt,
        );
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
        {
          provide: PublicMediaLedgerService,
          useValue: { reserve: jest.fn().mockResolvedValue(undefined) },
        },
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
      req.user = { id: 'project-image-owner' };
      next();
    });
    app.use(buildRequestBodyParser());
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true }));
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    await app.init();
  }

  beforeEach(async () => {
    workspace = await mkdtemp(join(tmpdir(), 'hsm-project-local-media-'));
    apiDirectory = join(workspace, 'apps', 'api');
    publicRoot = join(workspace, '.media-uploads');
    legacyRoot = join(apiDirectory, '.media-uploads');
    await mkdir(legacyRoot, { recursive: true });
    await mkdir(publicRoot);
    await writeFile(
      join(workspace, 'package.json'),
      JSON.stringify({ name: 'homeservicemarketplace' }),
    );
    await writeFile(join(workspace, 'pnpm-workspace.yaml'), 'packages:\n  - apps/*\n');
    rows = [];
    values = {
      STORAGE_DRIVER: 'local',
      PORT: 4000,
      JWT_ACCESS_SECRET: makeTestSecret('project-local-media'),
      NODE_ENV: 'test',
    };
    cwd = jest.spyOn(process, 'cwd').mockReturnValue(apiDirectory);
    await startApi();
  });

  afterEach(async () => {
    await app?.close();
    cwd?.mockRestore();
    await rm(workspace, { recursive: true, force: true });
  });

  async function uploadImage(): Promise<PresignedRequestAttachment> {
    const reserved = await request(app.getHttpServer())
      .post('/v1/media/presigned-url')
      .send({
        purpose: 'request',
        items: [{ contentType: 'image/png', sizeBytes: png.length, filename: 'local-proof.png' }],
      })
      .expect(200);
    const item = reserved.body.items[0] as PresignedRequestAttachment;
    const upload = new URL(item.uploadUrl);
    expect(upload.origin).toBe('http://localhost:4000');
    expect(new URL(item.fileUrl).origin).toBe(upload.origin);
    expect(upload.pathname).toMatch(/^\/v1\/media\/uploads\/requests\//);
    await request(app.getHttpServer())
      .put(upload.pathname + upload.search)
      .set('Content-Type', 'image/png')
      .set('If-None-Match', '*')
      .send(png)
      .expect(204);
    const finalized = await request(app.getHttpServer())
      .post('/v1/media/request-attachments/finalize')
      .send({ assetIds: [item.assetId] })
      .expect(200);
    expect(finalized.body.items).toEqual([{ assetId: item.assetId, fileUrl: item.fileUrl }]);
    expect(rows.find((row) => row.id === item.assetId)).toMatchObject({
      uploadCompletedAt: expect.any(Date),
      detectedMimeType: 'image/png',
    });
    return item;
  }

  async function expectImage(fileUrl: string, expected = png): Promise<void> {
    const response = await request(app.getHttpServer())
      .get(new URL(fileUrl).pathname)
      .buffer(true)
      .parse((res, callback) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => callback(null, Buffer.concat(chunks)));
        res.on('error', callback);
      })
      .expect(200);
    expect(response.body).toEqual(expected);
  }

  it('saves in the project despite two empty historical roots and survives API restart', async () => {
    expect(values.LOCAL_STORAGE_DIR).toBeUndefined();
    expect(await readdir(publicRoot)).toEqual([]);
    expect(await readdir(legacyRoot)).toEqual([]);
    const first = await uploadImage();
    const key = rows[0].storageKey as string;
    expect(adapter.absolutePathForKey(key)).toBe(join(publicRoot, key));
    expect(await readFile(join(publicRoot, key))).toEqual(png);
    expect(await readdir(legacyRoot)).toEqual([]);
    const marker = await readLocalRootMarker(publicRoot);
    expect(marker?.namespace).toBe('public');
    await expectImage(first.fileUrl);

    // A second instance launched from the repository root must read the same
    // physical object, keep its identity and place new uploads beside it.
    await app.close();
    cwd.mockReturnValue(workspace);
    await startApi();
    await expectImage(first.fileUrl);
    const second = await uploadImage();
    expect(second.assetId).not.toBe(first.assetId);
    expect(second.fileUrl).not.toBe(first.fileUrl);
    expect(await readFile(join(publicRoot, rows[1].storageKey as string))).toEqual(png);
    expect(await readFile(join(publicRoot, key))).toEqual(png);
    expect(await readLocalRootMarker(publicRoot)).toEqual(marker);
    expect(await readdir(legacyRoot)).toEqual([]);
    await expectImage(second.fileUrl);

    // A valid signed URL cannot replace the original image by being replayed.
    const replay = new URL(first.uploadUrl);
    await request(app.getHttpServer())
      .put(replay.pathname + replay.search)
      .set('Content-Type', 'image/png')
      .send(Buffer.alloc(png.length, 0x41))
      .expect(409);
    expect(await readFile(join(publicRoot, key))).toEqual(png);
  });

  it('keeps existing API-local images readable and saves new images in that same store', async () => {
    const existing = join(legacyRoot, 'existing-image.png');
    await writeFile(existing, png);
    const item = await uploadImage();
    const key = rows[0].storageKey as string;
    expect(adapter.absolutePathForKey(key)).toBe(join(legacyRoot, key));
    expect(await readFile(join(legacyRoot, key))).toEqual(png);
    expect(await readFile(existing)).toEqual(png);
    expect(await readdir(publicRoot)).toEqual([]);
    await expectImage('http://localhost:4000/v1/media/files/existing-image.png');
    await expectImage(item.fileUrl);

    await app.close();
    cwd.mockReturnValue(workspace);
    await startApi();
    await expectImage(item.fileUrl);
    expect(adapter.absolutePathForKey(key)).toBe(join(legacyRoot, key));
    expect(await readFile(existing)).toEqual(png);
    expect(await readdir(publicRoot)).toEqual([]);
  });

  it.each(['portfolio', 'avatar'])(
    'stores provider %s photos when Explorer added metadata to a second historical directory',
    async (purpose) => {
      await writeFile(join(publicRoot, 'desktop.ini'), 'Explorer');
      await writeFile(join(publicRoot, 'Thumbs.db'), 'Explorer');
      await writeFile(join(legacyRoot, 'original.png'), png);
      const reserved = await request(app.getHttpServer())
        .post('/v1/media/presigned-url')
        .send({ purpose, items: [{ contentType: 'image/png', sizeBytes: png.length }] })
        .expect(200);
      const upload = new URL(reserved.body.items[0].uploadUrl);
      const key = upload.pathname.slice('/v1/media/uploads/'.length);
      expect(key.startsWith(purpose === 'portfolio' ? 'portfolio-staging/' : 'avatars/')).toBe(
        true,
      );
      await request(app.getHttpServer())
        .put(upload.pathname + upload.search)
        .set('Content-Type', 'image/png')
        .send(png)
        .expect(204);
      expect(await readFile(join(legacyRoot, key))).toEqual(png);
      expect(await readFile(join(legacyRoot, 'original.png'))).toEqual(png);
      expect((await readdir(publicRoot)).sort()).toEqual(['Thumbs.db', 'desktop.ini']);
    },
  );

  describe('native development with two historical public stores', () => {
    const oldKey = 'avatars/old/photo.png';
    const oldBytes = Buffer.from('retained avatar');
    const prepare = (purpose: 'portfolio' | 'avatar') =>
      request(app.getHttpServer())
        .post('/v1/media/presigned-url')
        .send({ purpose, items: [{ contentType: 'image/png', sizeBytes: png.length }] });

    beforeEach(async () => {
      Object.assign(values, { APP_ENV: 'dev', NODE_ENV: 'development', NATIVE_LOCAL_MEDIA: true });
      await ensureLocalRootMarker(publicRoot, 'public');
      await ensureLocalRootMarker(legacyRoot, 'public');
      await mkdir(join(legacyRoot, 'avatars/old'), { recursive: true });
      await writeFile(join(legacyRoot, oldKey), oldBytes);
    });

    it.each(['portfolio', 'avatar'] as const)(
      'keeps prior photos readable and accepts new %s bytes across restarts without moving either store',
      async (purpose) => {
        const markers = await Promise.all([publicRoot, legacyRoot].map(readLocalRootMarker));
        const first = await prepare(purpose).expect(200);
        const upload = new URL(first.body.items[0].uploadUrl);
        const key = upload.pathname.slice('/v1/media/uploads/'.length);
        const put = () =>
          request(app.getHttpServer())
            .put(upload.pathname + upload.search)
            .set('Content-Type', 'image/png')
            .send(png);
        await put().expect(204);
        await put().expect(409);
        await app.close();
        cwd.mockReturnValue(workspace);
        await startApi();
        expect(await readFile(join(publicRoot, key))).toEqual(png);
        expect(await adapter.readObjectHead(key, png.length)).toMatchObject({
          sizeBytes: png.length,
        });
        await expectImage('http://localhost:4000/v1/media/files/' + oldKey, oldBytes);
        await adapter.deleteObject(key);
        await expect(readFile(join(publicRoot, key))).rejects.toMatchObject({ code: 'ENOENT' });
        expect(await readFile(join(legacyRoot, oldKey))).toEqual(oldBytes);
        expect(await Promise.all([publicRoot, legacyRoot].map(readLocalRootMarker))).toEqual(
          markers,
        );
      },
    );

    it('never selects or deletes a duplicate key and never shadows an existing legacy PUT', async () => {
      const first = await prepare('portfolio').expect(200);
      const upload = new URL(first.body.items[0].uploadUrl);
      const key = upload.pathname.slice('/v1/media/uploads/'.length);
      await mkdir(join(legacyRoot, key, '..'), { recursive: true });
      await writeFile(join(legacyRoot, key), oldBytes);
      await request(app.getHttpServer())
        .put(upload.pathname + upload.search)
        .set('Content-Type', 'image/png')
        .send(png)
        .expect(409);
      await expect(readFile(join(publicRoot, key))).rejects.toMatchObject({ code: 'ENOENT' });
      await mkdir(join(publicRoot, 'avatars/old'), { recursive: true });
      await writeFile(join(publicRoot, oldKey), png);
      await request(app.getHttpServer())
        .get('/v1/media/files/' + oldKey)
        .expect(503);
      await expect(adapter.deleteObject(oldKey)).rejects.toMatchObject({
        outcome: 'misconfigured',
      });
      expect(await readFile(join(publicRoot, oldKey))).toEqual(png);
      expect(await readFile(join(legacyRoot, oldKey))).toEqual(oldBytes);
      await prepare('avatar').expect(200);
    });

    it.each([{ NATIVE_LOCAL_MEDIA: false }, { NODE_ENV: 'production' }, { APP_ENV: 'staging' }])(
      'keeps ambiguous-root detection outside native development (%j)',
      async (overrides) => {
        Object.assign(values, overrides);
        await prepare('avatar').expect(503);
      },
    );

    it('refuses a junction into another store and preserves the private boundary', async () => {
      const restrictedRoot = join(workspace, '.restricted-uploads');
      await ensureLocalRootMarker(restrictedRoot, 'restricted');
      await writeFile(join(restrictedRoot, 'evidence.png'), oldBytes);
      await symlink(restrictedRoot, join(legacyRoot, 'avatars', 'link'), 'junction');
      await request(app.getHttpServer())
        .get('/v1/media/files/avatars/link/evidence.png')
        .expect(503);
      await request(app.getHttpServer())
        .get('/v1/media/files/verification/evidence.png')
        .expect(404);
      await expect(adapter.deleteObject('avatars/link/evidence.png')).rejects.toMatchObject({
        outcome: 'misconfigured',
      });
      expect(await readFile(join(restrictedRoot, 'evidence.png'))).toEqual(oldBytes);
      await prepare('avatar').expect(200);
    });

    it('fails closed if the second store is reserved for private evidence', async () => {
      await rm(legacyRoot, { recursive: true });
      await ensureLocalRootMarker(legacyRoot, 'restricted');
      await prepare('portfolio').expect(503);
      await request(app.getHttpServer())
        .get('/v1/media/files/' + oldKey)
        .expect(503);
    });
  });

  it('does not expose restricted files or root markers through the public route', async () => {
    await uploadImage();
    await mkdir(join(publicRoot, 'verification'), { recursive: true });
    await writeFile(join(publicRoot, 'verification', 'private.png'), png);
    await request(app.getHttpServer()).get('/v1/media/files/verification/private.png').expect(404);
    await request(app.getHttpServer())
      .get('/v1/media/files/.hsm-storage-root/.hsm-storage-root.json')
      .expect(404);
    expect(await readFile(join(publicRoot, 'verification', 'private.png'))).toEqual(png);
  });
});
