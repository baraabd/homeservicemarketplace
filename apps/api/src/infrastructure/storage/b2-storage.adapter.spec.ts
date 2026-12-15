import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buffer } from 'node:stream/consumers';
import { S3Client } from '@aws-sdk/client-s3';
import { PrismaClient } from '@homeservicemarketplace/database';
import { makeTestSecret } from '../../../test/support/test-secrets';
import type { AppConfigService } from '../../config/app-config.service';
import { B2Objects } from './b2-objects';
import { createApiUploadGrant } from './api-upload-grant';
import { B2RestrictedStorageAdapter, B2StorageAdapter } from './b2-storage.adapter';
import { PrismaB2VersionStore } from './b2-version-store';
import { randomUUID } from 'node:crypto';

// Exercise real SDK request signing, streaming, XML parsing, ranged reads and
// version pinning, with a loopback-only simulation of a versioned B2 bucket.
const dbSuite = process.env.RUN_DB_INTEGRATION === '1' ? describe : describe.skip;
dbSuite('Backblaze private bucket via the signed API transport', () => {
  const bucket = 'mixedcasebucket';
  const region = 'us-east-005';
  const bucketId = randomUUID();
  const bytes = Buffer.from('original fixture');
  const storage = new Map<string, Map<string, Buffer>>();
  const faults: string[] = [];
  let isPublic = false;
  let unavailable = false;
  let noVersion = false;
  let directory: string;
  let client: S3Client;
  let db: PrismaClient;
  let media: B2StorageAdapter;
  let identity: B2RestrictedStorageAdapter;
  let store: B2Objects;
  const config = {
    get: (k: string) =>
      ({
        PUBLIC_API_URL: 'http://localhost:4000',
        B2_BUCKET: 'MixedCaseBucket',
        MEDIA_SIGNING_SECRET: makeTestSecret('b2-http'),
        RESTRICTED_STORAGE_DIR: directory,
        B2_RECOVER_LOCAL_PENDING: 'true',
      })[k],
  } as unknown as AppConfigService;
  const objectName = /^hsm\/(public|portfolio-staging|restricted)\/[a-f0-9]{64}$/u;
  const server = createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', 'application/octet-stream');
    const url = new URL(req.url!, 'http://127.0.0.1');
    const key = url.pathname.slice(bucket.length + 2);
    const query = url.searchParams;
    const version = query.get('versionId');
    const xml = (s: string) => {
      res.setHeader('content-type', 'application/xml');
      res.end(s);
    };
    if (
      !req.headers.authorization?.includes('/' + region + '/s3/aws4_request') ||
      !url.pathname.startsWith('/' + bucket + '/')
    )
      faults.push('signing');
    if (query.has('acl')) {
      const extra = isPublic
        ? '<Grant><Grantee><URI>AllUsers</URI></Grantee><Permission>READ</Permission></Grant>'
        : '';
      xml(
        '<AccessControlPolicy xmlns="http://s3.amazonaws.com/doc/2006-03-01/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><Owner><ID>owner</ID></Owner><AccessControlList><Grant><Grantee xsi:type="CanonicalUser"><ID>owner</ID></Grantee><Permission>FULL_CONTROL</Permission></Grant>' +
          extra +
          '</AccessControlList></AccessControlPolicy>',
      );
      return;
    }
    if (query.has('versions')) {
      const requested = query.get('prefix');
      if (!requested || !objectName.test(requested)) {
        res.statusCode = 400;
        xml('<Error><Code>InvalidArgument</Code></Error>');
        return;
      }
      // Never interpolate a request parameter into the XML response. Keys
      // come only from the fixture's allowlisted, stored object names.
      const entries: string[] = [];
      for (const [storedName, versions] of storage) {
        if (storedName !== requested) continue;
        for (const id of versions.keys())
          entries.push(
            '<Version><Key>' + storedName + '</Key><VersionId>' + id + '</VersionId></Version>',
          );
      }
      xml(
        '<ListVersionsResult><Name>MixedCaseBucket</Name><IsTruncated>false</IsTruncated>' +
          entries.join('') +
          '</ListVersionsResult>',
      );
      return;
    }
    if (!objectName.test(key)) {
      faults.push('key');
      res.writeHead(400).end();
      return;
    }
    if (req.method === 'PUT') {
      const data = await buffer(req);
      if (unavailable) {
        res.statusCode = 503;
        xml('<Error><Code>ServiceUnavailable</Code></Error>');
        return;
      }
      if (
        req.headers['x-amz-acl'] !== 'private' ||
        req.headers['content-encoding'] === 'aws-chunked' ||
        data.length !== Number(req.headers['content-length'])
      )
        faults.push('upload');
      const id = randomUUID();
      const versions = storage.get(key) ?? new Map<string, Buffer>();
      versions.set(id, data);
      storage.set(key, versions);
      if (!noVersion) res.setHeader('x-amz-version-id', id);
      res.end();
      return;
    }
    if (!version) faults.push('unversioned access');
    if (req.method === 'DELETE') {
      storage.get(key)?.delete(version!);
      res.statusCode = 204;
      res.end();
      return;
    }
    const data = storage.get(key)?.get(version!);
    if (!data) {
      res.statusCode = 404;
      xml('<Error><Code>NoSuchVersion</Code></Error>');
      return;
    }
    res.setHeader('x-amz-version-id', version!);
    if (req.headers.range) {
      const last = Math.min(Number(req.headers.range.split('-')[1]), data.length - 1);
      res.statusCode = 206;
      res.setHeader('Content-Range', 'bytes 0-' + last + '/' + data.length);
      res.end(data.subarray(0, last + 1));
      return;
    }
    res.end(data);
  });
  beforeAll(async () => {
    db = new PrismaClient();
    directory = await mkdtemp(join(tmpdir(), 'hsm-private-b2-'));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    client = new S3Client({
      endpoint: 'http://127.0.0.1:' + (server.address() as AddressInfo).port,
      region,
      credentials: { accessKeyId: 'fixture', secretAccessKey: makeTestSecret('b2-loopback') },
      forcePathStyle: true,
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
      maxAttempts: 1,
    });
    store = new B2Objects(async () => ({
      client,
      bucket,
      bucketId,
      versions: new PrismaB2VersionStore(db, bucketId),
    }));
    media = new B2StorageAdapter(config, db, undefined, store);
    identity = new B2RestrictedStorageAdapter(config, db, undefined, store);
  });
  afterAll(async () => {
    client?.destroy();
    server.close();
    if (directory) await rm(directory, { force: true, recursive: true });
    await db.b2ObjectVersion.deleteMany({ where: { bucketId } });
    await db.$disconnect();
  });
  afterEach(() => {
    isPublic = false;
    unavailable = false;
    noVersion = false;
    storage.clear();
    expect(faults).toEqual([]);
  });
  it('rejects invalid version filters without echoing them into XML', async () => {
    const marker = 'invalid-filter-marker';
    const response = await fetch(
      'http://127.0.0.1:' +
        (server.address() as AddressInfo).port +
        '/' +
        bucket +
        '/?versions&prefix=' +
        encodeURIComponent(marker),
      { headers: { authorization: 'fixture/' + region + '/s3/aws4_request' } },
    );
    expect(response.status).toBe(400);
    expect(await response.text()).not.toContain(marker);
  });
  async function grant(prefix: string) {
    const input = {
      key: prefix + '/owner/' + randomUUID() + '.png',
      contentType: 'image/png' as const,
      sizeBytes: bytes.length,
    };
    const prepared = await media.presignUpload(input);
    const url = new URL(prepared.uploadUrl);
    expect(url.origin).toBe('http://localhost:4000');
    expect(prepared.fileUrl).toBe('http://localhost:4000/v1/media/files/' + input.key);
    return {
      ...input,
      body: bytes,
      sig: url.searchParams.get('sig')!,
      exp: Number(url.searchParams.get('exp')),
      actualContentType: input.contentType,
    };
  }
  it.each(['requests', 'avatars', 'portfolio-staging'])(
    'signs, uploads and serves only the bound %s version',
    async (prefix) => {
      const args = await grant(prefix);
      await expect(media.acceptUpload({ ...args, sig: 'a'.repeat(64) })).rejects.toThrow(
        'signature-mismatch',
      );
      await media.acceptUpload(args);
      const [remote] = storage.values();
      remote.set('unexpected-newer-version', Buffer.alloc(bytes.length));
      await expect(
        media.acceptUpload({ ...args, body: Buffer.alloc(bytes.length) }),
      ).rejects.toMatchObject({ code: 'EEXIST' });
      expect(await media.readObjectHead(args.key, 3)).toEqual({
        sizeBytes: bytes.length,
        head: new Uint8Array(bytes.subarray(0, 3)),
      });
      expect(await buffer((await media.readObjectStream(args.key))!)).toEqual(bytes);
      await media.deleteObject(args.key);
      await media.deleteObject(args.key);
      expect(remote.size).toBe(0);
      expect(await media.readObjectStream(args.key)).toBeNull();
      await expect(media.acceptUpload(args)).rejects.toMatchObject({ code: 'EEXIST' });
    },
  );
  it('rechecks privacy after granting and rejects a public bucket', async () => {
    const args = await grant('requests');
    isPublic = true;
    await expect(media.acceptUpload(args)).rejects.toMatchObject({ outcome: 'denied' });
    expect(storage.size).toBe(0);
  });
  it('refuses a grant from the local driver, even for an already reserved key', async () => {
    const args = await grant('avatars');
    const other = createApiUploadGrant(args, makeTestSecret('b2-http'), 'http://localhost:4000');
    const query = new URL(other.uploadUrl).searchParams;
    await expect(
      media.acceptUpload({
        ...args,
        sig: query.get('sig')!,
        exp: Number(query.get('exp')),
      }),
    ).rejects.toThrow('signature-mismatch');
    expect(storage.size).toBe(0);
  });
  it.each(['verification/disputes/', 'financial-receipts/intent/'])(
    'round-trips an authenticated server upload under %s without exposing a URL',
    async (prefix) => {
      const key = prefix + randomUUID() + (prefix.startsWith('verification') ? '.enc' : '.png');
      const sourcePath = join(directory, 'protected.bin');
      await writeFile(sourcePath, bytes);
      await identity.putObjectFromFile({
        key,
        sourcePath,
        sizeBytes: bytes.length,
        contentType: 'application/octet-stream',
      });
      expect(() => media.publicUrlForKey(key)).toThrow('invalid-key');
      expect(await buffer(await identity.openReadStream(key))).toEqual(bytes);
      await identity.deleteObject(key);
      expect(await identity.head(key)).toBeNull();
    },
  );
  it('allows a retry after ambiguous failure, never serving uncommitted versions', async () => {
    const args = await grant('requests');
    unavailable = true;
    await expect(media.acceptUpload(args)).rejects.toMatchObject({ outcome: 'unavailable' });
    unavailable = false;
    noVersion = true;
    await expect(media.acceptUpload(args)).rejects.toMatchObject({ outcome: 'misconfigured' });
    expect(await media.readObjectStream(args.key)).toBeNull();
    noVersion = false;
    await media.acceptUpload(args);
    expect(await buffer((await media.readObjectStream(args.key))!)).toEqual(bytes);
    await media.deleteObject(args.key);
    expect([...storage.values()][0].size).toBe(0);
  });
  it('streams restricted evidence, denies public access, verifies size and erases all versions', async () => {
    const key = 'verification/case/' + randomUUID() + '.png';
    const sourcePath = join(directory, 'probe.png');
    await writeFile(sourcePath, bytes);
    const input = { key, sourcePath, sizeBytes: bytes.length, contentType: 'image/png' };
    await identity.reserveObject(key);
    await identity.putObjectFromFile(input);
    expect(() => media.publicUrlForKey(key)).toThrow('invalid-key');
    expect(() => media.readObjectStream(key)).toThrow('invalid-key');
    expect(await identity.head(key)).toEqual({ sizeBytes: bytes.length });
    await expect(identity.putObjectFromFile(input)).rejects.toMatchObject({
      name: 'RestrictedObjectAlreadyExistsError',
    });
    await expect(identity.openReadStream(key, { sizeBytes: 1 })).rejects.toMatchObject({
      name: 'RestrictedObjectIntegrityError',
    });
    expect(await buffer(await identity.openReadStream(key))).toEqual(bytes);
    await expect(identity.eraseObject(key)).resolves.toMatchObject({ verifiedAbsent: true });
    expect(await identity.head(key)).toBeNull();
    await expect(identity.eraseObject('verification/unbound/foo.jpg')).rejects.toMatchObject({
      outcome: 'misconfigured',
    });
  });
  it('does not rebind pending local bytes; a proven empty slot can be retired', async () => {
    const key = 'verification/case/' + randomUUID() + '.jpg';
    await mkdir(join(directory, 'verification', 'case'), { recursive: true });
    await writeFile(join(directory, key), bytes);
    await expect(identity.reserveObject(key, true)).rejects.toMatchObject({
      outcome: 'misconfigured',
    });
    await identity.reserveObject(key + '-absent', true);
    await identity.deleteObject(key + '-absent');
  });
});
