import type { ConversationOtherParticipant } from '@homeservicemarketplace/contracts';
import type {
  ConversationPeer,
  ConversationWithRelations,
} from '../../infrastructure/persistence/conversations/conversation.repository';

import { publicCustomerIdentity } from '../../shared/identity/marketplace-contact';
import { publicProviderIdentity } from '../provider/public-profile/marketplace-identity';

export function serviceNames(request: ConversationWithRelations['request']) {
  return {
    requestCode: request?.publicCode,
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
  return publicCustomerIdentity(other?.user);
}
