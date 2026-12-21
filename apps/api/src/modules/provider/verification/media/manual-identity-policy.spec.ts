import { hasReviewClearance } from '../case/evidence-readiness';
import {
  canInspectManualImage,
  manualReviewStatus,
  resolveManualReviews,
} from './manual-identity-policy';

const now = new Date();
type Document = Parameters<typeof manualReviewStatus>[0];
const current: Document = {
  kind: 'INDIVIDUAL_IDENTITY',
  serviceCategoryId: null,
  expiresOn: null,
  supersededAt: null,
  mediaAssetId: 'image',
  uploadedByUserId: 'owner',
  manualReviewedAt: now,
  manualReviewerId: 'reviewer',
  manualReviewAssetId: 'image',
  mediaAsset: {
    verificationCaseId: 'case',
    ownerUserId: 'owner',
    purpose: null,
    detectedMimeType: 'image/png',
    visibility: 'RESTRICTED',
    uploadCompletedAt: now,
    deletedAt: null,
    erasureStartedAt: null,
    retainUntil: null,
    scanState: 'PENDING',
    sizeBytes: 98,
    sha256: 'f'.repeat(64),
  },
};
function status(doc: Partial<Document> = {}, asset: Partial<Document['mediaAsset']> = {}) {
  return manualReviewStatus(
    { ...current, ...doc, mediaAsset: { ...current.mediaAsset, ...asset } },
    'case',
    'owner',
    now,
  );
}

describe('manual identity review boundaries', () => {
  it('distinguishes a reusable attestation from an image that must be reviewed again', () => {
    expect(status()).toBe('CONFIRMED');
    expect(
      status(
        { kind: 'AUTHORIZED_REPRESENTATIVE_IDENTITY' },
        { scanState: 'SCAN_FAILED', detectedMimeType: 'image/jpeg' },
      ),
    ).toBe('CONFIRMED');
    expect(status({ manualReviewerId: 'owner' })).toBe('AVAILABLE');
    expect(status({ manualReviewAssetId: 'previous' })).toBe('AVAILABLE');
    expect(status({ manualReviewedAt: null })).toBe('AVAILABLE');
    expect(canInspectManualImage('VERIFIED', 'AVAILABLE')).toBe(false);
    expect(canInspectManualImage('REJECTED', 'CONFIRMED')).toBe(false);
  });

  it.each<Partial<Document>>([
    { kind: 'CATEGORY_LICENSE' },
    { kind: 'BUSINESS_REGISTRATION' },
    { supersededAt: now },
    { expiresOn: now },
    { uploadedByUserId: 'different' },
    { serviceCategoryId: 'trade' },
  ])('does not open a stale or unrelated document %j', (patch) => {
    expect(status(patch)).toBeUndefined();
  });

  it.each<Partial<Document['mediaAsset']>>([
    { ownerUserId: null },
    { ownerUserId: 'different' },
    { verificationCaseId: 'other' },
    { visibility: 'PUBLIC' },
    { uploadCompletedAt: null },
    { deletedAt: now },
    { erasureStartedAt: now },
    { retainUntil: now },
    { detectedMimeType: 'application/pdf' },
    { detectedMimeType: 'image/svg+xml' },
    { detectedMimeType: null },
    { sizeBytes: 0 },
    { sha256: null },
    { sha256: 'bad' },
    { scanState: 'REJECTED' },
    { scanState: 'QUARANTINED' },
    { scanState: 'CLEAN' },
  ])('does not open ineligible media %j', (patch) => {
    expect(status({}, patch)).toBeUndefined();
  });

  it('fails closed outside the explicit manual setting, including unknown and missing values', async () => {
    const findUnique = jest.fn();
    const db = { platformSetting: { findUnique } } as unknown as Parameters<
      typeof resolveManualReviews
    >[0];
    for (const value of [null, 'CLAMAV', 'AUTO', 'manual', 'MANUAL']) {
      findUnique.mockResolvedValueOnce(value === null ? null : { value });
      const { states } = await resolveManualReviews(db, 'case', 'owner', [current]);
      expect(states.has('image')).toBe(value === 'MANUAL');
    }
    for (const state of ['REJECTED', 'QUARANTINED', 'MISSING', 'UNKNOWN']) {
      expect(hasReviewClearance(state, true)).toBe(false);
    }
    for (const state of ['PENDING', 'SCAN_FAILED']) {
      expect(hasReviewClearance(state)).toBe(false);
      expect(hasReviewClearance(state, true)).toBe(true);
    }
  });
});
