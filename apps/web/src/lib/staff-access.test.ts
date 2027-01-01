import { expect, it } from 'vitest';
import { hasStaffRole, STAFF_ROLES } from '../../../../packages/contracts/src/staff';
import { isDedicatedSession, isStaffSession } from './staff-access';

it('derives every staff route hint from the shared occupational role policy', () => {
  for (const role of STAFF_ROLES) {
    expect(isStaffSession([role]), role).toBe(hasStaffRole([role]));
  }
  expect(isStaffSession(['dispute_reader', 'support_agent'])).toBe(true);
  expect(isStaffSession(['dispute_evidence'])).toBe(false);
  expect(isStaffSession(undefined)).toBe(false);
  expect(isDedicatedSession(['admin', 'customer', 'provider', 'technical'])).toBe(false);
  expect(isDedicatedSession(['technical'])).toBe(true);
});
