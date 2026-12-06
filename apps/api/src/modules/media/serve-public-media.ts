import type { Response } from 'express';
import { Transform } from 'node:stream';
import type { PublicMediaStream } from './public-media-read.service';
import { streamMediaResponse } from './stream-media-response';

export async function servePublicMedia(res: Response, media: PublicMediaStream): Promise<void> {
  let count = 0;
  const bounded = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      count += chunk.length;
      if (count > media.sizeBytes) callback(new Error('Media length mismatch.'));
      else callback(null, chunk);
    },
    flush(callback) {
      callback(count === media.sizeBytes ? null : new Error('Media length mismatch.'));
    },
  });
  // Retirement/deletion is checked on every read. A cached immutable response
  // would bypass that decision long after the owning record was withdrawn.
  await streamMediaResponse(
    res,
    media.stream,
    {
      'Cache-Control': 'private, no-store',
      Pragma: 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Content-Type': media.contentType,
      'Content-Disposition': 'inline',
      'Content-Length': media.sizeBytes,
    },
    [bounded],
  );
}
