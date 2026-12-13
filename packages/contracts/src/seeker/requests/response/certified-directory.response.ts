import type { ProviderPublicProfile } from '../../../provider/public-profile';

/** The handle is an opaque directory reference, never a profile or account id. */
export interface CertifiedProvider {
  handle: string;
  profile: ProviderPublicProfile;
  specialties: { id: string; label: string }[];
  tier: 'certified_craftsman' | 'certified_craftsman_plus' | 'certified_workshop';
  planName: string;
  availability: 'available' | 'queue' | 'full';
  directBookingEnabled: boolean;
}

export interface CertifiedDirectoryPage {
  items: CertifiedProvider[];
  nextCursor: string | null;
}

export interface ProviderDirectoryCardResponse {
  handle: string | null;
}
