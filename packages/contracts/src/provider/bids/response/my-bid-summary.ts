import type { CashExecution } from '../../../seeker/bookings/response/booking-list-item';
import type { BidStatus } from '../../../seeker/bids/enums/bid-status';
import type { BookingStatus } from '../../../seeker/bookings/enums/booking-status';
import type { PricingType } from '../../../seeker/bids/enums/pricing-type';

// Lightweight ref to the bidded request, embedded inside MyBidSummary
// so the Provider's "My Bids" screen renders without an extra
// round-trip per row. Deliberately narrower than the seeker's
// ServiceRequestDetail — never exposes seekerUserId or precise line1.
export interface MyBidRequestRef {
  publicCode?: string;
  id: string;
  category: { id: string; slug: string; labelEn: string; labelAr: string } | null;
  customServiceText: string | null;
  description: string | null;
  city: string;
  country: string;
  /** Rounded straight-line distance from the saved work pin. No coordinates. */
  distanceKm?: number | null;
  /** Display-only fallback from the verified work city centre when no pin exists. */
  estimatedDistanceKm?: number | null;
}

// One row as the Provider sees it on their My Bids screen.
export interface MyBidSummary {
  publicCode?: string;
  /** In-app messaging availability on reads. Opening and sending recheck current access. */
  canMessage?: boolean;
  messageUnavailableReason?: 'CUSTOMER_MESSAGE_REQUIRED';
  id: string;
  amount: number;
  currency: string;
  // K02 — minor-unit scale (2 = SAR halalas); null = LEGACY_UNVERIFIED pre-K02 amount.
  amountScale: number | null;
  pricingType: PricingType;
  note: string | null;
  status: BidStatus;
  responseTimeMinutes: number | null;
  submittedAt: string;
  request: MyBidRequestRef;
  // The booking an ACCEPTED bid created, read with the bid, so a card on any
  // page links to its booking without paging the bookings list. Null when
  // the bid has no live booking (pending, rejected, withdrawn, or the
  // booking was deleted).
  booking: MyBidBookingRef | null;
}

export interface MyBidBookingRef {
  publicCode?: string;
  execution?: CashExecution;
  id: string;
  status: BookingStatus;
}
