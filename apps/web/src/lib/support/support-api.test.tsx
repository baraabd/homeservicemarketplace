import { createElement, type PropsWithChildren } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider, focusManager } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useSupportStats, useSupportTicket, useSupportTickets } from './support-api';

const transport = vi.hoisted(() => ({ get: vi.fn(), ready: false }));
vi.mock('../api', () => ({ api: { get: transport.get } }));
vi.mock('../realtime/socket-session', () => ({
  isRealtimeSocketReady: () => transport.ready,
  subscribeRealtimeSocket: () => () => {},
}));

let client: QueryClient;
function wrapper({ children }: PropsWithChildren) {
  return createElement(QueryClientProvider, { client }, children);
}
async function settle() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1);
  });
}

describe('support query recovery and pagination', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    transport.get.mockReset();
    transport.ready = false;
    client = new QueryClient({ defaultOptions: { queries: { gcTime: 0 } } });
    focusManager.setFocused(true);
  });
  afterEach(() => {
    cleanup();
    client.clear();
    focusManager.setFocused(undefined);
    vi.useRealTimers();
  });

  it('loads every admin page using the server cursor without deriving counts from the page length', async () => {
    const counts = { open: 28, inProgress: 1, pending: 3, resolved: 20, unclosed: 32 };
    transport.get.mockResolvedValueOnce({
      data: { items: [{ id: 'one' }], nextCursor: 'next-page', counts },
    });
    transport.get.mockResolvedValueOnce({
      data: { items: [{ id: 'two' }], nextCursor: null, counts },
    });
    const { result } = renderHook(() => useSupportTickets({ admin: true, status: 'OPEN' }), {
      wrapper,
    });
    await settle();
    expect(result.current.hasNextPage).toBe(true);
    await act(async () => {
      await result.current.fetchNextPage();
    });
    await settle();
    expect(transport.get).toHaveBeenLastCalledWith(
      '/v1/admin/support/tickets',
      expect.objectContaining({
        params: { limit: 25, cursor: 'next-page', status: 'OPEN' },
      }),
    );
    expect(
      result.current.data?.pages.flatMap((page) => page.items.map((ticket) => ticket.id)),
    ).toEqual(['one', 'two']);
    expect(result.current.data?.pages[0]?.counts.unclosed).toBe(32);
    expect(result.current.hasNextPage).toBe(false);
  });

  it('recovers mounted queries every five seconds when live transport is absent and relaxes to thirty seconds when connected', async () => {
    transport.get.mockResolvedValue({ data: { id: 'ticket' } });
    const { result, rerender } = renderHook(() => useSupportTicket('ticket', false), { wrapper });
    await settle();
    expect(result.current.data?.id).toBe('ticket');
    expect(transport.get).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_001);
    });
    expect(transport.get).toHaveBeenCalledTimes(2);
    transport.ready = true;
    rerender();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_001);
    });
    expect(transport.get).toHaveBeenCalledTimes(2);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(24_000);
    });
    expect(transport.get).toHaveBeenCalledTimes(2);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_002);
    });
    expect(transport.get).toHaveBeenCalledTimes(3);
  });

  it('uses the slower badge cadence outside the support desk', async () => {
    transport.get.mockResolvedValue({ data: {} });
    const badge = renderHook(() => useSupportStats({ badge: true }), { wrapper });
    await settle();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(19_000);
    });
    expect(transport.get).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_001);
    });
    expect(transport.get).toHaveBeenCalledTimes(2);
    transport.ready = true;
    badge.rerender();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_001);
    });
    expect(transport.get).toHaveBeenCalledTimes(3);
  });

  it.each([401, 403, 404])(
    'stops automatic retries and polling after terminal HTTP %i',
    async (status) => {
      transport.get.mockRejectedValue({ response: { status } });
      const { result } = renderHook(() => useSupportStats(), { wrapper });
      await settle();
      expect(result.current.isError).toBe(true);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(120_000);
      });
      expect(transport.get).toHaveBeenCalledTimes(1);
    },
  );
});
