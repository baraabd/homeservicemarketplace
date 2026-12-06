import { Controller, Get, INestApplication, Logger, Res } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Response } from 'express';
import { mkdtemp, open, rm, writeFile, type FileHandle } from 'node:fs/promises';
import { get, type ClientRequest, type IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import request from 'supertest';
import type { AppConfigService } from '../../src/config/app-config.service';
import { AllExceptionsFilter } from '../../src/infrastructure/http/all-exceptions.filter';
import { servePortfolioMedia } from '../../src/modules/media/serve-portfolio-media';
import { servePublicMedia } from '../../src/modules/media/serve-public-media';

function signal() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function probe(path: string) {
  return {
    path,
    handle: undefined as FileHandle | undefined,
    source: undefined as Readable | undefined,
    response: undefined as Response | undefined,
    failure: undefined as unknown,
    hold: undefined as 'before-open' | 'before-pipe' | undefined,
    pauseAfterChunk: false,
    failBeforeBody: false,
    expectedBytes: undefined as number | undefined,
    started: false,
    entered: signal(),
    opened: signal(),
    release: signal(),
    completed: signal(),
    responseClosed: signal(),
  };
}

let active: ReturnType<typeof probe>;
const storageFailure = Object.assign(new Error('Synthetic private storage read failure'), {
  code: 'EIO',
});

@Controller('stream-probe')
class StreamProbeController {
  @Get()
  async media(@Res() res: Response): Promise<void> {
    const state = active;
    state.started = true;
    state.response = res;
    res.once('close', state.responseClosed.resolve);
    state.entered.resolve();
    try {
      if (state.hold === 'before-open') await state.release.promise;
      state.handle = await open(state.path, 'r');
      const source = state.handle.createReadStream({ highWaterMark: 1024 });
      state.source = source;
      // Stop after a real first chunk so abort/fault happens with bytes in
      // flight and an open descriptor, independently of machine/network speed.
      if (state.pauseAfterChunk) source.once('data', () => source.pause());
      state.opened.resolve();
      if (state.hold === 'before-pipe') await state.release.promise;
      const media = { stream: source, contentType: 'image/png' };
      const serving =
        state.expectedBytes === undefined
          ? servePortfolioMedia(res, media)
          : servePublicMedia(res, { ...media, sizeBytes: state.expectedBytes });
      if (state.failBeforeBody) source.destroy(storageFailure);
      await serving;
    } catch (error) {
      state.failure = error;
      throw error;
    } finally {
      state.completed.resolve();
    }
  }

  @Get('late-error')
  async lateError(@Res() res: Response): Promise<void> {
    res.write('partial response');
    await active.release.promise;
    throw storageFailure;
  }

  @Get('health')
  health() {
    return { ok: true };
  }
}

describe('media streams over real HTTP sockets', () => {
  let app: INestApplication;
  let directory: string;
  let origin: string;
  let filter: AllExceptionsFilter;
  let filterCatch: jest.SpyInstance;
  let errors: jest.SpyInstance;
  const clients: ClientRequest[] = [];
  const bytes = Buffer.alloc(64 * 1024, 0x5a);

  function connect(path = '/stream-probe') {
    const done = signal();
    const firstChunk = signal();
    const result = {
      response: undefined as IncomingMessage | undefined,
      error: undefined as Error | undefined,
      chunks: [] as Buffer[],
      done: done.promise,
      firstChunk: firstChunk.promise,
    };
    const client = get(`${origin}${path}`, (res) => {
      result.response = res;
      res.on('data', (chunk: Buffer) => {
        result.chunks.push(chunk);
        firstChunk.resolve();
      });
      res.on('error', (error) => {
        result.error = error;
      });
      res.once('close', done.resolve);
    });
    client.on('error', (error) => {
      result.error = error;
      done.resolve();
    });
    clients.push(client);
    return { ...result, client, result };
  }

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'hsm-media-http-'));
    await writeFile(join(directory, 'image.png'), bytes);
    const moduleRef = await Test.createTestingModule({
      controllers: [StreamProbeController],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    filter = new AllExceptionsFilter({ isProduction: true } as AppConfigService);
    // Nest binds catch during initialization, so install the observer first.
    filterCatch = jest.spyOn(filter, 'catch');
    app.useGlobalFilters(filter);
    await app.listen(0, '127.0.0.1');
    origin = await app.getUrl();
  });

  beforeEach(() => {
    active = probe(join(directory, 'image.png'));
    filterCatch.mockClear();
    errors = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  afterEach(async () => {
    for (const client of clients.splice(0)) client.destroy();
    active.release.resolve();
    active.source?.destroy();
    if (active.started) await active.completed.promise;
    // Test cleanup is after fd assertions, never what makes them pass.
    await active.handle?.close();
    errors.mockRestore();
  });

  afterAll(async () => {
    await app?.close();
    filterCatch?.mockRestore();
    if (directory) await rm(directory, { recursive: true, force: true });
  });

  async function expectClosedFile() {
    await active.completed.promise;
    expect(active.source?.closed).toBe(true);
    expect(active.handle?.fd).toBe(-1);
    await request(app.getHttpServer()).get('/stream-probe/health').expect(200, { ok: true });
  }

  it('finishes exact image bytes and closes its real FileHandle without GC', async () => {
    const exchange = connect();
    await exchange.done;
    await expectClosedFile();
    expect(exchange.result.error).toBeUndefined();
    expect(exchange.result.response?.complete).toBe(true);
    expect(Buffer.concat(exchange.chunks)).toEqual(bytes);
    expect(exchange.result.response?.headers).toMatchObject({
      'content-type': 'image/png',
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
    });
    expect(filterCatch).not.toHaveBeenCalled();
    expect(errors).not.toHaveBeenCalled();
  });

  it.each(['before-open', 'before-pipe'] as const)(
    'closes the real descriptor when the browser leaves %s, without a second response',
    async (hold) => {
      active.hold = hold;
      const exchange = connect();
      await (hold === 'before-open' ? active.entered.promise : active.opened.promise);
      if (hold === 'before-pipe') expect(active.handle?.fd).toBeGreaterThanOrEqual(0);
      exchange.client.destroy();
      await active.responseClosed.promise;
      active.release.resolve();
      await expectClosedFile();
      expect(active.failure).toBeUndefined();
      expect(exchange.chunks).toHaveLength(0);
      expect(filterCatch).not.toHaveBeenCalled();
      expect(errors).not.toHaveBeenCalled();
    },
  );

  it('closes the real descriptor after an in-flight browser abort without reporting a server fault', async () => {
    active.pauseAfterChunk = true;
    const exchange = connect();
    await exchange.firstChunk;
    expect(active.handle?.fd).toBeGreaterThanOrEqual(0);
    exchange.client.destroy();
    await active.responseClosed.promise;
    await expectClosedFile();
    expect(Buffer.concat(exchange.chunks).length).toBeLessThan(bytes.length);
    expect(active.failure).toBeUndefined();
    expect(filterCatch).not.toHaveBeenCalled();
    expect(errors).not.toHaveBeenCalled();
  });

  it.each(['before-body', 'after-chunk'] as const)(
    'retains a real upstream read failure %s, closes its descriptor and never writes an error into the image',
    async (when) => {
      active.failBeforeBody = when === 'before-body';
      active.pauseAfterChunk = when === 'after-chunk';
      const exchange = connect();
      if (when === 'after-chunk') {
        await exchange.firstChunk;
        expect(active.handle?.fd).toBeGreaterThanOrEqual(0);
        active.source!.destroy(storageFailure);
      }
      await exchange.done;
      await expectClosedFile();
      expect(active.failure).toBe(storageFailure);
      expect(filterCatch).toHaveBeenCalledTimes(1);
      expect(errors).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(errors.mock.calls)).not.toContain('ERR_HTTP_HEADERS_SENT');
      expect(Buffer.concat(exchange.chunks).toString()).not.toContain('storage');
      expect(Buffer.concat(exchange.chunks).length).toBeLessThan(bytes.length);
      expect(exchange.result.response?.complete ?? false).toBe(false);
    },
  );

  it.each([-1, 1])(
    'rejects a public-media length mismatch (%i byte), closes storage, and logs the original fault',
    async (difference) => {
      active.expectedBytes = bytes.length + difference;
      const exchange = connect();
      await exchange.done;
      await expectClosedFile();
      expect(active.failure).toEqual(new Error('Media length mismatch.'));
      expect(filterCatch).toHaveBeenCalledTimes(1);
      expect(errors).toHaveBeenCalledTimes(1);
      expect(exchange.result.response?.complete ?? false).toBe(false);
      expect(Buffer.concat(exchange.chunks).toString()).not.toContain('INTERNAL_ERROR');
      expect(JSON.stringify(errors.mock.calls)).not.toContain('ERR_HTTP_HEADERS_SENT');
    },
  );

  it('terminates an already committed response when a genuine error reaches the global filter', async () => {
    const exchange = connect('/stream-probe/late-error');
    await exchange.firstChunk;
    active.release.resolve();
    await exchange.done;
    expect(exchange.result.response?.complete).toBe(false);
    expect(Buffer.concat(exchange.chunks).toString()).toBe('partial response');
    expect(filterCatch).toHaveBeenCalledTimes(1);
    expect(errors).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(errors.mock.calls)).not.toContain('ERR_HTTP_HEADERS_SENT');
    await request(app.getHttpServer()).get('/stream-probe/health').expect(200, { ok: true });
  });
});
