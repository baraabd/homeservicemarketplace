import { useEffect, useRef } from 'react';
import { useQueryClient, type Query, type QueryClient } from '@tanstack/react-query';
import type { MeResponse, RealtimeEvent, RealtimeDomain } from '@homeservicemarketplace/contracts';

import { realtimeDomainForKey } from './domains';
import { isPaymentReviewKey } from '../annual-payment-keys';
import {
  getRealtimePolicy,
  resetRealtimePolicy,
  applyRealtimePolicy,
  subscribeRealtimePolicy,
} from './policy';
import { createRuntimeSync, type readRealtimeRuntime } from './runtime';
import { canReadNow, dispatchInvalidations, refreshAfterRead } from './query-invalidation';
import { isTerminalQueryError } from './use-realtime-interval';
import { authRequestScope, isLocallySignedOut } from '../auth-session-boundary';
import { dispatchRealtimeSideEffects } from './side-effects';
import { notificationFingerprint } from './notification-baseline';
import {
  closeRealtimeSocket,
  openRealtimeSocket,
  subscribeToConversation,
  type OpenRealtimeSocketOptions,
} from './socket-client';

// One authenticated connection per page. Each resource owns its own
// fallback interval. This bridge synchronizes the whole workspace only
// after a gap, a cross-tab change or a return to the foreground.
interface UseRealtimeSocketOptions {
  // Pass `true` to connect; `false` to disconnect. Typically driven
  // by `useAuth().isAuthenticated`.
  enabled: boolean;
  loadRuntime?: typeof readRealtimeRuntime;
  // Resolves to the current access token at handshake time. The
  // socket-client re-evaluates this on every reconnect so a token
  // rotation surfaces seamlessly.
  getToken: OpenRealtimeSocketOptions['getToken'];
  // The current authenticated identity fences socket callbacks, recovery
  // flights and cross-tab hints, as well as suppressing actor feedback.
  // No connection is opened until this identity has been loaded.
  currentUserId?: string | null;
}

export function useRealtimeSocket({
  enabled,
  loadRuntime,
  getToken,
  currentUserId,
}: UseRealtimeSocketOptions): void {
  const qc = useQueryClient();
  const tokenRef = useRef(getToken);
  tokenRef.current = getToken;

  useEffect(() => {
    if (!enabled || !currentUserId) {
      closeRealtimeSocket();
      return resetRealtimePolicy;
    }
    let active = true;
    let connected = false;
    let disconnectedAt = -Infinity;
    let failures = 0;
    let retryAttempt = 0;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let recoveryTimer: ReturnType<typeof setTimeout> | undefined;
    let recoveryDueAt = Infinity;
    // A foreground hint may race TanStack's own focus handlers. A real
    // gap takes precedence over that optimization.
    let recoveryRequested: RecoveryRequest | null = null;
    let recoveryFlight: Promise<boolean> | null = null;
    let eventTimer: ReturnType<typeof setTimeout> | undefined;
    const pendingEvents: RealtimeEvent[] = [];
    let lastRecoveryAt = 0;
    const replayWindow = createRealtimeEventWindow();
    let socket: ReturnType<typeof openRealtimeSocket> | null = null;
    const subscribedConversations = new Set<string>();
    let socketGeneration = 0;
    let subscribingGeneration = -1;
    const missedSubscriptions = new Set<string>();
    let roomRetry: ReturnType<typeof setTimeout> | undefined;
    let roomAttempt = 0;
    const resetRooms = () => {
      clearTimeout(roomRetry);
      roomRetry = undefined;
      roomAttempt = 0;
      subscribedConversations.clear();
      missedSubscriptions.clear();
    };
    const scope = authRequestScope();
    const isCurrent = () =>
      active &&
      !isLocallySignedOut() &&
      authRequestScope() === scope &&
      qc.getQueryData<MeResponse | null>(['auth', 'me'])?.id === currentUserId;

    const runtime = loadRuntime ? createRuntimeSync(loadRuntime, isCurrent) : null;
    const canVerify = () =>
      canReadNow() ||
      (navigator.onLine !== false && getRealtimePolicy().background.mode === 'essential');
    let renewOnResume = false;
    const repair = async (request: RecoveryRequest) => {
      const plan = runtime ? await runtime.prepare() : undefined;
      if (!isCurrent() || !canReadNow()) return false;
      const ok = await resyncAuthoritativeState(qc, currentUserId, isCurrent, {
        ...request,
        affected: request.force ? undefined : plan?.affected,
      });
      if (ok) plan?.commit();
      return ok;
    };

    // Both the initial handshake and every reconnect are a possible gap.
    // Classic Redis Pub/Sub does not retain missed messages. We invalidate
    // existing caches and ask the same authorized REST queries used by UI.
    const recover = (request: RecoveryRequest | null): Promise<boolean> => {
      if (recoveryFlight) return recoveryFlight;
      if (!isCurrent() || (request ? !canReadNow() : !canVerify())) return Promise.resolve(false);
      // A brief transport drop needs an immediate security check. Read the
      // revision snapshot once on the next ACK, or during a lasting outage.
      if (!request && !connected && canReadNow() && Date.now() - disconnectedAt >= 15_000)
        runtime?.refresh();
      const read = request ? repair(request) : verifySession(qc, currentUserId, isCurrent);
      recoveryFlight = read
        .then((ok) => {
          failures = ok ? 0 : Math.min(failures + 1, 3);
          lastRecoveryAt = Date.now();
          return ok;
        })
        .finally(() => {
          recoveryFlight = null;
        });
      return recoveryFlight;
    };
    const scheduleRecovery = (delay: number) => {
      if (!active) return;
      const dueAt = Date.now() + delay;
      if (recoveryTimer !== undefined && recoveryDueAt <= dueAt) return;
      clearTimeout(recoveryTimer);
      recoveryDueAt = dueAt;
      recoveryTimer = setTimeout(async () => {
        recoveryTimer = undefined;
        recoveryDueAt = Infinity;
        if (!active) return;
        const canRead = canReadNow();
        if (!canRead && canVerify()) await recover(null);
        if (canRead) {
          // A hint received during a read may describe a later commit. Keep
          // it pending until one subsequent authoritative read completes.
          if (recoveryFlight) await recoveryFlight;
          else {
            const request = recoveryRequested;
            recoveryRequested = null;
            const ok = await recover(request);
            if (!ok && request && isCurrent()) recoveryRequested = {};
          }
        }
        if (active)
          scheduleRecovery(
            canRead && recoveryRequested && failures === 0
              ? Math.max(100, 1_000 - (Date.now() - lastRecoveryAt))
              : recoveryDelayMs(connected, failures),
          );
      }, delay);
    };
    const requestRecovery = (resumedAt?: number, force = false) => {
      if (!isCurrent()) return;
      if (!recoveryRequested || resumedAt === undefined) {
        // A read started by focus during the debounce already covers this hint.
        recoveryRequested = {
          resumedAt,
          pending: pendingPrivateReads(qc),
          force: force || recoveryRequested?.force,
        };
      }
      // Coalesce bursts without dropping the trailing hint or indefinitely
      // postponing a queued read when more hints arrive.
      const policy = getRealtimePolicy();
      const delay =
        resumedAt === undefined ? policy.resync.debounceMs : policy.background.resumeDelayMs;
      scheduleRecovery(Math.max(delay, 1_000 - (Date.now() - lastRecoveryAt)));
    };
    const scheduleRetry = () => {
      if (!socket || retryTimer !== undefined || !isCurrent() || !canReadNow()) return;
      retryTimer = setTimeout(async () => {
        retryTimer = undefined;
        if (!isCurrent() || !socket || connected || !canReadNow()) return;
        // Reuse a recent verified identity during a burst of failed handshakes.
        // A transport failure alone never warrants reloading the workspace.
        const session = qc.getQueryState(['auth', 'me']);
        const recent = session?.status === 'success' && Date.now() - session.dataUpdatedAt < 15_000;
        const ok = recent || (await recover(null));
        if (ok && isCurrent() && canReadNow() && !connected) socket.connect();
        else if (!connected) scheduleRetry();
      }, reconnectDelayMs(retryAttempt++));
    };
    const enqueueEvent = (event: RealtimeEvent) => {
      if (!canReadNow()) return;
      if (pendingEvents.length >= 200) {
        pendingEvents.length = 0;
        requestRecovery();
        return;
      }
      pendingEvents.push(event);
      if (eventTimer !== undefined) return;
      eventTimer = setTimeout(() => {
        eventTimer = undefined;
        const batch = pendingEvents.splice(0);
        if (!isCurrent() || !canReadNow()) return;
        dispatchInvalidations(qc, batch);
      }, 50);
    };
    const subscribeActiveConversations = async () => {
      if (!connected || !isCurrent() || !canReadNow() || subscribingGeneration === socketGeneration)
        return;
      const generation = socketGeneration;
      subscribingGeneration = generation;
      try {
        while (connected && isCurrent() && canReadNow() && generation === socketGeneration) {
          const id = qc
            .getQueryCache()
            .getAll()
            .filter((query) => query.isActive())
            .map((query) => activeConversationId(query.queryKey))
            .find((candidate) => candidate && !subscribedConversations.has(candidate));
          if (!id) return;
          // The existing protocol has no leave-conversation command. Recycling
          // this read-only connection bounds retained rooms after navigation.
          if (subscribedConversations.size >= 16) {
            socket?.disconnect();
            return;
          }
          subscribedConversations.add(id);
          // Serialize acks: the gateway permits one membership check in flight.
          const ack = await subscribeToConversation(id).catch(() => ({
            ok: false,
            code: 'NO_ACK',
          }));
          if (!isCurrent() || generation !== socketGeneration || !connected) return;
          if (
            !ack.ok &&
            [
              'ACK_TIMEOUT',
              'NO_ACK',
              'REALTIME_UNAVAILABLE',
              'REALTIME_RATE_LIMIT',
              'NOT_CONNECTED',
            ].includes(ack.code ?? '')
          ) {
            // An unanswered subscribe is not a membership. Keep it out of
            // this pass, then retry only rooms still observed in this tab.
            missedSubscriptions.add(id);
            if (roomRetry === undefined) {
              roomRetry = setTimeout(() => {
                roomRetry = undefined;
                if (!isCurrent() || generation !== socketGeneration || !connected) return;
                for (const room of missedSubscriptions) subscribedConversations.delete(room);
                missedSubscriptions.clear();
                void subscribeActiveConversations();
              }, reconnectDelayMs(roomAttempt++));
            }
          }
          if (!ack.ok) {
            void qc.invalidateQueries(
              {
                predicate: (query) =>
                  activeConversationId(query.queryKey) === id &&
                  !isTerminalQueryError(query.state.error),
                refetchType: canReadNow() ? 'active' : 'none',
              },
              { cancelRefetch: false },
            );
          } else if (missedSubscriptions.size === 0) roomAttempt = 0;
        }
      } finally {
        if (subscribingGeneration === generation) subscribingGeneration = -1;
      }
    };
    socket =
      import.meta.env.VITE_REALTIME_SOCKET_IO === 'true'
        ? openRealtimeSocket({
            getToken: () => tokenRef.current(),
            onPolicy: (next) => {
              if (isCurrent() && connected) applyRealtimePolicy(next);
            },
            onRecovery: () => requestRecovery(undefined, true),
            onConnect: () => {
              if (!isCurrent()) {
                closeRealtimeSocket();
                return;
              }
            },
            onReady: (ack) => {
              if (!isCurrent() || ack.userId !== currentUserId) {
                closeRealtimeSocket();
                requestRecovery();
                return;
              }
              connected = true;
              socketGeneration += 1;
              retryAttempt = 0;
              clearTimeout(retryTimer);
              retryTimer = undefined;
              resetRooms();
              void subscribeActiveConversations();
              requestRecovery();
            },
            onDisconnect: () => {
              const wasReady = connected;
              if (wasReady) disconnectedAt = Date.now();
              connected = false;
              socketGeneration += 1;
              resetRooms();
              if (wasReady && canReadNow()) {
                // Check revocation promptly, then repair missed domains once on acknowledgement.
                scheduleRecovery(getRealtimePolicy().resync.debounceMs);
              }
              scheduleRetry();
            },
            onConnectError: () => {
              connected = false;
              scheduleRetry();
            },
            onEvent: (raw) => {
              if (!isCurrent()) return;
              const event = validateRealtimeEvent(raw, currentUserId);
              if (!event) {
                requestRecovery(undefined, true);
                return;
              }
              // Typing is transient, not a durable cursor or a refetch hint.
              if (event.type === 'support.typing') return;
              const disposition = replayWindow.observe(event);
              if (disposition === 'duplicate') return;
              if (disposition === 'fresh') enqueueEvent(event);
              else requestRecovery(undefined, true);
              if (disposition !== 'stale') {
                dispatchRealtimeSideEffects(event, {
                  currentUserId,
                  coordinateTabs: true,
                  isCurrent,
                });
              }
            },
          })
        : null;

    // A hint contains no cached data, session claims or private event payload.
    // Successful mutations (including read-all/read-position) ask sibling
    // tabs to reread their own authorized resources. Refetches never echo it.
    let channel: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        channel = new BroadcastChannel(`hsm:realtime:v1:${notificationFingerprint(currentUserId)}`);
      }
    } catch {
      /* Polling still converges when cross-tab messaging is denied. */
    }
    if (channel)
      channel.onmessage = (event: MessageEvent<unknown>) => {
        if (event.data === 'resync' && isCurrent()) requestRecovery(undefined, true);
      };
    let lastHintAt = 0;
    const unsubscribe = qc.getMutationCache().subscribe((event) => {
      if (
        event.type === 'updated' &&
        event.action.type === 'success' &&
        isCurrent() &&
        Date.now() - lastHintAt >= 500
      ) {
        lastHintAt = Date.now();
        try {
          channel?.postMessage('resync');
        } catch {
          /* Non-authoritative hint. */
        }
      }
    });
    const unsubscribeQueries = qc.getQueryCache().subscribe((event) => {
      if (event.type === 'observerAdded') void subscribeActiveConversations();
    });
    const reconnectWithCookie = () => {
      if (!isCurrent() || !socket) return;
      renewOnResume = !canReadNow();
      if (renewOnResume) return;
      socket.disconnect();
      clearTimeout(retryTimer);
      retryTimer = undefined;
      retryAttempt = 0;
      socket.connect();
    };
    const onResume = () => {
      if (!canReadNow()) return;
      requestRecovery(Date.now());
      if (renewOnResume) reconnectWithCookie();
      else if (!connected) scheduleRetry();
      else void subscribeActiveConversations();
    };
    const unsubscribePolicy = subscribeRealtimePolicy(() => {
      if (!isCurrent()) return;
      clearTimeout(recoveryTimer);
      recoveryTimer = undefined;
      recoveryDueAt = Infinity;
      scheduleRecovery(
        recoveryRequested
          ? getRealtimePolicy().resync.debounceMs
          : recoveryDelayMs(connected, failures),
      );
      if (retryTimer !== undefined) {
        clearTimeout(retryTimer);
        retryTimer = undefined;
        scheduleRetry();
      }
    });
    globalThis.window.addEventListener('auth:session-renewed', reconnectWithCookie);
    globalThis.window.addEventListener('online', onResume);
    globalThis.window.addEventListener('focus', onResume);
    document.addEventListener('visibilitychange', onResume);
    // Idle ticks only validate the identity. Never race query-owned timers
    // by refetching the whole page on every tick.
    if (!socket && canReadNow()) runtime?.refresh();
    scheduleRecovery(recoveryDelayMs(false, 0));
    return () => {
      active = false;
      unsubscribePolicy();
      runtime?.abort();
      resetRealtimePolicy();
      globalThis.window.removeEventListener('auth:session-renewed', reconnectWithCookie);
      resetRooms();
      clearTimeout(eventTimer);
      clearTimeout(retryTimer);
      clearTimeout(recoveryTimer);
      channel?.close();
      unsubscribe();
      unsubscribeQueries();
      globalThis.window.removeEventListener('online', onResume);
      globalThis.window.removeEventListener('focus', onResume);
      document.removeEventListener('visibilitychange', onResume);
      closeRealtimeSocket();
    };
  }, [enabled, currentUserId, qc, loadRuntime]);
}

export function activeConversationId(key: readonly unknown[]): string | null {
  const id =
    key[0] === 'seeker' && key[1] === 'conversations' && key[3] === 'messages'
      ? key[2]
      : key[0] === 'provider' && key[1] === 'chat' && key[2] === 'messages'
        ? key[3]
        : null;
  return typeof id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(id) ? id : null;
}

export function reconnectDelayMs(attempt: number, random = Math.random()): number {
  const { retrySeconds, maxSeconds } = getRealtimePolicy().offline;
  return Math.round(
    Math.min(retrySeconds * 2 ** Math.min(attempt, 9), maxSeconds) * 1000 * (0.8 + random * 0.2),
  );
}

export function recoveryDelayMs(connected: boolean, failures: number): number {
  const { session } = getRealtimePolicy();
  const base = connected ? session.verifySeconds : Math.min(session.verifySeconds, 20);
  return Math.min(base * 2 ** Math.min(failures, 2), connected ? 180 : 60) * 1000;
}

async function verifySession(
  qc: QueryClient,
  userId: string,
  isCurrent: () => boolean,
): Promise<boolean> {
  if (!isCurrent()) return false;
  try {
    await qc.refetchQueries(
      { queryKey: ['auth', 'me'], exact: true, type: 'active' },
      { cancelRefetch: false, throwOnError: true },
    );
    if (!isCurrent() || qc.getQueryData<MeResponse | null>(['auth', 'me'])?.id !== userId)
      return false;
  } catch (error) {
    const status = (error as { response?: { status?: number } })?.response?.status;
    // Revocation/suspension is not a network outage. Reuse the existing auth
    // boundary's purge, including cancellation of in-flight private reads.
    if (isCurrent() && (status === 401 || status === 403)) {
      globalThis.window.dispatchEvent(new Event('auth:session-expired'));
    }
    return false;
  }
  return true;
}

interface RecoveryRequest {
  affected?: ReadonlySet<RealtimeDomain>;
  force?: boolean;
  resumedAt?: number;
  pending?: Map<Query, Promise<unknown>>;
}

function isPrivateQuery(query: Query): boolean {
  const [role, resource] = query.queryKey;
  return (
    ['seeker', 'provider', 'admin'].includes(String(role)) &&
    !(role === 'admin' && resource === 'audit-logs')
  );
}

function pendingPrivateReads(qc: QueryClient) {
  const reads = new Map<Query, Promise<unknown>>();
  for (const query of qc
    .getQueryCache()
    .findAll({ predicate: isPrivateQuery, fetchStatus: 'fetching' })) {
    if (query.promise) reads.set(query, query.promise);
  }
  return reads;
}

export async function resyncAuthoritativeState(
  qc: QueryClient,
  userId: string,
  isCurrent: () => boolean,
  request: RecoveryRequest = {},
): Promise<boolean> {
  if (!isCurrent() || !canReadNow()) return false;
  const { resumedAt, pending = pendingPrivateReads(qc), affected } = request;
  const needsRepair = (query: Query) => {
    if (!isPrivateQuery(query)) return false;
    // A pre-gap request may finish during the debounce with stale data.
    if (!pending.has(query) && resumedAt !== undefined && query.state.dataUpdatedAt >= resumedAt)
      return false;
    if (!affected || query.state.isInvalidated || query.state.status === 'error') return true;
    const domain = realtimeDomainForKey(query.queryKey);
    if (
      affected.has('chat') &&
      query.queryKey[0] === 'provider' &&
      query.queryKey[1] === 'bookings' &&
      (query.state.data as { messageUnavailableReason?: unknown } | null)
        ?.messageUnavailableReason === 'CUSTOMER_MESSAGE_REQUIRED'
    )
      return true;
    if (domain) return affected.has(domain);
    if (query.queryKey[0] === 'provider' && query.queryKey[1] === 'profile')
      return affected.has('capabilities');
    // Staff room broadcasts do not carry individual recipient cursors.
    return query.queryKey.includes('support') || isPaymentReviewKey(query.queryKey);
  };
  await qc.invalidateQueries({
    predicate: needsRepair,
    refetchType: 'none',
  });
  if (!(await verifySession(qc, userId, isCurrent)) || !canReadNow()) return false;
  try {
    // A slow pre-gap GET must not delay unrelated reads or overwrite recovery.
    // Only start follow-ups after the session has been verified.
    await Promise.all([
      qc.refetchQueries(
        {
          type: 'active',
          predicate: (query) =>
            isPrivateQuery(query) &&
            !isTerminalQueryError(query.state.error) &&
            query.state.isInvalidated &&
            !(query.promise && pending.get(query) === query.promise),
        },
        { cancelRefetch: false, throwOnError: true },
      ),
      ...Array.from(pending, ([query, read]) =>
        needsRepair(query) ? refreshAfterRead(qc, query, read, isCurrent, true) : undefined,
      ),
    ]);
    return isCurrent();
  } catch {
    if (!isCurrent()) return false;
    // A forbidden resource is not proof that the whole identity is revoked.
    // Remove denied stale resource data; the refreshed server capabilities
    // and existing route guards decide what the account can still access.
    for (const query of qc.getQueryCache().findAll({ predicate: isPrivateQuery })) {
      if (isTerminalQueryError(query.state.error)) {
        qc.removeQueries({ queryKey: query.queryKey, exact: true });
      }
    }
    return false;
  }
}

interface RecoveryEvent extends RealtimeEvent {
  eventId?: string;
  revision?: number;
}

export function validateRealtimeEvent(value: unknown, userId: string): RecoveryEvent | null {
  if (!value || typeof value !== 'object') return null;
  const event = value as Partial<RecoveryEvent>;
  if (
    event.v !== 1 ||
    typeof event.type !== 'string' ||
    event.type.length > 64 ||
    (event.userId !== null && event.userId !== userId) ||
    typeof event.occurredAt !== 'string' ||
    !Number.isFinite(Date.parse(event.occurredAt)) ||
    !event.payload ||
    typeof event.payload !== 'object' ||
    Array.isArray(event.payload)
  )
    return null;
  if (event.type === 'resource.changed') {
    const domain = (event.payload as { domain?: unknown }).domain;
    if (
      event.userId !== userId ||
      typeof domain !== 'string' ||
      !['jobs', 'notifications', 'chat', 'capabilities'].includes(domain)
    )
      return null;
  }
  if (
    event.eventId !== undefined &&
    (typeof event.eventId !== 'string' || event.eventId.length < 1 || event.eventId.length > 256)
  )
    return null;
  if (event.revision !== undefined && (!Number.isSafeInteger(event.revision) || event.revision < 0))
    return null;
  try {
    if (JSON.stringify(event).length > 64 * 1024) return null;
  } catch {
    return null;
  }
  return event as RecoveryEvent;
}

/** Bounded cursor window; its values never patch durable client state. */
export function createRealtimeEventWindow(capacity = 200) {
  const seen = new Set<string>();
  const revisions = new Map<string, number>();
  const limit = Math.max(1, Math.min(capacity, 200));
  // Keep the entire rolling duplicate window. After the first eviction,
  // reconcile once per window rather than once for every subsequent event.
  let evictionsUntilSync = 1;
  return {
    observe(event: RecoveryEvent): 'fresh' | 'duplicate' | 'stale' | 'resync' {
      const payload = event.payload as Record<string, unknown>;
      const immutableId =
        event.type.endsWith('.created') && typeof payload.id === 'string' ? payload.id : undefined;
      const eventId = event.eventId ?? (immutableId ? `${event.type}:${immutableId}` : undefined);
      if (eventId && seen.has(eventId)) return 'duplicate';
      let overflow = false;
      if (eventId) {
        seen.add(eventId);
        if (seen.size > limit) {
          seen.delete(seen.values().next().value!);
          overflow = true;
        }
      }
      // Each created record is distinct even at the same/older timestamp.
      // Only state transitions share a revision slot; REST owns ordering.
      const resourceId =
        payload.bookingId ?? payload.providerId ?? payload.resourceId ?? payload.id;
      if (
        event.type.endsWith('status_changed') &&
        typeof resourceId === 'string' &&
        typeof event.revision === 'number'
      ) {
        const key = `${event.type}:${resourceId}`;
        const previous = revisions.get(key);
        if (previous !== undefined && event.revision < previous) return 'stale';
        revisions.set(key, event.revision);
        if (revisions.size > limit) {
          revisions.delete(revisions.keys().next().value!);
          overflow = true;
        }
      }
      if (overflow && --evictionsUntilSync === 0) {
        evictionsUntilSync = limit;
        return 'resync';
      }
      return eventId ||
        event.type === 'resource.changed' ||
        (event.type === 'message.created' && typeof payload.conversationId === 'string')
        ? 'fresh'
        : 'resync';
    },
    size: () => ({ events: seen.size, revisions: revisions.size }),
  };
}
