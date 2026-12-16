import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import type {
  ProviderAvailableRequestsQuery,
  ProviderAvailableRequestListResponse,
  ProviderAvailableRequestSummary,
} from '@homeservicemarketplace/contracts';

import { providerQueryKeys } from '../../../lib/provider/query-keys';
import {
  getAvailableRequestDetail,
  listAvailableRequests,
} from '../../../lib/provider/available-requests-api';

// Sprint 5.2 (canonical) — provider available-requests feed hook.
//
// Polling cadence is 20 s — between the legacy useAvailableJobs hook
// (15 s for a more "live" feed feel) and the slower bids / bookings
// feeds (30 s). React Query pauses the interval when the tab is
// backgrounded; refetchOnWindowFocus = true ensures the screen
// catches up the moment the operator comes back.

const REFETCH_INTERVAL_MS = 20_000;

export function useAvailableRequests(filters: ProviderAvailableRequestsQuery = {}) {
  return useQuery({
    queryKey: providerQueryKeys.availableRequests.list({
      category: filters.category,
      near: filters.near,
    }),
    queryFn: () => listAvailableRequests(filters),
    refetchInterval: REFETCH_INTERVAL_MS,
    refetchOnWindowFocus: true,
    staleTime: 5_000,
  });
}

/** Follow every server scan page, including empty pages with a continuation.
 * Polling and bid invalidation re-walk loaded pages from fresh cursors, while
 * cancellation prevents a late page entering another filter/session. */
export function useAvailableRequestPages(
  filters: Omit<ProviderAvailableRequestsQuery, 'cursor'> = {},
  options: { workAreaKey?: string; enabled?: boolean } = {},
) {
  const pagesKey = providerQueryKeys.availableRequests.pages(filters);
  const query = useInfiniteQuery({
    // An approved area change starts with a fresh server scan. Pages/cursors
    // from the previous area must not be presented under the new city label.
    queryKey: options.workAreaKey ? [...pagesKey, options.workAreaKey] : pagesKey,
    enabled: options.enabled ?? true,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) =>
      listAvailableRequests({ ...filters, cursor: pageParam }, signal),
    getNextPageParam: (last, _pages, _lastParam, params) =>
      last.nextCursor && !params.includes(last.nextCursor) ? last.nextCursor : undefined,
    refetchInterval: REFETCH_INTERVAL_MS,
    refetchOnWindowFocus: true,
    // Returning from My Plan must recheck the effective limits even after a short visit.
    staleTime: 0,
  });
  const paginationError = Boolean(
    query.data?.pages.some(
      (page, index) =>
        page.nextCursor !== null &&
        query.data!.pageParams.slice(0, index + 1).includes(page.nextCursor),
    ),
  );
  return { ...query, paginationError };
}

export function flattenAvailableRequestPages(
  pages: readonly ProviderAvailableRequestListResponse[] | undefined,
): ProviderAvailableRequestSummary[] {
  const items: ProviderAvailableRequestSummary[] = [];
  const seen = new Set<string>();
  let duplicates = 0;
  for (const page of pages ?? []) {
    for (const item of page.items) {
      if (seen.has(item.id)) {
        duplicates += 1;
        continue;
      }
      seen.add(item.id);
      items.push(item);
    }
  }
  if (duplicates > 0) {
    console.error('provider available requests: the server returned overlapping pages', {
      duplicates,
    });
  }
  return items;
}

export function useAvailableRequestDetail(requestId: string | null | undefined) {
  return useQuery({
    queryKey: providerQueryKeys.availableRequests.detail(requestId ?? ''),
    queryFn: () => getAvailableRequestDetail(requestId!),
    enabled: Boolean(requestId),
  });
}
