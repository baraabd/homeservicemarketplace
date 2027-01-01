import type { BidBadge } from '../enums/bid-badge';
import type { BidStatus } from '../enums/bid-status';
import type { PricingType } from '../enums/pricing-type';
import type { ProviderBidSummary } from './provider-bid-summary';

// One bid as the Seeker sees it on the BidsScreen.
//
// `requestId` is included so a list-without-context call site (e.g. a
// future cross-request bid feed) can link back to the parent request
// without a separate lookup. For slice-2.1 the list is always scoped
// to a single requestId, so consumers can ignore it.
export interface BidSummary {
  publicCode?: string;
  /** In-app messaging availability on reads. Opening and sending recheck current access. */
  canMessage?: boolean;
  /** The customer may inspect the public profile in the context of this bid. */
  canViewProvider?: boolean;
  id: string;
  requestId: string;
  amount: number;
  currency: string;
  // K02 — minor-unit scale (2 = SAR halalas); null = LEGACY_UNVERIFIED pre-K02 amount.
  amountScale: number | null;
  pricingType: PricingType;
  note: string | null;
  status: BidStatus;
  responseTimeMinutes: number | null;
  badge: BidBadge | null;
  /** Subscription placement is distinct from a platform quality assessment. */
  isPriorityRanked?: boolean;
  submittedAt: string;
  provider: ProviderBidSummary;
}
