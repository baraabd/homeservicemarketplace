import { Injectable } from '@nestjs/common';
import {
  Prisma,
  type PrismaTx,
  type ProviderProfileCorrection as CorrectionRow,
} from '@homeservicemarketplace/database';
import type {
  CancelProviderProfileCorrection,
  DecideProviderProfileCorrection,
  MutateProviderProfileCorrectionResponse,
  ProviderProfileCorrection,
  ProviderProfileCorrectionField,
  ProviderProfileCorrectionsView,
  ProviderProfileCorrectionValues,
  RequestProviderProfileCorrection,
  SubmitProviderProfileCorrection,
} from '@homeservicemarketplace/contracts';
import { TransactionRunner } from '../../../infrastructure/prisma/transaction.runner';
import { OutboxRepository } from '../../../infrastructure/outbox/outbox.repository';
import { AppError } from '../../../shared/errors/app-error';
import { AdminAuditService } from '../../admin/admin-audit.service';
import { AuditService } from '../../iam/audit/audit.service';
import { hasCurrentAdminMembership } from '../../iam/authorization/current-admin';
import { PermissionResolverService } from '../../iam/authorization/services/permission-resolver.service';
import {
  ACTIVE_PROFILE_CORRECTION_STATES,
  PROFILE_CORRECTION_NOTIFICATION_EVENT,
  correctionConflict,
  correctionHash,
  isProfileCorrectionConcurrencyConflict,
  profileCorrectionReviewTab,
  validateCorrectionFields,
  validateCorrectionValues,
} from './profile-correction.policy';

const profileSelect = {
  id: true,
  userId: true,
  displayName: true,
  headline: true,
  bio: true,
  yearsOfExperience: true,
  professionSince: true,
  status: true,
  onboardingState: true,
  standingState: true,
  user: { select: { isActive: true, deletedAt: true, status: true } },
} satisfies Prisma.ProviderProfileSelect;
type Profile = Prisma.ProviderProfileGetPayload<{ select: typeof profileSelect }>;
type Reader = { userId: string; admin: boolean; canDecide: boolean };

@Injectable()
export class ProviderProfileCorrectionService {
  constructor(
    private readonly transactions: TransactionRunner,
    private readonly permissions: PermissionResolverService,
    private readonly adminAudit: AdminAuditService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxRepository,
  ) {}

  getForAdmin(actorUserId: string, profileId: string): Promise<ProviderProfileCorrectionsView> {
    return this.transactions.run(
      async (db) => {
        const reader = await this.adminReader(db, actorUserId);
        return this.view(db, await this.profile(db, profileId), reader);
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  getForProvider(userId: string): Promise<ProviderProfileCorrectionsView> {
    return this.transactions.run(
      async (db) => {
        const profile = await this.ownedProfile(db, userId);
        return this.view(db, profile, { userId, admin: false, canDecide: false });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  request(
    actorUserId: string,
    profileId: string,
    input: RequestProviderProfileCorrection,
  ): Promise<MutateProviderProfileCorrectionResponse> {
    return this.transaction(async (db) => {
      const reader = await this.adminReader(db, actorUserId, true);
      await this.lock(db, profileId);
      const profile = await this.profile(db, profileId);
      this.denySelfReview(profile, actorUserId);
      const fields = validateCorrectionFields(input.fields);
      const requestHash = correctionHash({ actorUserId, profileId, ...input, fields });
      const receipt = await db.providerProfileCorrection.findUnique({
        where: {
          providerProfileId_requestIdempotencyKey: {
            providerProfileId: profileId,
            requestIdempotencyKey: input.idempotencyKey,
          },
        },
      });
      if (receipt) {
        if (receipt.requestHash !== requestHash) throw correctionConflict('IDEMPOTENCY_KEY_REUSED');
        return { changed: false, view: await this.view(db, profile, reader) };
      }
      const view = await this.view(db, profile, reader);
      if (view.revision !== input.expectedRevision)
        throw correctionConflict('PROFILE_CORRECTION_REVISION_CHANGED');
      if (!view.canRequest)
        throw correctionConflict(view.unavailableReason ?? 'PROFILE_CORRECTION_UNAVAILABLE');
      const created = await db.providerProfileCorrection.create({
        data: {
          providerProfileId: profileId,
          fields,
          previousValues: selectValues(view.current, fields) as Prisma.InputJsonValue,
          reasonCode: input.reasonCode,
          providerMessage: input.providerMessage,
          requestedByUserId: actorUserId,
          requestIdempotencyKey: input.idempotencyKey,
          requestHash,
        },
      });
      await this.adminAudit.record(
        {
          adminUserId: actorUserId,
          type: 'ADMIN_PROFILE_CORRECTION_REQUESTED',
          metadata: {
            providerProfileId: profileId,
            correctionId: created.id,
            fields,
            reasonCode: input.reasonCode,
          },
        },
        db,
      );
      await this.notify(
        db,
        created,
        profile.userId!,
        actorUserId,
        'REQUESTED',
        'Your profile needs a correction',
        'Open the correction request to see the reviewer’s instructions.',
        '/provider/profile-corrections',
      );
      return { changed: true, view: await this.view(db, profile, reader) };
    });
  }

  submit(
    userId: string,
    correctionId: string,
    input: SubmitProviderProfileCorrection,
  ): Promise<MutateProviderProfileCorrectionResponse> {
    return this.transaction(async (db) => {
      const owned = await this.ownedProfile(db, userId);
      await this.lock(db, owned.id);
      const profile = await this.profile(db, owned.id);
      if (profile.userId !== userId)
        throw new AppError('NOT_FOUND', 'Provider profile not found.', 404);
      const reader = { userId, admin: false, canDecide: false };
      const row = await this.requestRow(db, profile.id, correctionId);
      const fields = validateCorrectionFields(row.fields);
      const values = validateCorrectionValues(fields, input.values);
      const hash = correctionHash({ userId, correctionId, ...input, values });
      if (row.submitIdempotencyKey === input.idempotencyKey) {
        if (row.submitHash !== hash) throw correctionConflict('IDEMPOTENCY_KEY_REUSED');
        return { changed: false, view: await this.view(db, profile, reader) };
      }
      if (profileUnavailableReason(profile))
        throw correctionConflict('PROFILE_CORRECTION_UNAVAILABLE');
      this.checkRevision(row, input.expectedRevision);
      if (row.status !== 'REQUESTED') throw correctionConflict('PROFILE_CORRECTION_NOT_REQUESTED');
      if (
        correctionHash(selectValues(currentValues(profile), fields)) !==
        correctionHash(row.previousValues)
      )
        throw correctionConflict('PROFILE_CORRECTION_BASE_CHANGED');
      const submitted = await db.providerProfileCorrection.update({
        where: { id: row.id },
        data: {
          status: 'SUBMITTED',
          proposedValues: values as Prisma.InputJsonValue,
          responseMessage: input.responseMessage?.trim() || null,
          submittedAt: new Date(),
          submittedByUserId: userId,
          submitIdempotencyKey: input.idempotencyKey,
          submitHash: hash,
        },
      });
      await this.audit.record(
        {
          userId,
          type: 'PROVIDER_PROFILE_CORRECTION_SUBMITTED',
          metadata: {
            providerProfileId: profile.id,
            correctionId: row.id,
            previousState: row.status,
            newState: 'SUBMITTED',
          },
        },
        db,
      );
      // The requester is notified only while their current account still has review access.
      if (await hasCurrentAdminMembership(db, row.requestedByUserId)) {
        const permissions = await this.permissions.resolveFreshForUser(row.requestedByUserId, db);
        if (permissions.has('user:read:any') && permissions.has('verification:decide'))
          await this.notify(
            db,
            submitted,
            row.requestedByUserId,
            userId,
            'SUBMITTED',
            'A provider submitted profile corrections',
            'Open the provider profile to review the proposed values.',
            `/admin/providers/${profile.id}?reviewTab=${profileCorrectionReviewTab(fields)}`,
          );
      }
      return { changed: true, view: await this.view(db, profile, reader) };
    });
  }

  decide(
    actorUserId: string,
    profileId: string,
    correctionId: string,
    input: DecideProviderProfileCorrection,
  ) {
    return this.finish(actorUserId, profileId, correctionId, input, input.decision);
  }

  cancel(
    actorUserId: string,
    profileId: string,
    correctionId: string,
    input: CancelProviderProfileCorrection,
  ) {
    return this.finish(actorUserId, profileId, correctionId, input, 'CANCELLED');
  }

  private finish(
    actorUserId: string,
    profileId: string,
    correctionId: string,
    input: CancelProviderProfileCorrection | DecideProviderProfileCorrection,
    decision: 'APPROVED' | 'REJECTED' | 'CANCELLED',
  ): Promise<MutateProviderProfileCorrectionResponse> {
    return this.transaction(async (db) => {
      const reader = await this.adminReader(db, actorUserId, true);
      await this.lock(db, profileId);
      let profile = await this.profile(db, profileId);
      this.denySelfReview(profile, actorUserId);
      const row = await this.requestRow(db, profileId, correctionId);
      const hash = correctionHash({ actorUserId, profileId, correctionId, ...input, decision });
      if (row.decisionIdempotencyKey === input.idempotencyKey) {
        if (row.decisionHash !== hash) throw correctionConflict('IDEMPOTENCY_KEY_REUSED');
        return { changed: false, view: await this.view(db, profile, reader) };
      }
      this.checkRevision(row, input.expectedRevision);
      const validState = decision === 'CANCELLED' ? active(row) : row.status === 'SUBMITTED';
      if (!validState) throw correctionConflict('PROFILE_CORRECTION_NOT_REVIEWABLE');
      if (decision === 'APPROVED') {
        if (profileUnavailableReason(profile))
          throw correctionConflict('PROFILE_CORRECTION_UNAVAILABLE');
        const fields = validateCorrectionFields(row.fields);
        if (
          correctionHash(selectValues(currentValues(profile), fields)) !==
          correctionHash(row.previousValues)
        )
          throw correctionConflict('PROFILE_CORRECTION_BASE_CHANGED');
        const values = validateCorrectionValues(fields, row.proposedValues);
        const { professionSince, ...rest } = values;
        // This is the only profile writer in the correction lifecycle. No status,
        // identity state, categories, work area or access grants enter this update.
        await db.providerProfile.update({
          where: { id: profileId },
          data: {
            ...rest,
            ...(professionSince !== undefined
              ? {
                  professionSince:
                    professionSince === null ? null : new Date(`${professionSince}T00:00:00.000Z`),
                }
              : {}),
          },
        });
        profile = await this.profile(db, profileId);
      }
      const updated = await db.providerProfileCorrection.update({
        where: { id: row.id },
        data: {
          status: decision,
          decidedAt: new Date(),
          decidedByUserId: actorUserId,
          decisionReasonCode: input.reasonCode,
          decisionMessage: input.providerMessage,
          decisionIdempotencyKey: input.idempotencyKey,
          decisionHash: hash,
        },
      });
      const eventType = {
        APPROVED: 'ADMIN_PROFILE_CORRECTION_APPROVED',
        REJECTED: 'ADMIN_PROFILE_CORRECTION_REJECTED',
        CANCELLED: 'ADMIN_PROFILE_CORRECTION_CANCELLED',
      } as const;
      await this.adminAudit.record(
        {
          adminUserId: actorUserId,
          type: eventType[decision],
          metadata: {
            providerProfileId: profileId,
            correctionId,
            previousState: row.status,
            newState: decision,
            reasonCode: input.reasonCode,
          },
        },
        db,
      );
      if (profile.userId)
        await this.notify(
          db,
          updated,
          profile.userId,
          actorUserId,
          decision,
          decision === 'APPROVED'
            ? 'Your profile correction was approved'
            : decision === 'REJECTED'
              ? 'Your profile correction was rejected'
              : 'Your profile correction request was cancelled',
          'Open the correction request to see the decision and reviewer’s explanation.',
          '/provider/profile-corrections',
        );
      return { changed: true, view: await this.view(db, profile, reader) };
    });
  }

  private async view(
    db: PrismaTx,
    profile: Profile,
    reader: Reader,
  ): Promise<ProviderProfileCorrectionsView> {
    const rows = await db.providerProfileCorrection.findMany({
      where: { providerProfileId: profile.id },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 51,
    });
    const current = currentValues(profile);
    const unavailableReason = !reader.admin
      ? null
      : !reader.canDecide
        ? 'PERMISSION_REQUIRED'
        : profile.userId === reader.userId
          ? 'SELF_REVIEW'
          : (profileUnavailableReason(profile) ??
            (rows.some(active) ? 'ACTIVE_REQUEST_EXISTS' : null));
    return {
      providerProfileId: profile.id,
      current,
      revision: correctionHash({ profile, latest: rows[0] ?? null }),
      canRequest: reader.admin && unavailableReason === null,
      unavailableReason,
      requests: rows.slice(0, 50).map((row) => {
        const availableActions: ProviderProfileCorrection['availableActions'] = [];
        if (!reader.admin && row.status === 'REQUESTED' && !profileUnavailableReason(profile))
          availableActions.push('submit');
        if (reader.admin && reader.canDecide && profile.userId !== reader.userId) {
          if (active(row)) availableActions.push('cancel');
          if (row.status === 'SUBMITTED') {
            if (
              !profileUnavailableReason(profile) &&
              correctionHash(selectValues(current, validateCorrectionFields(row.fields))) ===
                correctionHash(row.previousValues)
            )
              availableActions.push('approve');
            availableActions.push('reject');
          }
        }
        return {
          id: row.id,
          providerProfileId: row.providerProfileId,
          status: row.status,
          revision: correctionHash(row),
          fields: validateCorrectionFields(row.fields),
          reasonCode: row.reasonCode,
          providerMessage: row.providerMessage,
          previousValues: row.previousValues as Partial<ProviderProfileCorrectionValues>,
          proposedValues: row.proposedValues as Partial<ProviderProfileCorrectionValues> | null,
          responseMessage: row.responseMessage,
          requestedAt: row.createdAt.toISOString(),
          submittedAt: row.submittedAt?.toISOString() ?? null,
          decidedAt: row.decidedAt?.toISOString() ?? null,
          decisionReasonCode: row.decisionReasonCode,
          decisionMessage: row.decisionMessage,
          availableActions,
        };
      }),
      historyTruncated: rows.length > 50,
    };
  }

  private async adminReader(db: PrismaTx, userId: string, mutation = false): Promise<Reader> {
    if (!(await hasCurrentAdminMembership(db, userId))) throw forbidden();
    const permissions = await this.permissions.resolveFreshForUser(userId, db);
    if (!permissions.has('user:read:any') || (mutation && !permissions.has('verification:decide')))
      throw forbidden();
    return { userId, admin: true, canDecide: permissions.has('verification:decide') };
  }

  private async ownedProfile(db: PrismaTx, userId: string): Promise<Profile> {
    const member = await db.userRole.findFirst({
      where: {
        userId,
        role: { name: 'provider', deletedAt: null },
        user: { isActive: true, deletedAt: null, status: 'ACTIVE' },
      },
      select: { userId: true },
    });
    if (!member) throw forbidden();
    const profile = await db.providerProfile.findFirst({
      where: { userId, deletedAt: null },
      select: profileSelect,
    });
    if (!profile) throw new AppError('NOT_FOUND', 'Provider profile not found.', 404);
    return profile;
  }

  private async profile(db: PrismaTx, id: string): Promise<Profile> {
    const row = await db.providerProfile.findFirst({
      where: { id, deletedAt: null },
      select: profileSelect,
    });
    if (!row) throw new AppError('NOT_FOUND', 'Provider profile not found.', 404);
    return row;
  }

  private async requestRow(
    db: PrismaTx,
    providerProfileId: string,
    id: string,
  ): Promise<CorrectionRow> {
    const row = await db.providerProfileCorrection.findFirst({ where: { id, providerProfileId } });
    if (!row) throw new AppError('NOT_FOUND', 'Profile correction not found.', 404);
    return row;
  }

  private denySelfReview(profile: Profile, actorUserId: string): void {
    if (profile.userId === actorUserId)
      throw new AppError('FORBIDDEN', 'You cannot review your own profile.', 403, {
        reason: 'SELF_REVIEW',
      });
  }

  private checkRevision(row: CorrectionRow, expectedRevision: string): void {
    if (correctionHash(row) !== expectedRevision)
      throw correctionConflict('PROFILE_CORRECTION_REVISION_CHANGED');
  }

  private async lock(db: PrismaTx, profileId: string): Promise<void> {
    await db.$queryRaw`SELECT "id" FROM "ProviderProfile" WHERE "id" = ${profileId} AND "deletedAt" IS NULL FOR UPDATE`;
  }

  private async notify(
    db: PrismaTx,
    row: CorrectionRow,
    userId: string,
    actorUserId: string,
    transition: string,
    title: string,
    body: string,
    deepLink: string,
  ): Promise<void> {
    const notification = await db.notification.create({
      data: {
        userId,
        type: 'SYSTEM',
        title,
        body,
        resourceType: 'REVIEW',
        resourceId: row.providerProfileId,
        deepLink,
      },
    });
    await this.outbox.enqueue(
      {
        aggregateType: 'ProviderProfileCorrection',
        aggregateId: row.id,
        eventType: PROFILE_CORRECTION_NOTIFICATION_EVENT,
        dedupeKey: `${PROFILE_CORRECTION_NOTIFICATION_EVENT}:${row.id}:${transition}`,
        payload: { notificationId: notification.id, actorUserId },
      },
      db,
    );
  }

  private async transaction<T>(work: (db: PrismaTx) => Promise<T>): Promise<T> {
    try {
      return await this.transactions.run(work, {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        timeout: 15000,
      });
    } catch (error) {
      if (isProfileCorrectionConcurrencyConflict(error))
        throw correctionConflict('CONCURRENT_UPDATE');
      throw error;
    }
  }
}

function currentValues(profile: Profile): ProviderProfileCorrectionValues {
  return {
    displayName: profile.displayName,
    headline: profile.headline,
    bio: profile.bio,
    yearsOfExperience: profile.yearsOfExperience,
    professionSince: profile.professionSince?.toISOString().slice(0, 10) ?? null,
  };
}

function selectValues(
  values: ProviderProfileCorrectionValues,
  fields: ProviderProfileCorrectionField[],
): Partial<ProviderProfileCorrectionValues> {
  return Object.fromEntries(fields.map((field) => [field, values[field]]));
}

function profileUnavailableReason(
  profile: Profile,
): 'PROFILE_NOT_ACCEPTED' | 'ACCOUNT_INELIGIBLE' | null {
  if (
    !profile.userId ||
    !profile.user?.isActive ||
    profile.user.deletedAt ||
    profile.user.status !== 'ACTIVE'
  )
    return 'ACCOUNT_INELIGIBLE';
  const accepted =
    profile.onboardingState === 'ACCEPTED' ||
    (!profile.onboardingState && ['ACTIVE', 'SUSPENDED'].includes(profile.status));
  return accepted && profile.standingState !== 'TERMINATED' ? null : 'PROFILE_NOT_ACCEPTED';
}

function active(row: CorrectionRow): boolean {
  return ACTIVE_PROFILE_CORRECTION_STATES.some((state) => row.status === state);
}

function forbidden(): AppError {
  return new AppError(
    'FORBIDDEN',
    'Current permissions do not allow this profile correction action.',
    403,
  );
}
