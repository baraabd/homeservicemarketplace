import { focusManager, type InfiniteData, type QueryState } from '@tanstack/react-query';
import type {
  BookingDetail,
  MessageListResponse,
  RealtimeDomain,
  RealtimePolicy,
} from '@homeservicemarketplace/contracts';
import { useMemo, useSyncExternalStore } from 'react';
import { useRealtimePolicy } from './policy';
import { isRealtimeSocketReady, subscribeRealtimeSocket } from './socket-session';

export function isTerminalQueryError(error: unknown): boolean {
  const status = (error as { response?: { status?: number } } | null)?.response?.status;
  return status === 401 || status === 403 || status === 404;
}

function useSocketReady() {
  return useSyncExternalStore(subscribeRealtimeSocket, isRealtimeSocketReady, () => false);
}

interface IntervalOptions {
  readyMs?: number;
}

/**
 * The query observer owns the timer. A verified socket acknowledgement or a
 * disconnect changes its cadence immediately. The session bridge handles
 * foreground and network recovery once for all mounted private queries.
 */
export function useRealtimeInterval(
  fallbackMs: number | false,
  { readyMs = 120_000 }: IntervalOptions = {},
) {
  const ready = useSocketReady();
  return {
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    refetchIntervalInBackground: false,
    refetchInterval: ({ state }: { state: QueryState<unknown, Error> }): number | false => {
      if (fallbackMs === false || state.fetchStatus !== 'idle') return false;
      if (isTerminalQueryError(state.error)) return false;
      const interval = ready ? readyMs : fallbackMs;
      // A transient timeout must not leave the inbox stuck until a tab switch.
      if (!state.fetchFailureCount) return interval;
      return Math.min(
        interval * 2 ** Math.min(state.fetchFailureCount, 2),
        Math.max(interval, 60_000),
      );
    },
  };
}

const subscribeFocus = (notify: () => void) => focusManager.subscribe(notify);
const isFocused = () => focusManager.isFocused();

interface DomainOptions {
  live?: boolean;
  thread?: boolean;
  idle?: boolean;
}

/** All mounted observers share the transport. Their Query observers own
 * the timers and coalesce concurrent reads, including paged/filter keys. */
export function useDomainInterval(
  domain: RealtimeDomain,
  { live = true, thread = false, idle = false }: DomainOptions = {},
) {
  const policy = useRealtimePolicy();
  const ready = useSocketReady();
  const foreground = useSyncExternalStore(subscribeFocus, isFocused, () => false);
  const essential = domain === 'capabilities' && policy.background.mode === 'essential';
  const paused = !live || (!foreground && !essential);
  // A hidden tab has not been attempting recovery. Begin its fallback at
  // the first step when it resumes instead of treating it as a long outage.
  const outageAge = useMemo(() => {
    if (ready || paused) return undefined;
    let start: number | undefined;
    return () => {
      const now = Date.now();
      start ??= now;
      return now - start;
    };
  }, [ready, paused]);
  return {
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    refetchIntervalInBackground: essential,
    refetchInterval: ({ state }: { state: QueryState<unknown, Error> }): number | false => {
      if (paused || state.fetchStatus !== 'idle' || isTerminalQueryError(state.error)) return false;
      const configured = policy[domain].intervalSeconds * 1_000;
      // Standing can lapse with no write and no event. The API still
      // authorizes every action independently of this bounded UI recheck.
      if (domain === 'capabilities') return configured;
      const { mode } = policy[domain];
      if (mode === 'polling' || (ready && mode === 'hybrid')) return configured;
      if (ready && !state.fetchFailureCount) {
        if (!thread) return false;
        // A paid messaging term can expire without a write or socket event.
        // Only page zero can authorize the composer and call action. Older
        // pages and read-only history must not keep this check running.
        const messages = state.data as InfiniteData<MessageListResponse> | undefined;
        return messages?.pages[0]?.inquiry?.canReply === true ? configured : false;
      }
      const elapsed = outageAge?.() ?? 0;
      return fallbackInterval(policy.offline, elapsed, state.fetchFailureCount, thread, idle);
    },
  };
}

/** Back off during an outage even when HTTP still works. A visible thread
 * keeps a short first check and bounded delay for reply permissions. */
function fallbackInterval(
  offline: RealtimePolicy['offline'],
  elapsed: number,
  failures: number,
  thread: boolean,
  idle: boolean,
) {
  const limit = (thread ? Math.min(20, offline.maxSeconds) : offline.maxSeconds) * 1_000;
  const first = (thread ? 4 : offline.initialSeconds) * 1_000;
  if (idle) return limit;
  const step = Math.floor(Math.log2(1 + Math.max(0, elapsed) / first));
  return Math.min(limit, first * 2 ** Math.max(step, Math.min(4, failures)));
}

export function useMessageInterval(live: boolean) {
  return useDomainInterval('chat', { thread: true, live });
}

type BookingState = QueryState<Pick<BookingDetail, 'execution' | 'status'>, Error>;

/** An archived booking can still receive an explicit invalidation. It never
 * needs periodic requests, even in HTTP-only mode. */
export function useBookingDetailInterval() {
  const refresh = useDomainInterval('jobs');
  return {
    ...refresh,
    refetchInterval: (query: { state: BookingState }) => {
      const booking = query.state.data;
      const execution = booking?.execution?.state;
      if (
        booking?.status === 'COMPLETED' ||
        booking?.status === 'CANCELLED' ||
        execution === 'completed' ||
        execution === 'auto_closed' ||
        execution === 'cancelled'
      )
        return false;
      return refresh.refetchInterval(query);
    },
  };
}
