import { Prisma, type PrismaTx } from '@homeservicemarketplace/database';

/**
 * Paid activation already holds the provider lock. Move only unspent promotional
 * time behind that purchase, keeping grants distinct for individual revocation.
 * A repeated receipt or store refresh finds no remaining overlap.
 */
export async function deferOverlappingRewards(
  tx: PrismaTx,
  providerProfileId: string,
  paidStart: Date,
  paidEnd: Date,
) {
  const grants = await tx.programReward.findMany({
    where: { providerProfileId, status: 'GRANTED', endsAt: { gt: paidStart } },
    orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
    select: { id: true, startsAt: true, endsAt: true },
  });
  const shifted: Prisma.Sql[] = [];
  let cursor = paidEnd.getTime();
  for (const grant of grants) {
    if (!grant.startsAt || !grant.endsAt) continue;
    if (grant.startsAt.getTime() >= cursor) break;
    const remaining =
      grant.endsAt.getTime() - Math.max(paidStart.getTime(), grant.startsAt.getTime());
    // The grant columns are UTC timestamp without time zone. Pass ISO strings
    // so the PostgreSQL session zone cannot shift the remaining term.
    const from = new Date(cursor).toISOString();
    cursor += remaining;
    shifted.push(
      Prisma.sql`(${grant.id}::text, ${from}::timestamp, ${new Date(cursor).toISOString()}::timestamp)`,
    );
  }
  if (shifted.length)
    await tx.$executeRaw`
      UPDATE "ProgramReward" AS reward
      SET "startsAt" = moved.begin_at, "endsAt" = moved.end_at
      FROM (VALUES ${Prisma.join(shifted)}) AS moved(id, begin_at, end_at)
      WHERE reward.id = moved.id AND reward."providerProfileId" = ${providerProfileId}
        AND reward.status = 'GRANTED'
    `;
}
