import {
  Controller,
  ExecutionContext,
  Get,
  INestApplication,
  Logger,
  VersioningType,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Request, Response, NextFunction } from 'express';
import fs from 'node:fs';
import fsPromises, { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { get, type ClientRequest, type IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import request from 'supertest';
import { AppConfigService } from '../../src/config/app-config.service';
import { AllExceptionsFilter } from '../../src/infrastructure/http/all-exceptions.filter';
import { LocalDiskRestrictedStorageAdapter } from '../../src/infrastructure/storage/local-disk-restricted-storage.adapter';
import { LocalDiskStorageAdapter } from '../../src/infrastructure/storage/local-disk-storage.adapter';
import { RESTRICTED_OBJECT_STORAGE } from '../../src/infrastructure/storage/restricted-object-storage.port';
import { STORAGE_PORT } from '../../src/infrastructure/storage/storage.port';
import { CsrfGuard } from '../../src/modules/iam/authentication/guards/csrf.guard';
import { JwtAuthGuard } from '../../src/modules/iam/authentication/guards/jwt-auth.guard';
import { PermissionResolverService } from '../../src/modules/iam/authorization/services/permission-resolver.service';
import { MediaController } from '../../src/modules/media/media.controller';
import { PortfolioMediaService } from '../../src/modules/media/portfolio-media.service';
import { PublicMediaLedgerService } from '../../src/modules/media/public-media-ledger.service';
import { PublicMediaReadService } from '../../src/modules/media/public-media-read.service';
import { RequestMediaService } from '../../src/modules/media/request-media.service';
import { EvidenceReadController } from '../../src/modules/provider/verification/media/evidence-read.controller';
import { EvidenceReadService } from '../../src/modules/provider/verification/media/evidence-read.service';
import { AppError } from '../../src/shared/errors/app-error';

function signal() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function state() {
  return {
    source: undefined as fs.ReadStream | undefined,
    storageReached: false,
    hold: false,
    holdPrefix: false,
    pause: false,
    gate: signal(),
    opening: signal(),
    readingPrefix: signal(),
    created: signal(),
    closed: signal(),
    responseClosed: signal(),
  };
}

@Controller('stream-health')
class HealthController {
  @Get()
  health() {
    return { ok: true };
  }
}

describe('local public and restricted media route lifecycles', () => {
  let app: INestApplication;
  let root: string;
  let origin: string;
  let local: LocalDiskStorageAdapter;
  let restricted: LocalDiskRestrictedStorageAdapter;
  let current = state();
  let filterCatch: jest.SpyInstance;
  let errors: jest.SpyInstance;
  let fileStream: jest.SpyInstance;
  let openFile: jest.SpyInstance;
  let exists: jest.SpyInstance;
  let reviewerPermission = true;
  const clients: ClientRequest[] = [];
  const realCreateReadStream = fs.createReadStream;
  const realOpen = fsPromises.open;
  const bytes = Buffer.alloc(128 * 1024, 0x5a);
  Buffer.from('%PDF-1.7').copy(bytes);
  const key = 'verification/synthetic-case/synthetic-document.pdf';
  const resolveFreshForUser = jest.fn(
    async () => new Set(reviewerPermission ? ['verification:evidence:view'] : []),
  );
  const authorizeRead = jest.fn(
    async (input: { actorHasEvidenceViewPermission: boolean; documentId: string }) => {
      if (!input.actorHasEvidenceViewPermission) {
        throw new AppError('NOT_FOUND', 'Document not found.', 404);
      }
      return {
        storageKey: key,
        sizeBytes: bytes.length,
        detectedMimeType:
          input.documentId === 'legacy-document' ? 'application/octet-stream' : 'application/pdf',
        displayFilename: 'synthetic.pdf',
      };
    },
  );

  function remember(source: Readable) {
    current.source = source as fs.ReadStream;
    source.once('close', current.closed.resolve);
    if (current.pause) {
      const pauseAfterPrefix = () => {
        // A legacy probe reads/unshifts eight bytes before the HTTP pipeline.
        // Pause only the first chunk actually destined for that pipeline.
        if (source.listenerCount('readable') > 0) return;
        source.pause();
        source.off('data', pauseAfterPrefix);
      };
      source.on('data', pauseAfterPrefix);
    }
    current.created.resolve();
  }

  const openReadStream = jest.fn(async (storageKey: string, expected: { sizeBytes: number }) => {
    current.storageReached = true;
    current.opening.resolve();
    const source = await restricted.openReadStream(storageKey, expected);
    remember(source);
    if (current.hold) await current.gate.promise;
    return source;
  });

  function connect(path: string) {
    const done = signal();
    const firstChunk = signal();
    const received = {
      response: undefined as IncomingMessage | undefined,
      error: undefined as Error | undefined,
      chunks: [] as Buffer[],
    };
    const client = get(`${origin}${path}`, (res) => {
      received.response = res;
      res.on('data', (chunk: Buffer) => {
        received.chunks.push(chunk);
        firstChunk.resolve();
      });
      res.on('error', (error) => {
        received.error = error;
      });
      res.once('close', done.resolve);
    });
    client.on('error', (error) => {
      received.error = error;
      done.resolve();
    });
    clients.push(client);
    return { client, received, done: done.promise, firstChunk: firstChunk.promise };
  }

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'hsm-media-routes-'));
    const publicRoot = join(root, 'public');
    const restrictedRoot = join(root, 'restricted');
    await mkdir(publicRoot, { recursive: true });
    await mkdir(join(restrictedRoot, 'verification', 'synthetic-case'), { recursive: true });
    await writeFile(join(publicRoot, 'image.png'), bytes);
    await writeFile(join(restrictedRoot, key), bytes);
    const values: Record<string, string> = {
      STORAGE_DRIVER: 'local',
      LOCAL_STORAGE_DIR: publicRoot,
      RESTRICTED_STORAGE_DIR: restrictedRoot,
    };
    const config = {
      get: (name: string) => values[name],
      isProduction: true,
    } as unknown as AppConfigService;
    local = new LocalDiskStorageAdapter(config);
    restricted = new LocalDiskRestrictedStorageAdapter(config);
    const moduleRef = await Test.createTestingModule({
      controllers: [MediaController, EvidenceReadController, HealthController],
      providers: [
        { provide: AppConfigService, useValue: config },
        { provide: STORAGE_PORT, useValue: local },
        { provide: LocalDiskStorageAdapter, useValue: local },
        { provide: PublicMediaLedgerService, useValue: {} },
        { provide: PortfolioMediaService, useValue: {} },
        { provide: PublicMediaReadService, useValue: {} },
        { provide: RequestMediaService, useValue: {} },
        { provide: RESTRICTED_OBJECT_STORAGE, useValue: { openReadStream } },
        { provide: EvidenceReadService, useValue: { authorizeRead } },
        { provide: PermissionResolverService, useValue: { resolveFreshForUser } },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate(context: ExecutionContext) {
          context.switchToHttp().getRequest().user = { id: 'synthetic-reviewer' };
          return true;
        },
      })
      .overrideGuard(CsrfGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    app.use((req: Request, res: Response, next: NextFunction) => {
      if (!req.path.endsWith('/stream-health')) res.once('close', current.responseClosed.resolve);
      next();
    });
    const filter = new AllExceptionsFilter(config);
    filterCatch = jest.spyOn(filter, 'catch');
    app.useGlobalFilters(filter);
    await app.listen(0, '127.0.0.1');
    origin = await app.getUrl();
  });

  beforeEach(() => {
    current = state();
    reviewerPermission = true;
    filterCatch.mockClear();
    resolveFreshForUser.mockClear();
    authorizeRead.mockClear();
    openReadStream.mockClear();
    errors = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    fileStream = jest.spyOn(fs, 'createReadStream').mockImplementation((path) => {
      const source = realCreateReadStream(path, { highWaterMark: 1024 });
      remember(source);
      return source;
    });
    openFile = jest.spyOn(fsPromises, 'open').mockImplementation(async (...args) => {
      const handle = await realOpen(...args);
      const createReadStream = handle.createReadStream.bind(handle);
      // Keep chunks below HTTP's backpressure threshold: a drain must not
      // resume the intentionally paused first-chunk fixture before the fault.
      handle.createReadStream = (options) => {
        const source = createReadStream({ ...options, highWaterMark: 1024 });
        if (current.holdPrefix) {
          const read = source._read.bind(source);
          source._read = (size: number) => {
            current.readingPrefix.resolve();
            void current.gate.promise.then(() => {
              if (!source.destroyed) read(size);
            });
          };
        }
        return source;
      };
      return handle;
    });
    const fileExists = local.fileExists.bind(local);
    exists = jest.spyOn(local, 'fileExists').mockImplementation(async (storageKey) => {
      current.storageReached = true;
      current.opening.resolve();
      if (current.hold) await current.gate.promise;
      return fileExists(storageKey);
    });
  });

  afterEach(async () => {
    for (const client of clients.splice(0)) client.destroy();
    current.gate.resolve();
    if (current.storageReached) {
      await current.created.promise;
      current.source?.destroy();
      await current.closed.promise;
    }
    errors.mockRestore();
    fileStream.mockRestore();
    openFile.mockRestore();
    exists.mockRestore();
  });

  afterAll(async () => {
    await app?.close();
    filterCatch?.mockRestore();
    if (root) await rm(root, { recursive: true, force: true });
  });

  async function expectClosedSource() {
    await current.closed.promise;
    expect(current.source?.closed).toBe(true);
    expect(Reflect.get(current.source!, 'fd')).toBeNull();
    await request(app.getHttpServer()).get('/v1/stream-health').expect(200, { ok: true });
  }

  describe.each([
    ['public', '/v1/media/files/image.png', 'public, max-age=31536000, immutable'],
    [
      'restricted',
      '/v1/verification/documents/synthetic-document/content',
      'no-store, private, max-age=0, must-revalidate',
    ],
    [
      'restricted legacy',
      '/v1/verification/documents/legacy-document/content',
      'no-store, private, max-age=0, must-revalidate',
    ],
  ] as const)('%s route', (kind, path, cacheControl) => {
    it('serves complete bytes with its original cache/authority policy', async () => {
      const exchange = connect(path);
      await exchange.done;
      await expectClosedSource();
      expect(exchange.received.error).toBeUndefined();
      expect(exchange.received.response?.complete).toBe(true);
      expect(Buffer.concat(exchange.received.chunks)).toEqual(bytes);
      expect(exchange.received.response?.headers['cache-control']).toBe(cacheControl);
      if (kind !== 'public') {
        expect(exchange.received.response?.headers).toMatchObject({
          'content-disposition': 'attachment; filename="synthetic.pdf"',
          'content-type': 'application/pdf',
          'referrer-policy': 'no-referrer',
        });
        expect(resolveFreshForUser).toHaveBeenCalledWith('synthetic-reviewer');
        expect(authorizeRead).toHaveBeenCalledWith(
          expect.objectContaining({ actorHasEvidenceViewPermission: true }),
        );
        expect(openReadStream).toHaveBeenCalledWith(key, { sizeBytes: bytes.length });
      }
      expect(filterCatch).not.toHaveBeenCalled();
      expect(errors).not.toHaveBeenCalled();
    });

    it('closes storage when the client leaves before the authorized stream is handed off', async () => {
      current.hold = true;
      const exchange = connect(path);
      await (kind !== 'public' ? current.created.promise : current.opening.promise);
      exchange.client.destroy();
      await current.responseClosed.promise;
      current.gate.resolve();
      await expectClosedSource();
      expect(exchange.received.chunks).toHaveLength(0);
      expect(filterCatch).not.toHaveBeenCalled();
      expect(errors).not.toHaveBeenCalled();
    });

    it('closes the live stream on browser cancellation without a false storage error', async () => {
      current.pause = true;
      const exchange = connect(path);
      await exchange.firstChunk;
      expect(Reflect.get(current.source!, 'fd')).toBeGreaterThanOrEqual(0);
      expect(exchange.received.response?.headers['cache-control']).toBe(cacheControl);
      exchange.client.destroy();
      await expectClosedSource();
      expect(filterCatch).not.toHaveBeenCalled();
      expect(errors).not.toHaveBeenCalled();
    });

    it('retains a real mid-body read failure and the restricted diagnostic where applicable', async () => {
      current.pause = true;
      const exchange = connect(path);
      await exchange.firstChunk;
      current.source!.destroy(Object.assign(new Error('Synthetic read fault'), { code: 'EIO' }));
      await exchange.done;
      await expectClosedSource();
      expect(exchange.received.response?.complete).toBe(false);
      expect(Buffer.concat(exchange.received.chunks).length).toBeLessThan(bytes.length);
      expect(Buffer.concat(exchange.received.chunks).toString()).not.toContain('Synthetic');
      expect(filterCatch).toHaveBeenCalledTimes(1);
      expect(errors).toHaveBeenCalledTimes(kind !== 'public' ? 2 : 1);
      if (kind !== 'public') {
        expect(errors).toHaveBeenCalledWith({
          msg: 'evidence.read.stream_failed',
          documentId: kind === 'restricted legacy' ? 'legacy-document' : 'synthetic-document',
          err: 'Synthetic read fault',
        });
      }
      expect(JSON.stringify(errors.mock.calls)).not.toContain('ERR_HTTP_HEADERS_SENT');
    });
  });

  it('closes the actual file descriptor when cancelled during a legacy signature probe', async () => {
    current.holdPrefix = true;
    const exchange = connect('/v1/verification/documents/legacy-document/content');
    await current.readingPrefix.promise;
    expect(Reflect.get(current.source!, 'fd')).toBeGreaterThanOrEqual(0);
    exchange.client.destroy();
    await expectClosedSource();
    current.gate.resolve();
    expect(exchange.received.chunks).toHaveLength(0);
    expect(filterCatch).not.toHaveBeenCalled();
    expect(errors).not.toHaveBeenCalled();
  });

  it('returns ordinary private 404 JSON for unknown legacy bytes before download headers', async () => {
    const invalid = Buffer.alloc(bytes.length, 0x20);
    Buffer.from('<html>synthetic invalid object</html>').copy(invalid);
    await writeFile(join(root, 'restricted', key), invalid);
    try {
      const response = await request(app.getHttpServer())
        .get('/v1/verification/documents/legacy-document/content')
        .expect(404);
      await expectClosedSource();
      expect(response.headers['cache-control']).toContain('no-store');
      expect(response.headers['content-type']).toContain('application/json');
      expect(response.headers['content-disposition']).toBeUndefined();
      expect(response.body.error.code).toBe('NOT_FOUND');
      expect(JSON.stringify(response.body)).not.toContain('synthetic invalid object');
      expect(JSON.stringify(errors.mock.calls)).not.toContain('ERR_HTTP_HEADERS_SENT');
    } finally {
      await writeFile(join(root, 'restricted', key), bytes);
    }
  });

  it('rechecks restricted authority and never opens bytes after a permission refusal', async () => {
    reviewerPermission = false;
    await request(app.getHttpServer())
      .get('/v1/verification/documents/synthetic-document/content')
      .expect(404);
    expect(resolveFreshForUser).toHaveBeenCalledWith('synthetic-reviewer');
    expect(authorizeRead).toHaveBeenCalledWith(
      expect.objectContaining({ actorHasEvidenceViewPermission: false }),
    );
    expect(openReadStream).not.toHaveBeenCalled();
    expect(fileStream).not.toHaveBeenCalled();
  });
});
