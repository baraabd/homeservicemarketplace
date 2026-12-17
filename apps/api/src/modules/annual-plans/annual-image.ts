import type { MediaAsset } from '@homeservicemarketplace/database';
import type { AppConfigService } from '../../config/app-config.service';
import type { RestrictedObjectStoragePort } from '../../infrastructure/storage/restricted-object-storage.port';
import { AppError } from '../../shared/errors/app-error';
import { validateEvidenceBytes } from '../provider/verification/media/evidence-validation';
import { annualMethodId, MAX_RECEIPT_BYTES } from './shamcash.policy';

export function canRenderPrivateReceipt(
  config?: AppConfigService,
  storage?: RestrictedObjectStoragePort,
) {
  if (!config || !storage) return false;
  const driver = config.get('STORAGE_DRIVER');
  if (driver === 'b2') return typeof storage.putObjectFromBuffer === 'function';
  if (driver !== 's3' || typeof storage.putObjectFromFile !== 'function') return false;

  // Unlike general development storage, manual receipts never use a shared bucket.
  const buckets = [
    config.get('S3_BUCKET'),
    config.get('S3_PORTFOLIO_BUCKET'),
    config.get('S3_RESTRICTED_BUCKET'),
  ].map((value) => value?.trim().toLowerCase());
  if (!buckets.every(Boolean) || new Set(buckets).size !== buckets.length) return false;
  const endpoint = config.get('S3_ENDPOINT');
  if (!endpoint) return true; // AWS SDK defaults to its regional TLS endpoint.
  if (!URL.canParse(endpoint)) return false;
  const url = new URL(endpoint);
  return url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash;
}

// This namespace is reserved for freshly rendered pixels from annual
// receipt review. It never contains an original file or a scanner verdict.
export const MANUAL_RECEIPT_PREFIX = 'financial-receipts/annual-rendered/';

type ReceiptAsset = Pick<
  MediaAsset,
  | 'id'
  | 'storageKey'
  | 'sizeBytes'
  | 'scanState'
  | 'scannedAt'
  | 'scanSignature'
  | 'detectedMimeType'
  | 'declaredMimeType'
>;

export function isManualAnnualReceipt(asset: ReceiptAsset) {
  const mime = asset.detectedMimeType;
  return (
    asset.scanState === 'PENDING' &&
    asset.scannedAt === null &&
    asset.scanSignature === null &&
    asset.sizeBytes > 0 &&
    asset.sizeBytes <= MAX_RECEIPT_BYTES &&
    (mime === 'image/png' || mime === 'image/jpeg') &&
    asset.declaredMimeType === mime &&
    asset.storageKey === MANUAL_RECEIPT_PREFIX + asset.id + (mime === 'image/png' ? '.png' : '.jpg')
  );
}

/** Read the persisted policy, not the current rollout switch. Existing proofs
 * stay available after the administrator returns to scanned submissions. */
export function isAnnualReceiptReadable(asset: ReceiptAsset, methodId: string) {
  return (
    asset.scanState === 'CLEAN' ||
    (annualMethodId.safeParse(methodId).success && isManualAnnualReceipt(asset))
  );
}

export function invalidAnnualImage() {
  return new AppError('VALIDATION_ERROR', 'A valid static JPEG or PNG image is required.', 400, {
    reason: 'INVALID_RECEIPT',
  });
}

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

export function validateAnnualImage(input: Parameters<typeof validateEvidenceBytes>[0]) {
  const result = validateEvidenceBytes(input);
  if (!result.ok || result.detected === 'application/pdf') throw invalidAnnualImage();
  return result.detected;
}

/** Decode the complete bounded image. Rebuilding the pixel stream discards
 * metadata and embedded content. This is not a malware scan or proof of payment. */
export async function renderAnnualImage(
  bytes: Buffer,
  mime: 'image/png' | 'image/jpeg',
  maxBytes: number,
) {
  if (mime === 'image/png' && !staticPng(bytes)) throw invalidAnnualImage();
  const sharp = await import('sharp').then((mod) => mod.default).catch(() => null);
  if (!sharp) {
    throw new AppError('DEPENDENCY_UNAVAILABLE', 'Private image decoder unavailable.', 503, {
      reason: 'DECODER_UNAVAILABLE',
    });
  }
  const image = sharp(bytes, { limitInputPixels: 16_000_000, failOn: 'warning', animated: true });
  const metadata = await image.metadata().catch(() => null);
  if (!metadata || (metadata.pages ?? 1) !== 1 || 'image/' + metadata.format !== mime)
    throw invalidAnnualImage();
  const pixels = image.timeout({ seconds: 3 }).autoOrient();
  const encoded =
    mime === 'image/png' ? pixels.png() : pixels.jpeg({ quality: 95, chromaSubsampling: '4:4:4' });
  const evidence = await encoded.toBuffer().catch(() => null);
  if (!evidence?.length || evidence.length > maxBytes) throw invalidAnnualImage();
  return evidence;
}
