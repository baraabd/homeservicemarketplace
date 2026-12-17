import {
  hashKey,
  partialMatchKey,
  type Query,
  type QueryClient,
  type QueryKey,
} from '@tanstack/react-query';
import type { NotificationSummary, RealtimeEvent } from '@homeservicemarketplace/contracts';
import { providerQueryKeys as provider } from '../provider/query-keys';
import { seekerQueryKeys as seeker } from '../seeker/query-keys';
import { supportQueryKeys } from '../support/query-keys';
import { authRequestScope, isLocallySignedOut } from '../auth-session-boundary';
import { isTerminalQueryError } from './use-realtime-interval';

// Contact access belongs to the job. A bid or booking transition can
// change it in a thread that is already open for either participant.
const conversations = [seeker.conversations.root, provider.chat.root];
const bids = [seeker.requests.root, provider.bids.root, ...conversations];
const bookings = [seeker.bookings.root, provider.bookings.root, ...bids];

function notificationTargets(payload: unknown): QueryKey[] {
  switch ((payload as { resourceType?: string } | null)?.resourceType) {
    case 'REQUEST':
      return [seeker.requests.root, provider.availableRequests.root, ...conversations];
    case 'BID':
      return bids;
    case 'REVIEW':
      return [provider.profile.root, provider.onboarding.root, ['provider', 'verification']];
    case 'BOOKING':
      return bookings;
    case 'CONVERSATION':
      return conversations;
    default:
      return [];
  }
}

// A notification and its domain event often arrive together. Keep the
// mapping pure so each cache prefix is scheduled only once per burst.
function eventTargets(event: RealtimeEvent): QueryKey[] {
  switch (event.type) {
    case 'support.ticket.updated': {
      const id = (event.payload as { ticketId?: unknown } | null)?.ticketId;
      return typeof id === 'string' && id
        ? [
            [...supportQueryKeys.mine, 'list'],
            [...supportQueryKeys.admin, 'list'],
            supportQueryKeys.stats,
            supportQueryKeys.detail(true, id),
            supportQueryKeys.detail(false, id),
          ]
        : [supportQueryKeys.mine, supportQueryKeys.admin];
    }
    case 'notification.created':
      return [
        seeker.notifications.root,
        provider.notifications.root,
        ['admin', 'notifications'],
        provider.capabilities.get(),
        ...notificationTargets(event.payload),
      ];
    case 'message.created': {
      const id = (event.payload as { conversationId?: unknown } | null)?.conversationId;
      return typeof id === 'string' && id
        ? [
            seeker.conversations.list(),
            provider.chat.conversations(),
            seeker.conversations.messages(id),
            provider.chat.messages(id),
          ]
        : conversations;
    }
    case 'request.available':
      return [provider.availableRequests.root];
    case 'bid.created':
    case 'bid.status_changed':
      return bids;
    case 'bid.accepted':
    case 'booking.created':
      return bookings;
    case 'booking.status_changed':
      return [...bookings, provider.wallet.root];
    case 'provider.status_changed':
      return [
        ['admin', 'providers'],
        ...conversations,
        provider.profile.root,
        ['auth', 'me'],
        provider.capabilities.get(),
      ];
    default:
      return [];
  }
}

export function canReadNow(): boolean {
  return document.visibilityState !== 'hidden' && navigator.onLine !== false;
}

// A successful GET clears isInvalidated even when it predates the change.
// Only follow up if the original session, query and request are still current.
// Any newer GET (including one triggered by another hint) supersedes this one.
export async function refreshAfterRead(
  qc: QueryClient,
  query: Query,
  pending: Promise<unknown>,
  isCurrent: () => boolean,
  throwOnError = false,
): Promise<void> {
  await pending.catch(() => undefined);
  if (
    !isCurrent() ||
    qc.getQueryCache().get(query.queryHash) !== query ||
    query.promise !== pending ||
    query.state.fetchStatus !== 'idle' ||
    isTerminalQueryError(query.state.error)
  )
    return;
  await qc.invalidateQueries(
    { queryKey: query.queryKey, exact: true, refetchType: canReadNow() ? 'active' : 'none' },
    { cancelRefetch: false, throwOnError },
  );
}

const trailing = new WeakSet<Promise<unknown>>();
function afterPendingRead(qc: QueryClient, queryKey: QueryKey): void {
  const cache = qc.getQueryCache();
  for (const query of cache.findAll({ queryKey, type: 'active', fetchStatus: 'fetching' })) {
    const pending = query.promise;
    if (!pending || trailing.has(pending)) continue;
    trailing.add(pending);
    const scope = authRequestScope();
    void refreshAfterRead(
      qc,
      query,
      pending,
      () => scope === authRequestScope() && !isLocallySignedOut(),
    );
  }
}

// Never merge by URL. Different filters and pages below a prefix still
// have their own observer and cache entry.
function invalidateTargets(
  qc: QueryClient,
  keys: QueryKey[],
  fromSocket: boolean,
): Promise<void[]> {
  const unique = [...new Map(keys.map((key) => [hashKey(key), key])).values()];
  const prefixes = unique.filter(
    (key) => !unique.some((parent) => parent.length < key.length && partialMatchKey(key, parent)),
  );
  return Promise.all(
    prefixes.map((queryKey) => {
      if (fromSocket && canReadNow()) afterPendingRead(qc, queryKey);
      return qc.invalidateQueries(
        {
          queryKey,
          predicate: (query) => !isTerminalQueryError(query.state.error),
          refetchType: canReadNow() ? 'active' : 'none',
        },
        { cancelRefetch: false },
      );
    }),
  );
}

// The notification watcher also sees rows just requested by this socket.
// Only suppress matching IDs while their refresh is in flight.
const socketNotifications = new WeakMap<QueryClient, Set<string>>();

export function dispatchInvalidations(
  qc: QueryClient,
  events: RealtimeEvent | RealtimeEvent[],
): void {
  const batch = Array.isArray(events) ? events : [events];
  const pending = socketNotifications.get(qc) ?? new Set<string>();
  const ids: string[] = [];
  for (const event of batch) {
    if (event.type !== 'notification.created') continue;
    const id = (event.payload as { id?: unknown } | null)?.id;
    if (typeof id !== 'string') continue;
    pending.add(id);
    ids.push(id);
  }
  socketNotifications.set(qc, pending);
  void invalidateTargets(qc, batch.flatMap(eventTargets), true).finally(() => {
    for (const id of ids) pending.delete(id);
  });
}

/** The list already contains these rows. Invalidate affected data once,
 * without asking for the same notification list again from its own listener. */
export function reconcileNotifications(
  qc: QueryClient,
  fresh: NotificationSummary[],
  experience: 'seeker' | 'provider',
): void {
  const pending = socketNotifications.get(qc);
  const discovered = fresh.filter((item) => !pending?.has(item.id));
  if (!discovered.length) return;
  const keys = experience === 'provider' ? provider : seeker;
  void invalidateTargets(
    qc,
    [
      keys.notifications.unreadCount(),
      provider.capabilities.get(),
      ...discovered.flatMap(notificationTargets),
    ],
    false,
  );
}
