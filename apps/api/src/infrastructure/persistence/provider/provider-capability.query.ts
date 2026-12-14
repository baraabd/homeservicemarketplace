import type { Prisma } from '@homeservicemarketplace/database';

/** "Live" grant, evaluated by the database at statement time (docs/adr/0005
 *  axis 4): one definition for the single and the bulk read. */
export function liveGrantWhere(now: Date): Prisma.ProviderWorkAccessGrantWhereInput {
  return {
    status: 'ACTIVE',
    revokedAt: null,
    grantedAt: { lte: now },
    OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
  };
}

// Only account eligibility facts cross this join. Prisma aggregates the
// filtered count in the profile query, never fetching individual grants.
export function capabilityInclude(now: Date) {
  return {
    user: {
      select: { status: true, isActive: true, deletedAt: true, providerRoleRevokedAt: true },
    },
    _count: { select: { workAccessGrants: { where: liveGrantWhere(now) } } },
  } satisfies Prisma.ProviderProfileInclude;
}
