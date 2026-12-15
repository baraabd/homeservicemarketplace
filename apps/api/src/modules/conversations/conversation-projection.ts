import type { ConversationOtherParticipant } from '@homeservicemarketplace/contracts';
import type {
  ConversationPeer,
  ConversationWithRelations,
} from '../../infrastructure/persistence/conversations/conversation.repository';

import { publicMarketplaceText } from '../../shared/identity/marketplace-contact';
import { publicProviderIdentity } from '../provider/public-profile/marketplace-identity';

export function serviceNames(request: ConversationWithRelations['request']) {
  return {
    serviceName: request?.category?.labelEn ?? 'Service request',
    serviceNameAr: request?.category?.labelAr ?? 'طلب خدمة',
  };
}

/** One privacy projection for list previews and direct links. A customer's
 * surname is never shown in full, and contact details are never a fallback. */
export function otherParticipant(
  selfRole: ConversationPeer['role'],
  other?: ConversationPeer,
): ConversationOtherParticipant {
  if (selfRole === 'SEEKER') {
    if (!other?.provider) return { displayName: 'Provider', initials: 'P', avatarUrl: null };
    const { displayName, initials, avatarUrl } = publicProviderIdentity(other.provider);
    return { displayName: displayName || 'Provider', initials: initials || 'P', avatarUrl };
  }
  const first = publicMarketplaceText(other?.user?.firstName) ?? '';
  const last = publicMarketplaceText(other?.user?.lastName) ?? '';
  const lastInitial = last.length > 0 ? `${last[0].toUpperCase()}.` : '';
  return {
    displayName: [first, lastInitial].filter(Boolean).join(' ') || 'Customer',
    initials: `${first[0] ?? 'C'}${last[0] ?? ''}`.toUpperCase().slice(0, 2),
    avatarUrl: null,
  };
}
