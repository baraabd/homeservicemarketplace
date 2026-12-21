import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { PropsWithChildren } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  useAdminProviderDecision,
  useAdminProviderDetail,
  useAdminProviders,
} from './admin/useAdminProviders';
import {
  getProviderReviewHistory,
  reviewHistoryQueryKey,
} from '../features/admin-provider-review/api';
import { useProviderNotifications } from './provider/useProviderNotifications';
import { useNotifications } from './seeker/useNotifications';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../../lib/api', () => ({ api }));

let client: QueryClient;
function wrapper({ children }: PropsWithChildren) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  api.get.mockResolvedValue({ data: { items: [], nextCursor: null } });
  api.post.mockResolvedValue({ data: {} });
});
afterEach(() => {
  cleanup();
  client.clear();
  vi.resetAllMocks();
});

describe('shared reads', () => {
  it('keeps one provider request alive until its last observer leaves', () => {
    api.get.mockImplementation(() => new Promise(() => {}));
    const first = renderHook(() => useAdminProviders({ query: '', cursor: '', limit: 3 }), {
      wrapper,
    });
    const second = renderHook(() => useAdminProviders({ limit: 3 }), { wrapper });
    expect(api.get).toHaveBeenCalledTimes(1);
    const { signal, params } = api.get.mock.calls[0][1];
    expect(params).toEqual({ limit: 3 });
    first.unmount();
    expect(signal.aborted).toBe(false);
    second.unmount();
    expect(signal.aborted).toBe(true);
  });

  it('keeps the dashboard preview, assignments, page sizes and cursors separate', () => {
    const preview = { status: 'PENDING_REVIEW', sort: 'SUBMITTED_OLDEST', limit: 3 } as const;
    const mine = { ...preview, assignment: 'MINE', limit: 1 } as const;
    const filters = [preview, mine, { ...mine, limit: 3 }, { ...mine, cursor: 'next' }];
    for (const filter of filters) renderHook(() => useAdminProviders(filter), { wrapper });
    expect(api.get.mock.calls.map(([, config]) => config.params)).toEqual(filters);
  });

  it('refreshes detail and review history once each after suspension', async () => {
    const { result } = renderHook(
      () => ({
        detail: useAdminProviderDetail('p1'),
        history: useQuery({
          queryKey: reviewHistoryQueryKey('p1'),
          queryFn: () => getProviderReviewHistory('p1', undefined),
        }),
        decision: useAdminProviderDecision(),
      }),
      { wrapper },
    );
    await waitFor(() =>
      expect(result.current.detail.isSuccess && result.current.history.isSuccess).toBe(true),
    );
    api.get.mockClear();
    await act(async () => {
      await result.current.decision.mutateAsync({
        providerProfileId: 'p1',
        action: 'suspend',
        reason: 'Policy review',
      });
    });
    expect(api.get.mock.calls.map(([url]) => url).sort()).toEqual([
      '/v1/admin/providers/p1',
      '/v1/admin/providers/p1/review/history',
    ]);
  });

  it('shares the notification feed only within the same experience and filter', () => {
    renderHook(() => useNotifications(), { wrapper });
    renderHook(() => useNotifications({}), { wrapper });
    renderHook(() => useNotifications({ unread: true }), { wrapper });
    renderHook(() => useProviderNotifications(), { wrapper });
    expect(api.get.mock.calls.map(([, config]) => config.params)).toEqual([
      { experience: 'seeker' },
      { experience: 'seeker', unread: true },
      { experience: 'provider' },
    ]);
  });
});
