import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import type {
  EarningsChartRange,
  EarningsTransaction,
  ListProviderEarningsTransactionsQuery,
  ListProviderEarningsTransactionsResponse,
} from '@homeservicemarketplace/contracts';

import { providerQueryKeys } from '../../../lib/provider/query-keys';
import {
  getProviderEarningsChart,
  getProviderEarningsSummary,
  listProviderEarningsTransactions,
} from '../../../lib/provider/provider-earnings-api';

// Sprint 5.6 (refined) — canonical provider earnings hooks.
//
// Targets /v1/provider/earnings/{summary,transactions,chart}. The
// summary, transactions, and chart endpoints all reconcile by
// construction (same repository aggregate; same fee math), so the
// three hooks share a single 60 s polling cadence — there is no
// realtime-y "active screen" element to special-case. Booking
// lifecycle mutations (start / complete / cancel from the bookings
// flow) invalidate the wallet root so the wallet refreshes the moment
// a job flips to COMPLETED.
const REFETCH_MS = 60_000;
const STALE_MS = 15_000;

export function useProviderEarningsSummary() {
  return useQuery({
    queryKey: providerQueryKeys.wallet.summary(),
    queryFn: getProviderEarningsSummary,
    refetchInterval: REFETCH_MS,
    refetchOnWindowFocus: true,
    staleTime: STALE_MS,
  });
}

export function useProviderEarningsTransactions(
  filters: ListProviderEarningsTransactionsQuery = {},
) {
  return useQuery({
    queryKey: providerQueryKeys.wallet.transactions({
      cursor: filters.cursor ?? null,
      limit: filters.limit ?? null,
    }),
    queryFn: () => listProviderEarningsTransactions(filters),
    refetchInterval: REFETCH_MS,
    refetchOnWindowFocus: true,
    staleTime: STALE_MS,
  });
}

/** The complete booking-value history, following the server's cursor. Wallet
 * invalidation re-walks loaded pages, so a newly completed booking cannot make
 * an older row disappear at a stale page boundary. The signal prevents a late
 * page from repopulating protected data after sign-out or a query change. */
export function useProviderEarningsTransactionPages(
  filters: Pick<ListProviderEarningsTransactionsQuery, 'limit'> = {},
) {
  const query = useInfiniteQuery({
    queryKey: providerQueryKeys.wallet.transactionPages({ limit: filters.limit ?? null }),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) =>
      listProviderEarningsTransactions({ limit: filters.limit, cursor: pageParam }, signal),
    getNextPageParam: (last, _pages, _lastParam, params) =>
      last.nextCursor && !params.includes(last.nextCursor) ? last.nextCursor : undefined,
    refetchInterval: REFETCH_MS,
    refetchOnWindowFocus: true,
    staleTime: STALE_MS,
  });
  // A server cycle is an incomplete history, not the terminal page. Stop
  // following it and offer a fresh traversal rather than an endless More loop.
  const paginationError = Boolean(
    query.data?.pages.some(
      (page, index) =>
        page.nextCursor !== null &&
        query.data!.pageParams.slice(0, index + 1).includes(page.nextCursor),
    ),
  );
  return { ...query, paginationError };
}

export function flattenEarningsPages(
  pages: readonly ListProviderEarningsTransactionsResponse[] | undefined,
): EarningsTransaction[] {
  const items: EarningsTransaction[] = [];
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
    console.error('provider earnings: the server returned overlapping pages', { duplicates });
  }
  return items;
}

export function useProviderEarningsChart(
  range: EarningsChartRange = '30d',
  currency?: string,
  enabled = true,
) {
  return useQuery({
    queryKey: providerQueryKeys.wallet.chart(range, currency),
    queryFn: ({ signal }) => getProviderEarningsChart(range, currency, signal),
    enabled,
    refetchInterval: REFETCH_MS,
    refetchOnWindowFocus: true,
    staleTime: STALE_MS,
  });
}
