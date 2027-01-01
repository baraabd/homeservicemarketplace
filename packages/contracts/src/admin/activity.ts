import type { AdminAccessRequestStatus } from '../iam/admin-access/enums/admin-access-request-status';
/** Read-only projections for admin review. Dates are ISO instants. */
export type ActivitySection = 'users' | 'requests' | 'drafts' | 'bids' | 'chats' | 'cases';
export interface ActivityQuery {
  q?: string;
  userId?: string;
  requestId?: string;
  providerId?: string;
  /** Name, user ID or provider profile ID. */
  pro?: string;
  owner?: string;
  status?: string;
  role?: string;
  city?: string;
  service?: string;
  activity?:
    | 'published'
    | 'draft'
    | 'bids'
    | 'accepted'
    | 'none'
    | 'chats'
    | 'case'
    | 'inquiry'
    | 'open';
  priority?: string;
  unit?: 'HOURLY' | 'FIXED';
  /** Display units after accounting for the recorded scale. */
  min?: number;
  max?: number;
  /** Inclusive YYYY-MM-DD in Damascus. */
  from?: string;
  to?: string;
  when?: 'joined' | 'last';
  sort?: 'date' | 'name' | 'price' | 'requests' | 'bids' | 'chats' | 'messages';
  dir?: 'asc' | 'desc';
  /** Set only on the combined order directory. */
  group?: 'all' | 'published' | 'draft';
  cursor?: string;
  page?: number;
  limit?: number;
}
export interface ActivityPerson {
  publicCode?: string;
  providerCode?: string;
  id: string | null;
  name: string;
  providerId?: string;
}
export interface ActivityUser {
  publicCode?: string;
  providerCode?: string;
  isPrimaryAdmin?: boolean;
  adminAccessRequestStatus: AdminAccessRequestStatus | null;
  id: string;
  name: string;
  email: string | null;
  phoneNumber: string | null;
  status: string;
  roles: string[];
  createdAt: string;
  lastActiveAt: string | null;
  city: string | null;
  providerId: string | null;
  counts: {
    requests: number;
    drafts: number;
    bids: number;
    accepted: number;
    chats: number;
    cases: number | null;
  };
}
export interface ActivityJob {
  publicCode?: string;
  title?: string;
  id: string;
  service: string;
  city: string | null;
  client: ActivityPerson;
}
export interface ActivityBooking {
  publicCode?: string;
  bidCode?: string;
  id: string;
  bidId: string;
  status: string;
  createdAt: string;
}
export interface ActivityBid {
  publicCode?: string;
  acceptedAt?: string | null;
  id: string;
  request: ActivityJob;
  provider: ActivityPerson;
  amount: number;
  amountScale: number | null;
  currency: string;
  pricingType: 'FIXED' | 'HOURLY';
  status: string;
  createdAt: string;
  note: string | null;
  booking: ActivityBooking | null;
}
export interface ActivityRequest extends ActivityJob {
  status: string;
  createdAt: string;
  description: string | null;
  invited: ActivityPerson | null;
  winner: ActivityBid | null;
  bidCount: number;
  events: { type: string; createdAt: string }[];
}
export interface ActivityDraft extends ActivityJob {
  status: 'DRAFT' | 'REVIEWED';
  createdAt: string;
  updatedAt: string;
}
export interface ActivityChat {
  publicCode?: string;
  id: string;
  request: ActivityJob;
  provider: ActivityPerson;
  bookingId: string | null;
  association: 'ACCEPTED' | 'BID' | 'INQUIRY';
  createdAt: string;
  lastMessageAt: string | null;
  messageCount: number;
}
export interface ActivityCase {
  publicCode?: string;
  id: string;
  request: ActivityJob;
  booking: ActivityBooking;
  provider: ActivityPerson;
  reason: string;
  description: string | null;
  status: string;
  priority: string;
  createdAt: string;
}
export interface ActivityRows {
  users: ActivityUser;
  requests: ActivityRequest;
  drafts: ActivityDraft;
  bids: ActivityBid;
  chats: ActivityChat;
  cases: ActivityCase;
}
export interface ActivityPage<K extends ActivitySection> {
  items: ActivityRows[K][];
  nextCursor?: string | null;
  page: number;
  limit: number;
  total: number;
}
export interface ActivitySummary {
  trends?: { users: number[]; requests: number[]; accepted: number[]; cases: number[] | null };
  users: number;
  requests: number;
  drafts: number;
  withoutBids: number;
  accepted: number;
  openCases: number | null;
  cities: { label: string; count: number }[];
  services: { label: string; count: number }[];
  canReadMessages: boolean;
  canReadDrafts: boolean;
  canReadCases: boolean;
  canReadAudit: boolean;
}
