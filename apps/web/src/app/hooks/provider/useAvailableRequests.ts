import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import {
  useDomainInterval,
  isTerminalQueryError,
} from '../../../lib/realtime/use-realtime-interval';
import type {
  ProviderAvailableRequestsQuery,
  ProviderAvailableRequestListResponse,
  ProviderAvailableRequestSummary,
} from '@homeservicemarketplace/contracts';

import {
  applyAvailableRequestChanges,
  availableRequestHints,
  type RequestPages,
} from '../../../lib/provider/available-request-changes';
import { providerQueryKeys } from '../../../lib/provider/query-keys';
import {
  getAvailableRequestDetail,
  listAvailableRequests,
} from '../../../lib/provider/available-requests-api';

export function useAvailableRequests(filters: ProviderAvailableRequestsQuery = {}) {
  return useQuery({
    queryKey: providerQueryKeys.availableRequests.list(filters),
    queryFn: ({ signal }) => listAvailableRequests(filters, signal),
    ...useDomainInterval('jobs'),
    staleTime: 5_000,
  });
}

// TanStack passes the same signal to each page in a single infinite-query
// refresh. Reuse unchanged pages only within that cancellable read.
const refreshedPages = new WeakMap<
  AbortSignal,
  Map<string | undefined, ProviderAvailableRequestListResponse>
>();

/** Follow every server scan page, including empty pages with a continuation.
 * Polling and bid invalidation re-walk loaded pages from fresh cursors, while
 * cancellation prevents a late page entering another filter/session. */
export function useAvailableRequestPages(
  filters: Omit<ProviderAvailableRequestsQuery, 'cursor' | 'ids'> = {},
  options: { workAreaKey?: string; enabled?: boolean } = {},
) {
  const pagesKey = providerQueryKeys.availableRequests.pages(filters);
  const query = useInfiniteQuery({
    // An approved area change starts with a fresh server scan. Pages/cursors
    // from the previous area must not be presented under the new city label.
    queryKey: options.workAreaKey ? [...pagesKey, options.workAreaKey] : pagesKey,
    enabled: options.enabled ?? true,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ client, queryKey, pageParam, signal }) => {
      if (!pageParam) {
        const previous = client.getQueryData<RequestPages>(queryKey);
        const ids = previous && availableRequestHints(previous);
        if (previous && ids && previous.pages.length > 1) {
          try {
            const delta = await listAvailableRequests(
              { ...filters, ids: ids.join(','), limit: ids.length },
              signal,
            );
            const pages = applyAvailableRequestChanges(previous, ids, delta);
            if (pages) refreshedPages.set(signal, pages);
          } catch (error) {
            // An older API rejects unknown query parameters during rollout.
            // Never mask a denial, throttling response or cancellation.
            if (!isAxiosError(error) || error.response?.status !== 400) throw error;
          }
        }
      }
      const cached = refreshedPages.get(signal)?.get(pageParam);
      if (cached) return cached;
      // Keep the quick initial 20. Once more are requested, use the API's
      // full supported batch size unless this caller specified a limit.
      const limit = filters.limit ?? (pageParam ? 100 : undefined);
      return listAvailableRequests({ ...filters, limit, cursor: pageParam }, signal);
    },
    getNextPageParam: (last, _pages, _lastParam, params) =>
      last.nextCursor && !params.includes(last.nextCursor) ? last.nextCursor : undefined,
    ...useDomainInterval('jobs'),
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
  const accessLost = isTerminalQueryError(query.error);
  return { ...query, paginationError, accessLost, data: accessLost ? undefined : query.data };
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
