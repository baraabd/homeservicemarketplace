import type { Readable } from 'node:stream';

// Sprint 9B.3 — the server-side object boundary for RESTRICTED evidence.
//
// docs/adr/0009-restricted-identity-media.md
//
// WHY A SECOND PORT RATHER THAN EXTENDING StoragePort
//
// StoragePort is the PUBLIC media boundary. Its whole shape is browser-direct:
// `presignUpload` returns a `uploadUrl` the browser PUTs to and a `fileUrl`
// that is served publicly, cached `immutable`. Every method on it hands a URL
// to a client.
//
// Restricted evidence must never produce a URL of any kind — not a public one,
// not a presigned one, not a short-lived one. A reviewer reads a passport by
// asking the API, which authorises the read against the database, audits it,
// and streams the bytes itself. Adding server-side read/delete to StoragePort
// would put those operations one autocomplete away from the public media
// controller, and would invite exactly the "just presign it" shortcut this
// design exists to prevent.
//
// So: a separate, narrow port with NO URL-returning method at all. That is a
// structural guarantee rather than a convention — a caller cannot leak a
// signed URL for evidence because there is no method that could produce one.
//
// THE DEFECT THIS REPLACES
//
// Sprint 9A's evidence-read.controller injected LocalDiskStorageAdapter
// directly and called `absolutePathForKey()` + `createReadStream()`. That works
// on a developer laptop and fails outright when STORAGE_DRIVER=s3, because
// there is no local path for an object that lives in a bucket. Restricted
// evidence reads were therefore broken in any production configuration. This
// port is what makes both backends work through one interface.

/** Trusted, server-observed metadata. Never client-supplied. */
export interface RestrictedObjectMetadata {
  /** Length as the BACKEND reports it, used to detect truncation. */
  sizeBytes: number;
}

/** A conditional first write lost to an existing immutable evidence object.
 * Contains no storage coordinates or backend exception details. */
export class RestrictedObjectAlreadyExistsError extends Error {
  constructor() {
    super('restricted-object-already-exists');
    this.name = 'RestrictedObjectAlreadyExistsError';
  }
}

/** R20 — the stored object does not match what the database recorded about
 * it (a modified, truncated or substituted object). Carries no coordinates. */
export class RestrictedObjectIntegrityError extends Error {
  constructor() {
    super('restricted-object-integrity');
    this.name = 'RestrictedObjectIntegrityError';
  }
}

/** What the caller's database row says the object must be. Optional so every
 * existing caller keeps working; a caller holding the row should pass it. */
export interface RestrictedReadExpectation {
  sizeBytes: number;
}

/**
 * Server-side object operations for restricted evidence.
 *
 * Keys are always server-generated (see evidence-keys.ts). No method accepts a
 * client-supplied path, and no method returns one.
 */
export interface RestrictedErasureReceipt {
  scope: 'PRIMARY_OBJECT_AND_VERSIONS';
  verifiedAbsent: true;
}

export const RECEIPT_BYTE_LIMIT = 10 * 1024 * 1024;

export interface RestrictedReceiptBuffer {
  key: string;
  body: Buffer;
  contentType: string;
  sizeBytes: number;
}

/** Restricted buffers are for already validated financial evidence only.
 * Verification documents must keep using their separate streaming pipeline. */
export function assertReceiptBuffer(input: RestrictedReceiptBuffer): void {
  if (
    !input.key.startsWith('financial-receipts/') ||
    !['application/pdf', 'image/jpeg', 'image/png'].includes(input.contentType) ||
    !Buffer.isBuffer(input.body) ||
    input.body.length !== input.sizeBytes ||
    input.sizeBytes < 1 ||
    input.sizeBytes > RECEIPT_BYTE_LIMIT
  )
    throw new RestrictedObjectIntegrityError();
}

export abstract class RestrictedObjectStoragePort {
  close(): void {}

  /** Resolve a remote storage origin before allocating a unique upload slot. */
  assertReservationReady?(): Promise<void>;

  /** Bind a preparation to its storage origin before handing it to the
   * uploader. For an existing slot, verify the prior origin before binding
   * any key that could still belong to a different backend. */
  reserveObject?(key: string, existing?: boolean): Promise<void>;

  /** Stronger than DELETE: verify the exact primary object AND its versions
   * are absent. Replicas, backups and local staging are separate inventories.
   * A new/custom adapter must explicitly implement this; never fake success. */
  async eraseObject(_key: string): Promise<RestrictedErasureReceipt> {
    throw new Error('restricted-erasure-unsupported');
  }

  /** Bounded bytes already in memory, e.g. a scanned, re-encoded receipt. */
  putObjectFromBuffer?(input: RestrictedReceiptBuffer): Promise<void>;

  /**
   * Write an object from a file already staged on local disk.
   *
   * Takes a PATH rather than a Buffer deliberately: the ceiling is 10 MiB by
   * default but configurable, and buffering a whole maximum-sized upload per
   * concurrent request is an avoidable memory cliff. The caller streams the
   * request body to a staging file under a hard byte cap, then hands that file
   * here, so memory stays O(chunk) whichever backend is configured.
   * Creates the key atomically ONLY if absent. Existing evidence bytes must
   * never be overwritten; collisions throw RestrictedObjectAlreadyExistsError.
   */
  abstract putObjectFromFile(input: {
    key: string;
    sourcePath: string;
    contentType: string;
    sizeBytes: number;
  }): Promise<void>;

  /**
   * Open an authorised server-side read stream.
   *
   * The CALLER has already authorised this read against the database and
   * audited it. This method does no authorisation of its own — it is the
   * transport, not the policy — which is why it is not reachable from any
   * public route.
   *
   * R20 — with `expected`, the backend-counted length must equal the recorded
   * one before any stream is returned; otherwise RestrictedObjectIntegrityError
   * is thrown and nothing is streamed. Immutable writes make a mismatch
   * impossible through this API; the check is for an object changed underneath
   * it by an operator, a bad restore or a compromised credential.
   */
  abstract openReadStream(key: string, expected?: RestrictedReadExpectation): Promise<Readable>;

  /** Trusted metadata, or null when the object does not exist. Never throws
   *  for absence: "missing" is an ordinary answer during finalize. */
  abstract head(key: string): Promise<RestrictedObjectMetadata | null>;

  /**
   * Delete an object.
   *
   * IDEMPOTENT: deleting something already gone is a success, not an error.
   * Cleanup runs on failure paths and after partial writes, where "it was
   * never created" and "it is now removed" are the same desired end state.
   */
  abstract deleteObject(key: string): Promise<void>;
}

/** DI token. A Symbol so two unrelated modules cannot accidentally bind the
 *  same string identifier — and so this can never be confused with
 *  STORAGE_PORT, which is the public boundary. */
export const RESTRICTED_OBJECT_STORAGE = Symbol.for('HSM_RESTRICTED_OBJECT_STORAGE');
