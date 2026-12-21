import { ConflictException } from '@nestjs/common';
import type { PrismaTx } from '@homeservicemarketplace/database';
import { allowedRoleChanges, ROLE_EDITOR_PERMISSIONS } from './admin-user-role.policy';
import { ensureDisputeRole, isDisputeRole } from './dispute-roles';

const subject = {
  id: 'target',
  email: 'target@example.test',
  phoneNumber: null,
  emailVerifiedAt: new Date(),
  roles: ['admin', 'customer'],
  status: 'ACTIVE' as const,
  isActive: true,
};
const permissions = new Set([...ROLE_EDITOR_PERMISSIONS, 'admin:access:grant', 'permission:write']);
const changes = (roles: string[]) =>
  allowedRoleChanges('reviewer', permissions, { ...subject, roles });
describe('Scoped dispute memberships', () => {
  it('requires an independent administrator with role and permission management authority', () => {
    expect(allowedRoleChanges('target', permissions, subject)).toEqual([]);
    for (const key of permissions) {
      const limited = new Set(permissions);
      limited.delete(key);
      expect(
        allowedRoleChanges('reviewer', limited, subject).some(({ role }) => isDisputeRole(role)),
      ).toBe(false);
    }
    for (const user of [
      { ...subject, roles: ['customer'] },
      { ...subject, isActive: false },
      { ...subject, emailVerifiedAt: null },
    ]) {
      expect(
        allowedRoleChanges('reviewer', permissions, user).some(({ role }) => isDisputeRole(role)),
      ).toBe(false);
    }
  });

  it('separates evidence from review, blocks mixed scopes and requires explicit revocation before demotion', () => {
    expect(changes(subject.roles).filter(({ role }) => isDisputeRole(role))).toEqual([
      { role: 'dispute_reader', action: 'grant' },
      { role: 'dispute_reviewer', action: 'grant' },
      { role: 'dispute_appeals', action: 'grant' },
    ]);
    const active = [...subject.roles, 'dispute_reviewer'];
    expect(changes(active).filter(({ role }) => isDisputeRole(role))).toEqual([
      { role: 'dispute_reviewer', action: 'revoke' },
      { role: 'dispute_evidence', action: 'grant' },
    ]);
    const evidence = changes([...active, 'dispute_evidence']);
    expect(evidence.filter(({ role }) => isDisputeRole(role))).toEqual([
      { role: 'dispute_evidence', action: 'revoke' },
    ]);
    expect(evidence).not.toContainEqual({ role: 'admin', action: 'revoke' });
  });

  it('rejects a pre-existing reader role with mismatched permissions', async () => {
    const tx = {
      role: { createMany: async () => ({ count: 0 }), findFirst: async () => ({ id: 'role' }) },
      rolePermission: { findMany: async () => [{ permission: { key: 'dispute:decide' } }] },
    } as unknown as PrismaTx;
    await expect(ensureDisputeRole(tx, 'dispute_reader')).rejects.toThrow(ConflictException);
  });
});
