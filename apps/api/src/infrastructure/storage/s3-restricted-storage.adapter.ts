import { instrumentStorage } from './storage-telemetry';
import { TelemetryService } from '../telemetry/telemetry.service';
import { Injectable, Logger, Optional } from '@nestjs/common';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectVersionsCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';

import { AppConfigService } from '../../config/app-config.service';
import {
  RestrictedObjectStoragePort,
  assertReceiptBuffer,
  type RestrictedReceiptBuffer,
  RestrictedObjectAlreadyExistsError,
  RestrictedObjectIntegrityError,
  type RestrictedObjectMetadata,
  type RestrictedErasureReceipt,
  type RestrictedReadExpectation,
} from './restricted-object-storage.port';
import { validateKey } from './local-disk-storage.adapter';
import { S3BucketRootGuard } from './s3-storage-root';
import { keyFingerprint, storageFaultEvent } from './storage-diagnostics';

// Sprint 9B.3 — restricted evidence on S3-compatible storage. Production.
//
// Note what this adapter does NOT do: it never presigns. The public S3 adapter
// exists to hand the browser a URL; this one exists so the API can read and
// write bytes itself, because every restricted read must be authorised against
// the database and audited before a byte moves. A presigned URL is a bearer
// capability that outlives the check that produced it, which is precisely what
// ADR 0009 refuses for identity documents.
//
// A SEPARATE BUCKET from public media by default. Same reasoning as the local
// adapter's separate root: the public/restricted split should survive a code
// mistake, and a distinct bucket means a public route that forgot its
// `isRestrictedKey` check still cannot resolve a passport. Falls back to the
// media bucket only if an operator explicitly configures no separate one, and
// the boot check below makes that an explicit choice rather than a silent one.

@Injectable()
export class S3RestrictedStorageAdapter extends RestrictedObjectStoragePort {
  private readonly log = new Logger(S3RestrictedStorageAdapter.name);
  private readonly client: S3Client;
  /** R20 — refuses a bucket marked for another namespace (storage-root.ts). */
  private readonly root = new S3BucketRootGuard(() => this.client);

  constructor(
    private readonly config: AppConfigService,
    @Optional() telemetry?: TelemetryService,
  ) {
    super();
    this.client = this.createClient();
    instrumentStorage(this.client, telemetry);
  }

  /**
   * The marker state of the restricted bucket, for diagnostics and the
   * same-root check across processes. Throws on a namespace mismatch.
   */
  async describeRoot(): Promise<{ rootId: string | null; state: string }> {
    const found = await this.root.check(this.bucket(), 'restricted');
    return {
      rootId: found.state === 'verified' ? found.marker.rootId : null,
      state: found.state,
    };
  }

  /** Mismatch is a misconfiguration; it leaves this class as the same opaque
   *  failure as any other backend fault. */
  private async assertRestrictedBucket(): Promise<void> {
    try {
      await this.root.check(this.bucket(), 'restricted');
    } catch (err) {
      this.log.error(storageFaultEvent({ operation: 'root', namespace: 'restricted', err }));
      throw backendFailure();
    }
  }

  /**
   * The S3 client, as its own method so the contract tests can substitute an
   * in-memory backend by subclassing.
   *
   * A seam rather than a cast: the same behavioural contract has to hold for
   * both adapters, and the only honest way to assert that for S3 without a
   * live bucket is to drive the real command objects against a fake
   * transport.
   */
  protected createClient(): S3Client {
    const endpoint = this.config.get('S3_ENDPOINT');
    return new S3Client({
      region: this.config.get('S3_REGION'),
      ...(endpoint ? { endpoint, forcePathStyle: this.config.get('S3_FORCE_PATH_STYLE') } : {}),
      // The MinIO advisory guard rejects unsigned checksum trailers. Keep
      // ordinary SigV4 uploads without the SDK's optional trailer encoding.
      ...(this.config.get('S3_PORTFOLIO_PRIVACY_MODE') === 'minio'
        ? { requestChecksumCalculation: 'WHEN_REQUIRED' as const }
        : {}),
      ...(this.config.get('S3_ACCESS_KEY_ID') && this.config.get('S3_SECRET_ACCESS_KEY')
        ? {
            credentials: {
              accessKeyId: this.config.get('S3_ACCESS_KEY_ID') as string,
              secretAccessKey: this.config.get('S3_SECRET_ACCESS_KEY') as string,
            },
          }
        : {}),
    });
  }

  async putObjectFromBuffer(input: RestrictedReceiptBuffer): Promise<void> {
    assertReceiptBuffer(input);
    validateKey(input.key);
    await this.assertRestrictedBucket();
    await this.putStream(input, Readable.from([input.body]));
  }

  async putObjectFromFile(input: {
    key: string;
    sourcePath: string;
    contentType: string;
    sizeBytes: number;
  }): Promise<void> {
    validateKey(input.key);
    await this.assertRestrictedBucket();

    // The stream is named, and this method owns it for its whole life.
    //
    // It used to be constructed inline inside PutObjectCommand, which is fine
    // exactly while send() succeeds. When send() REJECTS BEFORE consuming the
    // body — a backend outage — an inline stream is orphaned: nobody reads it
    // and nobody closes it. That is not merely a leaked handle, because
    // createReadStream schedules its open() immediately, so the stream is
    // still going to touch the file. If the staging directory has been removed
    // by then, it emits 'error' with ENOENT, and an 'error' event with no
    // listener is an uncaught exception.
    //
    // It does not fail the code that caused it — by then that work is over. It
    // fails whatever is running next. In CI that was an admin authentication
    // e2e suite, blamed for a storage adapter's file handle.
    //
    // Pinned by s3-restricted-storage.stream-ownership.spec.ts.
    await this.putStream(input, createReadStream(input.sourcePath));
  }

  private async putStream(
    input: Omit<RestrictedReceiptBuffer, 'body'>,
    body: Readable,
  ): Promise<void> {
    // A backstop for the orphaned case ONLY. It cannot hide a real failure: if
    // the stream breaks while the SDK is reading it, that surfaces as send()
    // rejecting, which `guarded` turns into the sanitised error below. This
    // listener exists so a late fs error on a stream nobody is reading any
    // more cannot take the process down.
    body.on('error', () => undefined);

    try {
      await this.guarded(
        () =>
          this.client.send(
            new PutObjectCommand({
              Bucket: this.bucket(),
              Key: input.key,
              // Use the server-counted length for both upload sources.
              Body: body,
              ContentLength: input.sizeBytes,
              ContentType: input.contentType,
              // Finalization and scanning refer to one immutable object version.
              // An upload admitted before completion must not overwrite it later.
              IfNoneMatch: '*',
              // Belt and braces against a bucket whose policy is looser than it
              // should be. Evidence is served by this API or not at all.
              ACL: 'private',
            }),
          ),
        true,
        input.key,
        'put',
      );
    } finally {
      // Settled on BOTH paths. On success the SDK has already consumed and
      // closed it, so this is a no-op; on failure it is the whole point.
      body.destroy();
    }

    this.log.log({ msg: 'restricted.storage.put', bytes: input.sizeBytes });
  }

  async openReadStream(key: string, expected?: RestrictedReadExpectation): Promise<Readable> {
    validateKey(key);
    const out = await this.guarded(
      () => this.client.send(new GetObjectCommand({ Bucket: this.bucket(), Key: key })),
      false,
      key,
      'read',
    );
    const body = out.Body as Readable | undefined;
    if (!body) throw new Error('empty-body');
    // ContentLength of the response we are about to stream, not of a separate
    // HEAD that a concurrent writer could race.
    if (expected && Number(out.ContentLength) !== expected.sizeBytes) {
      body.destroy();
      this.log.error({
        msg: 'storage.integrity_mismatch',
        namespace: 'restricted',
        keyFp: keyFingerprint(key),
      });
      throw new RestrictedObjectIntegrityError();
    }
    return body;
  }

  async head(key: string): Promise<RestrictedObjectMetadata | null> {
    validateKey(key);
    try {
      const out = await this.client.send(
        new HeadObjectCommand({ Bucket: this.bucket(), Key: key }),
      );
      return { sizeBytes: Number(out.ContentLength ?? 0) };
    } catch (err) {
      // 404/NotFound is an ordinary answer during finalize. Anything else is a
      // real backend fault and must not be flattened into "missing", or a
      // credentials outage would read as "the provider never uploaded".
      if (isNotFound(err)) return null;
      this.log.error(storageFaultEvent({ operation: 'head', namespace: 'restricted', key, err }));
      throw backendFailure();
    }
  }

  close(): void {
    this.client.destroy();
  }

  async eraseObject(key: string): Promise<RestrictedErasureReceipt> {
    validateKey(key);
    if (!key.startsWith('verification/')) throw new Error('restricted-erasure-invalid-namespace');
    const Bucket = this.bucket();
    const abortSignal = AbortSignal.timeout(45_000);
    try {
      // R20 — a bucket marked for another namespace cannot certify anything.
      await this.root.check(Bucket, 'restricted');
      // A current-object 404 is NOT a versioned-bucket erasure receipt.
      // List permission is mandatory even if versioning currently is disabled.
      await this.client.send(new DeleteObjectCommand({ Bucket, Key: key }), { abortSignal });
      for (let batch = 0; batch < 20; batch += 1) {
        // Start at the same exact prefix after each deletion: no deleted marker
        // is reused as a cursor. Siblings sharing the prefix are never removed.
        const found = await this.client.send(
          new ListObjectVersionsCommand({
            Bucket,
            Prefix: key,
            MaxKeys: 100,
          }),
          { abortSignal },
        );
        const exact = [...(found.Versions ?? []), ...(found.DeleteMarkers ?? [])].filter(
          (item) => item.Key === key,
        );
        if (exact.length === 0) {
          // When truncated, absence in the first page cannot certify absence.
          if (found.IsTruncated) throw new Error('incomplete-version-inventory');
          try {
            await this.client.send(new HeadObjectCommand({ Bucket, Key: key }), { abortSignal });
            throw new Error('object-remains');
          } catch (error) {
            if (!isNotFound(error)) throw error;
          }
          return { scope: 'PRIMARY_OBJECT_AND_VERSIONS', verifiedAbsent: true };
        }
        for (const item of exact) {
          if (!item.VersionId) throw new Error('missing-version-id');
          await this.client.send(
            new DeleteObjectCommand({
              Bucket,
              Key: key,
              VersionId: item.VersionId,
            }),
            { abortSignal },
          );
        }
      }
      throw new Error('version-budget-exhausted');
    } catch (err) {
      this.log.error(storageFaultEvent({ operation: 'erase', namespace: 'restricted', key, err }));
      // Includes AccessDenied, Object Lock and transport timeouts. Never
      // bypass a legal hold and never print raw storage exception details.
      // eslint-disable-next-line preserve-caught-error -- Privacy boundary: SDK causes name the bucket and key.
      throw new Error('restricted-erasure-unconfirmed');
    }
  }

  async deleteObject(key: string): Promise<void> {
    validateKey(key);
    // S3 DELETE is already idempotent — deleting a missing key succeeds.
    await this.guarded(
      () => this.client.send(new DeleteObjectCommand({ Bucket: this.bucket(), Key: key })),
      false,
      key,
      'delete',
    );
    this.log.log({ msg: 'restricted.storage.delete' });
  }

  /**
   * Every S3 call goes through here so a backend error cannot escape.
   *
   * Raw SDK errors are chatty by design: they name the bucket, sometimes the
   * key, and in an AccessDenied they can echo the principal. That text reaches
   * logs, error trackers and — via an unhandled rejection — occasionally a
   * response body. For a bucket that holds passports, none of it may leave
   * this class, so the whole family collapses to one opaque failure.
   *
   * The contract suite asserts this by making a fake backend throw an error
   * containing a bucket name and a credential-shaped token, then checking
   * neither survives.
   */
  private async guarded<T>(
    run: () => Promise<T>,
    immutableWrite = false,
    key?: string,
    operation = 'call',
  ): Promise<T> {
    try {
      return await run();
    } catch (err) {
      const error = err as { name?: string; $metadata?: { httpStatusCode?: number } };
      if (
        immutableWrite &&
        (error?.name === 'PreconditionFailed' ||
          error?.name === 'ConditionalRequestConflict' ||
          error?.$metadata?.httpStatusCode === 412 ||
          error?.$metadata?.httpStatusCode === 409)
      )
        throw new RestrictedObjectAlreadyExistsError();
      // R20 — classified (missing / denied / misconfigured / unavailable) and
      // keyed by fingerprint. The error NAME is a stable, non-sensitive
      // classifier; the message is deliberately never logged.
      this.log.error({
        ...storageFaultEvent({ operation, namespace: 'restricted', key, err }),
        msg: 'restricted.storage.backend_error',
      });
      throw backendFailure();
    }
  }

  /** The restricted bucket. Never logged, never returned to a caller. */
  private bucket(): string {
    const dedicated = this.config.get('S3_RESTRICTED_BUCKET');
    if (dedicated && dedicated.length > 0) return dedicated;
    const shared = this.config.get('S3_BUCKET');
    if (shared && shared.length > 0) return shared;
    throw new Error('restricted-storage-misconfigured');
  }
}

/** S3 signals absence several ways depending on the backend and whether the
 *  caller has ListBucket. All of them mean the object is not there. */
function isNotFound(err: unknown): boolean {
  const e = err as { name?: string; $metadata?: { httpStatusCode?: number } };
  return e?.name === 'NotFound' || e?.name === 'NoSuchKey' || e?.$metadata?.httpStatusCode === 404;
}

/**
 * The single opaque failure every backend fault becomes.
 *
 * One message, no bucket, no key, no principal, no SDK detail. Callers that
 * need to distinguish "absent" from "broken" use head()'s null instead.
 */
function backendFailure(): Error {
  return new Error('restricted-storage-unavailable');
}
