import { useMemo } from 'react';
import { useInfiniteQuery, type QueryKey } from '@tanstack/react-query';
import { useRealtimeInterval } from '../../../lib/realtime/use-realtime-interval';

interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

/** Bounded, abortable pages for the customer's own requests and bookings.
 * A mutation invalidates the containing root and re-walks loaded pages.
 * Deduplication keeps a moved page boundary from showing the same job twice. */
export function useOwnedListPages<T extends { id: string }>(
  key: QueryKey,
  load: (cursor: string | undefined, signal: AbortSignal) => Promise<Page<T>>,
  initialCursor?: string,
) {
  const query = useInfiniteQuery({
    ...useRealtimeInterval(20_000),
    queryKey: key,
    initialPageParam: initialCursor,
    queryFn: async ({ pageParam, signal }) => {
      const page = await load(pageParam, signal);
      if (
        !page ||
        !Array.isArray(page.items) ||
        page.items.some((item) => !item || typeof item.id !== 'string' || !item.id) ||
        (page.nextCursor !== null &&
          (typeof page.nextCursor !== 'string' ||
            !page.nextCursor ||
            page.nextCursor === pageParam ||
            page.nextCursor !== page.items.at(-1)?.id))
      ) {
        throw new Error('The job list returned an invalid page.');
      }
      return page;
    },
    getNextPageParam: (last, _pages, _param, params) =>
      last.nextCursor && !params.includes(last.nextCursor) ? last.nextCursor : undefined,
    staleTime: 30_000,
  });
  const data = useMemo(() => {
    if (!query.data) return undefined;
    const seen = new Set<string>();
    return {
      items: query.data.pages
        .flatMap((page) => page.items)
        .filter((item) => {
          if (seen.has(item.id)) return false;
          seen.add(item.id);
          return true;
        }),
      nextCursor: query.data.pages.at(-1)?.nextCursor ?? null,
    };
  }, [query.data]);
  const paginationError = Boolean(
    query.data?.pages.some(
      (page, index) =>
        page.nextCursor !== null &&
        query.data!.pageParams.slice(0, index + 1).includes(page.nextCursor),
    ),
  );
  return { ...query, data, paginationError };
}
