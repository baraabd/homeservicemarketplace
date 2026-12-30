import type { PrismaTx, User } from '@homeservicemarketplace/database';
import type { AppConfigService } from '../../../config/app-config.service';
import { AppError } from '../../../shared/errors/app-error';
import { hasVerifiedAuthenticationContact } from '../../../shared/identity/verified-contact';
import { isInGoodStanding } from '../authentication/helpers/account-standing';

/** A server-side designation, never an assignable role or a JWT claim. */
export function isPrimaryAdminId(id: string, config: AppConfigService): boolean {
  return Boolean(id) && config.get('PRIMARY_ADMIN_USER_ID') === id;
}

/** Present only on the current admin's own session. The response is a UI hint. */
export function primaryAdminSession(
  user: User,
  roles: readonly string[],
  config: AppConfigService,
) {
  if (!roles.includes('admin') || !config.get('PRIMARY_ADMIN_USER_ID')) return {};
  return {
    isPrimaryAdmin:
      isPrimaryAdminId(user.id, config) &&
      isInGoodStanding(user) &&
      (!user.lockedUntil || user.lockedUntil <= new Date()) &&
      hasVerifiedAuthenticationContact(user),
  };
}

/** Mutations must check again inside the transaction, after locking the actor.
 * The pinned ID conveys nothing to an unverified, locked or former admin. */
export async function hasPrimaryAdminAccess(
  id: string,
  db: Pick<PrismaTx, 'user'>,
  config: AppConfigService,
): Promise<boolean> {
  if (!isPrimaryAdminId(id, config)) return false;
  const admin = await db.user.findFirst({
    where: {
      id,
      isActive: true,
      status: 'ACTIVE',
      deletedAt: null,
      OR: [{ lockedUntil: null }, { lockedUntil: { lte: new Date() } }],
      AND: {
        OR: [
          { email: { not: null }, emailVerifiedAt: { not: null } },
          { phoneNumber: { not: null }, phoneVerifiedAt: { not: null } },
        ],
      },
      userRoles: { some: { role: { name: 'admin', deletedAt: null } } },
    },
    select: { id: true },
  });
  return admin?.id === id;
}

export async function assertPrimaryAdmin(
  id: string,
  db: Pick<PrismaTx, 'user'>,
  config: AppConfigService,
): Promise<void> {
  if (!(await hasPrimaryAdminAccess(id, db, config))) {
    throw new AppError('FORBIDDEN', 'Primary administrator access required.', 403);
  }
}
