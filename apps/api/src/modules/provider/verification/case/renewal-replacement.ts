import type { Prisma, VerificationReasonCode } from '@homeservicemarketplace/database';
import { renewalHistory } from '../policy/renewal';

/** Both the provider projection and the command must evaluate the same return. */
export const latestProviderDecision = {
  orderBy: renewalHistory.select.decisions.orderBy,
  take: 1,
  select: { outcome: true, reasonCode: true, decidedAt: true },
} satisfies Prisma.VerificationDecisionFindManyArgs;

type Requirement = { kind: string; serviceCategoryId: string | null };
type UploadedDocument = Requirement & {
  uploadedAt: Date;
  supersededAt: Date | null;
  mediaAsset: { scanState: string } | null;
};

const REPLACEMENT_REASONS: ReadonlySet<VerificationReasonCode> = new Set([
  'DOCUMENT_MISSING',
  'DOCUMENT_ILLEGIBLE',
  'DOCUMENT_EXPIRED',
  'DOCUMENT_MISMATCH',
  'LICENSE_MISSING_FOR_CATEGORY',
  'LICENSE_EXPIRED',
]);

/** A reviewer can return a renewal for a replacement. A previous CLEAN
 * malware verdict says nothing about whether the provider responded.
 * Decisions identify a reason but no specific document, so require a fresh
 * copy for at least one requested slot and leave the final judgement to review. */
export function needsRenewalReplacement(input: {
  isRenewal: boolean;
  state: string;
  decision?: { reasonCode: VerificationReasonCode; decidedAt: Date };
  requirements: readonly Requirement[];
  documents: readonly UploadedDocument[];
}): boolean {
  const { isRenewal, state, decision, requirements, documents } = input;
  if (!isRenewal || state !== 'ACTION_REQUIRED') return false;
  if (!decision) return true;
  if (!REPLACEMENT_REASONS.has(decision.reasonCode)) return false;
  const license =
    decision.reasonCode === 'LICENSE_MISSING_FOR_CATEGORY' ||
    decision.reasonCode === 'LICENSE_EXPIRED';
  return !documents.some(
    (doc) =>
      doc.supersededAt === null &&
      doc.uploadedAt > decision.decidedAt &&
      doc.mediaAsset?.scanState === 'CLEAN' &&
      (!license || doc.kind === 'CATEGORY_LICENSE') &&
      requirements.some(
        (req) => req.kind === doc.kind && req.serviceCategoryId === doc.serviceCategoryId,
      ),
  );
}
