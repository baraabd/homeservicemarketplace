import { PortfolioMediaService } from '../../src/modules/media/portfolio-media.service';
// E2E coverage for the Sprint 7.x media upload pipeline:
//
//   POST /v1/media/presigned-url   — auth-gated batch presign
//   PUT  /v1/media/uploads/:key    — local-disk write, signature-gated
//   GET  /v1/media/files/:key      — public serve from disk
//
// We boot a real Nest test app with an isolated temp dir as the
// storage root, fake the JwtAuthGuard / CsrfGuard so the tests don't
// need a live IAM stack, and drive every branch of the controller
// from the wire.

import {
  ExecutionContext,
  INestApplication,
  Module,
  UnauthorizedException,
  ValidationPipe,
  VersioningType,
} from '@nestjs/common';
import { APP_FILTER, Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import request from 'supertest';

import { AppConfigService } from '../../src/config/app-config.service';
import { AllExceptionsFilter } from '../../src/infrastructure/http/all-exceptions.filter';
import { buildRequestBodyParser } from '../../src/infrastructure/http/request-body';
import { StorageFaultError } from '../../src/infrastructure/storage/storage-diagnostics';
import { LocalDiskStorageAdapter } from '../../src/infrastructure/storage/local-disk-storage.adapter';
import { S3StorageAdapter } from '../../src/infrastructure/storage/s3-storage.adapter';
import { STORAGE_PORT, type StoragePort } from '../../src/infrastructure/storage/storage.port';
import {
  type ContentType,
  extensionForContentType,
} from '../../src/infrastructure/storage/content-type';
import { MediaController } from '../../src/modules/media/media.controller';
import { PublicMediaReadService } from '../../src/modules/media/public-media-read.service';
import { PublicMediaLedgerService } from '../../src/modules/media/public-media-ledger.service';
import { RequestMediaService } from '../../src/modules/media/request-media.service';
import { CsrfGuard } from '../../src/modules/iam/authentication/guards/csrf.guard';
import { JwtAuthGuard } from '../../src/modules/iam/authentication/guards/jwt-auth.guard';
import { makeTestSecret } from '../support/test-secrets';

jest.setTimeout(15_000);

const ROOT = join(tmpdir(), `hsm-media-e2e-${Date.now()}`);

function makeConfig(): AppConfigService {
  const env: Record<string, string | undefined> = {
    JWT_ACCESS_SECRET: makeTestSecret('media-e2e-jwt'),
    PORT: '4000',
    PUBLIC_API_URL: 'http://localhost:4000',
    LOCAL_STORAGE_DIR: ROOT,
    MEDIA_SIGNING_SECRET: '',
    STORAGE_DRIVER: 'local',
    NODE_ENV: 'test',
    S3_REGION: 'us-east-1',
  };
  return {
    get: (k: string) => env[k] as never,
    get isProduction() {
      return false;
    },
  } as unknown as AppConfigService;
}

// Sprint 09B.29 Phase 4 — every presign now RESERVES the key in the media
// ledger before the upload URL is handed out, so an upload abandoned after the
// PUT is still discoverable by the cleanup sweep.
//
// This suite has no database, so the ledger is a recorder rather than the real
// service — its conditional-claim semantics are proved against real Postgres in
// public-media-ledger.service.spec.ts and the Phase 4 integration suite. What
// it is used for HERE is the ordering property those suites cannot see from the
// wire: that a reservation exists for every key the presign response contains.
const reservations: Array<{ userId: string; storageKey: string }> = [];
const fakeLedger = {
  reserve: jest.fn(async (input: { userId: string; storageKey: string }) => {
    reservations.push({ userId: input.userId, storageKey: input.storageKey });
  }),
  claim: jest.fn(async () => null),
  retire: jest.fn(async () => undefined),
};

// R06 — request attachments are reserved by RequestMediaService. With no
// database here it is a recorder that still asks the REAL storage port for the
// upload URL, so the PUT and GET round-trips below exercise the real adapter.
// Its own rules are proved in request-media.service.spec.ts and, against real
// Postgres and real files, in the R06 integration suite.
const requestReservations: Array<{ userId: string; assetId: string; key: string }> = [];
const finalizeCalls: Array<{ userId: string; assetIds: string[] }> = [];
let requestMediaStorage: StoragePort | null = null;
const fakeRequestMedia = {
  reserve: jest.fn(
    async (userId: string, input: { contentType: ContentType; sizeBytes: number }) => {
      const assetId = `asset${String(requestReservations.length + 1).padStart(20, '0')}`;
      const key = `requests/${'a'.repeat(24)}/${randomUUID()}.${extensionForContentType(input.contentType)}`;
      requestReservations.push({ userId, assetId, key });
      const upload = await requestMediaStorage!.presignUpload({ key, ...input });
      return { ...upload, assetId };
    },
  ),
  finalize: jest.fn(async (userId: string, assetIds: string[]) => {
    finalizeCalls.push({ userId, assetIds });
    return assetIds.map((assetId) => ({ assetId, fileUrl: `http://files.test/${assetId}` }));
  }),
};

let fakeAuthedUser: { id: string; sessionId: string; jti: string; roles: string[] } | null = null;

class FakeJwtAuthGuard {
  canActivate(ctx: ExecutionContext): boolean {
    if (!fakeAuthedUser) {
      throw new UnauthorizedException({ code: 'AUTH_INVALID_CREDENTIALS' });
    }
    const req = ctx.switchToHttp().getRequest();
    req.user = fakeAuthedUser;
    return true;
  }
}

class FakeCsrfGuard {
  canActivate(): boolean {
    return true;
  }
}

async function bootApp(): Promise<INestApplication> {
  const config = makeConfig();
  @Module({
    controllers: [MediaController],
    providers: [
      {
        provide: PublicMediaReadService,
        useValue: {
          openPublic: jest
            .fn()
            .mockRejectedValue(new Error('S3 read is not configured in this local fixture.')),
        },
      },
      {
        provide: PortfolioMediaService,
        useValue: {
          openPublic: jest
            .fn()
            .mockRejectedValue(new Error('Portfolio requires a persisted approval.')),
        },
      },
      Reflector,
      LocalDiskStorageAdapter,
      S3StorageAdapter,
      { provide: AppConfigService, useValue: config },
      {
        provide: STORAGE_PORT,
        inject: [LocalDiskStorageAdapter],
        useFactory: (local: LocalDiskStorageAdapter) => local,
      },
      { provide: PublicMediaLedgerService, useValue: fakeLedger },
      { provide: RequestMediaService, useValue: fakeRequestMedia },
      { provide: APP_FILTER, useFactory: () => new AllExceptionsFilter(config) },
    ],
  })
  class TestModule {}

  const moduleRef = await Test.createTestingModule({ imports: [TestModule] })
    .overrideGuard(JwtAuthGuard)
    .useClass(FakeJwtAuthGuard)
    .overrideGuard(CsrfGuard)
    .useClass(FakeCsrfGuard)
    .compile();
  requestMediaStorage = moduleRef.get<StoragePort>(STORAGE_PORT);

  // bodyParser: false disables Nest's default JSON body parser so we
  // can wire two independently:
  //   - /v1/media/uploads/*  → express.raw() (binary Buffer body)
  //   - everything else      → express.json() (default JSON parsing)
  // Order matters — registering raw FIRST means it short-circuits the
  // generic JSON parser for upload paths.
  const app = moduleRef.createNestApplication({ logger: false, bodyParser: false });
  app.use(buildRequestBodyParser());
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }),
  );
  await app.init();
  return app;
}

describe('Media upload pipeline (e2e) — Sprint 7.x', () => {
  let app: INestApplication;

  beforeAll(async () => {
    await mkdir(ROOT, { recursive: true });
    app = await bootApp();
  });

  afterAll(async () => {
    await app.close();
    await rm(ROOT, { recursive: true, force: true });
  });

  beforeEach(() => {
    fakeAuthedUser = null;
    reservations.length = 0;
    fakeLedger.reserve.mockClear();
  });

  describe('POST /v1/media/presigned-url', () => {
    it('rejects unauthenticated callers with 401', async () => {
      const res = await request(app.getHttpServer())
        .post('/v1/media/presigned-url')
        .send({ items: [{ contentType: 'image/jpeg', sizeBytes: 1024 }] });
      expect(res.status).toBe(401);
    });

    it('issues one presigned URL per item with the expected shape', async () => {
      fakeAuthedUser = { id: 'u-1', sessionId: 's', jti: 'j', roles: ['customer'] };
      const res = await request(app.getHttpServer())
        .post('/v1/media/presigned-url')
        .send({
          items: [
            { contentType: 'image/jpeg', sizeBytes: 1024 },
            { contentType: 'video/mp4', sizeBytes: 2048 },
          ],
        });
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body.items)).toBe(true);
      expect(res.body.items).toHaveLength(2);
      for (const item of res.body.items) {
        expect(item.uploadUrl).toMatch(
          /\/v1\/media\/uploads\/requests\/[0-9a-f]{24}\/[0-9a-f-]{36}\.(jpg|mp4)/,
        );
        expect(item.fileUrl).toMatch(
          /\/v1\/media\/files\/requests\/[0-9a-f]{24}\/[0-9a-f-]{36}\.(jpg|mp4)$/,
        );
        expect(new Date(item.expiresAt).toString()).not.toBe('Invalid Date');
      }
    });

    // ── Sprint 09B.29 Phase 4 — the reservation happens at presign ───────

    it('RESERVES an avatar key before returning the upload URL', async () => {
      fakeAuthedUser = { id: 'u-1', sessionId: 's', jti: 'j', roles: ['customer', 'provider'] };
      const res = await request(app.getHttpServer())
        .post('/v1/media/presigned-url')
        .send({ purpose: 'avatar', items: [{ contentType: 'image/jpeg', sizeBytes: 1024 }] });

      expect(res.status).toBe(200);
      // The exact key that was handed out, not merely 'a reservation happened'.
      // A reservation for some other key would leave this upload invisible to
      // the sweep, which is the whole failure being closed here (O-1).
      const key = new URL(res.body.items[0].fileUrl).pathname.replace('/v1/media/files/', '');
      expect(reservations).toEqual([{ userId: 'u-1', storageKey: key }]);
    });

    it('RESERVES a portfolio key before returning the upload URL', async () => {
      fakeAuthedUser = { id: 'u-2', sessionId: 's', jti: 'j', roles: ['customer', 'provider'] };
      const res = await request(app.getHttpServer())
        .post('/v1/media/presigned-url')
        .send({ purpose: 'portfolio', items: [{ contentType: 'image/jpeg', sizeBytes: 1024 }] });

      expect(res.status).toBe(200);
      const key = new URL(res.body.items[0].fileUrl).pathname.replace('/v1/media/files/', '');
      expect(reservations).toEqual([{ userId: 'u-2', storageKey: key }]);
    });

    it('reserves once per item in a batch', async () => {
      fakeAuthedUser = { id: 'u-3', sessionId: 's', jti: 'j', roles: ['customer', 'provider'] };
      const res = await request(app.getHttpServer())
        .post('/v1/media/presigned-url')
        .send({
          purpose: 'portfolio',
          items: [
            { contentType: 'image/jpeg', sizeBytes: 1024 },
            { contentType: 'image/png', sizeBytes: 2048 },
          ],
        });

      expect(res.status).toBe(200);
      expect(reservations).toHaveLength(2);
      // Distinct keys, so a batch cannot collapse two uploads onto one row and
      // leave the second object unaccounted for.
      expect(new Set(reservations.map((r) => r.storageKey)).size).toBe(2);
    });

    it('a ledger failure REFUSES the presign rather than issuing an unaccounted key', async () => {
      fakeAuthedUser = { id: 'u-4', sessionId: 's', jti: 'j', roles: ['customer', 'provider'] };
      fakeLedger.reserve.mockRejectedValueOnce(new Error('db down'));

      const res = await request(app.getHttpServer())
        .post('/v1/media/presigned-url')
        .send({ purpose: 'avatar', items: [{ contentType: 'image/jpeg', sizeBytes: 1024 }] });

      // Handing out an upload URL we could not record would recreate the exact
      // invisible-object hole the ledger exists to close, so the await is
      // load-bearing and this asserts it.
      expect(res.status).toBeGreaterThanOrEqual(500);
      expect(res.body.items).toBeUndefined();
    });

    it('reserves request media through the request-attachment authority (R06)', async () => {
      fakeAuthedUser = { id: 'u-5', sessionId: 's', jti: 'j', roles: ['customer'] };
      requestReservations.length = 0;
      const res = await request(app.getHttpServer())
        .post('/v1/media/presigned-url')
        .send({ items: [{ contentType: 'image/jpeg', sizeBytes: 1024 }] });

      expect(res.status).toBe(200);
      // This used to assert the opposite: request media was a bare URL that
      // nothing owned. Every item now has a reservation, and the response
      // carries its asset id — the only thing request creation accepts.
      expect(requestReservations).toHaveLength(1);
      expect(requestReservations[0].userId).toBe('u-5');
      expect(res.body.items[0].assetId).toBe(requestReservations[0].assetId);
      // It does NOT go through the avatar/portfolio ledger, whose claim path
      // has different rules.
      expect(reservations).toEqual([]);
    });

    // ── Sprint 9B.17 — the avatar purpose ────────────────────────────────

    it('mints avatar keys in their own namespace, under an OPAQUE owner ref', async () => {
      fakeAuthedUser = { id: 'u-1', sessionId: 's', jti: 'j', roles: ['customer', 'provider'] };
      const res = await request(app.getHttpServer())
        .post('/v1/media/presigned-url')
        .send({ purpose: 'avatar', items: [{ contentType: 'image/jpeg', sizeBytes: 1024 }] });

      expect(res.status).toBe(200);
      const { fileUrl } = res.body.items[0];
      expect(fileUrl).toMatch(/\/avatars\/[0-9a-f]{24}\/[0-9a-f-]{36}\.jpg$/);
      // The ref is an HMAC, never the user id: an avatar URL is handed to every
      // customer who sees this provider, and a raw id in it publishes an
      // internal identifier that correlates them across every other surface.
      expect(fileUrl).not.toContain('u-1');
    });

    it('refuses VIDEO for an avatar even though the shared allowlist permits it', async () => {
      fakeAuthedUser = { id: 'u-1', sessionId: 's', jti: 'j', roles: ['customer', 'provider'] };
      const res = await request(app.getHttpServer())
        .post('/v1/media/presigned-url')
        .send({ purpose: 'avatar', items: [{ contentType: 'video/mp4', sizeBytes: 1024 }] });

      // A 400, not a 500: the refusal is a bad request and must render as one.
      expect(res.status).toBe(400);
    });

    it('refuses GIF and HEIC for an avatar', async () => {
      fakeAuthedUser = { id: 'u-1', sessionId: 's', jti: 'j', roles: ['customer', 'provider'] };
      for (const contentType of ['image/gif', 'image/heic']) {
        const res = await request(app.getHttpServer())
          .post('/v1/media/presigned-url')
          .send({ purpose: 'avatar', items: [{ contentType, sizeBytes: 1024 }] });
        expect(res.status).toBe(400);
      }
    });

    it('keeps request media in the requests/ namespace without the raw user id', async () => {
      // The key is minted by the attachment authority. Older URLs stored on
      // existing requests still resolve; new keys no longer publish a user id.
      fakeAuthedUser = { id: 'u-1', sessionId: 's', jti: 'j', roles: ['customer'] };
      const res = await request(app.getHttpServer())
        .post('/v1/media/presigned-url')
        .send({ items: [{ contentType: 'image/jpeg', sizeBytes: 1024 }] });
      expect(res.body.items[0].fileUrl).toContain('/requests/');
      expect(res.body.items[0].fileUrl).not.toContain('u-1');
    });

    it('finalize requires a session and passes the SESSION user, not a body field', async () => {
      fakeAuthedUser = null;
      const anonymous = await request(app.getHttpServer())
        .post('/v1/media/request-attachments/finalize')
        .send({ assetIds: ['asset00000000000000000001'] });
      expect(anonymous.status).toBe(401);

      fakeAuthedUser = { id: 'u-7', sessionId: 's', jti: 'j', roles: ['customer'] };
      finalizeCalls.length = 0;
      const res = await request(app.getHttpServer())
        .post('/v1/media/request-attachments/finalize')
        .send({ assetIds: ['asset00000000000000000001'] });
      expect(res.status).toBe(200);
      expect(finalizeCalls).toEqual([{ userId: 'u-7', assetIds: ['asset00000000000000000001'] }]);
      expect(res.body.items[0].assetId).toBe('asset00000000000000000001');
    });

    it('finalize refuses keys, URLs, duplicates and oversized batches at the edge', async () => {
      fakeAuthedUser = { id: 'u-7', sessionId: 's', jti: 'j', roles: ['customer'] };
      finalizeCalls.length = 0;
      const id = 'asset00000000000000000001';
      const bodies = [
        {},
        { assetIds: [] },
        { assetIds: [id, id] },
        { assetIds: ['https://evil.example/x.jpg'] },
        { assetIds: ['../../requests/other/1.jpg'] },
        { assetIds: [id], userId: 'u-1' },
        { assetIds: [id], storageKey: 'requests/x/y.jpg' },
        { assetIds: Array.from({ length: 50 }, (_, i) => `asset${String(i).padStart(20, '0')}`) },
      ];
      for (const body of bodies) {
        const res = await request(app.getHttpServer())
          .post('/v1/media/request-attachments/finalize')
          .send(body);
        expect(res.status).toBe(400);
      }
      expect(finalizeCalls).toEqual([]);
    });

    it('rejects content types outside the whitelist with VALIDATION_ERROR', async () => {
      fakeAuthedUser = { id: 'u-1', sessionId: 's', jti: 'j', roles: ['customer'] };
      const res = await request(app.getHttpServer())
        .post('/v1/media/presigned-url')
        .send({ items: [{ contentType: 'application/exe', sizeBytes: 1024 }] });
      expect(res.status).toBe(400);
    });

    it('rejects oversized files (> 10 MB)', async () => {
      fakeAuthedUser = { id: 'u-1', sessionId: 's', jti: 'j', roles: ['customer'] };
      const res = await request(app.getHttpServer())
        .post('/v1/media/presigned-url')
        .send({ items: [{ contentType: 'image/jpeg', sizeBytes: 11 * 1024 * 1024 }] });
      expect(res.status).toBe(400);
    });

    it('accepts exactly MAX_FILES_PER_REQUEST (6) in one batch', async () => {
      fakeAuthedUser = { id: 'u-1', sessionId: 's', jti: 'j', roles: ['customer'] };
      const items = Array.from({ length: 6 }, () => ({
        contentType: 'image/jpeg',
        sizeBytes: 1,
      }));
      const res = await request(app.getHttpServer())
        .post('/v1/media/presigned-url')
        .send({ items });
      expect(res.status).toBe(200);
      expect(res.body.items).toHaveLength(6);
    });

    it('rejects more than MAX_FILES_PER_REQUEST (6) in one batch', async () => {
      fakeAuthedUser = { id: 'u-1', sessionId: 's', jti: 'j', roles: ['customer'] };
      const items = Array.from({ length: 7 }, () => ({
        contentType: 'image/jpeg',
        sizeBytes: 1,
      }));
      const res = await request(app.getHttpServer())
        .post('/v1/media/presigned-url')
        .send({ items });
      expect(res.status).toBe(400);
    });

    it('synthesises the key server-side — the wire never gets to pick it', async () => {
      fakeAuthedUser = { id: 'u-1', sessionId: 's', jti: 'j', roles: ['customer'] };
      const res = await request(app.getHttpServer())
        .post('/v1/media/presigned-url')
        // Hostile filename: try to escape the user's prefix.
        .send({
          items: [{ contentType: 'image/jpeg', sizeBytes: 1, filename: '../../etc/passwd' }],
        });
      expect(res.status).toBe(200);
      // The synthesised key MUST stay under requests/<opaque owner ref>/.
      expect(res.body.items[0].fileUrl).toMatch(
        /\/v1\/media\/files\/requests\/[0-9a-f]{24}\/[0-9a-f-]{36}\.jpg$/,
      );
      expect(res.body.items[0].fileUrl).not.toContain('..');
      expect(res.body.items[0].fileUrl).not.toContain('passwd');
    });
  });

  describe('PUT /v1/media/uploads/* + GET /v1/media/files/*', () => {
    it('stores a six-image PNG batch concurrently through the real request parser', async () => {
      fakeAuthedUser = { id: 'batch-owner', sessionId: 's', jti: 'j', roles: ['customer'] };
      const bytes = Buffer.alloc(47_104, 0x7f);
      const presign = await request(app.getHttpServer())
        .post('/v1/media/presigned-url')
        .send({
          items: Array.from({ length: 6 }, () => ({
            contentType: 'image/png',
            sizeBytes: bytes.length,
          })),
        });
      expect(presign.status).toBe(200);
      const uploads = await Promise.all(
        presign.body.items.map((item: { uploadUrl: string }) =>
          request(app.getHttpServer())
            .put(new URL(item.uploadUrl).pathname + new URL(item.uploadUrl).search)
            .set('Content-Type', 'image/png')
            .set('If-None-Match', '*')
            .send(bytes),
        ),
      );
      expect(uploads.map((upload) => upload.status)).toEqual([204, 204, 204, 204, 204, 204]);
    });

    it('returns a retryable storage error for local write faults, never a successful upload or opaque 500', async () => {
      fakeAuthedUser = { id: 'storage-owner', sessionId: 's', jti: 'j', roles: ['customer'] };
      const presign = await request(app.getHttpServer())
        .post('/v1/media/presigned-url')
        .send({ items: [{ contentType: 'image/png', sizeBytes: 4 }] });
      const url = new URL(presign.body.items[0].uploadUrl as string);
      const adapter = app.get(LocalDiskStorageAdapter);
      const accept = jest
        .spyOn(adapter, 'acceptUpload')
        .mockRejectedValueOnce(new StorageFaultError('misconfigured'));
      try {
        const response = await request(app.getHttpServer())
          .put(url.pathname + url.search)
          .set('Content-Type', 'image/png')
          .send(Buffer.from('PNG!'));
        expect(response.status).toBe(503);
        expect(response.body.error.code).toBe('DEPENDENCY_UNAVAILABLE');
        expect(response.body.error.details.reason).toBe('MEDIA_STORAGE_MISCONFIGURED');
        expect(JSON.stringify(response.body)).not.toContain(ROOT);
      } finally {
        accept.mockRestore();
      }
    });

    it('round-trips a binary upload: presign → PUT → GET', async () => {
      fakeAuthedUser = { id: 'u-2', sessionId: 's', jti: 'j', roles: ['customer'] };
      const presign = await request(app.getHttpServer())
        .post('/v1/media/presigned-url')
        .send({ items: [{ contentType: 'image/png', sizeBytes: 5 }] });
      expect(presign.status).toBe(200);
      const { uploadUrl, fileUrl } = presign.body.items[0] as {
        uploadUrl: string;
        fileUrl: string;
      };

      // Strip the public origin so supertest hits THIS app.
      const uploadPath = uploadUrl.replace(/^https?:\/\/[^/]+/, '');
      const filePath = fileUrl.replace(/^https?:\/\/[^/]+/, '');

      const body = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0a]);
      const put = await request(app.getHttpServer())
        .put(uploadPath)
        .set('Content-Type', 'image/png')
        .send(body);
      expect(put.status).toBe(204);

      // supertest returns binary GET responses as a Buffer in `.body`
      // when the response Content-Type isn't text-shaped, but does
      // text decoding otherwise. We tell it explicitly to treat the
      // response as a Buffer via `.buffer(true).parse(binaryParser)`.
      const fetched = await request(app.getHttpServer())
        .get(filePath)
        .buffer(true)
        .parse((res, callback) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('end', () => callback(null, Buffer.concat(chunks)));
        });
      expect(fetched.status).toBe(200);
      expect(Buffer.isBuffer(fetched.body)).toBe(true);
      expect((fetched.body as Buffer).equals(body)).toBe(true);
    });

    it('rejects PUT with a tampered signature (401)', async () => {
      fakeAuthedUser = { id: 'u-3', sessionId: 's', jti: 'j', roles: ['customer'] };
      const presign = await request(app.getHttpServer())
        .post('/v1/media/presigned-url')
        .send({ items: [{ contentType: 'image/png', sizeBytes: 4 }] });
      const uploadUrl = (presign.body.items[0] as { uploadUrl: string }).uploadUrl;
      // Tamper with the sig.
      const tampered = uploadUrl
        .replace(/^https?:\/\/[^/]+/, '')
        .replace(/sig=[0-9a-f]+/, 'sig=' + 'a'.repeat(64));

      const res = await request(app.getHttpServer())
        .put(tampered)
        .set('Content-Type', 'image/png')
        .send(Buffer.from('PNG!'));
      expect(res.status).toBe(401);
      // The presigned URL IS the auth for this route; a bad sig
      // surfaces as the same UNAUTHORIZED code as any other 401 the
      // AppError envelope emits — never AUTH_INVALID_CREDENTIALS,
      // which is reserved for the JWT login path.
      expect(res.body.error.code).toBe('UNAUTHORIZED');
    });

    it('rejects a repeated or nested presign parameter (400) and stores nothing (CodeQL #3)', async () => {
      fakeAuthedUser = { id: 'u-5', sessionId: 's', jti: 'j', roles: ['customer'] };
      const presign = await request(app.getHttpServer())
        .post('/v1/media/presigned-url')
        .send({ items: [{ contentType: 'image/png', sizeBytes: 4 }] });
      const item = presign.body.items[0] as { uploadUrl: string; fileUrl: string };
      const uploadPath = item.uploadUrl.replace(/^https?:\/\/[^/]+/, '');
      const sig = /sig=([0-9a-f]+)/.exec(uploadPath)![1];
      for (const variant of [
        // The valid signature twice: an array, not a string.
        uploadPath.replace(`sig=${sig}`, `sig=${sig}&sig=${sig}`),
        // An object through qs bracket syntax.
        uploadPath.replace(`sig=${sig}`, `sig[a]=${sig}`),
        uploadPath.replace(/ct=[^&]+/, (m) => `${m}&${m}`),
      ]) {
        const res = await request(app.getHttpServer())
          .put(variant)
          .set('Content-Type', 'image/png')
          .send(Buffer.from('PNG!'));
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_ERROR');
      }
      // Nothing was stored under the key.
      const fetched = await request(app.getHttpServer()).get(
        item.fileUrl.replace(/^https?:\/\/[^/]+/, ''),
      );
      expect(fetched.status).toBe(404);
      // Positive control: the untouched URL still uploads.
      const ok = await request(app.getHttpServer())
        .put(uploadPath)
        .set('Content-Type', 'image/png')
        .send(Buffer.from('PNG!'));
      expect(ok.status).toBe(204);
    });

    it('rejects PUT when the uploaded body length disagrees with the signed sizeBytes (400)', async () => {
      fakeAuthedUser = { id: 'u-4', sessionId: 's', jti: 'j', roles: ['customer'] };
      const presign = await request(app.getHttpServer())
        .post('/v1/media/presigned-url')
        .send({ items: [{ contentType: 'image/png', sizeBytes: 4 }] });
      const uploadPath = (presign.body.items[0] as { uploadUrl: string }).uploadUrl.replace(
        /^https?:\/\/[^/]+/,
        '',
      );
      const res = await request(app.getHttpServer())
        .put(uploadPath)
        .set('Content-Type', 'image/png')
        .send(Buffer.from('toolong'));
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('GET returns 404 for an unknown key (no traversal info leaked)', async () => {
      const res = await request(app.getHttpServer()).get(
        '/v1/media/files/requests/u-999/does-not-exist.jpg',
      );
      expect(res.status).toBe(404);
    });
  });
});
