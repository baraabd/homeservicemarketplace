import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RealtimeEvent, SupportTypingPayload } from '@homeservicemarketplace/contracts';

import { useSupportTyping } from './use-support-typing';

const transport = vi.hoisted(() => ({
  userId: 'requester',
  scope: 'session-one',
  ready: null as unknown,
  listener: null as ((socket: unknown) => void) | null,
  subscribe: vi.fn<() => Promise<{ ok: boolean; code?: string }>>(),
  leave: vi.fn<() => Promise<{ ok: boolean }>>(),
  typing: vi.fn<() => Promise<{ ok: boolean; code?: string }>>(),
}));

vi.mock('../auth-provider', () => ({ useAuth: () => ({ user: { id: transport.userId } }) }));
vi.mock('../auth-session-boundary', () => ({ authRequestScope: () => transport.scope }));
vi.mock('../realtime/socket-client', () => ({
  subscribeRealtimeSocket: (listener: (socket: unknown) => void) => {
    transport.listener = listener;
    listener(transport.ready);
    return () => {
      transport.listener = null;
    };
  },
  subscribeToSupportTicket: transport.subscribe,
  unsubscribeFromSupportTicket: transport.leave,
  sendSupportTyping: transport.typing,
}));

function makeSocket() {
  const listeners = new Set<(event: RealtimeEvent) => void>();
  return {
    on: vi.fn((_name: string, handler: (event: RealtimeEvent) => void) => listeners.add(handler)),
    off: vi.fn((_name: string, handler: (event: RealtimeEvent) => void) =>
      listeners.delete(handler),
    ),
    receive(event: RealtimeEvent) {
      for (const listener of listeners) listener(event);
    },
  };
}

async function settle() {
  await act(async () => {
    await Promise.resolve();
  });
}

async function connect() {
  const socket = makeSocket();
  act(() => transport.listener?.(socket));
  await settle();
  return socket;
}

function typingEvent(
  overrides: Partial<SupportTypingPayload> = {},
): RealtimeEvent<SupportTypingPayload> {
  return {
    v: 1,
    type: 'support.typing',
    userId: null,
    actorUserId: 'assigned-staff',
    occurredAt: new Date().toISOString(),
    payload: {
      ticketId: 'ticket-one',
      authorRole: 'SUPPORT',
      isTyping: true,
      expiresAt: new Date(Date.now() + 6_000).toISOString(),
      ...overrides,
    },
  };
}

describe('support typing lifecycle', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-06T12:00:00Z'));
    vi.clearAllMocks();
    transport.userId = 'requester';
    transport.scope = 'session-one';
    transport.ready = null;
    transport.listener = null;
    transport.subscribe.mockResolvedValue({ ok: true });
    transport.leave.mockResolvedValue({ ok: true });
    transport.typing.mockResolvedValue({ ok: true });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('never signals typing or connected while transport or ticket authorization is unavailable', async () => {
    let acknowledge: ((ack: { ok: boolean }) => void) | undefined;
    transport.subscribe.mockImplementation(
      () =>
        new Promise((resolve) => {
          acknowledge = resolve;
        }),
    );
    const { result } = renderHook(() =>
      useSupportTyping('ticket-one', { admin: false, enabled: true }),
    );
    act(() => result.current.setTyping(true));
    expect(result.current.connected).toBe(false);
    expect(transport.typing).not.toHaveBeenCalled();
    await connect();
    expect(result.current.connected).toBe(false);
    act(() => result.current.setTyping(true));
    expect(transport.typing).not.toHaveBeenCalled();
    acknowledge!({ ok: true });
    await settle();
    expect(result.current.connected).toBe(true);
    act(() => result.current.setTyping(true));
    await settle();
    expect(transport.typing).toHaveBeenLastCalledWith({
      ticketId: 'ticket-one',
      authorRole: 'REQUESTER',
      isTyping: true,
    });
  });

  it('throttles keystrokes, renews sustained typing, and stops after idle, blur and navigation', async () => {
    const hook = renderHook(() => useSupportTyping('ticket-one', { admin: false, enabled: true }));
    await connect();
    act(() => {
      hook.result.current.setTyping(true);
      hook.result.current.setTyping(true);
    });
    await settle();
    expect(transport.typing).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });
    act(() => hook.result.current.setTyping(true));
    await settle();
    expect(transport.typing).toHaveBeenCalledTimes(2);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    expect(transport.typing).toHaveBeenLastCalledWith(expect.objectContaining({ isTyping: false }));
    act(() => hook.result.current.setTyping(true));
    await settle();
    act(() => hook.result.current.setTyping(false));
    await settle();
    expect(transport.typing).toHaveBeenLastCalledWith(expect.objectContaining({ isTyping: false }));
    act(() => hook.result.current.setTyping(true));
    await settle();
    hook.unmount();
    await settle();
    expect(transport.typing).toHaveBeenLastCalledWith(expect.objectContaining({ isTyping: false }));
    expect(transport.leave).toHaveBeenCalledWith('ticket-one', expect.any(Object));
  });

  it('shows only the opposite participant in the selected ticket, expires hints and clears on disconnect', async () => {
    const { result } = renderHook(() =>
      useSupportTyping('ticket-one', { admin: false, enabled: true }),
    );
    const socket = await connect();
    act(() => socket.receive(typingEvent({ ticketId: 'another-ticket' })));
    expect(result.current.typing).toBe(false);
    act(() => socket.receive(typingEvent({ authorRole: 'REQUESTER' })));
    expect(result.current.typing).toBe(false);
    act(() => socket.receive({ ...typingEvent(), actorUserId: 'requester' }));
    expect(result.current.typing).toBe(false);
    act(() => socket.receive({ ...typingEvent(), userId: 'another-user' }));
    expect(result.current.typing).toBe(false);
    act(() => socket.receive(typingEvent()));
    expect(result.current.typing).toBe(true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6_001);
    });
    expect(result.current.typing).toBe(false);
    act(() => socket.receive(typingEvent()));
    expect(result.current.typing).toBe(true);
    act(() => socket.receive(typingEvent({ isTyping: false })));
    expect(result.current.typing).toBe(false);
    act(() => socket.receive(typingEvent()));
    act(() => transport.listener?.(null));
    expect(result.current.typing).toBe(false);
    expect(result.current.connected).toBe(false);
    expect(socket.off).toHaveBeenCalled();
    await connect();
    expect(transport.subscribe).toHaveBeenCalledTimes(2);
    expect(result.current.connected).toBe(true);
  });

  it('ignores a late ticket acknowledgement after the transport has disconnected', async () => {
    let acknowledge: ((ack: { ok: boolean }) => void) | undefined;
    transport.subscribe.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          acknowledge = resolve;
        }),
    );
    const { result } = renderHook(() =>
      useSupportTyping('ticket-one', { admin: false, enabled: true }),
    );
    await connect();
    act(() => transport.listener?.(null));
    acknowledge!({ ok: true });
    await settle();
    expect(result.current.connected).toBe(false);
    act(() => result.current.setTyping(true));
    expect(transport.typing).not.toHaveBeenCalled();
    await connect();
    expect(result.current.connected).toBe(true);
  });

  it('fences prior identity state on account/ticket changes and closed tickets', async () => {
    const hook = renderHook(
      ({ ticketId, enabled }) => useSupportTyping(ticketId, { admin: false, enabled }),
      {
        initialProps: { ticketId: 'ticket-one', enabled: true },
      },
    );
    const socket = await connect();
    act(() => socket.receive(typingEvent()));
    act(() => hook.result.current.setTyping(true));
    await settle();
    const previousCalls = transport.typing.mock.calls.length;
    transport.scope = 'session-two';
    transport.userId = 'different-requester';
    hook.rerender({ ticketId: 'ticket-two', enabled: true });
    expect(hook.result.current.typing).toBe(false);
    expect(hook.result.current.connected).toBe(false);
    // Typing never uses the new identity; room cleanup targets the captured
    // old socket explicitly instead of the globally active connection.
    expect(transport.typing).toHaveBeenCalledTimes(previousCalls);
    await settle();
    expect(transport.leave).toHaveBeenCalledWith('ticket-one', socket);
    await connect();
    expect(transport.subscribe).toHaveBeenLastCalledWith('ticket-two', expect.any(Object));
    hook.rerender({ ticketId: 'ticket-two', enabled: false });
    await settle();
    expect(hook.result.current.connected).toBe(false);
    expect(transport.leave).toHaveBeenCalledWith('ticket-two', expect.any(Object));
    act(() => hook.result.current.setTyping(true));
    expect(transport.typing).toHaveBeenCalledTimes(previousCalls);
  });

  it('uses the staff role and never retries a refused ticket subscription', async () => {
    transport.userId = 'staff';
    transport.subscribe.mockResolvedValue({ ok: false, code: 'FORBIDDEN' });
    const { result } = renderHook(() =>
      useSupportTyping('ticket-one', { admin: true, enabled: true }),
    );
    await connect();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(transport.subscribe).toHaveBeenCalledTimes(1);
    expect(result.current.connected).toBe(false);
    transport.subscribe.mockResolvedValue({ ok: true });
    await connect();
    act(() => result.current.setTyping(true));
    await settle();
    expect(transport.typing).toHaveBeenLastCalledWith({
      ticketId: 'ticket-one',
      authorRole: 'SUPPORT',
      isTyping: true,
    });
  });
});
