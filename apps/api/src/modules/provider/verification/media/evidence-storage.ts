import type { RestrictedObjectStoragePort } from '../../../../infrastructure/storage/restricted-object-storage.port';
import { createHash } from 'node:crypto';
import type { Readable } from 'node:stream';

import { mediaStorageReason } from '../../../../infrastructure/storage/storage-diagnostics';
import { AppError } from '../../../../shared/errors/app-error';

export const STORED_CONTENT_TIMEOUT_MS = 5_000;

/** The upload and scanner must inspect the same immutable bytes. Never
 * accept a valid-looking prefix if the stream exceeds its recorded size. */
export async function matchesStoredEvidence(
  stream: Readable,
  { sizeBytes, sha256 }: { sizeBytes: number; sha256: string | null },
  onChunk?: (chunk: Uint8Array) => void,
): Promise<boolean> {
  if (
    !Number.isSafeInteger(sizeBytes) ||
    sizeBytes <= 0 ||
    !sha256 ||
    !/^[a-f0-9]{64}$/.test(sha256)
  )
    return false;

  const hash = createHash('sha256');
  let received = 0;
  for await (const chunk of stream) {
    if (!(chunk instanceof Uint8Array)) return false;
    received += chunk.byteLength;
    if (received > sizeBytes) return false;
    hash.update(chunk);
    onChunk?.(chunk);
  }
  return received === sizeBytes && hash.digest('hex') === sha256;
}

/** Own acquired streams even when open resolves after the request timed out.
 * Neither storage coordinates nor backend exception details escape here. */
export async function withStorageDeadline<T>(
  operation: (ownStream: (stream: Readable) => Readable) => Promise<T>,
  deadline = Date.now() + STORED_CONTENT_TIMEOUT_MS,
): Promise<T> {
  let settled = false;
  let stream: Readable | undefined;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error('evidence-storage-timeout');
    const expired = new Promise<never>((_resolve, reject) => {
      timeout = setTimeout(() => reject(new Error('evidence-storage-timeout')), remaining);
    });
    return await Promise.race([
      operation((opened) => {
        // A late backend stream can fail after the caller has already gone.
        // The iterator still observes read failures on the active path.
        opened.on('error', () => undefined);
        if (settled) {
          opened.destroy();
          throw new Error('evidence-storage-timeout');
        }
        stream = opened;
        return opened;
      }),
      expired,
    ]);
  } catch (error) {
    throw new AppError(
      'DEPENDENCY_UNAVAILABLE',
      'Storage is unavailable. Try again shortly.',
      503,
      { reason: mediaStorageReason(error) },
    );
  } finally {
    settled = true;
    if (timeout) clearTimeout(timeout);
    stream?.destroy();
  }
}

/** Use the same byte count, digest and storage deadline for both review modes. */
export function readStoredEvidence(
  objects: RestrictedObjectStoragePort,
  asset: { storageKey: string; sizeBytes: number; sha256: string | null },
): Promise<Buffer> {
  return withStorageDeadline(async (ownStream) => {
    const stream = ownStream(
      await objects.openReadStream(asset.storageKey, { sizeBytes: asset.sizeBytes }),
    );
    const chunks: Buffer[] = [];
    const matches = await matchesStoredEvidence(stream, asset, (chunk) => {
      chunks.push(Buffer.from(chunk));
    });
    if (!matches) throw new Error('evidence-content-mismatch');
    return Buffer.concat(chunks);
  });
}
