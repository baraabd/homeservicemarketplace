import type { ProviderPublicProfile } from '../../../provider/public-profile';
import type { BidProviderReview } from '../../bids/response/bid-provider.response';

/** The handle is an opaque directory reference, never a profile or account id. */
export interface PublicDirectoryListing {
  handle: string;
  profile: ProviderPublicProfile;
  specialties: { id: string; label: string }[];
  availability: 'available' | 'queue' | 'full';
  directBookingEnabled: boolean;
}

export interface CertifiedProvider extends PublicDirectoryListing {
  tier: 'certified_craftsman' | 'certified_craftsman_plus' | 'certified_workshop';
  planName: string;
}

export interface CertifiedDirectoryPage<Item extends PublicDirectoryListing = CertifiedProvider> {
  items: Item[];
  nextCursor: string | null;
}

/** Detail only. A bounded sample of published feedback, never review ids. */
export type CertifiedDirectoryProfile<Item extends PublicDirectoryListing = CertifiedProvider> =
  Item & { reviews: BidProviderReview[] };

export interface ProviderDirectoryCardResponse {
  handle: string | null;
}
