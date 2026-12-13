import type { PrismaTx } from '@homeservicemarketplace/database';
import { AppError } from '../../../shared/errors/app-error';

/**
 * R18 (D-8 safety floor) — every change that takes an account out of good
 * standing runs one at a time across the platform, so two admins suspending
 * each other cannot both see the other as the remaining admin. Taken before
 * the target row lock on every such path, so the lock order is always the
 * same. A restore can correct a legacy unverified ACTIVE account to pending,
 * so it takes the lock too and checks the floor for a non-ACTIVE result.
 */
export async function lockAdminFloor(tx: PrismaTx): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('admin_users:active_admin_floor'))`;
}

/**
 * Refuses to take the last active administrator out of good standing.
 * "Active" is the same standing the fresh permission read requires
 * (ACTIVE status, isActive, not deleted) on a live `admin` role. This is a
 * floor of one, not the owner's minimum or break-glass policy (D-8), which
 * remain open decisions.
 */
export async function assertNotLastActiveAdmin(targetUserId: string, tx: PrismaTx): Promise<void> {
  const [row] = await tx.$queryRaw<Array<{ target: boolean; others: number }>>`
      SELECT
        EXISTS (
          SELECT 1 FROM "User" u
          JOIN "UserRole" ur ON ur."userId" = u."id"
          JOIN "Role" r ON r."id" = ur."roleId"
          WHERE u."id" = ${targetUserId} AND r."name" = 'admin' AND r."deletedAt" IS NULL
            AND u."deletedAt" IS NULL AND u."isActive" = true AND u."status" = 'ACTIVE'
        ) AS "target",
        (
          SELECT count(DISTINCT u."id")::int FROM "User" u
          JOIN "UserRole" ur ON ur."userId" = u."id"
          JOIN "Role" r ON r."id" = ur."roleId"
          WHERE u."id" <> ${targetUserId} AND r."name" = 'admin' AND r."deletedAt" IS NULL
            AND u."deletedAt" IS NULL AND u."isActive" = true AND u."status" = 'ACTIVE'
        ) AS "others"`;
  if (row?.target && row.others < 1) {
    throw new AppError(
      'CONFLICT',
      'This is the last active administrator. Restore or approve another administrator first.',
      409,
    );
  }
}
