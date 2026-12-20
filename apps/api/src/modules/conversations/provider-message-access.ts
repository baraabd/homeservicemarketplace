import type { PrismaTx, ProviderProfile } from '@homeservicemarketplace/database';
import { customerContactedRequests } from '../../infrastructure/persistence/conversations/customer-contact';
import { canMessageOnPlan } from '../provider/available-requests/marketplace-access';

type MessagingProvider = Pick<
  ProviderProfile,
  'id' | 'userId' | 'serviceAreaCountryCode' | 'serviceAreaCountry'
>;

/** Callers check ownership and lifecycle. Resolve the entire page with one
 * plan decision and, for reply-only providers, one request-scoped lookup. */
export async function providerMessageAccess(
  tx: PrismaTx,
  profile: MessagingProvider,
  requestIds: readonly string[],
  scope: { conversationId?: string; contacted?: never } | { contacted: Set<string> } = {},
): Promise<Set<string>> {
  if (!profile.userId || !requestIds.length) return new Set();
  // A live customer message in this exact room independently grants a
  // reply. Check it before resolving the full subscription ledger on every
  // reply. Initiating a thread still requires a current paid entitlement.
  const conversationId = 'conversationId' in scope ? scope.conversationId : undefined;
  const reply =
    conversationId && requestIds.length === 1
      ? await customerContactedRequests(tx, profile, requestIds, conversationId)
      : undefined;
  if (reply?.has(requestIds[0])) return reply;
  if (await canMessageOnPlan(tx, profile)) return new Set(requestIds);
  // First-page bid totals already include this page's contact evidence.
  return (
    reply ?? scope.contacted ?? customerContactedRequests(tx, profile, requestIds, conversationId)
  );
}

export function providerMessageState(access: ReadonlySet<string>, requestId: string) {
  return access.has(requestId)
    ? { canMessage: true }
    : { canMessage: false, messageUnavailableReason: 'CUSTOMER_MESSAGE_REQUIRED' as const };
}
