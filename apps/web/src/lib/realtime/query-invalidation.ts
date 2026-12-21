import {
  hashKey,
  partialMatchKey,
  type Query,
  type QueryClient,
  type QueryKey,
} from '@tanstack/react-query';
import type { NotificationSummary, RealtimeEvent } from '@homeservicemarketplace/contracts';
import { withAvailableRequestHints } from '../provider/available-request-changes';
import { providerQueryKeys as provider } from '../provider/query-keys';
import { seekerQueryKeys as seeker } from '../seeker/query-keys';
import { supportQueryKeys } from '../support/query-keys';
import { paymentCountKey, paymentQueueKey } from '../annual-payment-keys';
import { authRequestScope, isLocallySignedOut } from '../auth-session-boundary';
import { acceptsSocketUpdate } from './domains';
import { getRealtimePolicy } from './policy';
import { isTerminalQueryError } from './use-realtime-interval';

// Contact access belongs to the job. A bid or booking transition can
// change it in a thread that is already open for either participant.
const conversations = [seeker.conversations.root, provider.chat.root];
const feeds = [provider.availableRequests.root, provider.jobs.root];
const bids = [seeker.requests.root, provider.bids.root, ...feeds, ...conversations];
const bookings = [seeker.bookings.root, provider.bookings.root, ...bids];
const notifications = [
  seeker.notifications.root,
  provider.notifications.root,
  ['admin', 'notifications'],
];
const authority = [provider.capabilities.get(), ...feeds, ...conversations];

function notificationTargets(payload: unknown): QueryKey[] {
  switch ((payload as { resourceType?: string } | null)?.resourceType) {
    case 'REQUEST':
      return [seeker.requests.root, ...feeds, ...conversations];
    case 'BID':
      return bids;
    case 'REVIEW':
      return [provider.profile.root, provider.onboarding.root, ['provider', 'verification']];
    case 'BOOKING':
      return bookings;
    case 'CONVERSATION':
      return conversations;
    case undefined:
      // Old servers did not categorize review notices. Preserve the safety
      // check for those notices without querying authority on every new bid.
      return [provider.capabilities.get()];
    default:
      return [];
  }
}

// A notification and its domain event often arrive together. Keep the
// mapping pure so each cache prefix is scheduled only once per burst.
function eventTargets(event: RealtimeEvent): QueryKey[] {
  switch (event.type) {
    case 'annual.payments.changed':
      return (event.payload as { countChanged?: boolean } | null)?.countChanged
        ? [paymentQueueKey, paymentCountKey]
        : [paymentQueueKey];
    case 'resource.changed':
      switch ((event.payload as { domain?: unknown } | null)?.domain) {
        case 'jobs':
          return bookings;
        case 'notifications':
          return notifications;
        case 'chat':
          return conversations;
        case 'capabilities':
          return [...authority, provider.profile.root, provider.bids.root, provider.bookings.root];
        default:
          return [];
      }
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
      return [...notifications, ...notificationTargets(event.payload)];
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
      return feeds;
    case 'bid.created':
    case 'bid.status_changed':
      return bids;
    case 'bid.accepted':
    case 'booking.created':
      return bookings;
    case 'booking.status_changed':
      return [...bookings, provider.wallet.root];
    case 'provider.status_changed':
      return [['admin', 'providers'], ...authority, provider.profile.root, ['auth', 'me']];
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
    if (
      !pending ||
      trailing.has(pending) ||
      !acceptsSocketUpdate(query.queryKey, getRealtimePolicy())
    )
      continue;
    trailing.add(pending);
    const scope = authRequestScope();
    void refreshAfterRead(
      qc,
      query,
      pending,
      () =>
        scope === authRequestScope() &&
        !isLocallySignedOut() &&
        acceptsSocketUpdate(query.queryKey, getRealtimePolicy()),
    );
  }
}

// Never merge by URL. Different filters and pages below a prefix still
// have their own observer and cache entry.
function invalidateTargets(
  qc: QueryClient,
  keys: QueryKey[],
  fromSocket: boolean,
  requestIds?: readonly string[],
): Promise<void[]> {
  // Filter each target independently. A booking can change message access
  // even when the jobs list is configured for HTTP alone. Match each actual
  // query too, since the verification root also contains capabilities.
  const policy = getRealtimePolicy();
  const accepts = (key: QueryKey) => !fromSocket || acceptsSocketUpdate(key, policy);
  const unique = [...new Map(keys.filter(accepts).map((key) => [hashKey(key), key])).values()];
  const prefixes = unique.filter(
    (key) => !unique.some((parent) => parent.length < key.length && partialMatchKey(key, parent)),
  );
  return Promise.all(
    prefixes.map((queryKey) => {
      if (fromSocket && canReadNow()) afterPendingRead(qc, queryKey);
      const invalidate = () =>
        qc.invalidateQueries(
          {
            queryKey,
            predicate: (query) =>
              accepts(query.queryKey) && !isTerminalQueryError(query.state.error),
            refetchType: canReadNow() ? 'active' : 'none',
          },
          { cancelRefetch: false },
        );
      if (!requestIds || queryKey !== provider.availableRequests.root || !canReadNow())
        return invalidate();
      const snapshots = qc
        .getQueryCache()
        .findAll({ queryKey: [...queryKey, 'pages'], type: 'active', fetchStatus: 'idle' })
        .filter((query) => query.state.status === 'success' && !query.state.isInvalidated)
        .map((query) => query.state.data)
        .filter((data): data is object => typeof data === 'object' && data !== null);
      return withAvailableRequestHints(snapshots, requestIds, invalidate);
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
  // Only a batch of identified arrivals can use a narrow read. A simultaneous
  // booking or capability transition always forces a full feed recheck.
  const arrivals = new Set<string>();
  let scoped = true;
  const targets = batch.flatMap((event) => {
    const keys = eventTargets(event);
    if (scoped && keys.includes(provider.availableRequests.root)) {
      const payload = event.payload as
        | (Partial<NotificationSummary> & { requestId?: unknown })
        | null;
      const id =
        event.type === 'request.available'
          ? payload?.requestId
          : event.type === 'notification.created' && payload?.type === 'REQUEST_AVAILABLE'
            ? payload.resourceId
            : null;
      if (typeof id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(id)) arrivals.add(id);
      else scoped = false;
    }
    return keys;
  });
  const changes = scoped && arrivals.size && arrivals.size <= 32 ? [...arrivals] : undefined;
  if (batch.some((event) => event.type === 'message.created')) {
    // A customer's first message can unlock a free provider's reply action.
    // Avoid loading every booking each time another chat receives a message.
    for (const query of qc
      .getQueryCache()
      .findAll({ queryKey: [...provider.bookings.root, 'detail'] })) {
      const detail = query.state.data as { messageUnavailableReason?: unknown } | undefined;
      if (detail?.messageUnavailableReason === 'CUSTOMER_MESSAGE_REQUIRED')
        targets.push(query.queryKey);
    }
  }
  void invalidateTargets(qc, targets, true, changes).finally(() => {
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
    [keys.notifications.unreadCount(), ...discovered.flatMap(notificationTargets)],
    false,
  );
}
