import type { Prisma, PrismaTx } from '@homeservicemarketplace/database';
import { evidenceScanKey } from '../media/scan-decision';

interface Attachment {
  id: string;
  uploadedAt: Date;
}

/** Both the worker and the status view must ignore a withdrawn application,
 * a later submission, or a file changed after the provider's confirmation. */
export async function hasCurrentJoiningIntent(
  tx: PrismaTx,
  profileId: string,
  userId: string,
  snapshot: Prisma.JsonValue,
  documents: Attachment[],
): Promise<boolean> {
  const joining = (
    snapshot as { joining?: { submissionId?: unknown; documentId?: unknown } } | null
  )?.joining;
  if (
    typeof joining?.submissionId !== 'string' ||
    !documents.some((doc) => doc.id === joining.documentId)
  )
    return false;

  const latest = await tx.providerOnboardingSubmission.findFirst({
    where: {
      providerProfileId: profileId,
      providerProfile: { userId, deletedAt: null, onboardingState: 'DOCUMENTS_REQUIRED' },
    },
    orderBy: [{ submittedAt: 'desc' }, { id: 'desc' }],
    select: { id: true, submittedByUserId: true, submittedAt: true, decidedAt: true },
  });
  return (
    latest?.id === joining.submissionId &&
    latest.submittedByUserId === userId &&
    !latest.decidedAt &&
    documents.every((doc) => doc.uploadedAt <= latest.submittedAt)
  );
}

interface ScannedAttachment extends Attachment {
  mediaAssetId: string;
  supersededAt: Date | null;
  mediaAsset: { scanState: string } | null;
}

/** CLEAN and SUBMITTED are separate commits. Suppress duplicate prompts only
 * during the handoff, never indefinitely if event delivery stalls. No event
 * identifiers, payloads, or private snapshot fields leave this read. */
export async function joiningSubmissionQueued(
  tx: PrismaTx,
  profile: { id: string; userId: string | null },
  row: { state: string; requirementsSnapshot: Prisma.JsonValue; documents: ScannedAttachment[] },
): Promise<boolean> {
  if (row.state !== 'DRAFT' || !profile.userId) return false;
  const current = (row.documents ?? []).filter((doc) => !doc.supersededAt);
  if (!current.length || !current.every((doc) => doc.mediaAsset?.scanState === 'CLEAN'))
    return false;
  if (
    !(await hasCurrentJoiningIntent(
      tx,
      profile.id,
      profile.userId,
      row.requirementsSnapshot,
      current,
    ))
  )
    return false;

  const pending = await tx.outboxEvent.findFirst({
    where: {
      dedupeKey: { in: current.map((doc) => evidenceScanKey(doc.mediaAssetId, 'CLEAN')) },
      status: { in: ['PENDING', 'PROCESSING'] },
      createdAt: { gte: new Date(Date.now() - 120_000) },
    },
    select: { id: true },
  });
  return Boolean(pending);
}
