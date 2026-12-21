import { ConflictException } from '@nestjs/common';
import type { AdminRoleChange } from '@homeservicemarketplace/contracts';
import type { PrismaTx } from '@homeservicemarketplace/database';
import { WORKSPACE_PERMISSIONS as P } from '../../disputes/workspace/workspace.policy';

/** Deliberately excludes exception, publication, retention and recovery powers. */
const scopes = {
  dispute_reader: [P.READ],
  dispute_reviewer: [P.READ, P.ASSIGN, P.REQUEST_INFORMATION, P.PROPOSE, P.DECIDE, P.CLOSE],
  dispute_appeals: [P.READ, P.DECIDE_APPEAL],
  dispute_evidence: [P.EVIDENCE_READ],
} as const;
type DisputeRole = keyof typeof scopes;
export const disputeRoles = Object.keys(scopes) as DisputeRole[];
export function isDisputeRole(name: string): name is DisputeRole {
  return Object.hasOwn(scopes, name);
}

export function disputeRoleChanges(
  roles: readonly string[],
  permissions: ReadonlySet<string>,
  canGrant: boolean,
): AdminRoleChange[] {
  if (
    !roles.includes('admin') ||
    !permissions.has('permission:write') ||
    !permissions.has('admin:access:grant')
  )
    return [];
  const evidence = roles.includes('dispute_evidence');
  const hasScope = roles.some((name) => isDisputeRole(name) && name !== 'dispute_evidence');
  const changes: AdminRoleChange[] = [];
  for (const role of disputeRoles) {
    const isEvidence = role === 'dispute_evidence';
    if (roles.includes(role)) {
      if (isEvidence || !evidence) changes.push({ role, action: 'revoke' });
    } else if (canGrant && (isEvidence ? hasScope : !hasScope)) {
      changes.push({ role, action: 'grant' });
    }
  }
  return changes;
}

/** Never elevate an existing role. Only initialize an unassigned role on first explicit grant.
 * Reject any existing definition with missing, additional or substituted permissions. */
export async function ensureDisputeRole(tx: PrismaTx, name: DisputeRole) {
  const keys = new Set<string>(scopes[name]);
  const created = await tx.role.createMany({
    data: [{ name, isSystem: true, description: 'Scoped dispute access' }],
    skipDuplicates: true,
  });
  const denied = () => new ConflictException({ code: 'DISPUTE_ROLE_UNAVAILABLE' });
  const role = await tx.role.findFirst({
    where: { name, deletedAt: null, isSystem: true },
    select: { id: true },
  });
  if (!role) throw denied();
  if (created.count === 1) {
    const grants = await tx.permission.findMany({
      where: { key: { in: [...keys] } },
      select: { id: true },
    });
    if (grants.length !== keys.size) throw denied();
    await tx.rolePermission.createMany({
      data: grants.map(({ id }) => ({ roleId: role.id, permissionId: id })),
    });
  } else {
    const assigned = await tx.rolePermission.findMany({
      where: { roleId: role.id },
      select: { permission: { select: { key: true } } },
    });
    if (
      assigned.length !== keys.size ||
      assigned.some(({ permission }) => !keys.has(permission.key))
    ) {
      throw denied();
    }
  }
  return role;
}
