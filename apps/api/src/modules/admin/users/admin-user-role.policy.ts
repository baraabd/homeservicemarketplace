import { hasStaffRole } from '@homeservicemarketplace/contracts';
import { disputeRoleChanges, isDisputeRole } from './dispute-roles';
import type { AdminRoleChange, AdminUserSummary } from '@homeservicemarketplace/contracts';
import { hasVerifiedAuthenticationContact } from '../../../shared/identity/verified-contact';

type Target = Pick<
  AdminUserSummary,
  'id' | 'isActive' | 'status' | 'roles' | 'email' | 'phoneNumber'
> & {
  emailVerifiedAt: string | Date | null;
  phoneVerifiedAt?: string | Date | null;
};

export const ROLE_EDITOR_PERMISSIONS = ['user:read:any', 'user:write:any', 'role:write'] as const;

export function canEditRoles(permissions: ReadonlySet<string>) {
  return ROLE_EDITOR_PERMISSIONS.every((key) => permissions.has(key));
}

/** Shared by the detail projection and the locked write. Unknown role names
 * remain visible but cannot be granted, removed or used as a fallback login. */
export function allowedRoleChanges(
  reviewerId: string,
  permissions: ReadonlySet<string>,
  user: Target,
): AdminRoleChange[] {
  const { roles } = user;
  if (hasStaffRole(roles)) return [];
  if (reviewerId === user.id || !canEditRoles(permissions) || user.status === 'DELETED') return [];
  const admin = roles.includes('admin');
  const technical = roles.includes('technical');
  // Dedicated technical accounts must never acquire marketplace authority.
  if (technical && !admin) return [];

  const changes: AdminRoleChange[] = [];
  const canGrant =
    user.isActive && user.status === 'ACTIVE' && hasVerifiedAuthenticationContact(user);
  const marketplace = ['customer', 'provider'] as const;
  for (const role of marketplace) {
    if (roles.includes(role)) {
      if (admin || marketplace.some((other) => other !== role && roles.includes(other))) {
        changes.push({ role, action: 'revoke' });
      }
    } else if (canGrant) {
      changes.push({ role, action: 'grant' });
    }
  }

  if (admin) {
    changes.push(...disputeRoleChanges(roles, permissions, canGrant));
    // A dual admin signs in with OTP. Removing admin first would strand them
    // in a restricted technical workspace.
    if (technical) changes.push({ role: 'technical', action: 'revoke' });
    else {
      if (canGrant) changes.push({ role: 'technical', action: 'grant' });
      if (
        !roles.some(isDisputeRole) &&
        permissions.has('admin:access:grant') &&
        marketplace.some((role) => roles.includes(role))
      ) {
        changes.push({ role: 'admin', action: 'revoke' });
      }
    }
  }
  return changes;
}
