import type { QueryState } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';
import { isRealtimeSocketReady, subscribeRealtimeSocket } from './socket-client';

export function isTerminalQueryError(error: unknown): boolean {
  const status = (error as { response?: { status?: number } } | null)?.response?.status;
  return status === 401 || status === 403 || status === 404;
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
  const ready = useSyncExternalStore(subscribeRealtimeSocket, isRealtimeSocketReady, () => false);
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

/** An open chat rechecks reply permission even while socket delivery is healthy. */
export function useMessageInterval(live: boolean) {
  return useRealtimeInterval(live ? 4_000 : false, { readyMs: 15_000 });
}
