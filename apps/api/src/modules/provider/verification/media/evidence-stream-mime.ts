import type { Readable } from 'node:stream';

import { AppError } from '../../../../shared/errors/app-error';
import { detectEvidenceMime, SIGNATURE_PROBE_BYTES, type EvidenceMimeType } from './file-signature';

const PROBE_TIMEOUT_MS = 5_000;

/** Recover missing legacy metadata from the authorized object's actual bytes.
 *
 * Called only inside streamMediaResponse's ownership boundary. The prefix is
 * put back before piping; no identity bytes are retained, logged or written to
 * another object. A filename or client-declared content type is never evidence
 * of the format. Existing detected types continue through the ordinary path.
 */
export function detectEvidenceStreamMime(
  source: Readable,
  signal: AbortSignal,
): Promise<EvidenceMimeType> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => finish(notFound()), PROBE_TIMEOUT_MS);
    timer.unref();

    function finish(error: unknown, mime?: EvidenceMimeType) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      source.off('readable', readPrefix);
      source.off('end', ended);
      source.off('error', failed);
      source.off('close', closed);
      signal.removeEventListener('abort', aborted);
      if (error) reject(error);
      else resolve(mime!);
    }

    function readPrefix() {
      try {
        const chunk: unknown = source.read(SIGNATURE_PROBE_BYTES);
        if (chunk === null) {
          if (source.readableEnded) finish(notFound());
          return;
        }
        if (!(chunk instanceof Uint8Array)) {
          finish(notFound());
          return;
        }
        const mime = detectEvidenceMime(chunk.subarray(0, SIGNATURE_PROBE_BYTES));
        if (!mime) {
          finish(notFound());
          return;
        }
        source.unshift(chunk);
        finish(null, mime);
      } catch (error) {
        finish(error);
      }
    }

    function ended() {
      finish(notFound());
    }
    function failed(error: Error) {
      finish(error);
    }
    function closed() {
      finish(
        Object.assign(new Error('Evidence stream closed.'), { code: 'ERR_STREAM_PREMATURE_CLOSE' }),
      );
    }
    function aborted() {
      finish(
        Object.assign(new Error('Evidence read cancelled.'), {
          code: 'ERR_STREAM_PREMATURE_CLOSE',
        }),
      );
    }

    source.on('readable', readPrefix);
    source.once('end', ended);
    source.once('error', failed);
    source.once('close', closed);
    signal.addEventListener('abort', aborted, { once: true });
    if (signal.aborted) aborted();
    else if (source.errored) failed(source.errored);
    else if (source.destroyed) closed();
    else readPrefix();
  });
}

function notFound(): AppError {
  return new AppError('NOT_FOUND', 'Document not found.', 404);
}
