import type { Socket } from 'socket.io-client';
import {
  subscribeToSupportTicket,
  unsubscribeFromSupportTicket,
  type SubscribeConversationAck,
} from '../realtime/socket-client';

interface Room {
  references: number;
  joined: boolean;
  tail: Promise<unknown>;
  joining: Promise<SubscribeConversationAck> | null;
  leaving: Promise<unknown> | null;
}
const sockets = new WeakMap<Socket, Map<string, Room>>();
const cancelled = { ok: false, code: 'SUBSCRIPTION_CANCELLED' } as const;

/** Shared ownership avoids leaking a late join, and prevents StrictMode or a
 * second same-ticket consumer from removing the current consumer's room.
 * Every command is bound to the socket that was actually acknowledged. */
export function retainSupportRoom(socket: Socket, ticketId: string) {
  const connectionId = socket.id;
  const roomKey = `${connectionId ?? ''}:${ticketId}`;
  let rooms = sockets.get(socket);
  if (!rooms) {
    rooms = new Map();
    sockets.set(socket, rooms);
  }
  let room = rooms.get(roomKey);
  if (!room) {
    room = { references: 0, joined: false, tail: Promise.resolve(), joining: null, leaving: null };
    rooms.set(roomKey, room);
  }
  const state = room;
  const registry = rooms;
  state.references += 1;
  let released = false;

  const leaveWhenUnused = () => {
    if (state.leaving) return;
    const leave = state.tail
      .then(async () => {
        // Another consumer can retain the same pending join during a remount.
        if (state.references > 0) return;
        state.joined = false;
        if (socket.id === connectionId) await unsubscribeFromSupportTicket(ticketId, socket);
      })
      .catch(() => undefined);
    state.leaving = leave;
    state.tail = leave;
    void leave.then(() => {
      if (state.leaving === leave) state.leaving = null;
      if (
        state.references === 0 &&
        !state.joining &&
        state.tail === leave &&
        registry.get(roomKey) === state
      )
        registry.delete(roomKey);
    });
  };

  return {
    join(): Promise<SubscribeConversationAck> {
      if (released) return Promise.resolve(cancelled);
      if (state.joined) return Promise.resolve({ ok: true });
      if (state.joining) return state.joining;
      const joining = state.tail
        .then(() =>
          state.references > 0 && socket.id === connectionId
            ? subscribeToSupportTicket(ticketId, socket)
            : cancelled,
        )
        .catch(() => ({ ok: false, code: 'ACK_TIMEOUT' }));
      state.joining = joining;
      state.tail = joining;
      void joining.then((ack) => {
        if (state.joining === joining) state.joining = null;
        state.joined = ack.ok;
        if (state.references === 0) leaveWhenUnused();
      });
      return joining;
    },
    release() {
      if (released) return;
      released = true;
      state.references -= 1;
      if (state.references === 0) leaveWhenUnused();
    },
  };
}
