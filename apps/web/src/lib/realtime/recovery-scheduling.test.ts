import { createElement, type PropsWithChildren } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import {
  QueryClient,
  QueryClientProvider,
  QueryObserver,
  type QueryKey,
} from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getRealtimePolicy } from './policy';
import {
  DEFAULT_REALTIME_POLICY,
  type RealtimeEvent,
  type RealtimeRuntime,
} from '@homeservicemarketplace/contracts';
import { resyncAuthoritativeState, useRealtimeSocket } from './use-realtime-socket';
import { openRealtimeSocket, subscribeToConversation } from './socket-client';
import { dispatchInvalidations } from './query-invalidation';
import { seekerQueryKeys as seeker } from '../seeker/query-keys';
import { paymentCountKey, paymentQueueKey } from '../annual-payment-keys';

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
function mount(loadRuntime?: (signal: AbortSignal) => Promise<RealtimeRuntime>) {
  const identity = observe(['auth', 'me']);
  const bookings = observe(seeker.bookings.list());
  const audit = observe(['admin', 'audit-logs', 'list', {}]);
  const unrelated = observe(['admin', 'analytics', 'overview']);
  const wrapper = ({ children }: PropsWithChildren) =>
    createElement(QueryClientProvider, { client }, children);
  renderHook(
    () =>
      useRealtimeSocket({ currentUserId: id, enabled: true, getToken: () => null, loadRuntime }),
    {
      wrapper,
    },
  );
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
  it('coalesces payment changes and repairs missed room hints on resume without a user revision', async () => {
    const { bookings, audit } = mount();
    const count = observe([...paymentCountKey, id]);
    const queue = observe([...paymentQueueKey, id]);
    const update: RealtimeEvent = {
      ...changed('queue'),
      type: 'annual.payments.changed',
      userId: null,
      payload: { countChanged: true },
    };
    dispatchInvalidations(client, [update, update]);
    await tick(1);
    expect(count).toHaveBeenCalledTimes(1);
    expect(queue).toHaveBeenCalledTimes(1);
    dispatchInvalidations(client, { ...update, payload: { countChanged: false } });
    await tick(1);
    expect(count).toHaveBeenCalledTimes(1);
    expect(queue).toHaveBeenCalledTimes(2);
    await resyncAuthoritativeState(client, id, () => true, { affected: new Set() });
    expect(count).toHaveBeenCalledTimes(2);
    expect(queue).toHaveBeenCalledTimes(3);
    expect(bookings).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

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
    expect(identity).toHaveBeenCalledTimes(1);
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

  it('joins a slow GET started after focus during the debounce without another read', async () => {
    const { identity, bookings } = mount();
    const key = seeker.bookings.list();
    const fresh = Promise.withResolvers<{ id: string }>();
    bookings.mockReturnValueOnce(fresh.promise);
    await tick(1_000);
    window.dispatchEvent(new Event('focus'));
    await tick(5);
    const focused = client.refetchQueries({ queryKey: key });
    await tick(150);
    expect(identity).toHaveBeenCalledTimes(1);
    expect(bookings).toHaveBeenCalledTimes(1);

    fresh.resolve({ id: 'fresh' });
    await focused;
    await tick(150);
    expect(bookings).toHaveBeenCalledTimes(1);
    expect(client.getQueryData(key)).toEqual({ id: 'fresh' });
  });

  it('refreshes a GET started before focus that completed inside the debounce', async () => {
    const { identity, bookings } = mount();
    const key = seeker.bookings.list();
    const stale = Promise.withResolvers<{ id: string }>();
    const session = Promise.withResolvers<{ id: string }>();
    bookings.mockReturnValueOnce(stale.promise).mockResolvedValue({ id: 'fresh' });
    identity.mockReturnValueOnce(session.promise);
    const prior = client.refetchQueries({ queryKey: key });
    await tick(1_000);
    window.dispatchEvent(new Event('focus'));
    await tick(5);
    stale.resolve({ id: 'old' });
    await prior;
    await tick(150);
    expect(identity).toHaveBeenCalledTimes(1);
    expect(bookings).toHaveBeenCalledTimes(1);
    expect(client.getQueryData(key)).toEqual({ id: 'old' });

    session.resolve({ id });
    await tick(150);
    expect(bookings).toHaveBeenCalledTimes(2);
    expect(client.getQueryData(key)).toEqual({ id: 'fresh' });
  });

  it('re-reads a pre-recovery snapshot that finishes while the session is being verified', async () => {
    const session = Promise.withResolvers<{ id: string }>();
    const identity = observe(['auth', 'me']).mockReturnValueOnce(session.promise);
    const key = seeker.bookings.list();
    const stale = Promise.withResolvers<{ id: string }>();
    const read = observe(key).mockReturnValueOnce(stale.promise).mockResolvedValue({ id: 'fresh' });
    const prior = client.refetchQueries({ queryKey: key });
    const recovery = resyncAuthoritativeState(client, id, () => true);
    await tick(1);
    expect(identity).toHaveBeenCalledTimes(1);
    stale.resolve({ id: 'old' });
    await prior;
    expect(read).toHaveBeenCalledTimes(1);
    expect(client.getQueryData(key)).toEqual({ id: 'old' });

    session.resolve({ id });
    expect(await recovery).toBe(true);
    await tick(1);
    expect(read).toHaveBeenCalledTimes(2);
    expect(client.getQueryData(key)).toEqual({ id: 'fresh' });
  });

  it('queues one fresh read when an uncached initial GET outlives session verification', async () => {
    const identity = observe(['auth', 'me']);
    const key = seeker.bookings.list();
    const stale = Promise.withResolvers<{ id: string }>();
    const read = vi.fn(async () => ({ id: 'fresh' })).mockReturnValueOnce(stale.promise);
    const observer = new QueryObserver(client, { queryKey: key, queryFn: read });
    detach.push(observer.subscribe(() => undefined));
    expect(client.getQueryData(key)).toBeUndefined();
    expect(read).toHaveBeenCalledTimes(1);

    const recovery = resyncAuthoritativeState(client, id, () => true);
    await tick(1);
    expect(identity).toHaveBeenCalledTimes(1);
    expect(client.getQueryState(['auth', 'me'])?.fetchStatus).toBe('idle');
    expect(read).toHaveBeenCalledTimes(1);
    stale.resolve({ id: 'old' });
    expect(await recovery).toBe(true);
    await tick(1);
    expect(read).toHaveBeenCalledTimes(2);
    expect(client.getQueryData(key)).toEqual({ id: 'fresh' });
  });

  it('does not launch a trailing GET if the verified identity changes during a slow read', async () => {
    const identity = observe(['auth', 'me']);
    const key = seeker.bookings.list();
    const stale = Promise.withResolvers<{ id: string }>();
    const read = observe(key).mockReturnValueOnce(stale.promise);
    const prior = client.refetchQueries({ queryKey: key });
    const isCurrent = () => client.getQueryData<{ id: string }>(['auth', 'me'])?.id === id;
    const recovery = resyncAuthoritativeState(client, id, isCurrent);
    await tick(1);
    expect(identity).toHaveBeenCalledTimes(1);
    expect(client.getQueryState(['auth', 'me'])?.fetchStatus).toBe('idle');
    expect(read).toHaveBeenCalledTimes(1);

    client.setQueryData(['auth', 'me'], { id: 'replacement' });
    stale.resolve({ id: 'old' });
    await prior;
    expect(await recovery).toBe(false);
    await tick(1);
    expect(read).toHaveBeenCalledTimes(1);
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

describe('live scheduling and gap repair', () => {
  const ack = { userId: id, joinedRooms: [] };
  const initial = {
    policy: DEFAULT_REALTIME_POLICY,
    revisions: { epoch: 'session', jobs: '', notifications: '', chat: '', capabilities: '' },
  };
  it('retries a lost room acknowledgement without restarting the socket or refreshing unrelated jobs', async () => {
    const join = vi
      .mocked(subscribeToConversation)
      .mockClear()
      .mockResolvedValueOnce({ ok: false, code: 'ACK_TIMEOUT' })
      .mockResolvedValueOnce({ ok: true, room: 'conversation:thread' });
    const { bookings } = mount(async () => initial);
    callbacks().onReady?.(ack);
    await tick(1500);
    const messages = observe(seeker.conversations.messages('thread'));
    await tick(100);
    expect(messages).toHaveBeenCalledTimes(1);
    expect(join).toHaveBeenCalledTimes(1);
    visible = false;
    await tick(5000);
    expect(join).toHaveBeenCalledTimes(1);
    visible = true;
    document.dispatchEvent(new Event('visibilitychange'));
    await tick(15000);
    expect(join).toHaveBeenCalledTimes(2);
    expect(join).toHaveBeenLastCalledWith('thread');
    expect(openRealtimeSocket).toHaveBeenCalledTimes(1);
    expect(bookings).toHaveBeenCalledTimes(1);
  });

  it('does not retry a refused subscription or a retry scheduled by an old socket', async () => {
    const join = vi
      .mocked(subscribeToConversation)
      .mockClear()
      .mockResolvedValueOnce({ ok: false, code: 'ACK_TIMEOUT' })
      .mockResolvedValueOnce({ ok: false, code: 'FORBIDDEN' });
    mount(async () => initial);
    observe(seeker.conversations.messages('thread'));
    callbacks().onReady?.(ack);
    await tick(150);
    callbacks().onDisconnect?.('transport close');
    callbacks().onReady?.(ack);
    await tick(30000);
    expect(join).toHaveBeenCalledTimes(2);
  });

  it('checks security on a brief drop but reads the recovery markers only after rejoining', async () => {
    const load = vi.fn(async () => initial);
    const { identity, bookings } = mount(load);
    callbacks().onReady?.(ack);
    await tick(65_000);
    callbacks().onDisconnect?.('transport close');
    await tick(500);
    expect(identity).toHaveBeenCalledTimes(2);
    expect(load).toHaveBeenCalledTimes(1);
    callbacks().onReady?.(ack);
    await tick(1_500);
    expect(load).toHaveBeenCalledTimes(2);
    expect(bookings).toHaveBeenCalledTimes(1);
    await tick(65_000);
    callbacks().onDisconnect?.('transport close');
    await tick(21_000);
    expect(load).toHaveBeenCalledTimes(3);
  });

  it('only repairs affected domains on return and recovers conservatively after eviction', async () => {
    const load = vi.fn(async () => initial);
    const { bookings, unrelated, audit } = mount(load);
    const inbox = observe(seeker.conversations.list());
    callbacks().onReady?.(ack);
    await tick(1500);
    expect(bookings).toHaveBeenCalledTimes(1);
    load.mockResolvedValue({ ...initial, revisions: { ...initial.revisions, chat: 'changed' } });
    window.dispatchEvent(new Event('focus'));
    await tick(1500);
    expect(inbox).toHaveBeenCalledTimes(2);
    expect(bookings).toHaveBeenCalledTimes(1);
    expect(unrelated).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event('focus'));
    await tick(1500);
    expect(inbox).toHaveBeenCalledTimes(2);
    load.mockResolvedValue({ ...initial, revisions: { ...initial.revisions, epoch: 'new' } });
    window.dispatchEvent(new Event('focus'));
    await tick(1500);
    expect(bookings).toHaveBeenCalledTimes(2);
    expect(audit).not.toHaveBeenCalled();
  });

  it('applies live changes to the existing timer, rejects invalid and stale policies and rotates one connection', async () => {
    const { identity } = mount(async () => initial);
    callbacks().onReady?.(ack);
    await tick(200);
    const next = {
      ...initial.policy,
      version: 2,
      session: { ...initial.policy.session, verifySeconds: 30 },
    };
    callbacks().onPolicy?.(next);
    callbacks().onPolicy?.({ ...initial.policy, version: 1 });
    callbacks().onPolicy?.({ ...initial.policy, version: 3, session: { verifySeconds: 0 } });
    expect(getRealtimePolicy()).toEqual(next);
    await tick(29_999);
    expect(identity).toHaveBeenCalledTimes(1);
    await tick(2);
    expect(identity).toHaveBeenCalledTimes(2);
    expect(openRealtimeSocket).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event('auth:session-renewed'));
    expect(vi.mocked(openRealtimeSocket).mock.results[0].value.disconnect).toHaveBeenCalledTimes(1);
    expect(vi.mocked(openRealtimeSocket).mock.results[0].value.connect).toHaveBeenCalledTimes(1);
  });

  it('does not trust an unchanged revision after a recovery hint or a failed snapshot', async () => {
    const load = vi.fn(async () => initial);
    const { bookings } = mount(load);
    callbacks().onReady?.(ack);
    await tick(1500);
    callbacks().onRecovery?.();
    await tick(1500);
    expect(bookings).toHaveBeenCalledTimes(2);
    load.mockRejectedValueOnce(new Error('unavailable'));
    window.dispatchEvent(new Event('focus'));
    await tick(1500);
    expect(bookings).toHaveBeenCalledTimes(3);
  });
});
