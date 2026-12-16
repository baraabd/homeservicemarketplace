import { createElement, type PropsWithChildren } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider, focusManager } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useMessages } from '../../app/hooks/seeker/useChat';
import { useNotifications } from '../../app/hooks/seeker/useNotifications';
import { useBookingDetail } from '../../app/hooks/seeker/useBookings';

const transport = vi.hoisted(() => ({
  get: vi.fn(),
  ready: false,
  listeners: new Set<() => void>(),
}));
vi.mock('../api', () => ({ api: { get: transport.get } }));
vi.mock('./socket-client', () => ({
  isRealtimeSocketReady: () => transport.ready,
  subscribeRealtimeSocket(listener: () => void) {
    transport.listeners.add(listener);
    return () => transport.listeners.delete(listener);
  },
}));

let client: QueryClient;
function wrapper({ children }: PropsWithChildren) {
  return createElement(QueryClientProvider, { client }, children);
}
function setReady(ready: boolean) {
  act(() => {
    transport.ready = ready;
    for (const listener of transport.listeners) listener();
  });
}
async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

describe('socket-aware query intervals', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    focusManager.setFocused(true);
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    transport.get.mockReset().mockResolvedValue({ data: { items: [], nextCursor: null } });
    transport.ready = false;
  });
  afterEach(() => {
    cleanup();
    client.clear();
    focusManager.setFocused(undefined);
    vi.useRealTimers();
    expect(transport.listeners.size).toBe(0);
  });

  it('switches both observers immediately on ACK and disconnect without duplicate reads', async () => {
    renderHook(() => useNotifications(), { wrapper });
    renderHook(() => useNotifications(), { wrapper });
    await advance(19_000);
    expect(transport.get).toHaveBeenCalledTimes(1);
    setReady(true);
    await advance(119_999);
    expect(transport.get).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(transport.get).toHaveBeenCalledTimes(2);
    setReady(false);
    await advance(20_001);
    expect(transport.get).toHaveBeenCalledTimes(3);
  });

  it('pauses hidden reads and leaves focus recovery to the session bridge', async () => {
    renderHook(() => useNotifications(), { wrapper });
    await advance(1);
    focusManager.setFocused(false);
    await advance(100_000);
    focusManager.setFocused(true);
    await advance(100);
    expect(transport.get).toHaveBeenCalledTimes(1);
    await advance(20_000);
    expect(transport.get).toHaveBeenCalledTimes(2);
  });

  it('checks an open thread every 15s with push and 4s without, never a closed thread', async () => {
    setReady(true);
    const hook = renderHook((live: boolean) => useMessages('room', { live }), {
      initialProps: true,
      wrapper,
    });
    await advance(14_999);
    expect(transport.get).toHaveBeenCalledTimes(1);
    await advance(2);
    expect(transport.get).toHaveBeenCalledTimes(2);
    setReady(false);
    await advance(4_001);
    expect(transport.get).toHaveBeenCalledTimes(3);
    hook.rerender(false);
    await client.invalidateQueries({ queryKey: ['seeker', 'conversations'] });
    await advance(120_000);
    expect(transport.get).toHaveBeenCalledTimes(3);
  });

  it('recovers after a transient chat failure without waiting for another socket event', async () => {
    transport.get.mockRejectedValueOnce({ response: { status: 503 } });
    renderHook(() => useMessages('room', { live: true }), { wrapper });
    await advance(7_999);
    expect(transport.get).toHaveBeenCalledTimes(1);
    await advance(2);
    expect(transport.get).toHaveBeenCalledTimes(2);
    await advance(4_001);
    expect(transport.get).toHaveBeenCalledTimes(3);
  });

  it.each([401, 403, 404])(
    'stops after HTTP %i even if socket readiness changes',
    async (status) => {
      transport.get.mockRejectedValue({ response: { status } });
      renderHook(() => useNotifications(), { wrapper });
      await advance(20_001);
      setReady(true);
      await advance(120_001);
      expect(transport.get).toHaveBeenCalledTimes(1);
    },
  );

  it('keeps the active booking guard and stops once execution finishes', async () => {
    setReady(true);
    transport.get
      .mockResolvedValueOnce({ data: { execution: { state: 'queued' } } })
      .mockResolvedValue({ data: { execution: { state: 'completed' } } });
    renderHook(() => useBookingDetail('booking'), { wrapper });
    await advance(30_001);
    expect(transport.get).toHaveBeenCalledTimes(2);
    await advance(120_000);
    expect(transport.get).toHaveBeenCalledTimes(2);
  });
});
