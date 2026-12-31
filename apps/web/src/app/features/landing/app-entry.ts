import type { MeResponse } from '@homeservicemarketplace/contracts';
import { isTechnicalOnlySession } from '../../../lib/technical-access';

export type MarketplaceIdentity = Pick<MeResponse, 'status' | 'customerRoleRevoked'> & {
  roles: readonly string[];
};

// These choices control navigation only. /provider checks the session and
// capabilities, and only the activation screen can request an upgrade.
export function marketplaceEntry(user: MarketplaceIdentity | null) {
  const active = user?.status === 'ACTIVE' && !isTechnicalOnlySession(user.roles);
  // Older accounts may predate explicit customer membership. Match the
  // publication guard: an explicit revocation takes precedence over any role.
  const customer = active && !user.customerRoleRevoked;
  const professional = active && user.roles.includes('provider');
  return { customer, professional, canApply: customer && !professional };
}
