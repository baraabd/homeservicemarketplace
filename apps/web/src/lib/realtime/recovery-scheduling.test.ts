import { createElement, type PropsWithChildren } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import {
  QueryClient,
  QueryClientProvider,
  QueryObserver,
  type QueryKey,
} from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RealtimeEvent } from '@homeservicemarketplace/contracts';
import { useRealtimeSocket } from './use-realtime-socket';
import { openRealtimeSocket } from './socket-client';
import { dispatchInvalidations } from './query-invalidation';
import { seekerQueryKeys as seeker } from '../seeker/query-keys';

vi.mock('./side-effects', () => ({ dispatchRealtimeSideEffects: vi.fn() }));

const id = 'account';
const changed = (eventId: string): RealtimeEvent => ({
  v: 1,
  userId: id,
  type: 'booking.created',
  payload: { id: eventId },
  occurredAt: '2026-12-01T10:00:00Z',
});
let client: QueryClient;
let visible: boolean;
const detach: Array<() => void> = [];
function observe(key: QueryKey, read = vi.fn(async () => ({ id }))) {
  client.setQueryData(key, { id });
  const observer = new QueryObserver(client, { queryKey: key, queryFn: read });
  detach.push(observer.subscribe(() => undefined));
  return read;
}
function mount() {
  const identity = observe(['auth', 'me']);
  const bookings = observe(seeker.bookings.list());
  const audit = observe(['admin', 'audit-logs', 'list', {}]);
  const unrelated = observe(['admin', 'analytics', 'overview']);
  const wrapper = ({ children }: PropsWithChildren) =>
    createElement(QueryClientProvider, { client }, children);
  renderHook(() => useRealtimeSocket({ currentUserId: id, enabled: true, getToken: () => null }), {
    wrapper,
  });
  return { identity, bookings, audit, unrelated };
}
const callbacks = () => vi.mocked(openRealtimeSocket).mock.calls.at(-1)![0];
async function tick(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv('VITE_REALTIME_SOCKET_IO', 'true');
  visible = true;
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() =>
    visible ? 'visible' : 'hidden',
  );
  vi.mocked(openRealtimeSocket).mockClear();
  client = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        staleTime: Infinity,
        refetchOnWindowFocus: false,
      },
    },
  });
});
afterEach(() => {
  cleanup();
  for (const unsubscribe of detach.splice(0)) unsubscribe();
  client.clear();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('authenticated recovery scheduling', () => {
  it('does not reload every resource on disconnected session ticks or repeated handshake failures', async () => {
    const { identity, bookings, unrelated } = mount();
    for (let n = 0; n < 4; n++) callbacks().onConnectError?.(new Error('offline'));
    await tick(40_001);
    expect(identity).toHaveBeenCalledTimes(2);
    expect(bookings).not.toHaveBeenCalled();
    expect(unrelated).not.toHaveBeenCalled();
  });

  it('limits a socket burst to one affected read and preserves separate filters', async () => {
    const { identity, bookings, audit, unrelated } = mount();
    const filtered = observe(seeker.bookings.list({ status: 'SCHEDULED' }));
    callbacks().onReady?.({ userId: id, joinedRooms: [] });
    await tick(101);
    expect(bookings).toHaveBeenCalledTimes(1);
    expect(audit).not.toHaveBeenCalled();
    callbacks().onEvent?.(changed('one'));
    callbacks().onEvent?.(changed('two'));
    callbacks().onEvent?.(changed('two'));
    await tick(60_000);
    expect(identity).toHaveBeenCalledTimes(2);
    expect(unrelated).toHaveBeenCalledTimes(1);
    expect(bookings).toHaveBeenCalledTimes(2);
    expect(filtered).toHaveBeenCalledTimes(2);
  });

  it('does no hidden reads or reconnects and reconciles once on resume', async () => {
    const { identity, bookings } = mount();
    visible = false;
    document.dispatchEvent(new Event('visibilitychange'));
    callbacks().onEvent?.(changed('hidden'));
    callbacks().onDisconnect?.('network');
    await tick(120_000);
    expect(identity).not.toHaveBeenCalled();
    expect(bookings).not.toHaveBeenCalled();
    expect(vi.mocked(openRealtimeSocket).mock.results[0].value.connect).not.toHaveBeenCalled();
    visible = true;
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('focus'));
    window.dispatchEvent(new Event('online'));
    await tick(150);
    expect(identity).toHaveBeenCalledTimes(1);
    expect(bookings).toHaveBeenCalledTimes(1);
  });

  it('skips a focus read that completed during the resume debounce', async () => {
    const { unrelated, bookings } = mount();
    await tick(31_000);
    window.dispatchEvent(new Event('focus'));
    await tick(5);
    await client.refetchQueries({ queryKey: ['admin', 'analytics'] });
    await tick(150);
    expect(unrelated).toHaveBeenCalledTimes(1);
    expect(bookings).toHaveBeenCalledTimes(1);
  });

  it('leaves other tickets and terminal failures alone when a support event arrives', async () => {
    const denied = ['admin', 'support', 'detail', 'denied'];
    const read = observe(denied);
    read.mockRejectedValueOnce({ response: { status: 403 } });
    await client.refetchQueries({ queryKey: denied });
    const other = observe(['admin', 'support', 'detail', 'other']);
    const summary = observe(['admin', 'support', 'summary']);
    dispatchInvalidations(client, {
      ...changed('support'),
      type: 'support.ticket.updated',
      payload: { ticketId: 'denied' },
    });
    await tick(1);
    expect(read).toHaveBeenCalledTimes(1);
    expect(other).not.toHaveBeenCalled();
    expect(summary).toHaveBeenCalledTimes(1);
  });

  it('finishes a slow read before one trailing read for a newer change', async () => {
    const pending = Promise.withResolvers<{ id: string }>();
    const read = observe(seeker.bookings.list());
    read.mockReturnValueOnce(pending.promise);
    dispatchInvalidations(client, changed('first'));
    dispatchInvalidations(client, changed('second'));
    dispatchInvalidations(client, changed('third'));
    expect(read).toHaveBeenCalledTimes(1);
    pending.resolve({ id: 'old' });
    await tick(1);
    expect(read).toHaveBeenCalledTimes(2);
    expect(client.getQueryData(seeker.bookings.list())).toEqual({ id });
  });

  it('drops follow-up work when a different session replaces the cache', async () => {
    const pending = Promise.withResolvers<{ id: string }>();
    const key = seeker.bookings.list();
    const read = observe(key);
    read.mockReturnValueOnce(pending.promise);
    dispatchInvalidations(client, changed('one'));
    dispatchInvalidations(client, changed('two'));
    client.clear();
    const newSession = observe(key);
    pending.resolve({ id: 'old' });
    await tick(1);
    expect(newSession).not.toHaveBeenCalled();
  });
});
