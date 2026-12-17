import type { AnnualPlan } from '@homeservicemarketplace/contracts';
import type { PrismaTx } from '@homeservicemarketplace/database';
import { AppError } from '../../shared/errors/app-error';
import { lockAnnualProvider, resolveAnnualPlan } from '../annual-plans/annual-plan-resolver';
import { readJobCounts, type JobCounts } from './job-counts';

export { readJobCounts } from './job-counts';

type JobLimits = Pick<
  AnnualPlan,
  'maxConcurrentActiveJobs' | 'maxScheduledJobs' | 'allowScheduledQueueWhenBusy'
>;

function pendingPromotions(counts: JobCounts, plan: JobLimits) {
  return Math.min(counts.queued, Math.max(0, plan.maxConcurrentActiveJobs - counts.active));
}

export function jobCapacity(counts: JobCounts, plan: JobLimits) {
  // Display the actual bookings. For new requests, reserve any newly opened
  // slots for older queued work just as acceptance does under the provider lock.
  const reserved = pendingPromotions(counts, plan);
  return {
    ...counts,
    canStart: counts.active + reserved < plan.maxConcurrentActiveJobs,
    canQueue: plan.allowScheduledQueueWhenBusy && counts.queued - reserved < plan.maxScheduledJobs,
  };
}

export async function readJobCapacity(db: PrismaTx, providerId: string, plan: JobLimits) {
  const counts = await readJobCounts(db, [providerId]);
  return jobCapacity(counts.get(providerId)!, plan);
}

export function assignJobSlot(
  capacity: Pick<ReturnType<typeof jobCapacity>, 'canStart' | 'canQueue'>,
  scheduled: boolean,
  direct: boolean,
): 'active' | 'queued' {
  if (capacity.canStart) return 'active';
  if (capacity.canQueue && (scheduled || direct)) return 'queued';
  throw new AppError('CONFLICT', 'The provider has no available job slots.', 409, {
    reason: 'ACTIVE_JOB_CAPACITY_EXCEEDED',
  });
}

export function assertDirectBooking(target: string | null, providerId: string, enabled: boolean) {
  if (target !== null && (target !== providerId || !enabled)) {
    throw new AppError('CONFLICT', 'This private booking is no longer available.', 409, {
      reason: 'DIRECT_BOOKING_NOT_ALLOWED',
    });
  }
}

/** Caller holds the provider lock. Promotion reserves a slot, never starts a
 * job on behalf of the provider. The provider still explicitly starts it. */
export async function promoteQueuedJobs(
  tx: PrismaTx,
  providerId: string,
  plan: JobLimits,
  promotedSeekers: Set<string>,
) {
  const capacity = await readJobCapacity(tx, providerId, plan);
  const take = pendingPromotions(capacity, plan);
  if (!take) return capacity;
  const next = await tx.booking.findMany({
    where: { providerId, status: 'SCHEDULED', deletedAt: null, execution: { queued: true } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take,
    select: { id: true, seekerUserId: true },
  });
  if (!next.length) return capacity;
  const ids = next.map(({ id }) => id);
  await tx.jobExecution.updateMany({
    where: { bookingId: { in: ids }, queued: true },
    data: { queued: false },
  });
  await tx.bookingEvent.createMany({
    data: ids.map((bookingId) => ({
      bookingId,
      type: 'BOOKING_STATUS_CHANGED' as const,
      metadata: { execution: 'promoted' },
    })),
  });
  // Collect only. The caller publishes after its entire mutation commits.
  for (const row of next) promotedSeekers.add(row.seekerUserId);
  return jobCapacity(
    { active: capacity.active + ids.length, queued: capacity.queued - ids.length },
    plan,
  );
}

export async function releaseJobSlot(
  tx: PrismaTx,
  providerId: string,
  promotedSeekers: Set<string>,
) {
  await lockAnnualProvider(tx, providerId);
  await promoteQueuedJobs(tx, providerId, await resolveAnnualPlan(tx, providerId), promotedSeekers);
}
