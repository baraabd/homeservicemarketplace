import type { AnnualPlan } from '@homeservicemarketplace/contracts';
import type { PrismaTx } from '@homeservicemarketplace/database';
import { AppError } from '../../shared/errors/app-error';
import { lockAnnualProvider, resolveAnnualPlan } from '../annual-plans/annual-plan-resolver';

type JobLimits = Pick<
  AnnualPlan,
  'maxConcurrentActiveJobs' | 'maxScheduledJobs' | 'allowScheduledQueueWhenBusy'
>;
type JobCounts = { active: number; queued: number };

export function jobCapacity(counts: JobCounts, plan: JobLimits) {
  return {
    ...counts,
    canStart: counts.active < plan.maxConcurrentActiveJobs,
    canQueue: plan.allowScheduledQueueWhenBusy && counts.queued < plan.maxScheduledJobs,
  };
}

/**
 * Each accepted job reserves a slot, including scheduled bookings that
 * haven't started yet. Waiting for the customer to confirm cash does not.
 * Older bookings without a JobExecution count until completed or cancelled.
 */
export async function readJobCounts(db: PrismaTx, providerIds: readonly string[]) {
  const counts = new Map<string, JobCounts>();
  for (const id of providerIds) counts.set(id, { active: 0, queued: 0 });
  if (!counts.size) return counts;
  const rows = await db.$queryRaw<(JobCounts & { providerId: string })[]>`
    SELECT b."providerId", count(*) FILTER (WHERE e.queued IS NOT TRUE)::int AS active,
           count(*) FILTER (WHERE e.queued IS TRUE)::int AS queued
    FROM "Booking" b LEFT JOIN "JobExecution" e ON e."bookingId" = b.id
    WHERE b."providerId" = ANY(${[...counts.keys()]}::text[])
      AND b."deletedAt" IS NULL AND b.status IN ('SCHEDULED', 'IN_PROGRESS')
      AND e."markedFinishedAt" IS NULL
    GROUP BY b."providerId"
  `;
  for (const { providerId, active, queued } of rows) counts.set(providerId, { active, queued });
  return counts;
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
export async function promoteQueuedJobs(tx: PrismaTx, providerId: string, plan: JobLimits) {
  const capacity = await readJobCapacity(tx, providerId, plan);
  if (!capacity.canStart || !capacity.queued) return capacity;
  const next = await tx.booking.findMany({
    where: { providerId, status: 'SCHEDULED', deletedAt: null, execution: { queued: true } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: plan.maxConcurrentActiveJobs - capacity.active,
    select: { id: true },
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
  return jobCapacity(
    { active: capacity.active + ids.length, queued: capacity.queued - ids.length },
    plan,
  );
}

export async function releaseJobSlot(tx: PrismaTx, providerId: string) {
  await lockAnnualProvider(tx, providerId);
  await promoteQueuedJobs(tx, providerId, await resolveAnnualPlan(tx, providerId));
}
