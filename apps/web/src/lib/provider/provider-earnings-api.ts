import type {
  EarningsChart,
  EarningsChartRange,
  EarningsSummary,
  ListProviderEarningsTransactionsQuery,
  ListProviderEarningsTransactionsResponse,
} from '@homeservicemarketplace/contracts';

import { api } from '../api';

// Canonical provider earnings API client (Sprint 5.6 refined). Targets
// /v1/provider/earnings/{summary,transactions,chart} — the shape the
// new wallet UI consumes. The legacy /v1/me/provider/earnings endpoints
// remain callable but return the older shape and aren't used by the UI.

export async function getProviderEarningsSummary(): Promise<EarningsSummary> {
  const { data } = await api.get<EarningsSummary>('/v1/provider/earnings/summary');
  return data;
}

export async function listProviderEarningsTransactions(
  query: ListProviderEarningsTransactionsQuery = {},
  signal?: AbortSignal,
): Promise<ListProviderEarningsTransactionsResponse> {
  const params: Record<string, string | number> = {};
  if (query.limit !== undefined) params.limit = query.limit;
  if (query.cursor) params.cursor = query.cursor;
  const { data } = await api.get<ListProviderEarningsTransactionsResponse>(
    '/v1/provider/earnings/transactions',
    { params, signal },
  );
  // A missing/cyclic cursor must not be presented as a complete history. The
  // endpoint's continuation is the final returned booking id, or explicit null.
  if (
    !data ||
    !Array.isArray(data.items) ||
    data.items.some((item) => !item || typeof item.id !== 'string' || !item.id.trim()) ||
    (data.nextCursor !== null &&
      (typeof data.nextCursor !== 'string' ||
        !data.nextCursor.trim() ||
        data.nextCursor === query.cursor ||
        data.nextCursor !== data.items.at(-1)?.id))
  ) {
    throw new Error('Invalid provider earnings history response');
  }
  return data;
}

export async function getProviderEarningsChart(
  range: EarningsChartRange = '30d',
  currency?: string,
  signal?: AbortSignal,
): Promise<EarningsChart> {
  const { data } = await api.get<EarningsChart>('/v1/provider/earnings/chart', {
    params: { range, ...(currency ? { currency } : {}) },
    signal,
  });
  return data;
}
