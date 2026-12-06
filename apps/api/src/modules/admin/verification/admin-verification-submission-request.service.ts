import { Injectable } from '@nestjs/common';
import { Prisma } from '@homeservicemarketplace/database';
import type { PrismaTx } from '@homeservicemarketplace/database';
import type {
  RequestVerificationSubmissionRequest,
  RequestVerificationSubmissionResponse,
} from '@homeservicemarketplace/contracts';

import { TransactionRunner } from '../../../infrastructure/prisma/transaction.runner';
import { AppError } from '../../../shared/errors/app-error';
import { AuditService } from '../../iam/audit/audit.service';
import { PermissionResolverService } from '../../iam/authorization/services/permission-resolver.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { verificationSubmissionRequestKey } from './verification-submission-request-key';

/** Ask the owner to finish an existing case without impersonating submission. */
@Injectable()
export class AdminVerificationSubmissionRequestService {
  constructor(
    private readonly tx: TransactionRunner,
    private readonly permissions: PermissionResolverService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
  ) {}

  async request(
    reviewerUserId: string,
    caseId: string,
    input: RequestVerificationSubmissionRequest,
  ): Promise<RequestVerificationSubmissionResponse> {
    // A competing reviewer can create the same deduped reminder concurrently.
    // Re-read once in a new transaction, keeping every authorization/staleness
    // check, so a retry never resets a notification's read/deleted state.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        return await this.tx.run((db) => this.write(db, reviewerUserId, caseId, input), {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        });
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          (error.code === 'P2002' || error.code === 'P2034')
        ) {
          if (attempt === 0) continue;
          throw new AppError(
            'CONFLICT',
            'This case changed. Reload before sending a reminder.',
            409,
            {
              reason: 'CONCURRENT_UPDATE',
            },
          );
        }
        throw error;
      }
    }
    throw new AppError('CONFLICT', 'Reload the verification case.', 409);
  }

  private async write(
    db: PrismaTx,
    reviewerUserId: string,
    caseId: string,
    input: RequestVerificationSubmissionRequest,
  ): Promise<RequestVerificationSubmissionResponse> {
    const granted = await this.permissions.resolveFreshForUser(reviewerUserId, db);
    if (!granted.has('verification:decide')) {
      throw new AppError('FORBIDDEN', 'Verification review permission is required.', 403);
    }
    const kase = await db.verificationCase.findFirst({
      where: { id: caseId, providerProfile: { deletedAt: null } },
      select: {
        id: true,
        state: true,
        submittedAt: true,
        providerProfileId: true,
        providerProfile: { select: { userId: true, user: { select: { deletedAt: true } } } },
      },
    });
    if (
      !kase?.providerProfile.userId ||
      !kase.providerProfile.user ||
      kase.providerProfile.user.deletedAt
    ) {
      throw new AppError('NOT_FOUND', 'Verification case not found.', 404);
    }
    if (kase.providerProfile.userId === reviewerUserId) {
      throw new AppError('FORBIDDEN', 'You cannot review your own verification case.', 403, {
        reason: 'SELF_REVIEW',
      });
    }
    if (
      kase.state !== input.expectedState ||
      (kase.submittedAt?.toISOString() ?? null) !== input.expectedSubmittedAt
    ) {
      throw new AppError('CONFLICT', 'This verification case has moved on. Reload it first.', 409, {
        reason: 'STALE_STATE',
      });
    }
    if (kase.state !== 'DRAFT' && kase.state !== 'ACTION_REQUIRED') {
      throw new AppError('CONFLICT', 'This case is not awaiting provider submission.', 409, {
        reason: 'ILLEGAL_TRANSITION',
      });
    }

    const dedupeKey = verificationSubmissionRequestKey(kase);
    const existing = await db.notification.findUnique({
      where: { dedupeKey },
      select: { createdAt: true },
    });
    if (existing) {
      return {
        caseId: kase.id,
        state: kase.state,
        sent: false,
        requestedAt: existing.createdAt.toISOString(),
      };
    }

    // Generic text only: no reviewer notes or identity details belong in a
    // notification. The private destination shows the owner's actual required
    // documents, current scan state, and their existing submission action.
    const notification = await this.notifications.createForUser(
      {
        dedupeKey,
        userId: kase.providerProfile.userId,
        actorUserId: reviewerUserId,
        type: 'VERIFICATION_ACTION_REQUIRED',
        title: 'Complete and submit your identity verification',
        body: 'A reviewer has asked you to complete and submit your verification. Open your verification page to review the requirements and your existing documents.',
        resourceType: 'VERIFICATION_CASE',
        resourceId: kase.id,
        deepLink: '/provider/verification',
      },
      db,
    );
    await this.audit.record(
      {
        type: 'VERIFICATION_CASE_SUBMISSION_REQUESTED',
        userId: reviewerUserId,
        metadata: {
          caseId: kase.id,
          providerProfileId: kase.providerProfileId,
          caseState: kase.state,
          grantsWorkAccess: false,
          grantsVerifiedBadge: false,
        },
      },
      db,
    );
    return {
      caseId: kase.id,
      state: kase.state,
      sent: true,
      requestedAt: notification.createdAt.toISOString(),
    };
  }
}
