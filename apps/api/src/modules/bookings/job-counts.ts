import { Prisma, type PrismaTx } from '@homeservicemarketplace/database';
import {
  activeSlot,
  slotExecutionJoin,
  unfinishedBooking,
} from '../../infrastructure/persistence/bookings/job-slot.sql';

export type JobCounts = { active: number; queued: number };

/**
 * One indexed provider lookup per distinct id in the caller's bounded page.
 * An array-wide ANY predicate misestimates the number of providers under
 * generic plans and can scan every booking even for a single provider.
 * Unstarted scheduled bookings reserve slots. Awaiting confirmation frees
 * a slot. A legacy booking without an execution counts as active.
 */
export const jobCountsJoin = Prisma.sql`
  CROSS JOIN LATERAL (
    SELECT count(*) FILTER (WHERE ${activeSlot})::int AS active,
           count(*) FILTER (WHERE slot.queued IS TRUE)::int AS queued
    FROM "Booking" booking ${slotExecutionJoin}
    WHERE booking."providerId" = provider.id
      AND booking."deletedAt" IS NULL AND ${unfinishedBooking}
  ) jobs
`;

export async function readJobCounts(db: PrismaTx, providerIds: readonly string[]) {
  const ids = [...new Set(providerIds)];
  const counts = new Map<string, JobCounts>();
  if (!ids.length) return counts;
  const rows = await db.$queryRaw<(JobCounts & { id: string })[]>`
    SELECT provider.id, jobs.active, jobs.queued
    FROM unnest(${ids}::text[]) AS provider(id)
    ${jobCountsJoin}
  `;
  for (const { id, active, queued } of rows) counts.set(id, { active, queued });
  return counts;
}
