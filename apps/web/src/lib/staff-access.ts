// Startup must never load the server CommonJS contracts barrel. This module is browser-safe.
import { hasStaffRole } from '../../../../packages/contracts/src/staff';
import { isTechnicalOnlySession } from './technical-access';

export function isStaffSession(roles: readonly string[] | null | undefined) {
  return !!roles && hasStaffRole(roles);
}

/** Preserve mixed technical/admin accounts and legacy customers. */
export function isDedicatedSession(roles: readonly string[] | null | undefined) {
  return isStaffSession(roles) || isTechnicalOnlySession(roles);
}
