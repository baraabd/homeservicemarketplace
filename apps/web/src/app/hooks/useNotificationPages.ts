import { useInfiniteQuery, type QueryKey } from '@tanstack/react-query';
import { useRealtimeInterval } from '../../lib/realtime/use-realtime-interval';
import type { NotificationListResponse } from '@homeservicemarketplace/contracts';
import { validateNotificationPage } from '../../lib/notification-pages';

export function useNotificationPages(
  key: QueryKey,
  fetchPage: (cursor: string | undefined, signal: AbortSignal) => Promise<NotificationListResponse>,
  fallbackMs: number,
) {
  const query = useInfiniteQuery({
    // Separate paged data from old flat cache entries; keep the notification
    // list prefix for realtime invalidation and the arrival watcher.
    queryKey: [...key, 'pages'],
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam, signal }) =>
      validateNotificationPage(await fetchPage(pageParam, signal)),
    getNextPageParam: (last, _pages, _lastParam, params) =>
      last.nextCursor && !params.includes(last.nextCursor) ? last.nextCursor : undefined,
    ...useRealtimeInterval(fallbackMs),
    staleTime: 5_000,
  });
  const paginationError = Boolean(
    query.data?.pages.some(
      (page, index) =>
        page.nextCursor && query.data!.pageParams.slice(0, index + 1).includes(page.nextCursor),
    ),
  );
  return { ...query, paginationError };
}
