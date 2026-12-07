import { Readable, Writable } from 'node:stream';
import type { Request, Response } from 'express';

import type { RestrictedObjectStoragePort } from '../../../../infrastructure/storage/restricted-object-storage.port';
import type { AuthenticatedUser } from '../../../iam/authentication/types/authenticated-user';
import type { PermissionResolverService } from '../../../iam/authorization/services/permission-resolver.service';
import { EvidenceReadController } from './evidence-read.controller';
import type { EvidenceReadService } from './evidence-read.service';

function fixture(
  error?: Error,
  options: { bytes?: Buffer; legacy?: boolean; stream?: Readable } = {},
) {
  const grant = {
    storageKey: 'verification/synthetic-case/synthetic-document.pdf',
    sizeBytes: options.bytes?.length ?? 7,
    detectedMimeType: options.legacy ? 'application/octet-stream' : 'application/pdf',
    displayFilename: options.legacy ? null : 'synthetic.pdf',
  };
  const headers = new Map<string, string>();
  const stream = options.stream ?? Readable.from([options.bytes ?? Buffer.from('fixture')]);
  const chunks: Buffer[] = [];
  const openReadStream = jest.fn(async () => {
    expect(headers.has('Content-Type')).toBe(false);
    expect(headers.has('Content-Disposition')).toBe(false);
    if (error) throw error;
    return stream;
  });
  const controller = new EvidenceReadController(
    { authorizeRead: jest.fn().mockResolvedValue(grant) } as unknown as EvidenceReadService,
    {
      resolveFreshForUser: jest.fn().mockResolvedValue(new Set()),
    } as unknown as PermissionResolverService,
    { openReadStream } as unknown as RestrictedObjectStoragePort,
  );
  const res = Object.assign(
    new Writable({
      write(chunk: Buffer, _encoding, callback) {
        chunks.push(chunk);
        callback();
      },
    }),
    { setHeader: (key: string, value: string) => headers.set(key, value) },
  );
  const invoke = () =>
    controller.content(
      { id: 'synthetic-owner' } as AuthenticatedUser,
      'synthetic-document',
      { headers: {}, ip: '127.0.0.1' } as Request,
      res as unknown as Response,
    );
  return { grant, headers, openReadStream, chunks, stream, res, invoke };
}

describe('restricted read storage boundary (G1 / CR-R20-01)', () => {
  it('checks the recorded size before attaching document headers or streaming', async () => {
    const f = fixture();
    await f.invoke();
    expect(f.openReadStream).toHaveBeenCalledWith(f.grant.storageKey, { sizeBytes: 7 });
    expect(f.headers.get('Content-Type')).toBe('application/pdf');
    expect(f.headers.get('Content-Disposition')).toContain('attachment');
    expect(f.headers.get('Cache-Control')).toContain('no-store');
    expect(Buffer.concat(f.chunks).toString()).toBe('fixture');
    expect(f.stream.closed).toBe(true);
  });

  it.each(['missing', 'unavailable', 'size-mismatch'])(
    'refuses %s with no document headers or bytes',
    async (reason) => {
      const f = fixture(new Error(reason));
      await expect(f.invoke()).rejects.toMatchObject({
        code: 'NOT_FOUND',
        message: 'Document not found.',
      });
      expect(f.headers.has('Content-Type')).toBe(false);
      expect(f.headers.has('Content-Disposition')).toBe(false);
      expect(f.headers.get('Cache-Control')).toContain('no-store');
      expect(f.chunks).toHaveLength(0);
    },
  );

  it.each([
    ['image/png', Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')],
    ['image/jpeg', Buffer.from('ffd8ffe000104a464946', 'hex')],
    ['application/pdf', Buffer.from('%PDF-1.7\nSynthetic evidence')],
  ])('detects %s from legacy bytes without a filename or recorded MIME', async (mime, bytes) => {
    const f = fixture(undefined, { bytes: bytes as Buffer, legacy: true });
    await f.invoke();
    expect(f.headers.get('Content-Type')).toBe(mime);
    expect(f.headers.get('Content-Disposition')).toBe('attachment');
    expect(f.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(Buffer.concat(f.chunks)).toEqual(bytes);
    expect(f.stream.closed).toBe(true);
  });

  it.each([
    ['HTML disguised as a document', Buffer.from('<html>unsafe</html>')],
    ['SVG', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')],
    ['truncated PNG signature', Buffer.from('89504e470d0a', 'hex')],
    ['empty object', Buffer.alloc(0)],
  ])('refuses %s before attaching file headers or sending bytes', async (_label, bytes) => {
    const f = fixture(undefined, { bytes: bytes as Buffer, legacy: true });
    await expect(f.invoke()).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
    expect(f.headers.has('Content-Type')).toBe(false);
    expect(f.headers.has('Content-Disposition')).toBe(false);
    expect(f.chunks).toHaveLength(0);
    expect(f.stream.closed).toBe(true);
    expect(f.res.destroyed).toBe(false);
  });

  it('cancels a pending legacy signature read when the browser leaves', async () => {
    let readStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      readStarted = resolve;
    });
    const stream = new Readable({
      read() {
        readStarted();
      },
    });
    const f = fixture(undefined, { legacy: true, stream });
    const running = f.invoke();
    await started;
    f.res.destroy();
    await running;
    expect(stream.closed).toBe(true);
    expect(f.headers.has('Content-Type')).toBe(false);
    expect(f.headers.has('Content-Disposition')).toBe(false);
    expect(f.chunks).toHaveLength(0);
  });
});
