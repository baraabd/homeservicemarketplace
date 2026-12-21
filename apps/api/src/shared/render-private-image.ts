import { AppError } from './errors/app-error';

// PNG decoders may expose only the first frame of an APNG, with pages=1.
// Check chunk boundaries rather than searching inside compressed pixel data.
function staticPng(bytes: Buffer) {
  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const kind = bytes.toString('latin1', offset + 4, offset + 8);
    if (kind === 'acTL' || kind === 'fcTL' || kind === 'fdAT') return false;
    offset += bytes.readUInt32BE(offset) + 12;
    if (kind === 'IEND') return offset === bytes.length;
  }
  return false;
}

/** Decode the complete bounded image. Rebuilding the pixel stream discards
 * metadata and embedded content. This is not a malware scan or proof of payment. */
export async function renderPrivateImage(
  bytes: Buffer,
  mime: 'image/png' | 'image/jpeg',
  maxBytes: number,
  invalidImage: () => AppError,
  output: 'image/png' | 'image/jpeg' = mime,
) {
  if (mime === 'image/png' && !staticPng(bytes)) throw invalidImage();
  const sharp = await import('sharp').then((mod) => mod.default).catch(() => null);
  if (!sharp) {
    throw new AppError('DEPENDENCY_UNAVAILABLE', 'Private image decoder unavailable.', 503, {
      reason: 'DECODER_UNAVAILABLE',
    });
  }
  const image = sharp(bytes, { limitInputPixels: 16_000_000, failOn: 'warning', animated: true });
  const metadata = await image.metadata().catch(() => null);
  if (!metadata || (metadata.pages ?? 1) !== 1 || 'image/' + metadata.format !== mime)
    throw invalidImage();
  const pixels = image.timeout({ seconds: 3 }).autoOrient();
  const encoded =
    output === 'image/png'
      ? pixels.png()
      : pixels.jpeg({ quality: 95, chromaSubsampling: '4:4:4' });
  const evidence = await encoded.toBuffer().catch(() => null);
  if (!evidence?.length || evidence.length > maxBytes) throw invalidImage();
  return evidence;
}
