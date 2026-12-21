import type { Prisma, PrismaTx } from '@homeservicemarketplace/database';
import { readIdentityScanMode } from './identity-scan-mode';

export const MANUAL_IDENTITY_KINDS = [
  'INDIVIDUAL_IDENTITY',
  'AUTHORIZED_REPRESENTATIVE_IDENTITY',
] as const;
export const MANUAL_IMAGE_TYPES = ['image/jpeg', 'image/png'] as const;

export const manualDocumentSelect = {
  kind: true,
  serviceCategoryId: true,
  supersededAt: true,
  expiresOn: true,
  mediaAssetId: true,
  uploadedByUserId: true,
  manualReviewedAt: true,
  manualReviewerId: true,
  manualReviewAssetId: true,
} satisfies Prisma.VerificationDocumentSelect;
export const manualMediaSelect = {
  verificationCaseId: true,
  ownerUserId: true,
  purpose: true,
  detectedMimeType: true,
  visibility: true,
  uploadCompletedAt: true,
  deletedAt: true,
  erasureStartedAt: true,
  retainUntil: true,
  scanState: true,
  sha256: true,
  sizeBytes: true,
} satisfies Prisma.MediaAssetSelect;

type ManualDocument = Prisma.VerificationDocumentGetPayload<{
  select: typeof manualDocumentSelect & { mediaAsset: { select: typeof manualMediaSelect } };
}>;

/** Raw evidence remains locked. Only current, completed, bound identity images
 * may be decoded. A missing owner or legacy association requires a real scan. */
export function manualReviewStatus(
  doc: ManualDocument,
  caseId: string,
  ownerId: string | null,
  now: Date,
) {
  const asset = doc.mediaAsset;
  if (
    !ownerId ||
    doc.uploadedByUserId !== ownerId ||
    !asset ||
    !MANUAL_IDENTITY_KINDS.some((kind) => kind === doc.kind) ||
    doc.serviceCategoryId !== null ||
    doc.supersededAt ||
    (doc.expiresOn && doc.expiresOn <= now) ||
    asset.ownerUserId !== ownerId ||
    asset.verificationCaseId !== caseId ||
    asset.purpose !== null ||
    asset.visibility !== 'RESTRICTED' ||
    !asset.uploadCompletedAt ||
    !Number.isFinite(asset.uploadCompletedAt.getTime()) ||
    asset.deletedAt ||
    asset.erasureStartedAt ||
    (asset.retainUntil && asset.retainUntil <= now) ||
    !MANUAL_IMAGE_TYPES.some((mime) => mime === asset.detectedMimeType) ||
    !asset.sha256 ||
    !/^[a-f0-9]{64}$/.test(asset.sha256) ||
    !Number.isSafeInteger(asset.sizeBytes) ||
    asset.sizeBytes <= 0 ||
    (asset.scanState !== 'PENDING' && asset.scanState !== 'SCAN_FAILED')
  )
    return undefined;
  return doc.manualReviewedAt &&
    doc.manualReviewerId &&
    doc.manualReviewerId !== ownerId &&
    doc.manualReviewAssetId === doc.mediaAssetId
    ? ('CONFIRMED' as const)
    : ('AVAILABLE' as const);
}

export function canInspectManualImage(
  state: string,
  status: 'AVAILABLE' | 'CONFIRMED' | undefined,
) {
  return (
    !!status &&
    (['DRAFT', 'ACTION_REQUIRED', 'SUBMITTED', 'IN_REVIEW'].includes(state) ||
      (state === 'VERIFIED' && status === 'CONFIRMED'))
  );
}

/** Add a derived fact to internal decision inputs only after checking the current
 * mode. A quarantine or switching back to ClamAV makes previous attestations inert. */
export async function resolveManualReviews(
  db: Pick<PrismaTx, 'platformSetting'>,
  caseId: string,
  ownerId: string | null,
  documents: ManualDocument[],
  includeAvailable = false,
) {
  const states = new Map<string, 'AVAILABLE' | 'CONFIRMED'>();
  if (!includeAvailable && !documents.some((doc) => doc.manualReviewedAt)) return { states };
  const mode = await readIdentityScanMode(db);
  if (mode === 'MANUAL') {
    const now = new Date();
    for (const doc of documents) {
      const status = manualReviewStatus(doc, caseId, ownerId, now);
      if (status) states.set(doc.mediaAssetId, status);
    }
  }
  return { mode, states };
}
