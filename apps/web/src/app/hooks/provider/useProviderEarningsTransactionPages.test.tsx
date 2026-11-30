import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import type { EarningsTransaction } from '@homeservicemarketplace/contracts';

import { api } from '../../../lib/api';
import { providerQueryKeys } from '../../../lib/provider/query-keys';
import { flattenEarningsPages, useProviderEarningsTransactionPages } from './useProviderEarnings';

const endpoint = '/v1/provider/earnings/transactions';
const item = (id: string): EarningsTransaction => ({
  id,
  bookingId: id,
  kind: 'BOOKING_COMPLETED',
  amount: 12000,
  pricingType: 'FIXED',
  currency: 'SAR',
  amountScale: 2,
  occurredAt: '2026-11-29T12:00:00.000Z',
  service: {
    categorySlug: null,
    categoryLabelEn: null,
    categoryLabelAr: null,
    customServiceText: id,
  },
  city: 'Riyadh',
});
const ids = (data: ReturnType<typeof useProviderEarningsTransactionPages>['data']) =>
  flattenEarningsPages(data?.pages).map((row) => row.id);
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => (resolve = complete));
  return { promise, resolve };
}

let mock: MockAdapter;
let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);
beforeEach(() => {
  mock = new MockAdapter(api);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(() => {
  client.clear();
  mock.restore();
  vi.restoreAllMocks();
});

describe('provider earnings transaction pages', () => {
  it('re-walks loaded history with fresh cursors when a completed job enters the first page', async () => {
    let completed = false;
    mock.onGet(endpoint).reply(({ params }) => {
      if (!completed) {
        return params.cursor
          ? [200, { items: [item('older')], nextCursor: null }]
          : [200, { items: [item('first'), item('boundary')], nextCursor: 'boundary' }];
      }
      return params.cursor === 'first'
        ? [200, { items: [item('boundary'), item('older')], nextCursor: null }]
        : [200, { items: [item('new-completion'), item('first')], nextCursor: 'first' }];
    });
    const { result } = renderHook(() => useProviderEarningsTransactionPages(), { wrapper });
    await waitFor(() => expect(ids(result.current.data)).toEqual(['first', 'boundary']));
    await act(async () => {
      await result.current.fetchNextPage();
    });
    await waitFor(() => expect(ids(result.current.data)).toEqual(['first', 'boundary', 'older']));
    expect(result.current.hasNextPage).toBe(false);

    completed = true;
    await act(async () => {
      await client.invalidateQueries({ queryKey: providerQueryKeys.wallet.root });
    });
    await waitFor(() =>
      expect(ids(result.current.data)).toEqual(['new-completion', 'first', 'boundary', 'older']),
    );
    expect(mock.history.get.slice(-2).map((request) => request.params.cursor)).toEqual([
      undefined,
      'first',
    ]);
    expect(result.current.hasNextPage).toBe(false);
  });

  it('cancels a late page when the query changes instead of appending it to the new history', async () => {
    const late = deferred<[number, unknown]>();
    mock.onGet(endpoint).reply(({ params }) => {
      if (params.limit === 2 && !params.cursor)
        return [200, { items: [item('two-a'), item('two-b')], nextCursor: 'two-b' }];
      if (params.limit === 2) return late.promise;
      return [200, { items: [item('one-a')], nextCursor: null }];
    });
    const { result, rerender } = renderHook(
      ({ limit }) => useProviderEarningsTransactionPages({ limit }),
      { wrapper, initialProps: { limit: 2 } },
    );
    await waitFor(() => expect(ids(result.current.data)).toEqual(['two-a', 'two-b']));
    act(() => {
      void result.current.fetchNextPage();
    });
    await waitFor(() =>
      expect(mock.history.get.some((r) => r.params.cursor === 'two-b')).toBe(true),
    );
    const inFlight = mock.history.get.find((r) => r.params.cursor === 'two-b')!;
    rerender({ limit: 1 });
    await waitFor(() => expect(ids(result.current.data)).toEqual(['one-a']));
    expect(inFlight.signal?.aborted).toBe(true);
    await act(async () => late.resolve([200, { items: [item('late')], nextCursor: null }]));
    expect(ids(result.current.data)).toEqual(['one-a']);
    expect(
      ids(
        client.getQueryData<ReturnType<typeof useProviderEarningsTransactionPages>['data']>(
          providerQueryKeys.wallet.transactionPages({ limit: 2 }),
        ),
      ),
    ).toEqual(['two-a', 'two-b']);
  });

  it('shows an overlapping server row once and reports the invalid page contract', async () => {
    const report = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mock
      .onGet(endpoint)
      .reply(({ params }) =>
        params.cursor
          ? [200, { items: [item('boundary'), item('older')], nextCursor: null }]
          : [200, { items: [item('first'), item('boundary')], nextCursor: 'boundary' }],
      );
    const { result } = renderHook(() => useProviderEarningsTransactionPages(), { wrapper });
    await waitFor(() => expect(result.current.data?.pages).toHaveLength(1));
    await act(async () => {
      await result.current.fetchNextPage();
    });
    await waitFor(() => expect(ids(result.current.data)).toEqual(['first', 'boundary', 'older']));
    expect(report).toHaveBeenCalledWith(
      'provider earnings: the server returned overlapping pages',
      { duplicates: 1 },
    );
    expect(result.current.hasNextPage).toBe(false);
  });

  it.each([
    ['missing continuation', { items: [item('first')] }],
    ['invalid continuation', { items: [item('first')], nextCursor: 1 }],
    ['empty continuation', { items: [item('first')], nextCursor: '' }],
    ['cursor without rows', { items: [], nextCursor: 'first' }],
    ['cursor not at page boundary', { items: [item('first')], nextCursor: 'other' }],
    ['missing row identity', { items: [{}], nextCursor: null }],
  ])('rejects %s instead of silently declaring history complete', async (_name, body) => {
    mock.onGet(endpoint).reply(200, body);
    const { result } = renderHook(() => useProviderEarningsTransactionPages(), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.data).toBeUndefined();
    expect(result.current.error?.message).toBe('Invalid provider earnings history response');
  });

  it('preserves prior rows on a non-advancing response and retries the same cursor', async () => {
    let repaired = false;
    mock.onGet(endpoint).reply(({ params }) => {
      if (!params.cursor) return [200, { items: [item('first')], nextCursor: 'first' }];
      return repaired
        ? [200, { items: [item('older')], nextCursor: null }]
        : [200, { items: [item('first')], nextCursor: 'first' }];
    });
    const { result } = renderHook(() => useProviderEarningsTransactionPages(), { wrapper });
    await waitFor(() => expect(ids(result.current.data)).toEqual(['first']));
    await act(async () => {
      await result.current.fetchNextPage();
    });
    await waitFor(() => expect(result.current.isFetchNextPageError).toBe(true));
    expect(ids(result.current.data)).toEqual(['first']);
    repaired = true;
    await act(async () => {
      await result.current.fetchNextPage();
    });
    await waitFor(() => expect(ids(result.current.data)).toEqual(['first', 'older']));
    expect(result.current.hasNextPage).toBe(false);
    expect(mock.history.get.map((r) => r.params.cursor)).toEqual([undefined, 'first', 'first']);
  });

  it('stops a multi-page cursor cycle and reports incomplete history until refreshed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let repaired = false;
    mock.onGet(endpoint).reply(({ params }) => {
      if (!params.cursor) return [200, { items: [item('a')], nextCursor: 'a' }];
      if (params.cursor === 'a') return [200, { items: [item('b')], nextCursor: 'b' }];
      return repaired
        ? [200, { items: [item('c')], nextCursor: null }]
        : [200, { items: [item('a')], nextCursor: 'a' }];
    });
    const { result } = renderHook(() => useProviderEarningsTransactionPages(), { wrapper });
    await waitFor(() => expect(result.current.data?.pages).toHaveLength(1));
    await act(async () => {
      await result.current.fetchNextPage();
    });
    await waitFor(() => expect(result.current.data?.pages).toHaveLength(2));
    await act(async () => {
      await result.current.fetchNextPage();
    });
    await waitFor(() => expect(result.current.paginationError).toBe(true));
    expect(ids(result.current.data)).toEqual(['a', 'b']);
    expect(result.current.hasNextPage).toBe(false);
    await act(async () => {
      await result.current.fetchNextPage();
    });
    expect(mock.history.get).toHaveLength(3);
    repaired = true;
    await act(async () => {
      await result.current.refetch();
    });
    await waitFor(() => expect(ids(result.current.data)).toEqual(['a', 'b', 'c']));
    expect(result.current.paginationError).toBe(false);
    expect(result.current.hasNextPage).toBe(false);
  });
});
