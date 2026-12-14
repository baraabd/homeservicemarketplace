import { Prisma, type PrismaTx } from '@homeservicemarketplace/database';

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
    SELECT count(*) FILTER (WHERE e.queued IS NOT TRUE)::int AS active,
           count(*) FILTER (WHERE e.queued IS TRUE)::int AS queued
    FROM "Booking" b LEFT JOIN "JobExecution" e ON e."bookingId" = b.id
    WHERE b."providerId" = provider.id
      AND b."deletedAt" IS NULL AND b.status IN ('SCHEDULED', 'IN_PROGRESS')
      AND e."markedFinishedAt" IS NULL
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
