import { createElement, type PropsWithChildren } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider, focusManager } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_REALTIME_POLICY } from '@homeservicemarketplace/contracts';
import { applyRealtimePolicy, getRealtimePolicy, resetRealtimePolicy } from './policy';
import { useProviderCapabilities } from '../../app/hooks/provider/useProviderCapabilities';
import { useProviderBookingDetail } from '../../app/hooks/provider/useProviderBookings';
import { useProviderMessages } from '../../app/hooks/provider/useProviderChat';
import { useConversations, useMessages } from '../../app/hooks/seeker/useChat';
import { useNotifications } from '../../app/hooks/seeker/useNotifications';
import { useBookingDetail } from '../../app/hooks/seeker/useBookings';
import { usePendingPaymentsCount } from '../../app/features/annual-plans/usePendingPaymentsCount';

const transport = vi.hoisted(() => ({
  get: vi.fn(),
  ready: false,
  listeners: new Set<() => void>(),
}));
vi.mock('../api', () => ({ api: { get: transport.get } }));
vi.mock('./socket-session', () => ({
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
    act(() => focusManager.setFocused(true));
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    transport.get.mockReset().mockResolvedValue({ data: { items: [], nextCursor: null } });
    transport.ready = false;
  });
  afterEach(() => {
    cleanup();
    client.clear();
    resetRealtimePolicy();
    focusManager.setFocused(undefined);
    vi.useRealTimers();
    expect(transport.listeners.size).toBe(0);
  });

  it('uses one count timer for the shell and finance and pauses reads when hidden', async () => {
    transport.get.mockResolvedValue({ data: { count: 3 } });
    setReady(true);
    renderHook(() => usePendingPaymentsCount('admin'), { wrapper });
    await advance(70_000);
    renderHook(() => usePendingPaymentsCount('admin', false), { wrapper });
    await advance(229_999);
    expect(transport.get).toHaveBeenCalledTimes(1);
    await advance(2);
    expect(transport.get).toHaveBeenCalledTimes(2);
    setReady(false);
    await advance(60_001);
    expect(transport.get).toHaveBeenCalledTimes(3);
    act(() => focusManager.setFocused(false));
    await advance(300_000);
    expect(transport.get).toHaveBeenCalledTimes(3);
  });

  it('stops both observers on ACK and progressively retries after a disconnect without duplicate reads', async () => {
    renderHook(() => useNotifications(), { wrapper });
    renderHook(() => useNotifications(), { wrapper });
    await advance(9_000);
    setReady(true);
    await advance(600_000);
    expect(transport.get).toHaveBeenCalledTimes(1);
    setReady(false);
    await advance(10_001);
    expect(transport.get).toHaveBeenCalledTimes(2);
    await advance(19_998);
    expect(transport.get).toHaveBeenCalledTimes(2);
    await advance(2);
    expect(transport.get).toHaveBeenCalledTimes(3);
    setReady(true);
    setReady(false);
    await advance(10_001);
    expect(transport.get).toHaveBeenCalledTimes(4);
  });

  it('pauses hidden reads and leaves focus recovery to the session bridge', async () => {
    renderHook(() => useNotifications(), { wrapper });
    await advance(1);
    act(() => focusManager.setFocused(false));
    await advance(100_000);
    act(() => focusManager.setFocused(true));
    await advance(100);
    expect(transport.get).toHaveBeenCalledTimes(1);
    await advance(20_000);
    expect(transport.get).toHaveBeenCalledTimes(2);
  });

  it('reacts to hybrid, polling and event-only changes while a thread stays open', async () => {
    setReady(true);
    const hook = renderHook((live: boolean) => useMessages('room', { live }), {
      initialProps: true,
      wrapper,
    });
    await advance(300_000);
    expect(transport.get).toHaveBeenCalledTimes(1);
    act(() => {
      applyRealtimePolicy({
        ...DEFAULT_REALTIME_POLICY,
        version: 1,
        chat: { mode: 'hybrid', intervalSeconds: 15 },
      });
    });
    await advance(14_999);
    expect(transport.get).toHaveBeenCalledTimes(1);
    await advance(2);
    expect(transport.get).toHaveBeenCalledTimes(2);
    act(() => {
      applyRealtimePolicy({
        ...DEFAULT_REALTIME_POLICY,
        version: 2,
        chat: { mode: 'polling', intervalSeconds: 6 },
      });
    });
    setReady(false);
    await advance(5_999);
    expect(transport.get).toHaveBeenCalledTimes(2);
    await advance(2);
    expect(transport.get).toHaveBeenCalledTimes(3);
    act(() => {
      applyRealtimePolicy({ ...DEFAULT_REALTIME_POLICY, version: 3 });
    });
    setReady(true);
    await advance(90_000);
    expect(transport.get).toHaveBeenCalledTimes(3);
    setReady(false);
    await advance(4_001);
    expect(transport.get).toHaveBeenCalledTimes(4);
    hook.rerender(false);
    await client.invalidateQueries({ queryKey: ['seeker', 'conversations'] });
    await advance(120_000);
    expect(transport.get).toHaveBeenCalledTimes(4);
  });

  it.each([useMessages, useProviderMessages])(
    'rechecks writable threads on a healthy socket until the server revokes access (%#)',
    async (useThread) => {
      setReady(true);
      const page = (allowed: boolean) => ({
        data: {
          items: [],
          nextCursor: null,
          inquiry: { canReply: allowed, canCall: allowed },
        },
      });
      transport.get
        .mockResolvedValueOnce(page(true))
        .mockResolvedValueOnce(page(true))
        .mockResolvedValue(page(false));
      const { result } = renderHook(() => useThread('room', { live: true }), { wrapper });
      await advance(14_999);
      expect(transport.get).toHaveBeenCalledTimes(1);
      await advance(2);
      expect(transport.get).toHaveBeenCalledTimes(2);
      act(() => focusManager.setFocused(false));
      await advance(30_000);
      expect(transport.get).toHaveBeenCalledTimes(2);
      act(() => {
        applyRealtimePolicy({
          ...DEFAULT_REALTIME_POLICY,
          version: 1,
          chat: { mode: 'events', intervalSeconds: 6 },
        });
        focusManager.setFocused(true);
      });
      await advance(5_999);
      expect(transport.get).toHaveBeenCalledTimes(2);
      await advance(10);
      expect(result.current.data?.canReply).toBe(false);
      expect(result.current.data?.inquiry?.canCall).toBe(false);
      await advance(300_000);
      expect(transport.get).toHaveBeenCalledTimes(3);
    },
  );

  it('does not recheck an inbox or an unmounted writable thread', async () => {
    setReady(true);
    transport.get.mockResolvedValue({
      data: { items: [], nextCursor: null, inquiry: { canReply: true } },
    });
    renderHook(() => useConversations(), { wrapper });
    const thread = renderHook(() => useMessages('room', { live: true }), { wrapper });
    await advance(1_000);
    thread.unmount();
    await advance(120_000);
    expect(transport.get).toHaveBeenCalledTimes(2);
  });

  it('recovers after a transient chat failure without waiting for another socket event', async () => {
    transport.get.mockRejectedValueOnce({ response: { status: 503 } });
    renderHook(() => useMessages('room', { live: true }), { wrapper });
    await advance(7_999);
    expect(transport.get).toHaveBeenCalledTimes(1);
    await advance(2);
    expect(transport.get).toHaveBeenCalledTimes(2);
    setReady(true);
    await advance(60_000);
    expect(transport.get).toHaveBeenCalledTimes(2);
  });

  it('recovers a failed read even in event-only mode and stops polling after success', async () => {
    setReady(true);
    transport.get.mockRejectedValueOnce({ response: { status: 503 } });
    renderHook(() => useNotifications(), { wrapper });
    await advance(20_001);
    expect(transport.get).toHaveBeenCalledTimes(2);
    await advance(300_000);
    expect(transport.get).toHaveBeenCalledTimes(2);
  });

  it('uses the selected fallback window until its cap and restarts it on a new interruption', async () => {
    applyRealtimePolicy({
      ...DEFAULT_REALTIME_POLICY,
      version: 1,
      offline: { initialSeconds: 5, maxSeconds: 15, retrySeconds: 2 },
    });
    renderHook(() => useNotifications(), { wrapper });
    await advance(44_999);
    expect(transport.get).toHaveBeenCalledTimes(4);
    await advance(2);
    expect(transport.get).toHaveBeenCalledTimes(5);
    setReady(true);
    setReady(false);
    await advance(5_001);
    expect(transport.get).toHaveBeenCalledTimes(6);
  });

  it('keeps bounded authority checks, with only essential checks allowed while hidden', async () => {
    setReady(true);
    renderHook(() => useProviderCapabilities(), { wrapper });
    renderHook(() => useNotifications(), { wrapper });
    await advance(30_001);
    expect(transport.get).toHaveBeenCalledTimes(3);
    act(() => focusManager.setFocused(false));
    await advance(60_000);
    expect(transport.get).toHaveBeenCalledTimes(3);
    act(() => {
      applyRealtimePolicy({
        ...getRealtimePolicy(),
        version: 1,
        capabilities: { events: false, intervalSeconds: 15 },
        background: { mode: 'essential', resumeDelayMs: 200 },
        notifications: { mode: 'polling', intervalSeconds: 10 },
      });
    });
    await advance(30_001);
    expect(transport.get).toHaveBeenCalledTimes(5);
    expect(transport.get).toHaveBeenLastCalledWith('/v1/me/provider/capabilities');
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

  it.each([useBookingDetail, useProviderBookingDetail])(
    'keeps the active booking guard and stops once execution finishes (%#)',
    async (hook) => {
      setReady(true);
      transport.get
        .mockResolvedValueOnce({ data: { execution: { state: 'queued' } } })
        .mockResolvedValue({ data: { execution: { state: 'completed' } } });
      renderHook(() => hook('booking'), { wrapper });
      await advance(240_000);
      expect(transport.get).toHaveBeenCalledTimes(1);
      act(() => {
        applyRealtimePolicy({
          ...DEFAULT_REALTIME_POLICY,
          version: 1,
          jobs: { mode: 'hybrid', intervalSeconds: 30 },
        });
      });
      await advance(30_001);
      expect(transport.get).toHaveBeenCalledTimes(2);
      await advance(120_000);
      expect(transport.get).toHaveBeenCalledTimes(2);
    },
  );
});
