import { Injectable, Logger } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { mkdir, open, rm, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, normalize, relative, sep } from 'node:path';
import type { Readable } from 'node:stream';

import { AppConfigService } from '../../config/app-config.service';
import { PresignUploadInput, PresignedUpload, StoragePort } from './storage.port';
import { StorageFaultError, keyFingerprint, storageFaultEvent } from './storage-diagnostics';
import {
  assertMarkerNamespace,
  ensureLocalRootMarker,
  readLocalRootMarker,
  resolveLocalRoot,
} from './storage-root';

// Local-disk dev backend. Used when STORAGE_DRIVER=local (the default).
// Issues a tamper-resistant presigned PUT URL pointing at the API's own
// /v1/media/uploads/:key route, which then validates the signature,
// content-type, and size before writing the binary to a gitignored
// .media-uploads/ directory anchored to the workspace root, preserving a sole
// legacy API-local store. An explicit configured directory stays authoritative.
// The fileUrl points
// at /v1/media/files/:key — a public GET route the controller serves
// from the same directory.
//
// Threat model:
//   - Token tamper: HMAC-SHA256 over `<key>:<exp>:<contentType>:<sizeBytes>`,
//     timing-safe compared. Mutating any of those fields invalidates
//     the signature.
//   - Replay after expiry: `exp` is signed, the route compares it
//     against `Date.now()` and rejects stale tokens.
//   - Path traversal: the controller calls `validateKey()` (below)
//     to reject `..` segments / leading slashes / NUL / outside the
//     root.
//   - Content-type / size mismatch: the route compares the upload
//     headers + body length against the signed values.
//
// All three checks must pass before any byte hits disk.

const PRESIGN_TTL_SECONDS = 5 * 60; // 5 minutes — same window as S3

@Injectable()
export class LocalDiskStorageAdapter extends StoragePort {
  private readonly log = new Logger(LocalDiskStorageAdapter.name);

  constructor(private readonly config: AppConfigService) {
    super();
  }

  async presignUpload(input: PresignUploadInput): Promise<PresignedUpload> {
    validateKey(input.key);
    // Detect a split/invalid root before handing the browser an unusable grant.
    // This creates only the namespace marker; upload bytes remain write-once.
    try {
      await ensureLocalRootMarker(this.rootDir(), 'public');
    } catch (error) {
      const event = storageFaultEvent({
        operation: 'prepare',
        namespace: 'public',
        key: input.key,
        err: error,
      });
      this.log.error(event);
      throw new StorageFaultError(event.outcome === 'missing' ? 'unavailable' : event.outcome);
    }
    const exp = Math.floor(Date.now() / 1000) + PRESIGN_TTL_SECONDS;
    const sig = signToken({
      secret: this.signingSecret(),
      key: input.key,
      exp,
      contentType: input.contentType,
      sizeBytes: input.sizeBytes,
    });
    const base = this.publicBaseUrl();
    const encodedKey = encodeKeyForUrl(input.key);
    const uploadUrl =
      `${base}/v1/media/uploads/${encodedKey}` +
      `?sig=${sig}` +
      `&exp=${exp}` +
      `&ct=${encodeURIComponent(input.contentType)}` +
      `&sz=${input.sizeBytes}`;
    const fileUrl = this.publicUrlForKey(input.key);
    return {
      uploadUrl,
      fileUrl,
      expiresAt: new Date(exp * 1000).toISOString(),
    };
  }

  async readObjectStream(key: string): Promise<Readable | null> {
    let path: string;
    try {
      path = this.absolutePathForKey(key);
    } catch (error) {
      if (isInvalidKey(error)) return null;
      throw this.storageFailure('read', key, error);
    }
    await this.assertReadableRoot('read', key);
    let file: Awaited<ReturnType<typeof open>> | undefined;
    try {
      file = await open(path, 'r');
      if (!(await file.stat()).isFile()) {
        await file.close();
        return null;
      }
      return file.createReadStream();
    } catch (error) {
      // The response stream owns the descriptor only after it is returned.
      await file?.close().catch(() => undefined);
      try {
        if (await isMissingObject(error, path)) return null;
      } catch (ancestorError) {
        throw this.storageFailure('read', key, ancestorError);
      }
      throw this.storageFailure('read', key, error);
    }
  }

  /** The canonical public read URL. Shared with presign above so the two can
   *  never disagree about what a key resolves to. */
  publicUrlForKey(key: string): string {
    return `${this.publicBaseUrl()}/v1/media/files/${encodeKeyForUrl(key)}`;
  }

  // ─── Used by the media controller's PUT handler ────────────────────────

  /** Verify the request matches the signed token, then write the body
   *  to disk under the configured root. Resolves to the on-disk
   *  absolute path; throws AppError-wrapped failures so the
   *  controller can surface them as typed HTTP errors.
   *
   *  Returns void — the caller's job is to map exceptions to wire
   *  errors. We intentionally don't return the disk path so the
   *  controller can't accidentally leak it. */
  async acceptUpload(args: {
    key: string;
    sig: string;
    exp: number;
    contentType: string;
    sizeBytes: number;
    body: Buffer;
    actualContentType: string | null;
  }): Promise<void> {
    if (!Number.isFinite(args.exp) || args.exp * 1000 < Date.now()) {
      throw new Error('expired');
    }
    if (args.actualContentType && args.actualContentType !== args.contentType) {
      throw new Error('content-type-mismatch');
    }
    if (args.body.byteLength !== args.sizeBytes) {
      throw new Error('size-mismatch');
    }
    const expected = signToken({
      secret: this.signingSecret(),
      key: args.key,
      exp: args.exp,
      contentType: args.contentType,
      sizeBytes: args.sizeBytes,
    });
    if (!timingSafeStringEquals(expected, args.sig)) {
      throw new Error('signature-mismatch');
    }
    let abs: string;
    try {
      abs = this.absolutePathForKey(args.key);
    } catch (error) {
      if (isInvalidKey(error)) throw error;
      throw this.storageFailure('write', args.key, error);
    }
    try {
      // Check the namespace BEFORE creating object directories: a rejected
      // public upload must not modify a root reserved for identity evidence.
      await ensureLocalRootMarker(this.rootDir(), 'public');
      await mkdir(dirname(abs), { recursive: true });
    } catch (error) {
      // EEXIST here is a path obstruction, not a replayed object. Only the
      // exclusive object write below can report a legitimate HTTP 409.
      const fault =
        (error as NodeJS.ErrnoException).code === 'EEXIST'
          ? new StorageFaultError('misconfigured')
          : error;
      throw this.storageFailure('write', args.key, fault);
    }
    // A signed PUT is reusable until expiry. Exclusive creation prevents a
    // replay replacing bytes after they were attached or approved.
    // R06 made request attachments write-once, like portfolio media. R20
    // extends that to EVERY key: avatars are finalized by inspecting their
    // leading bytes, and a replay inside the signed window must not swap them
    // afterwards. Every server-minted key embeds a fresh UUID, so no
    // legitimate flow writes the same key twice.
    let file: Awaited<ReturnType<typeof open>> | undefined;
    try {
      file = await open(abs, 'wx');
      await file.writeFile(args.body);
      await file.close();
      file = undefined;
    } catch (error) {
      // Only a successful exclusive open establishes ownership of this attempt's
      // bytes. Remove an interrupted write so retry can succeed; an EEXIST
      // refusal never owns a descriptor and must leave the existing object intact.
      if (file) {
        await file.close().catch(() => undefined);
        await rm(abs, { force: true }).catch(() => undefined);
      }
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw error;
      throw this.storageFailure('write', args.key, error);
    }
    this.log.log({
      msg: 'storage.local.write',
      keyFp: keyFingerprint(args.key),
      bytes: args.body.byteLength,
    });
  }

  /** Resolve a key to its on-disk absolute path. Validates the key
   *  (no traversal, no NUL) and ensures the resolved path stays under
   *  the configured root — defence in depth even after `validateKey`. */
  absolutePathForKey(key: string): string {
    validateKey(key);
    return keyPathWithinRoot(this.rootDir(), key);
  }

  /**
   * Sprint 9B.17 — size and leading bytes, for the avatar finalize check.
   *
   * Opens and reads only `byteCount` bytes rather than loading the file: the
   * caller wants a signature, and an avatar route that read whole files into
   * memory would be a trivially reachable memory-pressure lever.
   */
  async readObjectHead(
    key: string,
    byteCount: number,
  ): Promise<{ sizeBytes: number; head: Uint8Array } | null> {
    let abs: string;
    try {
      abs = this.absolutePathForKey(key);
    } catch (error) {
      // An invalid or escaping key is "not there" as far as a caller is
      // concerned. Distinguishing the two would tell a prober which of their
      // guesses was structurally valid.
      if (isInvalidKey(error)) return null;
      throw this.storageFailure('head', key, error);
    }

    await this.assertReadableRoot('head', key);
    let handle;
    try {
      // OPEN FIRST, then fstat the descriptor.
      //
      // The obvious order — stat(path) to check it is a file, then open(path)
      // — is a time-of-check/time-of-use race: between the two calls the path
      // can be replaced, so the thing described is not necessarily the thing
      // read. That matters here because this measurement is an authorization
      // input: finalize decides whether to publish an object based on the size
      // and leading bytes this returns, and a swapped path would let it
      // approve one file and link another.
      //
      // Opening once and asking the HANDLE removes the window entirely: the
      // stat and the read describe the same file description, whatever
      // happened to the name in between.
      handle = await open(abs, 'r');
      const stats = await handle.stat();
      // A directory opens happily on POSIX; only the fstat says what it is.
      if (!stats.isFile()) return null;

      const buffer = Buffer.alloc(Math.max(0, byteCount));
      const { bytesRead } = await handle.read(buffer, 0, buffer.byteLength, 0);
      return { sizeBytes: stats.size, head: new Uint8Array(buffer.subarray(0, bytesRead)) };
    } catch (error) {
      try {
        if (await isMissingObject(error, abs)) return null;
      } catch (ancestorError) {
        throw this.storageFailure('head', key, ancestorError);
      }
      throw this.storageFailure('head', key, error);
    } finally {
      await handle?.close().catch(() => undefined);
    }
  }

  /** True iff the key's underlying file is readable on disk. Used by
   *  the GET /v1/media/files/:key route. */
  async fileExists(key: string): Promise<boolean> {
    let abs: string;
    try {
      abs = this.absolutePathForKey(key);
    } catch (error) {
      if (isInvalidKey(error)) return false;
      throw this.storageFailure('head', key, error);
    }
    await this.assertReadableRoot('head', key);
    try {
      const s = await stat(abs);
      return s.isFile();
    } catch (error) {
      try {
        if (await isMissingObject(error, abs)) return false;
      } catch (ancestorError) {
        throw this.storageFailure('head', key, ancestorError);
      }
      throw this.storageFailure('head', key, error);
    }
  }

  /**
   * Remove one object. Idempotent — see `StoragePort.deleteObject`.
   *
   * `validateKey` runs first, so a traversal attempt is
   * refused here exactly as it is on every read and write path. The cleanup
   * worker only ever passes a key it read out of `MediaAsset.storageKey`,
   * which the SERVER minted — but this is the layer that must not depend on
   * that being true.
   *
   * `force: true` makes object absence under a valid root a success, which the worker's
   * delete-then-record ordering requires: a crash between the two leaves an
   * object already gone and a row still asking for it. Mirrors the restricted
   * adapter deliberately — one deletion behaviour, not two that can drift.
   *
   * A permission or I/O error still throws. Swallowing one would let the
   * worker record a deletion that did not happen.
   */
  async deleteObject(key: string): Promise<void> {
    validateKey(key);
    try {
      // Resolve once: the root whose namespace was checked must be the one
      // used for deletion. A missing/wrong root cannot certify object absence.
      const root = this.rootDir();
      let info;
      try {
        info = await stat(root);
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code === 'ENOENT' || code === 'ENOTDIR') throw new StorageFaultError('misconfigured');
        throw error;
      }
      if (!info.isDirectory()) throw new StorageFaultError('misconfigured');
      // Existing unmarked roots remain compatible with pre-marker uploads.
      // A marker, when present, is authoritative even when this key is absent.
      const marker = await readLocalRootMarker(root);
      if (marker) assertMarkerNamespace(marker, 'public');
      await rm(keyPathWithinRoot(root, key), { force: true });
    } catch (error) {
      throw this.storageFailure('delete', key, error);
    }
    // A key FINGERPRINT only. Never the signed URL, the public URL or (since
    // R20) the key itself: this line is written on every cleanup pass, and a
    // staged portfolio key is not public. The inventory script emits the same
    // fingerprint, so the line stays correlatable.
    this.log.log({ msg: 'storage.local.delete', keyFp: keyFingerprint(key) });
  }

  // ─── Internals ─────────────────────────────────────────────────────────

  private async assertReadableRoot(operation: string, key: string): Promise<void> {
    // Pre-marker local uploads remain readable. An existing marker must
    // match, including on reads; a copied root must never expose evidence.
    try {
      const marker = await readLocalRootMarker(this.rootDir());
      if (marker) assertMarkerNamespace(marker, 'public');
    } catch (error) {
      // Marker I/O is not object I/O. A corrupt marker path must never be
      // mistaken for an absent image by the ENOENT/ENOTDIR handling below.
      throw this.storageFailure(operation, key, error);
    }
  }

  private storageFailure(operation: string, key: string, error: unknown): StorageFaultError {
    const event = storageFaultEvent({ operation, namespace: 'public', key, err: error });
    // A write failing with ENOENT is a storage outage, not an absent upload.
    // No raw filesystem message, local path or private object key is logged.
    const outcome = event.outcome === 'missing' ? 'unavailable' : event.outcome;
    this.log.error({ ...event, outcome });
    return new StorageFaultError(outcome);
  }

  private signingSecret(): string {
    // Dedicated secret when configured; fall back to JWT_ACCESS_SECRET
    // so dev shells without a new env var still produce signed URLs.
    // The two contexts (JWT vs media tokens) sign different payload
    // shapes so cross-use isn't a vector even with a shared secret.
    const dedicated = this.config.get('MEDIA_SIGNING_SECRET');
    if (dedicated && dedicated.length > 0) return dedicated;
    return this.config.get('JWT_ACCESS_SECRET');
  }

  private publicBaseUrl(): string {
    const env = this.config.get('PUBLIC_API_URL');
    if (env && env.length > 0) return env.replace(/\/+$/, '');
    return `http://localhost:${this.config.get('PORT')}`;
  }

  private rootDir(): string {
    // The resolver keeps native API/worker starts on one workspace root,
    // preserving a sole legacy API-local root and refusing ambiguous roots.
    // Explicit paths stay authoritative; markers enforce the namespace.
    return resolveLocalRoot(this.config.get('LOCAL_STORAGE_DIR'), '.media-uploads').path;
  }
}

// ─── Pure helpers (unit-testable, no I/O) ───────────────────────────────

interface SignArgs {
  secret: string;
  key: string;
  exp: number;
  contentType: string;
  sizeBytes: number;
}

export function signToken(args: SignArgs): string {
  const payload = `${args.key}:${args.exp}:${args.contentType}:${args.sizeBytes}`;
  return createHmac('sha256', args.secret).update(payload).digest('hex');
}

/** Constant-time string comparison. `timingSafeEqual` requires equal
 *  lengths; we early-return false on mismatch to keep the contract
 *  intuitive. */
function timingSafeStringEquals(a: string, b: string): boolean {
  // Defence in depth: the controller already refuses non-string parameters.
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  if (a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

/** Reject keys that could escape the storage root, hide their nature
 *  in null-byte truncation tricks, or are simply invalid. Throws so a
 *  bad key never silently produces a sensible-looking path. */
export function validateKey(key: string): void {
  if (!key || typeof key !== 'string') throw new Error('invalid-key');
  if (key.length > 200) throw new Error('invalid-key');
  if (key.includes('\0')) throw new Error('invalid-key');
  if (key.startsWith('/') || key.startsWith('\\')) throw new Error('invalid-key');
  // Block aliases before filesystem normalization: empty segments collapse
  // repeated slashes, and dot segments can change the selected namespace.
  // This also catches already-decoded `%2e%2e` path traversal.
  const parts = key.split(/[\\/]/);
  for (const p of parts) {
    if (!p || p === '..' || p === '.') throw new Error('invalid-key');
    // R20 — no dot-leading segment. Server-minted keys never have one, and
    // refusing them keeps storage-internal files (the root marker, evidence
    // staging directories) unaddressable from every route and adapter.
    if (p.startsWith('.')) throw new Error('invalid-key');
  }
  // Restrict charset to a portable subset: alnum, dash, underscore,
  // dot, slash. Stricter than POSIX filename rules and avoids cross-
  // platform footguns (Windows reserved chars, etc.).
  if (!/^[A-Za-z0-9._/-]+$/.test(key)) throw new Error('invalid-key');
}

function encodeKeyForUrl(key: string): string {
  return key.split('/').map(encodeURIComponent).join('/');
}

/** The key has already passed validateKey at both callers. relative() also
 * handles filesystem roots, where appending a separator would produce '//'. */
function keyPathWithinRoot(root: string, key: string): string {
  const joined = normalize(join(root, key));
  const fromRoot = relative(root, joined);
  if (fromRoot === '..' || fromRoot.startsWith(`..${sep}`) || isAbsolute(fromRoot)) {
    throw new Error('path-escape');
  }
  return joined;
}

function isInvalidKey(error: unknown): boolean {
  const reason = (error as Error | null)?.message;
  return reason === 'invalid-key' || reason === 'path-escape';
}

/** Windows can report ENOENT when an ancestor is a regular file. Check the
 * nearest existing ancestor before certifying absence. A new, unprovisioned
 * local root is still an ordinary missing upload when its ancestors are dirs. */
async function isMissingObject(error: unknown, absolutePath: string): Promise<boolean> {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  if (code !== 'ENOENT' && code !== 'ENOTDIR') return false;
  let candidate = dirname(absolutePath);
  for (;;) {
    try {
      const info = await stat(candidate);
      if (!info.isDirectory()) throw new StorageFaultError('misconfigured');
      return true;
    } catch (ancestorError) {
      const ancestorCode = (ancestorError as NodeJS.ErrnoException).code;
      if (ancestorCode !== 'ENOENT' && ancestorCode !== 'ENOTDIR') throw ancestorError;
      const parent = dirname(candidate);
      if (parent === candidate) throw new StorageFaultError('misconfigured');
      candidate = parent;
    }
  }
}
