import type { BidStatus } from '../../../seeker/bids/enums/bid-status';
import type { MyBidSummary } from './my-bid-summary';

// GET /v1/me/provider/bids — cursor-paginated list of the provider's
// own bids (any status). Page size + ordering owned by the server.
export interface ListMyBidsResponse {
  items: MyBidSummary[];
  nextCursor: string | null;
  /** First page only. Counts all of this provider's live bids, independent of status and limit. */
  statusCounts?: Record<BidStatus, number>;
}
