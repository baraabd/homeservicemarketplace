import { Injectable } from '@nestjs/common';
import type { OutboxEvent, Prisma, PrismaTx } from '@homeservicemarketplace/database';

import type { OutboxHandler } from '../../../../infrastructure/outbox/outbox.handler';
import { OutboxEventType } from '../../../../infrastructure/outbox/outbox.tokens';
import { AppError } from '../../../../shared/errors/app-error';
import { ProviderVerificationCaseService } from './provider-verification-case.service';
import { VerificationCaseWorkflowService } from './verification-case-workflow.service';

/** A provider may opt into identity review with their application. The intent
 * lives only on the private case. A delayed scan can finish this exact command
 * but cannot submit a replacement document or a withdrawn application. */
@Injectable()
export class JoiningIdentityService implements OutboxHandler {
  readonly name = 'onboarding.identity-review';
  readonly eventTypes = [OutboxEventType.EVIDENCE_SCANNED] as const;

  constructor(
    private readonly cases: ProviderVerificationCaseService,
    private readonly workflow: VerificationCaseWorkflowService,
  ) {}

  async attach(
    tx: PrismaTx,
    userId: string,
    profileId: string,
    submissionId: string,
    documentId: string,
  ) {
    // The wizard already owns the profile lock. Serialize with evidence
    // replacement and with the scan handler before reading the active slot.
    await tx.$queryRaw`SELECT id FROM "VerificationCase" WHERE "providerProfileId" = ${profileId} AND state = 'DRAFT' FOR UPDATE`;
    const draft = await tx.verificationCase.findFirst({
      where: {
        providerProfileId: profileId,
        providerProfile: { userId, deletedAt: null },
        state: 'DRAFT',
        documents: {
          some: {
            id: documentId,
            uploadedByUserId: userId,
            kind: { in: ['INDIVIDUAL_IDENTITY', 'AUTHORIZED_REPRESENTATIVE_IDENTITY'] },
            serviceCategoryId: null,
            supersededAt: null,
            mediaAsset: {
              ownerUserId: userId,
              visibility: 'RESTRICTED',
              uploadCompletedAt: { not: null },
              deletedAt: null,
              erasureStartedAt: null,
            },
          },
        },
      },
      select: { id: true, createdAt: true },
    });
    if (!draft)
      throw new AppError(
        'CONFLICT',
        'Identity information has changed. Review your application again.',
        409,
      );

    const requirements = await this.cases.joiningRequirements(userId, draft.createdAt, tx);
    await tx.verificationCase.update({
      where: { id: draft.id, state: 'DRAFT' },
      data: {
        policyVersion: requirements.policyVersion,
        country: requirements.subjectScope.countryCode,
        providerType: requirements.subjectScope.providerType,
        requirementsSnapshot: {
          ...requirements,
          joining: { submissionId, documentId },
        } as unknown as Prisma.InputJsonValue,
      },
    });
    await this.submitIfReady(tx, userId, draft.id);
  }

  async handle(event: OutboxEvent, tx: PrismaTx) {
    const payload = event.payload as { caseId?: unknown; scanState?: unknown } | null;
    if (payload?.scanState !== 'CLEAN' || typeof payload.caseId !== 'string') return;
    const caseId = payload.caseId;
    // Follow the wizard lock order so withdrawal cannot race a late scan.
    await tx.$queryRaw`SELECT p.id FROM "ProviderProfile" p JOIN "VerificationCase" c ON c."providerProfileId"=p.id WHERE c.id=${caseId} FOR UPDATE OF p`;
    await tx.$queryRaw`SELECT id FROM "VerificationCase" WHERE id = ${caseId} FOR UPDATE`;
    const draft = await tx.verificationCase.findFirst({
      where: {
        id: caseId,
        state: 'DRAFT',
        providerProfile: { deletedAt: null, onboardingState: 'DOCUMENTS_REQUIRED' },
      },
      select: {
        providerProfileId: true,
        providerProfile: { select: { userId: true } },
        requirementsSnapshot: true,
        documents: { where: { supersededAt: null }, select: { id: true, uploadedAt: true } },
      },
    });
    const joining = (
      draft?.requirementsSnapshot as {
        joining?: { submissionId?: unknown; documentId?: unknown };
      } | null
    )?.joining;
    const userId = draft?.providerProfile.userId;
    if (
      !draft ||
      !userId ||
      typeof joining?.submissionId !== 'string' ||
      !draft.documents.some((doc) => doc.id === joining.documentId)
    )
      return;
    const latest = await tx.providerOnboardingSubmission.findFirst({
      where: { providerProfileId: draft.providerProfileId },
      orderBy: [{ submittedAt: 'desc' }, { id: 'desc' }],
      select: { id: true, submittedByUserId: true, submittedAt: true, decidedAt: true },
    });
    if (
      !latest ||
      latest.id !== joining.submissionId ||
      latest.submittedByUserId !== userId ||
      latest.decidedAt ||
      draft.documents.some((doc) => doc.uploadedAt > latest.submittedAt)
    )
      return;
    await this.submitIfReady(tx, userId, caseId);
  }

  private async submitIfReady(tx: PrismaTx, userId: string, caseId: string) {
    try {
      await this.workflow.submit(userId, { caseId, expectedState: 'DRAFT' }, tx);
    } catch (error) {
      // A pending scan or additional requirement must not turn a valid
      // application into a failed save. Propagate all actual command failures.
      if (
        error instanceof AppError &&
        error.status === 422 &&
        Array.isArray((error.details as { blockers?: unknown } | null)?.blockers)
      )
        return;
      throw error;
    }
  }
}
