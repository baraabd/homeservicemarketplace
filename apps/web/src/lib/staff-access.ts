import { isTechnicalOnlySession } from './technical-access';

// Route hints only. Keep the grants and runtime contracts out of the public startup graph.
declare const __HSM_STAFF_OCCUPATIONS__: readonly string[];
const occupations = new Set(
  typeof __HSM_STAFF_OCCUPATIONS__ === 'undefined' ? [] : __HSM_STAFF_OCCUPATIONS__,
);

export function isStaffSession(roles: readonly string[] | null | undefined) {
  return !!roles?.some((role) => occupations.has(role));
}

/** Preserve mixed technical/admin accounts and legacy customers. */
export function isDedicatedSession(roles: readonly string[] | null | undefined) {
  return isStaffSession(roles) || isTechnicalOnlySession(roles);
}
