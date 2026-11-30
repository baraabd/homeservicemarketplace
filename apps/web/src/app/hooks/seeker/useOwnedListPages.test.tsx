import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import MockAdapter from 'axios-mock-adapter';
import { api } from '../../../lib/api';
import { seekerQueryKeys } from '../../../lib/seeker/query-keys';
import { useRequests } from './useRequests';
import { useBookings } from './useBookings';

let client: QueryClient;
let mock: MockAdapter;
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);
beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  mock = new MockAdapter(api);
});
afterEach(() => {
  client.clear();
  mock.restore();
});

const scenarios = [
  {
    label: 'requests',
    endpoint: '/v1/me/requests',
    useList: useRequests,
    root: seekerQueryKeys.requests.root,
  },
  {
    label: 'bookings',
    endpoint: '/v1/me/bookings',
    useList: useBookings,
    root: seekerQueryKeys.bookings.root,
  },
];
const ids = (items: { id: string }[] | undefined) => items?.map((row) => row.id);

describe.each(scenarios)('customer $label history', ({ endpoint, useList, root }) => {
  it('reaches records beyond fifty, deduplicates moved boundaries and stops only at null', async () => {
    const first = Array.from({ length: 50 }, (_, i) => ({ id: `row-${i}` }));
    mock
      .onGet(endpoint)
      .reply(({ params }) =>
        params.cursor
          ? [200, { items: [{ id: 'row-49' }, { id: 'row-50' }], nextCursor: null }]
          : [200, { items: first, nextCursor: 'row-49' }],
      );
    const { result } = renderHook(() => useList(), { wrapper });
    await waitFor(() => expect(result.current.data?.items).toHaveLength(50));
    await act(async () => {
      await result.current.fetchNextPage();
    });
    await waitFor(() => expect(result.current.data?.items).toHaveLength(51));
    expect(ids(result.current.data?.items)?.at(-1)).toBe('row-50');
    expect(result.current.hasNextPage).toBe(false);
    expect(mock.history.get.map((r) => r.params.cursor)).toEqual([undefined, 'row-49']);
  });

  it('preserves the first page on a failed next page and retries the same cursor', async () => {
    let failed = true;
    mock
      .onGet(endpoint)
      .reply(({ params }) =>
        !params.cursor
          ? [200, { items: [{ id: 'first' }], nextCursor: 'first' }]
          : failed
            ? [503, {}]
            : [200, { items: [{ id: 'last' }], nextCursor: null }],
      );
    const { result } = renderHook(() => useList(), { wrapper });
    await waitFor(() => expect(result.current.data?.items).toHaveLength(1));
    await act(async () => {
      await result.current.fetchNextPage();
    });
    await waitFor(() => expect(result.current.isFetchNextPageError).toBe(true));
    expect(ids(result.current.data?.items)).toEqual(['first']);
    failed = false;
    await act(async () => {
      await result.current.fetchNextPage();
    });
    await waitFor(() => expect(ids(result.current.data?.items)).toEqual(['first', 'last']));
    expect(result.current.isFetchNextPageError).toBe(false);
    expect(mock.history.get.map((r) => r.params.cursor)).toEqual([undefined, 'first', 'first']);
  });

  it('re-walks fresh boundaries after a lifecycle mutation invalidates the root', async () => {
    let changed = false;
    mock.onGet(endpoint).reply(({ params }) =>
      !params.cursor
        ? [
            200,
            {
              items: [{ id: changed ? 'new-first' : 'first' }],
              nextCursor: changed ? 'new-first' : 'first',
            },
          ]
        : [200, { items: [{ id: changed ? 'new-last' : 'last' }], nextCursor: null }],
    );
    const { result } = renderHook(() => useList(), { wrapper });
    await waitFor(() => expect(result.current.data?.items).toHaveLength(1));
    await act(async () => {
      await result.current.fetchNextPage();
    });
    changed = true;
    await act(async () => {
      await client.invalidateQueries({ queryKey: root });
    });
    await waitFor(() => expect(ids(result.current.data?.items)).toEqual(['new-first', 'new-last']));
    expect(mock.history.get.slice(-2).map((r) => r.params.cursor)).toEqual([
      undefined,
      'new-first',
    ]);
  });

  it('refuses an invalid cursor rather than presenting a partial history as complete', async () => {
    mock.onGet(endpoint).reply(200, { items: [{ id: 'first' }], nextCursor: 'unrelated-row' });
    const { result } = renderHook(() => useList(), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.data).toBeUndefined();
  });

  it('bounds a multi-page cursor cycle and marks the history incomplete', async () => {
    mock.onGet(endpoint).reply(({ params }) => {
      const id = params.cursor === 'a' ? 'b' : 'a';
      return [200, { items: [{ id }], nextCursor: id }];
    });
    const { result } = renderHook(() => useList(), { wrapper });
    await waitFor(() => expect(result.current.hasNextPage).toBe(true));
    await act(async () => {
      await result.current.fetchNextPage();
    });
    await act(async () => {
      await result.current.fetchNextPage();
    });
    await waitFor(() => expect(result.current.paginationError).toBe(true));
    expect(result.current.hasNextPage).toBe(false);
    expect(ids(result.current.data?.items)).toEqual(['a', 'b']);
    expect(mock.history.get).toHaveLength(3);
  });

  it('cancels an in-flight older page when the owning view unmounts', async () => {
    let finish!: (v: [number, unknown]) => void;
    const pending = new Promise<[number, unknown]>((resolve) => {
      finish = resolve;
    });
    mock
      .onGet(endpoint)
      .reply(({ params }) =>
        params.cursor ? pending : [200, { items: [{ id: 'a' }], nextCursor: 'a' }],
      );
    const { result, unmount } = renderHook(() => useList(), { wrapper });
    await waitFor(() => expect(result.current.hasNextPage).toBe(true));
    act(() => {
      void result.current.fetchNextPage();
    });
    await waitFor(() => expect(mock.history.get).toHaveLength(2));
    const signal = mock.history.get[1].signal;
    unmount();
    expect(signal?.aborted).toBe(true);
    finish([200, { items: [{ id: 'late' }], nextCursor: null }]);
  });
});

it('keeps completed-post pages separate and passes the server filter on every page', async () => {
  mock.onGet('/v1/me/bookings').reply(({ params }) =>
    params.cursor
      ? [200, { items: [{ id: 'old-completed' }], nextCursor: null }]
      : [
          200,
          {
            items: [{ id: params.status === 'COMPLETED' ? 'completed' : 'any' }],
            nextCursor: 'completed',
          },
        ],
  );
  const { result } = renderHook(() => useBookings({ status: 'COMPLETED' }), { wrapper });
  await waitFor(() => expect(ids(result.current.data?.items)).toEqual(['completed']));
  await act(async () => {
    await result.current.fetchNextPage();
  });
  await waitFor(() => expect(result.current.data?.items).toHaveLength(2));
  expect(mock.history.get.map((r) => r.params.status)).toEqual(['COMPLETED', 'COMPLETED']);
  expect(result.current.hasNextPage).toBe(false);
});
