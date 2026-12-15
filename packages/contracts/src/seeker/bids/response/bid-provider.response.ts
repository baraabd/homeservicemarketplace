import type { ProviderPublicProfile } from '../../../provider/public-profile';

/** A published review, without author, booking or moderation identifiers. */
export interface BidProviderReview {
  rating: number;
  comment: string | null;
  createdAt: string;
}

export interface BidProviderResponse {
  profile: ProviderPublicProfile;
  yearsOfExperience: number | null;
  /** Most recent completed job only. No schedule, address or customer details. */
  lastCompletedAt: string | null;
  /** Newest first. Pass nextCursor back to this same bid to load older reviews. */
  reviews: BidProviderReview[];
  nextCursor: string | null;
}
