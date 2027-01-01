import { publicRating } from '../provider/public-profile/public-profile-projection';
import type { ProviderBidSummary } from '@homeservicemarketplace/contracts';
import type { ProviderProfile } from '@homeservicemarketplace/database';
import { publicProviderIdentity } from '../provider/public-profile/marketplace-identity';

/** Keep the same public identity on an offer and its subsequent booking. */
export function toProviderSummary(p: ProviderProfile): ProviderBidSummary {
  return {
    id: p.id,
    publicCode: p.publicCode,
    ...publicProviderIdentity(p),
    ratingAvg: publicRating(p.ratingAvg),
    reviewCount: p.reviewCount,
    completedJobs: p.completedJobs,
    verified: p.verificationState === 'VERIFIED',
    // R17-E: "Top Pro" has no authoritative writer.
    topPro: false,
  };
}
