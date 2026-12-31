import { unifiedInbox } from '../marketplace-inbox';
import { seekerQueryKeys } from '../seeker/query-keys';
import type {
  ListAvailableJobsQuery,
  ListProviderBookingsQuery,
  ProviderAvailableRequestsQuery,
} from '@homeservicemarketplace/contracts';

// Centralised React Query key factory for the Provider bounded
// context. Mirrors the seekerQueryKeys layout so invalidation patterns
// stay consistent across the codebase.
export const providerQueryKeys = {
  capabilities: {
    // Preserve the verification screen's existing key so every consumer and
    // invalidation observes the same server decision.
    get: () => ['provider', 'verification', 'capabilities'] as const,
  },
  profile: {
    // Root for all provider-profile queries. Upgrade / update / update-
    // availability mutations invalidate the root so the cache picks up
    // the canonical server state in one call.
    root: ['provider', 'profile'] as const,
    get: () => ['provider', 'profile', 'get'] as const,
  },
  onboarding: {
    // Sprint 8 — the wizard. One key for the whole application, because the
    // server returns the whole application on every call: a per-step cache
    // would need merging, and merging is where two sources of truth start.
    root: ['provider', 'onboarding'] as const,
    draft: () => ['provider', 'onboarding', 'draft'] as const,
    // Sprint 9B.16 — the HUB read-model. A separate slot from `draft`
    // because it is a different resource with a different shape, not a
    // projection of the draft the client could derive: the six task
    // statuses and the progress count are decided server-side.
    hub: () => ['provider', 'onboarding', 'hub'] as const,
    // Sprint 9B.23 — the REVIEW read-model. Keyed by locale because the
    // response carries the terms wording's language: sharing one slot would
    // show a provider who switched language the other locale's document while
    // recording agreement to it.
    review: (locale: 'en' | 'ar') => ['provider', 'onboarding', 'review', locale] as const,
    // Sprint 09B.29 Phase 5B — the operator's market registry.
    //
    // Its own slot rather than a slice of the draft, because it is OPERATOR
    // state: it changes when a market opens or closes, not when the provider
    // types. Invalidated by a LOCATION write only because that write can change
    // `selectedCountryCode`, which this response carries.
    markets: () => ['provider', 'onboarding', 'markets'] as const,
  },
  jobs: {
    root: ['provider', 'jobs'] as const,
    // Legacy /me/provider/jobs feed (kept for backwards compatibility
    // with any caller still on the old path; the canonical feed is
    // `availableRequests` below).
    available: (filters: Pick<ListAvailableJobsQuery, 'categoryId' | 'city'> = {}) =>
      ['provider', 'jobs', 'available', filters] as const,
  },
  availableRequests: {
    // Sprint 5.2 (canonical) — /v1/provider/available-requests.
    // Mutations on bids / bookings should invalidate this root so
    // the feed reflects already-bid hides + scheduled-now-disappears
    // without a manual refetch.
    root: ['provider', 'available-requests'] as const,
    list: (filters: ProviderAvailableRequestsQuery = {}) =>
      ['provider', 'available-requests', 'list', filters] as const,
    pages: (filters: Pick<ProviderAvailableRequestsQuery, 'category' | 'near' | 'limit'> = {}) =>
      ['provider', 'available-requests', 'pages', filters] as const,
    detail: (requestId: string) => ['provider', 'available-requests', 'detail', requestId] as const,
  },
  bids: {
    // Provider-side own bids (Sprint 5.3). Submit / withdraw mutations
    // invalidate the root so list views refetch in one call. The
    // available-jobs feed also gets invalidated on submit so the
    // hasOwnBid flag flips correctly without a manual refetch.
    root: ['provider', 'bids'] as const,
    list: (filters: { status?: string } = {}) => ['provider', 'bids', 'list', filters] as const,
    // E-18 — every page of My Bids loaded so far, cursor by cursor. Under the
    // same root, so submit, withdraw and booking transitions refetch them.
    pages: (filters: { status?: string } = {}) => ['provider', 'bids', 'pages', filters] as const,
  },
  bookings: {
    // Provider-side bookings (Sprint 5.4). Start / complete / cancel
    // mutations invalidate the root so list + detail refetch in one
    // call. Bids invalidate too so the My Bids 'Start Job' button
    // (rendered on ACCEPTED bids) reflects the new booking state.
    root: ['provider', 'bookings'] as const,
    list: (filters: ListProviderBookingsQuery = {}) =>
      ['provider', 'bookings', 'list', filters] as const,
    // R17-E closure — every page loaded so far, cursor by cursor. Under the
    // same root, so a transition's invalidation refetches these pages too.
    pages: (filters: Pick<ListProviderBookingsQuery, 'status' | 'scope'> = {}) =>
      ['provider', 'bookings', 'pages', filters] as const,
    detail: (bookingId: string) => ['provider', 'bookings', 'detail', bookingId] as const,
    timeline: (bookingId: string) => ['provider', 'bookings', 'timeline', bookingId] as const,
  },
  wallet: {
    // Provider earnings / wallet read model (Sprint 5.6 refined —
    // canonical /v1/provider/earnings/{summary,transactions,chart}).
    // Booking lifecycle mutations (start / complete / cancel) should
    // also invalidate this root so the summary, transactions, and
    // chart all refresh in one call — handled in useProviderBookings.
    root: ['provider', 'wallet'] as const,
    summary: () => ['provider', 'wallet', 'summary'] as const,
    transactions: (filters: { cursor?: string | null; limit?: number | null } = {}) =>
      ['provider', 'wallet', 'transactions', filters] as const,
    transactionPages: (filters: { limit?: number | null } = {}) =>
      ['provider', 'wallet', 'transaction-pages', filters] as const,
    chart: (range: string, currency?: string) =>
      ['provider', 'wallet', 'chart', range, currency ?? null] as const,
  },
  notifications: unifiedInbox
    ? seekerQueryKeys.notifications
    : {
        // Provider notifications drawer (Sprint 5.5). Mark-one /
        // mark-all mutations invalidate the root so list + count
        // refetch together.
        root: ['provider', 'notifications'] as const,
        list: (filters: { unread?: boolean } = {}) =>
          ['provider', 'notifications', 'list', filters] as const,
        unreadCount: () => ['provider', 'notifications', 'unread-count'] as const,
      },
  chat: {
    // Provider chat (Sprint 5.5). Send-message invalidates the
    // messages(id) slot AND the conversations list so the preview
    // line updates without a manual refetch.
    root: ['provider', 'chat'] as const,
    conversations: () => ['provider', 'chat', 'conversations'] as const,
    messages: (conversationId: string) => ['provider', 'chat', 'messages', conversationId] as const,
  },
} as const;
