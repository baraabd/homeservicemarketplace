import type { ProviderBookingSummary } from './provider-booking-summary';

// GET /v1/me/provider/bookings/:bookingId — same shape as the list
// item; reserved as a separate type so future slices can add
// detail-only fields (long description, photos) without breaking
// list consumers.
export type ProviderBookingDetail = ProviderBookingSummary & {
  /** In-app messaging availability on reads. Opening and sending recheck current access. */
  canMessage?: boolean;
  messageUnavailableReason?: 'CUSTOMER_MESSAGE_REQUIRED';
  description: string | null;
  // R07 — preserve seeker-provided evidence after bid acceptance.
  requestMediaUrls: string[];
};
