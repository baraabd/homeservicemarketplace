import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import type { ProviderAvailableRequestSummary } from '@homeservicemarketplace/contracts';

import { api } from '../../../lib/api';
import { providerQueryKeys } from '../../../lib/provider/query-keys';
import {
  flattenAvailableRequestPages,
  useAvailableRequestPages,
  useAvailableRequests,
} from './useAvailableRequests';

const endpoint = '/v1/provider/available-requests';
const item = (id: string): ProviderAvailableRequestSummary => ({
  id,
  category: { id: 'plumbing', slug: 'plumbing', labelEn: 'Plumbing', labelAr: 'سباكة' },
  customServiceText: null,
  description: id,
  media: [],
  scheduleType: 'ASAP',
  scheduledAt: null,
  location: { city: 'Riyadh', country: 'SA', lat: null, lng: null },
  distanceKm: null,
  seeker: { publicLabel: 'Customer', rating: null },
  bidsCount: 0,
  createdAt: '2026-11-29T12:00:00.000Z',
});
const ids = (data: ReturnType<typeof useAvailableRequestPages>['data']) =>
  flattenAvailableRequestPages(data?.pages).map((row) => row.id);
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

describe('provider available request pages', () => {
  it('shares identical requests and keeps each limit and cursor in its own cache entry', async () => {
    mock
      .onGet(endpoint)
      .reply(({ params }) => [
        200,
        { items: [item([params.limit, params.cursor ?? 'first'].join('-'))], nextCursor: null },
      ]);
    const { result } = renderHook(
      () => [
        useAvailableRequests({ limit: 10, category: 'plumbing' }),
        useAvailableRequests({ category: 'plumbing', limit: 10 }),
        useAvailableRequests({ category: 'plumbing', limit: 20 }),
        useAvailableRequests({ category: 'plumbing', limit: 20, cursor: 'next' }),
      ],
      { wrapper },
    );
    await waitFor(() =>
      expect(result.current.map((q) => q.data?.items[0]?.id)).toEqual([
        '10-first',
        '10-first',
        '20-first',
        '20-next',
      ]),
    );
    expect(mock.history.get).toHaveLength(3);
  });

  it('continues through short and empty scan pages using the opaque server cursor', async () => {
    mock.onGet(endpoint).reply(({ params }) => {
      if (!params.cursor) return [200, { items: [item('newest')], nextCursor: 'scan-a' }];
      if (params.cursor === 'scan-a') return [200, { items: [], nextCursor: 'scan-b' }];
      return [200, { items: [item('older')], nextCursor: null }];
    });
    const { result } = renderHook(() => useAvailableRequestPages(), { wrapper });
    await waitFor(() => expect(ids(result.current.data)).toEqual(['newest']));
    await act(async () => {
      await result.current.fetchNextPage();
    });
    await waitFor(() => expect(result.current.data?.pages).toHaveLength(2));
    expect(result.current.hasNextPage).toBe(true);
    await act(async () => {
      await result.current.fetchNextPage();
    });
    await waitFor(() => expect(ids(result.current.data)).toEqual(['newest', 'older']));
    expect(result.current.hasNextPage).toBe(false);
    expect(mock.history.get.map((r) => r.params.cursor)).toEqual([undefined, 'scan-a', 'scan-b']);
  });

  it('re-walks loaded pages after a bid removes the first request without hiding an older eligible request', async () => {
    let bidPlaced = false;
    mock.onGet(endpoint).reply(({ params }) => {
      if (!bidPlaced)
        return params.cursor
          ? [200, { items: [item('c'), item('d')], nextCursor: 'scan-c' }]
          : [200, { items: [item('a'), item('b')], nextCursor: 'scan-b' }];
      return params.cursor === 'scan-c'
        ? [200, { items: [item('d'), item('e')], nextCursor: null }]
        : [200, { items: [item('b'), item('c')], nextCursor: 'scan-c' }];
    });
    const { result } = renderHook(() => useAvailableRequestPages(), { wrapper });
    await waitFor(() => expect(ids(result.current.data)).toEqual(['a', 'b']));
    await act(async () => {
      await result.current.fetchNextPage();
    });
    await waitFor(() => expect(ids(result.current.data)).toEqual(['a', 'b', 'c', 'd']));
    bidPlaced = true;
    await act(async () => {
      await client.invalidateQueries({ queryKey: providerQueryKeys.availableRequests.root });
    });
    await waitFor(() => expect(ids(result.current.data)).toEqual(['b', 'c', 'd', 'e']));
    expect(mock.history.get.slice(-2).map((r) => r.params.cursor)).toEqual([undefined, 'scan-c']);
    expect(result.current.hasNextPage).toBe(false);
  });

  it('aborts a late page when category or service area changes and keeps the new feed isolated', async () => {
    let resolveLate!: (response: [number, unknown]) => void;
    const late = new Promise<[number, unknown]>((resolve) => {
      resolveLate = resolve;
    });
    mock.onGet(endpoint).reply(({ params }) => {
      if (params.category === 'plumbing' && !params.cursor)
        return [200, { items: [item('a')], nextCursor: 'scan-a' }];
      if (params.category === 'plumbing') return late;
      return [200, { items: [item('new-area')], nextCursor: null }];
    });
    const { result, rerender } = renderHook(
      ({ category, near }) => useAvailableRequestPages({ category, near }),
      { wrapper, initialProps: { category: 'plumbing', near: 'Riyadh' } },
    );
    await waitFor(() => expect(ids(result.current.data)).toEqual(['a']));
    act(() => {
      void result.current.fetchNextPage();
    });
    await waitFor(() => expect(mock.history.get).toHaveLength(2));
    const pending = mock.history.get[1];
    rerender({ category: 'painting', near: 'Jeddah' });
    await waitFor(() => expect(ids(result.current.data)).toEqual(['new-area']));
    expect(pending.signal?.aborted).toBe(true);
    await act(async () => {
      resolveLate([200, { items: [item('late')], nextCursor: null }]);
    });
    expect(ids(result.current.data)).toEqual(['new-area']);
  });

  it('rejects a missing continuation instead of treating a malformed page as the end', async () => {
    mock.onGet(endpoint).reply(200, { items: [item('a')] });
    const { result } = renderHook(() => useAvailableRequestPages(), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.data).toBeUndefined();
  });

  it('preserves existing results and exposes a retryable error on a non-advancing cursor', async () => {
    mock
      .onGet(endpoint)
      .reply(({ params }) =>
        params.cursor
          ? [200, { items: [], nextCursor: 'scan-a' }]
          : [200, { items: [item('a')], nextCursor: 'scan-a' }],
      );
    const { result } = renderHook(() => useAvailableRequestPages(), { wrapper });
    await waitFor(() => expect(ids(result.current.data)).toEqual(['a']));
    await act(async () => {
      await result.current.fetchNextPage();
    });
    await waitFor(() => expect(result.current.isFetchNextPageError).toBe(true));
    expect(ids(result.current.data)).toEqual(['a']);
    expect(result.current.hasNextPage).toBe(true);
  });

  it('deduplicates an overlap and stops a multi-page cycle without claiming completion', async () => {
    const report = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mock.onGet(endpoint).reply(({ params }) => {
      if (!params.cursor) return [200, { items: [item('a')], nextCursor: 'scan-a' }];
      if (params.cursor === 'scan-a') return [200, { items: [item('b')], nextCursor: 'scan-b' }];
      return [200, { items: [item('a')], nextCursor: 'scan-a' }];
    });
    const { result } = renderHook(() => useAvailableRequestPages(), { wrapper });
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
    expect(report).toHaveBeenCalledWith(
      'provider available requests: the server returned overlapping pages',
      { duplicates: 1 },
    );
    expect(result.current.hasNextPage).toBe(false);
    await act(async () => {
      await result.current.fetchNextPage();
    });
    expect(mock.history.get).toHaveLength(3);
  });
});
