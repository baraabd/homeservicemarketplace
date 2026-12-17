import type { PrismaTx, ServiceRequest } from '@homeservicemarketplace/database';
import type { ServiceRequestRepository } from '../../infrastructure/persistence/requests/service-request.repository';
import { AppError } from '../../shared/errors/app-error';
import {
  isAnnualMarket,
  lockAnnualProvider,
  resolveAnnualPlan,
} from '../annual-plans/annual-plan-resolver';
import { assertDirectBooking, assignJobSlot, promoteQueuedJobs } from '../bookings/job-capacity';
import { toServiceArea } from '../provider/available-requests/available-requests.service';
import { marketCategories } from '../provider/available-requests/marketplace-access';

function unavailable() {
  return new AppError('CONFLICT', 'This provider cannot take this booking now.', 409, {
    reason: 'PROVIDER_UNAVAILABLE',
  });
}

/**
 * Acceptance already holds the request lock. Acquire account then provider
 * exclusively before the capability check takes its shared profile lock.
 * Upgrading two concurrent shared locks here would deadlock. The row stays
 * locked through the booking insert and every competing quote update.
 */
export async function reserveAnnualSlot(
  tx: PrismaTx,
  providerId: string,
  userId: string,
  request: ServiceRequest,
  requests: ServiceRequestRepository,
  promotedSeekers: Set<string>,
) {
  await tx.$queryRaw`SELECT 1 FROM "User" WHERE "id" = ${userId} FOR SHARE`;
  await lockAnnualProvider(tx, providerId);
  const provider = await tx.providerProfile.findFirst({
    where: { id: providerId, userId, deletedAt: null },
    select: {
      id: true,
      verificationState: true,
      annualEnrolled: true,
      serviceAreaCountryCode: true,
      serviceAreaCountry: true,
      serviceAreaCity: true,
      serviceAreaCityId: true,
      serviceAreaCityKey: true,
      serviceAreaLat: true,
      serviceAreaLng: true,
      serviceAreaRadiusKm: true,
      primaryServiceCategoryId: true,
      serviceCategories: { select: { serviceCategoryId: true } },
    },
  });
  if (!provider || !isAnnualMarket(provider)) throw unavailable();
  const now = new Date();
  const plan = await resolveAnnualPlan(tx, providerId, now);
  assertDirectBooking(
    request.targetProviderId,
    providerId,
    plan.directBookingEnabled && provider.verificationState === 'VERIFIED',
  );
  const capacity = await promoteQueuedJobs(tx, providerId, plan, promotedSeekers);
  const slot = assignJobSlot(
    capacity,
    request.currency === 'SYP' && Boolean(request.scheduledAt),
    request.currency === 'SYP' && Boolean(request.targetProviderId),
  );

  // A pending bid grants no future entitlement. A downgrade, changed work
  // area, or an edit to the customer’s open request may have removed it
  // from the provider's scope. Reuse the submission predicate under both
  // locks, retaining the existing bid and the original terms of old quotes.
  if (request.currency === 'SYP' || (provider.annualEnrolled && request.currency != null)) {
    const window = {
      providerId,
      now,
      directBookingEnabled: plan.directBookingEnabled,
      mapDelayMinutes: plan.mapDelayMinutes,
      maxRadiusKm: plan.maxRadiusKm,
      canStart: capacity.canStart,
      canQueue: capacity.canQueue,
    };
    const visible = await requests.findAvailableForProvider(
      request.id,
      {
        excludeSeekerUserId: userId,
        categoryIds: marketCategories(provider, { plan, capacity, window }),
        serviceArea: toServiceArea(provider, null),
        access: window,
      },
      tx,
    );
    if (!visible?.category?.isActive || !visible.category.isLeaf || visible.category.deletedAt) {
      throw unavailable();
    }
  }
  return slot;
}
