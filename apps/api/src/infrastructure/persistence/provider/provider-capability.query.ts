import type { Prisma, ProviderProfile, User } from '@homeservicemarketplace/database';

export type ProfileAccountFacts = Pick<
  ProviderProfile,
  | 'id'
  | 'userId'
  | 'status'
  | 'deletedAt'
  | 'onboardingState'
  | 'standingState'
  | 'verificationState'
> & {
  user: Pick<User, 'status' | 'isActive' | 'deletedAt' | 'providerRoleRevokedAt'>;
};

// Flat columns shared by the narrow SQL projections. A left join can
// include a detached provider, which must never produce account facts.
export type ProfileAccountRow = Omit<ProfileAccountFacts, 'user'> & {
  accountStatus: User['status'] | null;
  isActive: boolean | null;
  accountDeletedAt: Date | null;
  providerRoleRevokedAt: Date | null;
};

export function splitAccountFacts<T extends ProfileAccountRow>(row: T) {
  const {
    status,
    deletedAt,
    onboardingState,
    standingState,
    verificationState,
    accountStatus,
    isActive,
    accountDeletedAt,
    providerRoleRevokedAt,
    ...profile
  } = row;
  if (!profile.userId || deletedAt || !accountStatus || isActive == null) return null;
  const facts: ProfileAccountFacts = {
    id: profile.id,
    userId: profile.userId,
    status,
    deletedAt,
    onboardingState,
    standingState,
    verificationState,
    user: { status: accountStatus, isActive, deletedAt: accountDeletedAt, providerRoleRevokedAt },
  };
  return { facts, profile };
}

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
