import { isStaffSession } from '../staff-access';
import type { AdminUserSummary, MeResponse } from '@homeservicemarketplace/contracts';

/** Presentation only. An absent server flag must never enable privileged controls. */
export function isPrimaryAdmin(viewer: MeResponse | null) {
  return Boolean(
    viewer?.id &&
    viewer.status === 'ACTIVE' &&
    viewer.roles.includes('admin') &&
    !isStaffSession(viewer.roles) &&
    viewer.isPrimaryAdmin === true,
  );
}

export function roleManagementMode(
  viewer: MeResponse | null,
  target: Pick<AdminUserSummary, 'roles' | 'id' | 'isPrimaryAdmin'> & { status: string },
) {
  if (target.isPrimaryAdmin || (viewer?.id === target.id && isPrimaryAdmin(viewer)))
    return 'protected';
  if (!isPrimaryAdmin(viewer) || viewer?.id === target.id || target.status === 'DELETED')
    return 'readonly';
  if (isStaffSession(target.roles)) return 'staff';
  if (target.roles.includes('technical') && !target.roles.includes('admin')) return 'technical';
  return 'edit';
}
