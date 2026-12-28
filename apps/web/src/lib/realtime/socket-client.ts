import { nativeRuntime } from '../../runtime/environment';
import { io, type Socket } from 'socket.io-client';
import { currentTechnicalApplication } from '../technical/technical-events';
import type {
  RealtimeConnectionAck,
  RealtimeEvent,
  SupportTypingRequest,
} from '@homeservicemarketplace/contracts';
import { authRequestScope } from '../auth-session-boundary';
import { observeDirectTransport } from '../direct-transport';

// Sprint 7.0 (refined) — thin Socket.IO client wrapper.
//
// Resolves the realtime URL from the same VITE_API_URL the REST
// surface uses (sockets share the API origin in production behind
// a TLS-terminating proxy). The auth token flows over the handshake
// `auth.token` field — the same access token cookie the REST 401
// interceptor would refresh, surfaced here through getToken().
//
// The wrapper is intentionally small:
//   - one shared socket instance per page (open/close pair)
//   - emitToRoom is server-only (the client never names a room)
//   - on('realtime.event') is the single event the React hook listens
//     to for query invalidation
//
// Durable mutations stay on REST. Client emits request authorized subscriptions,
// publish short-lived typing hints or signal an in-app voice call. They never
// carry message text or audio samples.

let activeSocket: Socket | null = null;
let clearActiveHandshake: (() => void) | null = null;
let activeReady = false;
const readinessListeners = new Set<(socket: Socket | null) => void>();

function publishReadiness(socket: Socket | null): void {
  activeReady = socket !== null;
  for (const listener of readinessListeners) listener(socket);
}

export function isRealtimeSocketReady(): boolean {
  return activeReady && activeSocket?.connected === true;
}

/** Observes the single page-owned connection. No hook opens a second socket. */
export function subscribeRealtimeSocket(listener: (socket: Socket | null) => void): () => void {
  readinessListeners.add(listener);
  listener(isRealtimeSocketReady() ? activeSocket : null);
  return () => {
    readinessListeners.delete(listener);
  };
}

function resolveSocketUrl(): string {
  const fromEnv = import.meta.env.VITE_API_URL?.trim();
  if (fromEnv) return fromEnv;
  if (import.meta.env.DEV) return 'http://localhost:4000';
  throw new Error('VITE_API_URL is required for the realtime socket in production builds');
}

export interface OpenRealtimeSocketOptions {
  // Authoritative source of the access token used in the WS handshake.
  // The hook re-evaluates this each `connect` so a token rotation
  // surfaces on the next reconnect.
  getToken(): string | null;
  // Optional override (tests / local probes).
  url?: string;
  onConnect?: () => void;
  onReady?: (ack: RealtimeConnectionAck) => void;
  onDisconnect?: (reason: string) => void;
  onConnectError?: (error: Error & { data?: { code?: string } }) => void;
  onEvent?: (event: RealtimeEvent) => void;
  onPolicy?: (value: unknown) => void;
  onRecovery?: () => void;
}

export function openRealtimeSocket(opts: OpenRealtimeSocketOptions): Socket {
  closeRealtimeSocket();
  let reconnect = false;
  const sock = io(opts.url ?? resolveSocketUrl(), {
    autoConnect: false,
    // One owner of retry/backoff: the authenticated recovery hook. Running
    // Socket.IO's loop as well would double retries during an outage.
    reconnection: false,
    timeout: 10_000,
    // WebSocket-only needs no sticky-session routing. The optional polling
    // upgrade mode requires the proxy's documented sticky-session policy.
    transports:
      import.meta.env.VITE_REALTIME_TRANSPORTS === 'polling,websocket'
        ? ['polling', 'websocket']
        : ['websocket'],
    withCredentials: !nativeRuntime,
    // Socket.IO invokes an auth *callback*. Returning an object here leaves
    // the namespace handshake waiting forever (including cookie sessions).
    auth: (callback) => {
      const packet = {
        token: opts.getToken() ?? '',
        application: currentTechnicalApplication(),
        reconnect,
      };
      reconnect = true;
      callback(packet);
    },
  });

  let handshakeTimer: ReturnType<typeof setTimeout> | undefined;
  let ready = false;
  const scope = authRequestScope();
  const connectionFailure = (code: 'NETWORK_ERROR' | 'REQUEST_TIMEOUT') => {
    if (activeSocket === sock && scope === authRequestScope())
      observeDirectTransport('realtime_connection').report(code);
  };
  clearActiveHandshake = () => {
    clearTimeout(handshakeTimer);
    ready = false;
  };
  sock.on('connect', () => {
    ready = false;
    clearTimeout(handshakeTimer);
    handshakeTimer = setTimeout(() => {
      connectionFailure('REQUEST_TIMEOUT');
      opts.onConnectError?.(
        Object.assign(new Error('Realtime authorization timed out'), {
          data: { code: 'ACK_TIMEOUT' },
        }),
      );
      sock.disconnect();
    }, 5_000);
    opts.onConnect?.();
  });
  sock.on('connection.ack', (value: unknown) => {
    const ack = value as Partial<RealtimeConnectionAck> | null;
    if (
      !ack ||
      typeof ack.userId !== 'string' ||
      ack.userId.length > 128 ||
      !Array.isArray(ack.joinedRooms) ||
      ack.joinedRooms.length > 40 ||
      !ack.joinedRooms.every((room) => typeof room === 'string' && room.length <= 128)
    ) {
      connectionFailure('NETWORK_ERROR');
      sock.disconnect();
      return;
    }
    ready = true;
    clearTimeout(handshakeTimer);
    opts.onReady?.(ack as RealtimeConnectionAck);
    if (activeSocket === sock && sock.connected) publishReadiness(sock);
  });
  sock.on('disconnect', (reason) => {
    ready = false;
    clearTimeout(handshakeTimer);
    // Both endpoints can disconnect deliberately (role change, logout, room recycling).
    if (reason === 'ping timeout') connectionFailure('REQUEST_TIMEOUT');
    else if (reason === 'transport error' || reason === 'transport close')
      connectionFailure('NETWORK_ERROR');
    if (activeSocket === sock) publishReadiness(null);
    opts.onDisconnect?.(reason);
  });
  sock.on('connect_error', (error) => {
    connectionFailure('NETWORK_ERROR');
    opts.onConnectError?.(error);
  });
  sock.on('realtime.recover', () => {
    if (ready && activeSocket === sock && sock.connected) opts.onRecovery?.();
  });
  sock.on('realtime.policy', (value: unknown) => {
    if (ready && activeSocket === sock && sock.connected) opts.onPolicy?.(value);
  });
  sock.on('realtime.event', (event: RealtimeEvent) => {
    if (ready) opts.onEvent?.(event);
  });

  activeSocket = sock;
  sock.connect();
  return sock;
}

export function closeRealtimeSocket(): void {
  publishReadiness(null);
  clearActiveHandshake?.();
  clearActiveHandshake = null;
  if (activeSocket) {
    activeSocket.removeAllListeners();
    activeSocket.disconnect();
    activeSocket = null;
  }
}

export function getActiveSocket(): Socket | null {
  return activeSocket;
}

// Outbound `subscribe:conversation` ack — server runs the participant
// gate before joining the conversation room. Returns the server's ack
// payload; callers fall back to polling if the server refuses.
export interface SubscribeConversationAck {
  ok: boolean;
  room?: string;
  code?: string;
}

export async function subscribeToConversation(
  conversationId: string,
): Promise<SubscribeConversationAck> {
  const sock = activeSocket;
  if (!sock || !sock.connected) return { ok: false, code: 'NOT_CONNECTED' };
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(conversationId)) {
    return { ok: false, code: 'INVALID_CONVERSATION' };
  }
  return acknowledgedCommand(sock, 'subscribe:conversation', { conversationId });
}

export function subscribeToSupportTicket(
  ticketId: string,
  socket?: Socket,
): Promise<SubscribeConversationAck> {
  return supportCommand('subscribe:support', { ticketId }, socket);
}

export function unsubscribeFromSupportTicket(
  ticketId: string,
  socket?: Socket,
): Promise<SubscribeConversationAck> {
  return supportCommand('unsubscribe:support', { ticketId }, socket);
}

export function sendSupportTyping(input: SupportTypingRequest): Promise<SubscribeConversationAck> {
  return supportCommand('support:typing', input);
}

function supportCommand(
  event: string,
  input: { ticketId: string },
  expectedSocket?: Socket,
): Promise<SubscribeConversationAck> {
  const socket = expectedSocket ?? activeSocket;
  // A lease always releases its original socket, never a new account's one.
  // Leaving an old room grants nothing; joining/typing still requires the
  // current page connection's completed authorization handshake.
  if (
    !socket?.connected ||
    (!(event === 'unsubscribe:support' && expectedSocket) &&
      (socket !== activeSocket || !isRealtimeSocketReady()))
  )
    return Promise.resolve({ ok: false, code: 'NOT_CONNECTED' });
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(input.ticketId))
    return Promise.resolve({ ok: false, code: 'INVALID_TICKET' });
  return acknowledgedCommand(socket, event, input);
}

function acknowledgedCommand(
  socket: Socket,
  event: string,
  input: { ticketId: string } | { conversationId: string },
): Promise<SubscribeConversationAck> {
  const transport = observeDirectTransport('realtime_delivery');
  return new Promise((resolve) => {
    // A disconnect fails all outstanding callbacks. Its single connection report
    // already covers those commands. Business refusals are valid acknowledgements.
    socket
      .timeout(5_000)
      .emit(event, input, (error: Error | null, ack?: SubscribeConversationAck) => {
        if (socket === activeSocket && socket.connected && (error || !ack)) {
          transport.report(error ? 'REQUEST_TIMEOUT' : 'NETWORK_ERROR');
        }
        resolve(
          error ? { ok: false, code: 'ACK_TIMEOUT' } : (ack ?? { ok: false, code: 'NO_ACK' }),
        );
      });
  });
}
