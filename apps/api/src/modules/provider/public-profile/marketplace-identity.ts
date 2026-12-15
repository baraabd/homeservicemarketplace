import type { ProviderPublicProfile } from '@homeservicemarketplace/contracts';
import { publicMarketplaceText } from '../../../shared/identity/marketplace-contact';
import { publicAvatarUrl } from '../../media/public-media-key';

type PublicIdentity = Pick<ProviderPublicProfile, 'displayName' | 'initials' | 'avatarUrl'>;

/** Apply the same privacy boundary to an offer, profile, booking and conversation. */
export function publicProviderIdentity(
  provider: PublicIdentity & { profileImageUrl?: string | null },
): PublicIdentity {
  return {
    displayName: publicMarketplaceText(provider.displayName) ?? '',
    initials: publicMarketplaceText(provider.initials) ?? '',
    avatarUrl: publicAvatarUrl(provider.profileImageUrl ?? provider.avatarUrl),
  };
}

/** Persist a safe name before notification fan-out to the customer's devices. */
export function providerNotificationName(displayName: string): string {
  return publicMarketplaceText(displayName) ?? 'A provider';
}
