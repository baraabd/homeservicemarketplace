import { isValidEntityCode, normalizeEntityCode } from '@homeservicemarketplace/contracts';

/** Read by a display reference while keeping existing routes and queued events valid.
 * Callers always apply the same ownership and lifecycle filters for both forms. */
export function entityReference(id: string) {
  const publicCode = normalizeEntityCode(id);
  return isValidEntityCode(publicCode) ? { publicCode } : { id };
}
