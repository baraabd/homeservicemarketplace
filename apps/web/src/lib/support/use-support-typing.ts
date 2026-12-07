import { useCallback, useEffect, useRef, useState } from 'react';
import type { RealtimeEvent, SupportTypingPayload } from '@homeservicemarketplace/contracts';
import type { Socket } from 'socket.io-client';

import { useAuth } from '../auth-provider';
import { authRequestScope } from '../auth-session-boundary';
import { sendSupportTyping, subscribeRealtimeSocket } from '../realtime/socket-client';
import { retainSupportRoom } from './support-room-lease';

const TYPING_IDLE_MS = 3_000;
const TYPING_RENEW_MS = 2_000;
const MAX_TYPING_TTL_MS = 6_000;

export function useSupportTyping(
  ticketId: string | null,
  {
    admin,
    enabled,
  }: {
    admin: boolean;
    enabled: boolean;
  },
) {
  const { user } = useAuth();
  const userId = user?.id;
  const [remote, setRemote] = useState<{
    ticketId: string;
    userId: string;
    expiresAt: number;
  } | null>(null);
  const [connection, setConnection] = useState<{ ticketId: string; userId: string } | null>(null);
  const update = useRef<(typing: boolean) => void>(() => {});

  useEffect(() => {
    if (!ticketId || !userId || !enabled) return;
    let active = true;
    let subscribed = false;
    let socket: Socket | null = null;
    let roomLease: ReturnType<typeof retainSupportRoom> | null = null;
    let lastSentAt = 0;
    let lastSent = false;
    let currentGeneration = 0;
    let senderFlight = false;
    let queuedValue: boolean | null = null;
    let remoteTimer: ReturnType<typeof setTimeout> | undefined;
    let idleTimer: ReturnType<typeof setTimeout> | undefined;
    let subscribeTimer: ReturnType<typeof setTimeout> | undefined;
    const scope = authRequestScope();
    const current = () => active && scope === authRequestScope();
    const authorRole = admin ? 'SUPPORT' : 'REQUESTER';

    const transmit = async (value: boolean): Promise<void> => {
      if (!current() || !subscribed) return;
      if (senderFlight) {
        queuedValue = value;
        return;
      }
      if (lastSent === value && (!value || Date.now() - lastSentAt < TYPING_RENEW_MS)) return;
      senderFlight = true;
      const generation = currentGeneration;
      lastSent = value;
      lastSentAt = Date.now();
      try {
        const ack = await sendSupportTyping({ ticketId, authorRole, isTyping: value });
        if (!ack.ok && current() && generation === currentGeneration) lastSent = false;
      } finally {
        if (generation === currentGeneration) {
          senderFlight = false;
          const next = queuedValue;
          queuedValue = null;
          if (next !== null && current()) void transmit(next);
        }
      }
    };
    update.current = (value) => {
      clearTimeout(idleTimer);
      void transmit(value);
      if (value) idleTimer = setTimeout(() => void transmit(false), TYPING_IDLE_MS);
    };

    const onEvent = (event: RealtimeEvent) => {
      if (
        !current() ||
        !subscribed ||
        !event ||
        event.v !== 1 ||
        event.type !== 'support.typing' ||
        (event.userId !== null && event.userId !== userId) ||
        typeof event.actorUserId !== 'string' ||
        event.actorUserId === userId
      )
        return;
      const payload = event.payload as Partial<SupportTypingPayload> | null;
      if (
        !payload ||
        payload.ticketId !== ticketId ||
        payload.authorRole === authorRole ||
        !['REQUESTER', 'SUPPORT'].includes(payload.authorRole ?? '') ||
        typeof payload.isTyping !== 'boolean'
      )
        return;
      clearTimeout(remoteTimer);
      if (!payload.isTyping) {
        setRemote(null);
        return;
      }
      const expiresAt = Date.parse(payload.expiresAt ?? '');
      const ttl = Math.min(MAX_TYPING_TTL_MS, expiresAt - Date.now());
      if (!Number.isFinite(ttl) || ttl <= 0) {
        setRemote(null);
        return;
      }
      setRemote({ ticketId, userId, expiresAt: Date.now() + ttl });
      remoteTimer = setTimeout(() => setRemote(null), ttl);
    };
    const removeSocketListener = () => {
      socket?.off('realtime.event', onEvent);
      socket = null;
      roomLease?.release();
      roomLease = null;
    };
    const unsubscribe = subscribeRealtimeSocket((readySocket) => {
      currentGeneration += 1;
      const generation = currentGeneration;
      removeSocketListener();
      clearTimeout(remoteTimer);
      clearTimeout(subscribeTimer);
      subscribed = false;
      lastSent = false;
      senderFlight = false;
      queuedValue = null;
      setRemote(null);
      setConnection(null);
      if (!current() || !readySocket) return;
      socket = readySocket;
      const lease = retainSupportRoom(readySocket, ticketId);
      roomLease = lease;
      socket.on('realtime.event', onEvent);
      const subscribe = async (attempt = 0) => {
        const ack = await lease.join();
        if (!current() || generation !== currentGeneration) return;
        if (ack.ok) {
          subscribed = true;
          setConnection({ ticketId, userId });
        } else if (attempt < 2 && ['REALTIME_RATE_LIMIT', 'ACK_TIMEOUT'].includes(ack.code ?? '')) {
          subscribeTimer = setTimeout(() => void subscribe(attempt + 1), 1_000);
        }
      };
      void subscribe();
    });
    return () => {
      // Stop on send/blur through setTyping(false), and on navigation here.
      // If the identity changed, its old socket loses authority; the TTL also
      // prevents an interrupted close or disconnect from leaving typing stuck.
      if (current() && subscribed && lastSent)
        void sendSupportTyping({ ticketId, authorRole, isTyping: false });
      active = false;
      update.current = () => {};
      clearTimeout(remoteTimer);
      clearTimeout(idleTimer);
      clearTimeout(subscribeTimer);
      removeSocketListener();
      unsubscribe();
    };
  }, [ticketId, userId, admin, enabled]);

  const setTyping = useCallback((value: boolean) => update.current(value), []);
  return {
    typing: Boolean(
      enabled &&
      remote?.ticketId === ticketId &&
      remote?.userId === userId &&
      remote.expiresAt > Date.now(),
    ),
    connected: Boolean(
      enabled && connection?.ticketId === ticketId && connection?.userId === userId,
    ),
    setTyping,
  };
}
