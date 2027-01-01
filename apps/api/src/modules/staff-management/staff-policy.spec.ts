import { BadRequestException } from '@nestjs/common';
import { STAFF_ROLES, STAFF_GRANTS, validStaffRoles } from '@homeservicemarketplace/contracts';
import { canonicalStaffRole } from './require-staff';
import { accessEnd, changeSchema, invitationEnd, inviteSchema, parseInput } from './staff-policy';

describe('Staff account policy', () => {
  const input = {
    firstName: 'ليلى',
    lastName: 'حسن',
    email: '  Test@Example.TEST ',
    roles: ['hr_manager'],
    reason: 'تعيين مسؤول الفريق',
  };
  const now = new Date('2027-01-01T10:00:00.000Z');
  it('limits the first proof to 72 hours and respects a shorter access window', () => {
    const earlier = new Date('2027-01-01T10:04:00.000Z');
    expect(invitationEnd(now, null)).toEqual(new Date('2027-01-04T10:00:00.000Z'));
    expect(invitationEnd(now, earlier)).toEqual(earlier);
    expect(accessEnd(undefined, earlier, now)).toEqual(earlier);
    expect(accessEnd(null, earlier, now)).toBeNull();
    expect(() => accessEnd(now.toISOString(), null, now)).toThrow(BadRequestException);
  });

  it('canonicalizes email, validates strict inputs and rejects contact details in reasons', () => {
    expect(parseInput(inviteSchema, input).email).toBe('test@example.test');
    for (const extra of [
      { isAdmin: true },
      { acceptedAt: now },
      { reason: 'staff@example.test' },
      { reason: 'OTP 123456' },
      { reason: 'https://example.test' },
    ]) {
      expect(() => parseInput(inviteSchema, { ...input, ...extra })).toThrow(BadRequestException);
    }
    const change = { expectedVersion: 1, reason: input.reason, action: 'suspend' };
    expect(parseInput(changeSchema, change)).toEqual(change);
    for (const extra of [
      { roles: input.roles },
      { expectedVersion: 0 },
      { action: 'roles' },
      { action: 'unsupported' },
    ]) {
      expect(() => parseInput(changeSchema, { ...change, ...extra })).toThrow(BadRequestException);
    }
  });

  it('keeps audit, security and finance duties separate and scopes dispute access', () => {
    for (const roles of [
      ['admin_assistant', 'support_agent'],
      ['operations_manager', 'dispute_reader', 'dispute_evidence'],
      ['support_agent', 'dispute_appeals'],
    ]) {
      expect(validStaffRoles(roles)).toBe(true);
    }
    for (const roles of [
      [],
      ['support_agent', 'support_agent'],
      ['technical'],
      ['support_agent', 'customer'],
      ['admin', 'operations_manager'],
      ['support_agent', 'internal_auditor'],
      ['security_officer', 'hr_manager'],
      ['accountant', 'finance_manager'],
      ['dispute_reader'],
      ['content_manager', 'dispute_appeals'],
      ['support_agent', 'dispute_appeals', 'dispute_reviewer'],
      ['support_agent', 'dispute_evidence'],
    ]) {
      expect(validStaffRoles(roles)).toBe(false);
    }
  });

  it.each(STAFF_ROLES)(
    'rejects missing, additional, non-system and archived grants for %s',
    (name) => {
      const rolePermissions = STAFF_GRANTS[name].map((key) => ({ permission: { key } }));
      const role = { name, rolePermissions, isSystem: true, deletedAt: null };
      expect(canonicalStaffRole(role)).toBe(true);
      for (const extra of [
        { rolePermissions: rolePermissions.slice(1) },
        { rolePermissions: [...rolePermissions, { permission: { key: 'role:write' } }] },
        { isSystem: false },
        { deletedAt: now },
      ]) {
        expect(canonicalStaffRole({ ...role, ...extra })).toBe(false);
      }
    },
  );
});
