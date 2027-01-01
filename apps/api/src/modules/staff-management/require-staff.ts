import { ForbiddenException } from '@nestjs/common';
import {
  STAFF_GRANTS,
  effectiveStaffPermissions,
  isStaffRole,
  validStaffRoles,
  type StaffRole,
} from '@homeservicemarketplace/contracts';
import type { PrismaTx } from '@homeservicemarketplace/database';
import { hasVerifiedAuthenticationContact } from '../../shared/identity/verified-contact';
import { lockAuthAccount } from '../../infrastructure/persistence/iam/auth-account-lock';

export const staffRoleSelect = {
  id: true,
  name: true,
  isSystem: true,
  deletedAt: true,
  rolePermissions: { select: { permission: { select: { key: true } } } },
} as const;

export function canonicalStaffRole(role: {
  name: string;
  isSystem: boolean;
  deletedAt: Date | null;
  rolePermissions: Array<{ permission: { key: string } }>;
}): boolean {
  if (!isStaffRole(role.name) || role.deletedAt || !role.isSystem) return false;
  const expected = STAFF_GRANTS[role.name];
  const actual = new Set(role.rolePermissions.map((row) => row.permission.key));
  return expected.length === actual.size && expected.every((key) => actual.has(key));
}

/** The account lock serializes changes with a decision inside the caller's transaction.
 * A staff role in a JWT or an unaccepted invitation never authorizes a work action. */
export async function requireStaff(
  tx: PrismaTx,
  userId: string,
  permission?: string,
): Promise<{ roles: StaffRole[]; permissions: string[] }> {
  const denied = () => new ForbiddenException({ code: 'FORBIDDEN' });
  await lockAuthAccount(tx, userId);
  const account = await tx.staffAccount.findUnique({
    where: { userId },
    select: {
      expiresAt: true,
      acceptedAt: true,
      user: {
        select: {
          status: true,
          isActive: true,
          deletedAt: true,
          lockedUntil: true,
          email: true,
          emailVerifiedAt: true,
          phoneNumber: true,
          phoneVerifiedAt: true,
          userRoles: { select: { role: { select: staffRoleSelect } } },
        },
      },
    },
  });
  const now = new Date();
  const user = account?.user;
  if (
    !account?.acceptedAt ||
    (account.expiresAt && account.expiresAt <= now) ||
    !user?.email ||
    !hasVerifiedAuthenticationContact(user) ||
    user.deletedAt ||
    !user.isActive ||
    user.status !== 'ACTIVE' ||
    (user.lockedUntil && user.lockedUntil > now) ||
    !user.userRoles.every(({ role }) => canonicalStaffRole(role))
  )
    throw denied();
  const roles = user.userRoles
    .map(({ role }) => role.name)
    .filter(isStaffRole)
    .sort();
  if (!validStaffRoles(roles)) throw denied();
  const permissions = effectiveStaffPermissions(roles);
  if (permission !== undefined && !permissions.includes(permission)) throw denied();
  return { roles, permissions };
}

/** Reject stale role claims even when a role was changed outside the normal revocation flow. */
export async function staffClaimsMatch(tx: PrismaTx, userId: string, claims: readonly string[]) {
  if (!validStaffRoles(claims)) return false;
  try {
    const { roles } = await requireStaff(tx, userId);
    return roles.length === claims.length && roles.every((role) => claims.includes(role));
  } catch (error) {
    if (error instanceof ForbiddenException) return false;
    throw error;
  }
}
