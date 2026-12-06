import type { Response } from 'express';
import type { PortfolioMediaStream } from './portfolio-media.service';
import { streamMediaResponse } from './stream-media-response';

export async function servePortfolioMedia(
  res: Response,
  media: PortfolioMediaStream,
): Promise<void> {
  // Moderation can change. Browser/CDN persistence must not bypass the next check.
  await streamMediaResponse(res, media.stream, {
    'Cache-Control': 'private, no-store',
    Pragma: 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'Content-Type': media.contentType,
    'Content-Disposition': 'inline',
  });
}
