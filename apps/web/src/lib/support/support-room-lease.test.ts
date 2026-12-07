import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Socket } from 'socket.io-client';
import { retainSupportRoom } from './support-room-lease';

const transport = vi.hoisted(() => ({
  subscribe: vi.fn<() => Promise<{ ok: boolean; code?: string }>>(),
  leave: vi.fn<() => Promise<{ ok: boolean }>>(),
}));
vi.mock('../realtime/socket-client', () => ({
  subscribeToSupportTicket: transport.subscribe,
  unsubscribeFromSupportTicket: transport.leave,
}));

async function settle() {
  for (let count = 0; count < 10; count += 1) await Promise.resolve();
}
const socket = () => ({ id: 'connection-one', connected: true }) as Socket;

describe('support room lease ownership', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    transport.subscribe.mockResolvedValue({ ok: true });
    transport.leave.mockResolvedValue({ ok: true });
  });

  it('cleans a late successful join after navigation before its acknowledgement', async () => {
    let acknowledge!: (ack: { ok: boolean }) => void;
    transport.subscribe.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          acknowledge = resolve;
        }),
    );
    const connection = socket();
    const lease = retainSupportRoom(connection, 'old-ticket');
    const pending = lease.join();
    await settle();
    lease.release();
    expect(transport.leave).not.toHaveBeenCalled();
    acknowledge({ ok: true });
    await pending;
    await settle();
    expect(transport.leave).toHaveBeenCalledExactlyOnceWith('old-ticket', connection);
  });

  it('shares an in-flight same-ticket join across remounts without evicting the new consumer', async () => {
    let acknowledge!: (ack: { ok: boolean }) => void;
    transport.subscribe.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          acknowledge = resolve;
        }),
    );
    const connection = socket();
    const first = retainSupportRoom(connection, 'ticket');
    const pending = first.join();
    await settle();
    first.release();
    const current = retainSupportRoom(connection, 'ticket');
    expect(current.join()).toBe(pending);
    acknowledge({ ok: true });
    await pending;
    await settle();
    expect(transport.subscribe).toHaveBeenCalledTimes(1);
    expect(transport.leave).not.toHaveBeenCalled();
    current.release();
    await settle();
    expect(transport.leave).toHaveBeenCalledExactlyOnceWith('ticket', connection);
  });

  it('orders a fresh join after an already dispatched leave', async () => {
    let acknowledgeLeave!: (ack: { ok: boolean }) => void;
    transport.leave.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          acknowledgeLeave = resolve;
        }),
    );
    const connection = socket();
    const first = retainSupportRoom(connection, 'ticket');
    await first.join();
    first.release();
    await settle();
    const next = retainSupportRoom(connection, 'ticket');
    const joined = next.join();
    await settle();
    expect(transport.subscribe).toHaveBeenCalledTimes(1);
    acknowledgeLeave({ ok: true });
    expect(await joined).toEqual({ ok: true });
    expect(transport.subscribe).toHaveBeenCalledTimes(2);
    next.release();
    await settle();
  });

  it('never applies an old connection cleanup to a reconnected Socket.IO object', async () => {
    let acknowledgeOld!: (ack: { ok: boolean }) => void;
    transport.subscribe.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          acknowledgeOld = resolve;
        }),
    );
    const connection = socket();
    const old = retainSupportRoom(connection, 'ticket');
    const pending = old.join();
    await settle();
    old.release();
    connection.id = 'connection-two';
    const fresh = retainSupportRoom(connection, 'ticket');
    expect(await fresh.join()).toEqual({ ok: true });
    acknowledgeOld({ ok: true });
    await pending;
    await settle();
    expect(transport.leave).not.toHaveBeenCalled();
    fresh.release();
    await settle();
    expect(transport.leave).toHaveBeenCalledExactlyOnceWith('ticket', connection);
  });
});
