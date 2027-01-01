import {
  STAFF_ROLES,
  STAFF_GRANTS,
  STAFF_AREAS,
  validStaffRoles,
  effectiveStaffPermissions,
} from '@homeservicemarketplace/contracts';
import { demand, reads, visibleAreas, writes } from './work-policy';
import { workInput, workQuery } from './work-input';

describe('Staff policy is explicit and closed by default', () => {
  it('exposes exactly one area per base occupation with no admin or unpublished grants', () => {
    const base = STAFF_ROLES.filter((role) => !role.startsWith('dispute_'));
    expect(base).toHaveLength(12);
    for (const role of base) {
      const permissions = effectiveStaffPermissions([role]);
      expect(visibleAreas(permissions)).toHaveLength(1);
      expect(permissions.some((p) => /^(?:admin|role|permission|money|user):/.test(p))).toBe(false);
      for (const area of STAFF_AREAS)
        if (!visibleAreas(permissions).includes(area))
          expect(() => demand(permissions, reads[area])).toThrow();
    }
    expect(new Set(base.flatMap((role) => STAFF_GRANTS[role]))).toEqual(
      new Set([
        ...Object.values(reads).filter((k) => !k.startsWith('dispute:')),
        ...Object.values(writes),
      ]),
    );
  });
  it('keeps separation intact for every combination of occupations and optional dispute scopes', () => {
    for (let mask = 0; mask < 1 << STAFF_ROLES.length; mask++) {
      const roles = STAFF_ROLES.filter((_, i) => Boolean(mask & (1 << i)));
      if (!validStaffRoles(roles)) continue;
      const permissions = effectiveStaffPermissions(roles);
      if (permissions.includes(writes.settle)) expect(permissions).not.toContain(writes.approve);
      if (permissions.includes(writes.inspect)) expect(permissions).not.toContain(writes.settle);
      if (permissions.includes(reads.disputes))
        expect(roles.some((r) => r === 'support_agent' || r === 'operations_manager')).toBe(true);
      if (permissions.includes('dispute:appeal:decide'))
        expect(permissions).not.toContain('dispute:decide');
      if (permissions.includes('dispute:evidence:view'))
        expect(permissions).toContain(reads.disputes);
      if (permissions.includes(reads.audit) || permissions.includes(reads.security))
        expect(roles).toHaveLength(1);
    }
    expect(effectiveStaffPermissions(['admin', 'accountant'])).toEqual([]);
    expect(effectiveStaffPermissions(['provider', 'support_agent'])).toEqual([]);
    expect(effectiveStaffPermissions(['constructor'])).toEqual([]);
  });
  it('only accepts specific operations, trusted destinations and bounded inputs', () => {
    expect(workQuery.safeParse({ area: 'admin' }).success).toBe(false);
    expect(workQuery.safeParse({ area: 'content', userId: 'other' }).success).toBe(false);
    for (const input of [
      { action: 'publish', id: 'article', version: '1' },
      { action: 'reply', id: 'ticket', version: '-1', data: { message: 'unversioned' } },
      { action: 'ticket_context', id: 'ticket', version: '1', data: { reason: 'short' } },
      {
        action: 'create_link',
        data: { name: 'hello', source: 'site', medium: 'test', path: 'https://example.net' },
      },
      {
        action: 'approve',
        id: 'payment',
        version: '1',
        data: { reason: 'checked statement', companyAccountVerified: true },
      },
    ])
      expect(workInput.safeParse(input).success).toBe(false);
  });
});
