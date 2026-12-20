import type { PrismaTx } from '@homeservicemarketplace/database';

/**
 * K06 — the one definition of "is an administrator right now".
 *
 * The `admin` role in an access token is a claim made when the token was
 * minted. Role edits revoke sessions, but out-of-band membership changes
 * can leave old claims in circulation. Sensitive admin surfaces re-read
 * this instead. Same standing the admin floor and verification-policy checks
 * use: a live `admin` role on an ACTIVE, non-deleted, active account.
 */
export async function hasCurrentAdminMembership(
  db: Pick<PrismaTx, 'userRole'>,
  userId: string,
  required: readonly string[] = [],
): Promise<boolean> {
  const membership = await db.userRole.findFirst({
    where: {
      userId,
      user: {
        deletedAt: null,
        status: 'ACTIVE',
        isActive: true,
        // A separate EXISTS per key preserves grants split across live roles.
        // Match them in the same snapshot as the admin membership.
        ...(required.length
          ? {
              AND: required.map((key) => ({
                userRoles: {
                  some: {
                    role: { deletedAt: null, rolePermissions: { some: { permission: { key } } } },
                  },
                },
              })),
            }
          : {}),
      },
      role: { name: 'admin', deletedAt: null },
    },
    select: { roleId: true },
  });
  return membership !== null;
}
