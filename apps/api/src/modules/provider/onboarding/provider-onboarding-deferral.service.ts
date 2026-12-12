import { Injectable } from '@nestjs/common';
import { isDeepStrictEqual } from 'node:util';
import { Prisma } from '@homeservicemarketplace/database';
import type { DeferOnboardingStepRequest } from '@homeservicemarketplace/contracts';
import { TransactionRunner } from '../../../infrastructure/prisma/transaction.runner';
import { ProviderOnboardingDraftRepository } from '../../../infrastructure/persistence/provider/provider-onboarding-draft.repository';
import { TechnicalIncidentsService } from '../../technical-monitor/technical-incidents.service';
import { AppError } from '../../../shared/errors/app-error';
import { validateDeferredData } from './onboarding-deferral.policy';

@Injectable()
export class ProviderOnboardingDeferralService {
  constructor(
    private readonly tx: TransactionRunner,
    private readonly drafts: ProviderOnboardingDraftRepository,
    private readonly incidents: TechnicalIncidentsService,
  ) {}

  async completePortfolio(userId: string): Promise<void> {
    await this.tx.run(async (trx) => {
      await this.drafts.lockProfileForMutation(userId, trx);
      const deferred = await trx.providerOnboardingDeferral.findFirst({
        where: {
          taskId: 'PORTFOLIO',
          resolvedAt: null,
          providerProfile: { userId, deletedAt: null },
        },
      });
      if (!deferred) return;
      const saved = await trx.providerPortfolioItem.findFirst({
        where: {
          providerProfileId: deferred.providerProfileId,
          deletedAt: null,
          createdAt: { gte: deferred.createdAt },
          mediaAsset: { deletedAt: null, uploadCompletedAt: { not: null } },
        },
        select: { id: true },
      });
      if (!saved)
        throw new AppError(
          'CONFLICT',
          'Add a photo successfully before completing this reminder.',
          409,
        );
      await trx.providerOnboardingDeferral.update({
        where: { id: deferred.id },
        data: { resolvedAt: new Date(), pendingData: Prisma.JsonNull },
      });
      await trx.providerOnboardingDraft.update({
        where: { providerProfileId: deferred.providerProfileId },
        data: { version: { increment: 1 } },
      });
    });
  }

  async defer(userId: string, input: DeferOnboardingStepRequest): Promise<void> {
    const pendingData = validateDeferredData(input.taskId, input.pendingData);
    // A caller's claim of a failure is not authority to waive a required input.
    await this.incidents.authorizeProviderDeferral(userId, input.incidentId, input.taskId);
    await this.tx.run(async (trx) => {
      await this.drafts.lockProfileForMutation(userId, trx);
      const profile = await trx.providerProfile.findFirst({
        where: { userId, deletedAt: null },
        select: {
          id: true,
          onboardingState: true,
          status: true,
          onboardingDraft: { select: { version: true } },
        },
      });
      if (!profile) throw new AppError('NOT_FOUND', 'Provider profile not found.', 404);
      if (
        !['NOT_STARTED', 'DRAFT', 'RETURNED'].includes(profile.onboardingState ?? 'DRAFT') ||
        (['ACTIVE', 'SUSPENDED', 'REJECTED'].includes(profile.status) &&
          profile.onboardingState !== 'RETURNED')
      )
        throw new AppError(
          'CONFLICT',
          'Withdraw the application before changing a deferred step.',
          409,
        );
      const previous = await trx.providerOnboardingDeferral.findUnique({
        where: {
          providerProfileId_taskId: { providerProfileId: profile.id, taskId: input.taskId },
        },
      });
      const previousData =
        previous?.resolvedAt === null
          ? validateDeferredData(input.taskId, previous.pendingData)
          : null;
      // Separate public-field failures can arrive in separate requests. Retain
      // earlier unsaved values until that field is successfully written.
      const retainedData =
        input.taskId === 'PUBLIC_PROFILE' && previousData
          ? validateDeferredData(input.taskId, { ...previousData, ...pendingData })
          : pendingData;
      if (!profile.onboardingDraft || profile.onboardingDraft.version !== input.version) {
        // A dropped response may be retried after the command already advanced
        // the version. An exact durable replay is a no-op, never a stale write.
        if (
          profile.onboardingDraft &&
          previous?.resolvedAt === null &&
          previous.incidentId === input.incidentId &&
          isDeepStrictEqual(previousData, retainedData)
        )
          return;
        throw new AppError('CONFLICT', 'Your application changed. Reload before continuing.', 409);
      }
      await trx.providerOnboardingDeferral.upsert({
        where: {
          providerProfileId_taskId: { providerProfileId: profile.id, taskId: input.taskId },
        },
        create: {
          providerProfileId: profile.id,
          taskId: input.taskId,
          incidentId: input.incidentId,
          pendingData:
            retainedData === null ? Prisma.JsonNull : (retainedData as Prisma.InputJsonValue),
        },
        update: {
          incidentId: input.incidentId,
          pendingData:
            retainedData === null ? Prisma.JsonNull : (retainedData as Prisma.InputJsonValue),
          createdAt: new Date(),
          resolvedAt: null,
        },
      });
      await trx.providerOnboardingDraft.update({
        where: { providerProfileId: profile.id },
        data: { version: { increment: 1 } },
      });
    });
  }
}
