import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectVersionsCommand,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import { Logger } from '@nestjs/common';
import type { PrismaClient } from '@homeservicemarketplace/database';
import type { AppConfigService } from '../../config/app-config.service';
import type { TelemetryService } from '../telemetry/telemetry.service';
import { assertB2Private, connectB2, type B2Connection } from './b2-connection';
import { B2AccessError } from './b2-access-error';
import { PrismaB2VersionStore, type B2VersionStore } from './b2-version-store';
import { validateKey } from './local-disk-storage.adapter';
import {
  RestrictedObjectAlreadyExistsError,
  RestrictedObjectIntegrityError,
} from './restricted-object-storage.port';
import { storageFaultEvent, StorageFaultError, type StorageNamespace } from './storage-diagnostics';
import type { StoredObjectHead } from './storage.port';

export type B2Session = B2Connection & { versions: B2VersionStore };
type Entry = B2Session & { Key: string; digest: string };
type Source = { body: Buffer } | { sourcePath: string };
const log = new Logger('B2Storage');

// Version IDs are opaque header values. Never normalize a corrupt pin or
// turn a missing version into an unversioned read or deletion.
function isPinnedVersion(value: string | undefined): value is string {
  return typeof value === 'string' && value !== 'null' && /^[\x21-\x7e]{1,1024}$/u.test(value);
}

async function lookupVersion(versions: B2VersionStore, digest: string) {
  const version = await versions.lookup(digest);
  if (version !== null && !isPinnedVersion(version)) throw new RestrictedObjectIntegrityError();
  return version;
}

export function b2Session(
  config: AppConfigService,
  db: PrismaClient,
  telemetry?: TelemetryService,
) {
  return new B2Objects(async () => {
    const target = await connectB2(config, telemetry);
    return { ...target, versions: new PrismaB2VersionStore(db, target.bucketId) };
  });
}

// Read exclusively by the VersionId recorded in PostgreSQL. B2 retains
// versions, so a "latest" read could return bytes that never passed review.
// Prefixes are constructed here, never accepted from a URL or a filename.
export class B2Objects {
  private connection?: Promise<B2Session>;
  constructor(private readonly connect: () => Promise<B2Session>) {}

  close() {
    void this.connection?.then(
      ({ client }) => client.destroy(),
      () => undefined,
    );
    this.connection = undefined;
  }

  private session(): Promise<B2Session> {
    this.connection ??= this.connect().catch((err) => {
      this.connection = undefined;
      throw err;
    });
    return this.connection;
  }

  async check(signal?: AbortSignal) {
    await assertB2Private(await this.session(), signal);
  }

  private async run<T>(
    operation: string,
    namespace: StorageNamespace,
    key: string,
    work: (entry: Entry) => Promise<T>,
  ): Promise<T> {
    validateKey(key);
    const digest = createHash('sha256')
      .update('hsm/' + namespace + '/' + key)
      .digest('hex');
    try {
      const session = await this.session();
      // The restricted upload preflight already checked privacy before
      // creating its slot. Pinning the slot uses only the local database so
      // a second network failure cannot strand it. All object I/O rechecks.
      if (namespace !== 'restricted' || (operation !== 'prepare' && operation !== 'binding'))
        await assertB2Private(session);
      return await work({ ...session, digest, Key: 'hsm/' + namespace + '/' + digest });
    } catch (error) {
      if (
        error instanceof RestrictedObjectAlreadyExistsError ||
        error instanceof RestrictedObjectIntegrityError ||
        (error as NodeJS.ErrnoException)?.code === 'EEXIST'
      )
        throw error;
      const event = storageFaultEvent({ operation, namespace, key, err: error });
      log.warn(event);
      if (error instanceof B2AccessError) throw error;
      // A pinned version disappearing is a storage fault, never permission to
      // switch to another version or certify successful erasure.
      throw new StorageFaultError(event.outcome === 'missing' ? 'unavailable' : event.outcome);
    }
  }

  async hasBinding(namespace: StorageNamespace, key: string) {
    return this.run('binding', namespace, key, ({ versions, digest }) =>
      versions.hasBinding(digest),
    );
  }

  async reserve(namespace: StorageNamespace, key: string) {
    return this.run('prepare', namespace, key, ({ versions, digest }) => versions.reserve(digest));
  }

  async write(
    namespace: StorageNamespace,
    key: string,
    input: Source & { sizeBytes: number; contentType: string },
  ) {
    return this.run(
      'write',
      namespace,
      key,
      async ({ client, versions, bucket: Bucket, Key, digest }) => {
        // Disputes and receipts are written directly by the server. Every
        // two-step upload must already belong to this particular bucket.
        const direct =
          namespace === 'restricted' &&
          /^(?:verification\/disputes|financial-receipts)\//u.test(key);
        if (!direct && !(await versions.hasBinding(digest)))
          throw new StorageFaultError('misconfigured');
        const token = randomUUID();
        const claim = await versions.begin(digest, token);
        if (claim === 'busy') throw new StorageFaultError('unavailable');
        if (claim === 'exists') {
          if (namespace === 'restricted') throw new RestrictedObjectAlreadyExistsError();
          throw Object.assign(new Error('Object already exists'), { code: 'EEXIST' });
        }
        let stream: Readable | undefined;
        try {
          if ('sourcePath' in input) {
            stream = createReadStream(input.sourcePath);
            // Own errors from a late fs.open after an early SDK rejection.
            stream.on('error', () => undefined);
          }
          const { VersionId } = await client.send(
            new PutObjectCommand({
              Bucket,
              Key,
              ACL: 'private',
              ContentType: input.contentType,
              ContentLength: input.sizeBytes,
              Body: 'body' in input ? input.body : stream,
              CacheControl: 'private, no-store',
            }),
            { abortSignal: AbortSignal.timeout(30_000) },
          );
          if (!isPinnedVersion(VersionId)) throw new StorageFaultError('misconfigured');
          if (!(await versions.commit(digest, token, VersionId))) {
            // A late writer lost its lease. It can remove only its own version.
            await client.send(new DeleteObjectCommand({ Bucket, Key, VersionId }), {
              abortSignal: AbortSignal.timeout(5000),
            });
            throw new StorageFaultError('unavailable');
          }
        } catch (error) {
          // If commit succeeded but its response was lost, release is a no-op.
          await versions.release(digest, token);
          throw error;
        } finally {
          stream?.destroy();
        }
      },
    );
  }

  async read(
    namespace: StorageNamespace,
    key: string,
    expectedSize?: number,
  ): Promise<Readable | null> {
    return this.run(
      'read',
      namespace,
      key,
      async ({ client, versions, bucket: Bucket, Key, digest }) => {
        const VersionId = await lookupVersion(versions, digest);
        if (VersionId === null) return null;
        const result = await client.send(new GetObjectCommand({ Bucket, Key, VersionId }), {
          abortSignal: AbortSignal.timeout(30_000),
        });
        const body = result.Body;
        if (!(body instanceof Readable)) throw new StorageFaultError('unavailable');
        if (
          result.VersionId !== VersionId ||
          result.DeleteMarker ||
          result.ContentRange !== undefined ||
          (expectedSize !== undefined && result.ContentLength !== expectedSize)
        ) {
          body.destroy();
          throw new RestrictedObjectIntegrityError();
        }
        return body;
      },
    );
  }

  async head(
    namespace: StorageNamespace,
    key: string,
    bytes: number,
  ): Promise<StoredObjectHead | null> {
    if (!Number.isSafeInteger(bytes) || bytes < 1 || bytes > 65536)
      throw new Error('invalid-byte-count');
    return this.run(
      'head',
      namespace,
      key,
      async ({ client, versions, bucket: Bucket, Key, digest }) => {
        const VersionId = await lookupVersion(versions, digest);
        if (VersionId === null) return null;
        const result = await client.send(
          new GetObjectCommand({ Bucket, Key, VersionId, Range: 'bytes=0-' + (bytes - 1) }),
          { abortSignal: AbortSignal.timeout(8000) },
        );
        const body = result.Body;
        if (!(body instanceof Readable)) throw new StorageFaultError('unavailable');
        try {
          const range = result.ContentRange?.match(/^bytes 0-(\d+)\/(\d+)$/u);
          const sizeBytes = range ? Number(range[2]) : Number(result.ContentLength);
          const count = Math.min(bytes, sizeBytes);
          if (
            result.VersionId !== VersionId ||
            result.DeleteMarker ||
            !Number.isSafeInteger(sizeBytes) ||
            sizeBytes < 1 ||
            (result.ContentRange && !range) ||
            (range && Number(range[1]) + 1 !== count) ||
            result.ContentLength !== count
          )
            throw new StorageFaultError('unavailable');
          const head = await body.transformToByteArray();
          if (head.length !== count) throw new StorageFaultError('unavailable');
          return { sizeBytes, head };
        } finally {
          body.destroy();
        }
      },
    );
  }

  async erase(namespace: StorageNamespace, key: string) {
    return this.run(
      'delete',
      namespace,
      key,
      async ({ client, versions, bucket: Bucket, Key, digest }) => {
        // A pre-B2 local row must not be marked deleted simply because a newly
        // selected bucket is empty. Fail closed if its origin cannot be proved.
        if (!(await versions.hasBinding(digest))) throw new StorageFaultError('misconfigured');
        if (!(await versions.retire(digest))) throw new StorageFaultError('unavailable');
        const abortSignal = AbortSignal.timeout(25_000);
        // Remove only versions of this exact key, including hide markers. Always
        // re-list from the start because each delete changes the page boundary.
        for (let pass = 0; pass < 8; pass++) {
          const list = await client.send(
            new ListObjectVersionsCommand({ Bucket, Prefix: Key, MaxKeys: 50 }),
            { abortSignal },
          );
          const exact = [...(list.Versions ?? []), ...(list.DeleteMarkers ?? [])].filter(
            (item) => item.Key === Key,
          );
          if (!exact.length) {
            if (
              list.IsTruncated !== false ||
              (list.Prefix !== undefined && list.Prefix !== Key) ||
              list.Name?.toLowerCase() !== Bucket
            )
              throw new StorageFaultError('unavailable');
            return;
          }
          for (const item of exact) {
            if (!isPinnedVersion(item.VersionId)) throw new StorageFaultError('unavailable');
            await client.send(new DeleteObjectCommand({ Bucket, Key, VersionId: item.VersionId }), {
              abortSignal,
            });
          }
        }
        throw new StorageFaultError('unavailable');
      },
    );
  }
}
