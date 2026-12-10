import type { S3Client } from '@aws-sdk/client-s3';
import { Logger } from '@nestjs/common';
import { createHash, createHmac } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';

import type { AppConfigService } from '../../config/app-config.service';
import { signToken } from './local-disk-storage.adapter';
import { S3RestrictedStorageAdapter } from './s3-restricted-storage.adapter';
import { S3StorageAdapter } from './s3-storage.adapter';
import { buildStorageRootMarker, STORAGE_ROOT_MARKER_KEY } from './storage-root';

// Only the final HTTP transport is replaced. The installed SDK still resolves
// endpoints, serializes commands, encodes/checksums streams and signs requests.
// No socket or TLS handshake occurs: these tests assert the HTTPS target and
// independently verify the emitted SigV4 signature using synthetic credentials.
const accessKeyId = 'synthetic-storage-key';
const secretAccessKey = 'synthetic-storage-signing-secret';
const uploadSecret = 'synthetic-api-upload-grant-secret';
const bytes = Buffer.from('%PDF-1.4\nSynthetic storage transport fixture.\n%%EOF\n');
const imageBytes = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
  'base64',
);

type WireRequest = {
  protocol: string;
  hostname: string;
  method: string;
  path: string;
  query: Record<string, string | string[]>;
  headers: Record<string, string>;
  body?: unknown;
};
type CapturedPut = WireRequest & { sentBytes: Buffer };

function config(mode?: 'aws' | 'minio'): AppConfigService {
  const values: Record<string, unknown> = {
    S3_REGION: 'us-east-1',
    S3_ENDPOINT: 'https://storage.fixture.invalid',
    S3_FORCE_PATH_STYLE: true,
    S3_PORTFOLIO_PRIVACY_MODE: mode,
    S3_ACCESS_KEY_ID: accessKeyId,
    S3_SECRET_ACCESS_KEY: secretAccessKey,
    S3_BUCKET: 'public-fixture',
    S3_RESTRICTED_BUCKET: 'restricted-fixture',
    S3_UPLOAD_TRANSPORT: 'api',
    MEDIA_SIGNING_SECRET: uploadSecret,
  };
  return { get: (key: string) => values[key] } as unknown as AppConfigService;
}

function captureTransport(
  adapter: S3StorageAdapter | S3RestrictedStorageAdapter,
  rejectPut = false,
) {
  const client = Reflect.get(adapter, 'client') as S3Client;
  client.config.requestHandler.destroy?.();
  const puts: CapturedPut[] = [];
  client.config.requestHandler = {
    async handle(request: WireRequest) {
      if (request.method === 'GET' && request.path.endsWith(`/${STORAGE_ROOT_MARKER_KEY}`)) {
        const namespace = request.path.startsWith('/restricted-fixture/') ? 'restricted' : 'public';
        const marker = Buffer.from(JSON.stringify(buildStorageRootMarker(namespace)));
        return {
          response: {
            statusCode: 200,
            headers: {
              'content-type': 'application/json',
              'content-length': String(marker.length),
            },
            body: Readable.from([marker]),
          },
        };
      }
      if (request.method !== 'PUT') throw new Error('Unexpected synthetic storage request');
      const captured: CapturedPut = {
        ...request,
        headers: { ...request.headers },
        sentBytes: Buffer.alloc(0),
      };
      puts.push(captured);
      if (rejectPut) {
        return {
          response: {
            statusCode: 403,
            headers: { 'content-type': 'application/xml' },
            body: Readable.from(['<Error><Code>AccessDenied</Code></Error>']),
          },
        };
      }
      if (request.body instanceof Readable) {
        const chunks: Buffer[] = [];
        for await (const chunk of request.body) chunks.push(Buffer.from(chunk));
        captured.sentBytes = Buffer.concat(chunks);
      } else if (request.body instanceof Uint8Array) {
        captured.sentBytes = Buffer.from(request.body);
      } else {
        throw new Error('Expected the real SDK upload body');
      }
      return { response: { statusCode: 200, headers: {}, body: Readable.from([]) } };
    },
    destroy() {},
    updateHttpClientConfig() {},
    httpHandlerConfigs: () => ({}),
  };
  return { client, puts };
}

function expectSignedHttps(put: CapturedPut) {
  expect(put.protocol).toBe('https:');
  expect(put.hostname).toBe('storage.fixture.invalid');
  const authorization = put.headers.authorization;
  const match =
    /^AWS4-HMAC-SHA256 Credential=([^/]+)\/([^,]+), SignedHeaders=([^,]+), Signature=([a-f0-9]{64})$/.exec(
      authorization,
    );
  expect(match).not.toBeNull();
  if (!match) throw new Error('Expected a real SigV4 authorization header');
  const [, key, scope, signedHeaders, signature] = match;
  expect(key).toBe(accessKeyId);
  expect(scope).toMatch(/^\d{8}\/us-east-1\/s3\/aws4_request$/);
  const names = signedHeaders.split(';');
  expect(names).toEqual(expect.arrayContaining(['host', 'if-none-match', 'x-amz-content-sha256']));
  const canonicalHeaders = names
    .map((name) => `${name}:${put.headers[name].trim().replace(/\s+/g, ' ')}\n`)
    .join('');
  const canonicalQuery = Object.entries(put.query)
    .flatMap(([name, value]) =>
      (Array.isArray(value) ? value : [value]).map(
        (item) => `${encodeURIComponent(name)}=${encodeURIComponent(item)}`,
      ),
    )
    .sort()
    .join('&');
  const canonical = [
    put.method,
    put.path,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    put.headers['x-amz-content-sha256'],
  ].join('\n');
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    put.headers['x-amz-date'],
    scope,
    createHash('sha256').update(canonical).digest('hex'),
  ].join('\n');
  let signingKey: Buffer = Buffer.from(`AWS4${secretAccessKey}`);
  for (const component of scope.split('/'))
    signingKey = createHmac('sha256', signingKey).update(component).digest();
  expect(createHmac('sha256', signingKey).update(stringToSign).digest('hex')).toBe(signature);
  expect(put.headers['if-none-match']).toBe('*');
}

describe('S3 MinIO uploads through the actual SDK', () => {
  let root: string;
  let sourcePath: string;
  let previousChecksumPolicy: string | undefined;
  const clients: S3Client[] = [];

  beforeAll(async () => {
    previousChecksumPolicy = process.env.AWS_REQUEST_CHECKSUM_CALCULATION;
    process.env.AWS_REQUEST_CHECKSUM_CALCULATION = 'WHEN_SUPPORTED';
    root = await mkdtemp(join(tmpdir(), 'hsm-s3-trailer-'));
    sourcePath = join(root, 'synthetic.pdf');
    await writeFile(sourcePath, bytes);
  });
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => {
    for (const client of clients.splice(0)) client.destroy();
    jest.restoreAllMocks();
  });
  afterAll(async () => {
    if (previousChecksumPolicy === undefined) delete process.env.AWS_REQUEST_CHECKSUM_CALCULATION;
    else process.env.AWS_REQUEST_CHECKSUM_CALCULATION = previousChecksumPolicy;
    await rm(root, { recursive: true, force: true });
  });

  it('streams restricted MinIO bytes without the blocked trailer and preserves the signed private/create-only write', async () => {
    const adapter = new S3RestrictedStorageAdapter(config('minio'));
    const { client, puts } = captureTransport(adapter);
    clients.push(client);
    await adapter.putObjectFromFile({
      key: 'verification/case-1/asset-1.pdf',
      sourcePath,
      contentType: 'application/pdf',
      sizeBytes: bytes.length,
    });
    expect(puts).toHaveLength(1);
    const put = puts[0];
    expectSignedHttps(put);
    expect(put.headers['x-amz-content-sha256']).toBe('UNSIGNED-PAYLOAD');
    expect(put.headers['x-amz-trailer']).toBeUndefined();
    expect(put.headers['content-encoding']).toBeUndefined();
    expect(put.headers['content-length']).toBe(String(bytes.length));
    expect(put.headers['content-type']).toBe('application/pdf');
    expect(put.headers['x-amz-acl']).toBe('private');
    expect(put.sentBytes).toEqual(bytes);
    expect(put.body).toBeInstanceOf(Readable);
    expect((put.body as Readable).destroyed).toBe(true);
  });

  it.each(['aws', undefined] as const)(
    'preserves default SDK checksum trailers without explicit MinIO mode (%p)',
    async (mode) => {
      const adapter = new S3RestrictedStorageAdapter(config(mode));
      const { client, puts } = captureTransport(adapter);
      clients.push(client);
      await adapter.putObjectFromFile({
        key: 'verification/case-1/asset-1.pdf',
        sourcePath,
        contentType: 'application/pdf',
        sizeBytes: bytes.length,
      });
      expect(puts).toHaveLength(1);
      const put = puts[0];
      expectSignedHttps(put);
      expect(put.headers['x-amz-content-sha256']).toBe('STREAMING-UNSIGNED-PAYLOAD-TRAILER');
      expect(put.headers['content-encoding']).toContain('aws-chunked');
      expect(put.headers['x-amz-trailer']).toMatch(/^x-amz-checksum-/);
      expect(put.sentBytes).not.toEqual(bytes);
      expect(put.sentBytes.includes(bytes)).toBe(true);
      expect(put.sentBytes.toString()).toContain(put.headers['x-amz-trailer']);
    },
  );

  it.each(['minio', 'aws'] as const)(
    'keeps API public uploads signed and byte-exact (%s)',
    async (mode) => {
      const adapter = new S3StorageAdapter(config(mode));
      const { client, puts } = captureTransport(adapter);
      clients.push(client);
      const input = {
        key: 'requests/synthetic-image.png',
        contentType: 'image/png',
        sizeBytes: imageBytes.length,
        exp: Math.floor(Date.now() / 1000) + 60,
      };
      await adapter.acceptUpload({
        ...input,
        body: imageBytes,
        actualContentType: input.contentType,
        sig: signToken({ ...input, secret: uploadSecret }),
      });
      expect(puts).toHaveLength(1);
      const put = puts[0];
      expectSignedHttps(put);
      expect(put.sentBytes).toEqual(imageBytes);
      expect(put.headers['content-length']).toBe(String(imageBytes.length));
      expect(put.headers['x-amz-content-sha256']).not.toBe('STREAMING-UNSIGNED-PAYLOAD-TRAILER');
      expect(put.headers['x-amz-trailer']).toBeUndefined();
      const checksumHeaders = Object.keys(put.headers).filter((name) =>
        name.startsWith('x-amz-checksum-'),
      );
      if (mode === 'minio') expect(checksumHeaders).toEqual([]);
      else expect(checksumHeaders).not.toEqual([]);
    },
  );

  it('closes the MinIO source stream if the real SDK transport rejects before consuming it', async () => {
    const adapter = new S3RestrictedStorageAdapter(config('minio'));
    const { client, puts } = captureTransport(adapter, true);
    clients.push(client);
    await expect(
      adapter.putObjectFromFile({
        key: 'verification/case-1/asset-1.pdf',
        sourcePath,
        contentType: 'application/pdf',
        sizeBytes: bytes.length,
      }),
    ).rejects.toBeDefined();
    expect(puts).toHaveLength(1);
    expectSignedHttps(puts[0]);
    expect(puts[0].sentBytes).toHaveLength(0);
    const body = puts[0].body;
    expect(body).toBeInstanceOf(Readable);
    expect((body as Readable).destroyed).toBe(true);
  });
});
