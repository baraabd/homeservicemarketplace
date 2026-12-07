import type { Response } from 'express';
import { Readable, Writable } from 'node:stream';
import { servePortfolioMedia } from './serve-portfolio-media';

function response(onWrite?: () => void) {
  const chunks: Buffer[] = [];
  const headers = new Map<string, unknown>();
  const wire = Object.assign(
    new Writable({
      write(chunk: Buffer, _encoding, callback) {
        chunks.push(chunk);
        onWrite?.();
        callback();
      },
    }),
    { setHeader: jest.fn((name: string, value: unknown) => headers.set(name, value)) },
  );
  return { res: wire as unknown as Response, wire, chunks, headers };
}

describe('portfolio media stream ownership', () => {
  it('delivers the exact image with the existing moderation/privacy headers', async () => {
    const f = response();
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    const stream = Readable.from(bytes);
    await servePortfolioMedia(f.res, { stream, contentType: 'image/png' });
    expect(Buffer.concat(f.chunks)).toEqual(bytes);
    expect(Object.fromEntries(f.headers)).toEqual({
      'Cache-Control': 'private, no-store',
      Pragma: 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Content-Type': 'image/png',
      'Content-Disposition': 'inline',
    });
    expect(stream.closed).toBe(true);
  });

  it.each(['destroyed', 'ended'] as const)(
    'closes an unused source before touching a response that has already %s',
    async (state) => {
      const f = response();
      if (state === 'destroyed') f.res.destroy();
      else f.res.end();
      const stream = new Readable({ read() {} });
      await expect(
        servePortfolioMedia(f.res, { stream, contentType: 'image/png' }),
      ).resolves.toBeUndefined();
      expect(stream.closed).toBe(true);
      expect(f.wire.setHeader).not.toHaveBeenCalled();
      expect(f.chunks).toHaveLength(0);
    },
  );

  it('treats a response-first interruption as cancellation and closes the source', async () => {
    const f = response(() => f.res.destroy());
    const stream = new Readable({ read() {} });
    const serving = servePortfolioMedia(f.res, { stream, contentType: 'image/png' });
    stream.push(Buffer.from('first image chunk'));
    await expect(serving).resolves.toBeUndefined();
    expect(stream.closed).toBe(true);
    expect(f.res.destroyed).toBe(true);
  });

  it.each(['EIO', 'ECONNRESET', 'ERR_STREAM_PREMATURE_CLOSE'])(
    'retains an upstream %s even though pipeline also destroys the response',
    async (code) => {
      const f = response();
      const stream = new Readable({ read() {} });
      const failure = Object.assign(new Error('storage failed'), { code });
      const serving = servePortfolioMedia(f.res, { stream, contentType: 'image/png' });
      stream.destroy(failure);
      await expect(serving).rejects.toBe(failure);
      expect(stream.closed).toBe(true);
      expect(f.res.destroyed).toBe(true);
    },
  );

  it('retains an upstream close without EOF rather than misclassifying it as a browser abort', async () => {
    const f = response();
    const stream = new Readable({ read() {} });
    const serving = servePortfolioMedia(f.res, { stream, contentType: 'image/png' });
    stream.destroy();
    await expect(serving).rejects.toMatchObject({ code: 'ERR_STREAM_PREMATURE_CLOSE' });
    expect(f.res.destroyed).toBe(true);
    expect(stream.closed).toBe(true);
  });

  it('retains a real close failure even if the response was already disconnected', async () => {
    const f = response();
    f.res.destroy();
    const failure = Object.assign(new Error('storage close failed'), { code: 'EIO' });
    const stream = new Readable({
      read() {},
      destroy(_error, callback) {
        callback(failure);
      },
    });
    await expect(servePortfolioMedia(f.res, { stream, contentType: 'image/png' })).rejects.toBe(
      failure,
    );
    expect(stream.closed).toBe(true);
  });

  it('closes the source if configuring the response fails before pipeline takes ownership', async () => {
    const f = response();
    const failure = new Error('header setup failed');
    f.wire.setHeader.mockImplementation(() => {
      throw failure;
    });
    const stream = new Readable({ read() {} });
    await expect(servePortfolioMedia(f.res, { stream, contentType: 'image/png' })).rejects.toBe(
      failure,
    );
    expect(stream.closed).toBe(true);
  });
});
