import { hasStaffRole } from '@homeservicemarketplace/contracts';
import {
  ArgumentsHost,
  Catch,
  Logger,
  OnModuleDestroy,
  Optional,
  UseFilters,
  UnauthorizedException,
} from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
  WsException,
  BaseWsExceptionFilter,
} from '@nestjs/websockets';
import type { Server, Socket } from 'socket.io';
import type {
  RealtimeConnectionAck,
  RealtimeEvent,
  RealtimePolicy,
  SubscribeToConversationPayload,
  SubscribeToSupportTicketPayload,
  SupportTypingRequest,
  SupportTypingPayload,
  VoiceAck,
} from '@homeservicemarketplace/contracts';

import { AppConfigService } from '../../config/app-config.service';
import { SecurityEventsBus } from '../../shared/security-events/security-events.bus';
import { TokenService, AccessTokenClaims } from '../iam/authentication/services/token.service';
import { SessionValidationService } from '../iam/authentication/services/session-validation.service';
import { authCookieNames } from '../iam/authentication/helpers/cookies';
import { RealtimePolicyChannel } from './realtime-policy-channel';
import { RealtimeMetricsService } from './realtime-metrics.service';
import { VoiceChannel } from './voice-channel';
import { VoiceSignalingService } from './voice-signaling.service';
import { RealtimeIncidentReporter } from './realtime-incident-reporter';
import { ConversationParticipantGate } from './conversation-participant.gate';
import type { ConversationReceipt } from './conversation-participant.gate';
import {
  RealtimeIdentityResolver,
  hasAdminAccess,
  providerMayJoinMarketplaceRooms,
} from './realtime-identity.resolver';
import {
  MAX_REALTIME_CONNECTIONS_PER_INSTANCE,
  MAX_REALTIME_PAYLOAD_BYTES,
  realtimeOriginAllowed,
  realtimeTransport,
} from './realtime-socket.adapter';
import {
  SupportParticipantGate,
  SUPPORT_STAFF_ROOM,
  supportTicketRoom,
  hasSupportRead,
} from './support-participant.gate';

export const MAX_CONVERSATION_ROOMS = 32;
export const MAX_PENDING_REALTIME_DELIVERIES = 512;
export const MAX_PENDING_DELIVERIES_PER_SOCKET = 16;
export const MAX_SUPPORT_ROOMS = 8;
export const SUPPORT_TYPING_TTL_MS = 6_000;
const MAX_PENDING_DELIVERY_BYTES = 16 * 1024 * 1024;
const DELIVERY_CONCURRENCY = 8;
const BATCHED_DELIVERY_CONCURRENCY = 32;
const SESSION_RECHECK_INTERVAL_MS = 10_000;
const SESSION_RECHECK_BATCH = 64;
const LOCAL_LEASE_VALIDITY_MS = 30_000;
const INTERNAL_DELIVERY_EVENT = 'hsm.realtime.delivery.v1';

@Catch()
class GatewayExceptionFilter extends BaseWsExceptionFilter {
  private readonly log = new Logger('RealtimeGateway.exception');
  constructor(@Optional() private readonly incidents?: RealtimeIncidentReporter) {
    super();
  }

  catch(exception: unknown, host: ArgumentsHost): void {
    this.incidents?.capture('delivery', exception);
    const client = host.switchToWs().getClient<Socket>();
    const code =
      exception instanceof WsException
        ? ((exception.getError() as { code?: string })?.code ?? 'WS_ERROR')
        : 'WS_ERROR';
    if (!(exception instanceof WsException)) this.log.warn({ msg: 'gateway.exception' });
    client.emit('error', { code });
  }
}

interface SocketData {
  userId: string;
  sessionId: string;
  /** The ORIGINAL signed credential; never substitute the database's new jti. */
  jti: string;
  expiresAt: number;
  leaseValidUntil: number;
  roles: string[];
  permissions: string[];
  providerProfileId: string | null;
  providerStatus: string | null;
  joinedRooms: string[];
  providerConversationRooms?: string[];
  subscriptionBusy: boolean;
  subscriptionWindowAt: number;
  subscriptionCount: number;
  typingWindowAt: number;
  typingCount: number;
  typingBusy: boolean;
  pendingSupportJoin?: { ticketId: string; cancelled: boolean };
}

interface Delivery {
  client: Socket;
  room: string;
  event: RealtimeEvent;
  bytes: number;
  enqueuedAt: number;
}

export const userRoom = (userId: string): string => `user:${userId}`;
export const sessionRoom = (sessionId: string): string => `session:${sessionId}`;
export const providerRoom = (providerProfileId: string): string => `provider:${providerProfileId}`;
export const ADMIN_ROOM = 'admin';
export const providerConversationsRoom = (providerProfileId: string): string =>
  `provider-conversations:${providerProfileId}`;

/** REST remains the business authority. Server-side Redis delivery is an
 * internal signal: EACH receiving replica authorizes its local recipients
 * before writing a packet. Ordinary room broadcasts would bypass async auth
 * on the receiving replica after a missed revocation notification. */
@UseFilters(GatewayExceptionFilter)
@WebSocketGateway({ transports: ['websocket', 'polling'] })
export class RealtimeGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect, OnModuleDestroy
{
  private readonly log = new Logger(RealtimeGateway.name);
  private readonly clients = new Map<string, Socket>();
  private voice?: VoiceChannel;
  private policies?: RealtimePolicyChannel;
  private readonly pendingRecovery = new WeakSet<Socket>();
  private readonly expiryTimers = new Map<string, NodeJS.Timeout>();
  private readonly pendingBySocket = new Map<string, number>();
  private readonly busySockets = new Set<string>();
  private readonly deliveries: Delivery[] = [];
  private pendingBytes = 0;
  private activeDeliveries = 0;
  private pendingHandshakes = 0;
  private recheckTimer?: NodeJS.Timeout;
  private recheckRunning = false;

  @WebSocketServer()
  server!: Server;

  constructor(
    private readonly tokens: TokenService,
    private readonly config: AppConfigService,
    private readonly participantGate: ConversationParticipantGate,
    private readonly sessionValidation: SessionValidationService,
    private readonly identities: RealtimeIdentityResolver,
    private readonly securityEvents: SecurityEventsBus,
    private readonly supportGate: SupportParticipantGate,
    @Optional() private readonly calls?: VoiceSignalingService,
    @Optional() private readonly metrics?: RealtimeMetricsService,
    @Optional() private readonly incidents?: RealtimeIncidentReporter,
  ) {}

  afterInit(server: Server): void {
    this.server = server;
    this.metrics?.bind(server, this.config.get('REALTIME_SOCKET_IO'));
    const authenticated = async (client: Socket) => {
      if (!client.connected || !this.transportReady()) return false;
      try {
        await this.assertSocketSession(client);
        return client.connected && this.transportReady() && this.clients.get(client.id) === client;
      } catch (error) {
        this.rejectFailedDelivery(client, error);
        return false;
      }
    };
    this.policies = new RealtimePolicyChannel(server, this.clients, authenticated);
    if (this.calls) {
      this.voice = new VoiceChannel(
        this.calls,
        server,
        this.clients,
        authenticated,
        this.incidents,
      );
    }
    server.on(INTERNAL_DELIVERY_EVENT, (room: unknown, event: unknown) => {
      this.enqueueLocal(room, event);
    });
    this.subscribeToSecurityEvents();
    this.recheckTimer = setInterval(
      () => void this.recheckConnections(),
      SESSION_RECHECK_INTERVAL_MS,
    );
    this.recheckTimer.unref();
    if (!this.config.get('REALTIME_SOCKET_IO')) {
      this.log.log('Socket.IO disabled. Clients use REST recovery.');
    } else if (!this.transportReady()) {
      this.log.warn('Socket.IO transport unavailable. Clients use REST recovery.');
    } else if (!this.config.get('FRONTEND_URL') && !this.config.get('CORS_ORIGINS')?.length) {
      this.log.warn('Socket.IO has no allowed browser origin. Set FRONTEND_URL or CORS_ORIGINS.');
    } else {
      this.log.log('Socket.IO transport ready for authenticated handshakes.');
    }
  }

  onModuleDestroy(): void {
    if (this.recheckTimer) clearInterval(this.recheckTimer);
    for (const timer of this.expiryTimers.values()) clearTimeout(timer);
    this.expiryTimers.clear();
    for (const client of this.clients.values()) {
      this.metrics?.disconnected(client);
      client.disconnect(true);
    }
    this.clients.clear();
    this.deliveries.length = 0;
    this.pendingBytes = 0;
    this.pendingBySocket.clear();
  }

  private subscribeToSecurityEvents(): void {
    this.securityEvents.onSessionRevoked(async ({ sessionId }) => {
      await this.disconnectRoom(sessionRoom(sessionId));
    });
    this.securityEvents.onAllSessionsRevoked(async ({ userId }) => {
      await this.disconnectRoom(userRoom(userId));
    });
    this.securityEvents.onRolesChanged(async ({ userId }) => {
      await this.disconnectRoom(userRoom(userId));
    });
    this.securityEvents.onProviderStatusChanged(async ({ providerProfileId, status }) => {
      if (providerMayJoinMarketplaceRooms(status)) return;
      await this.leaveRoom(providerRoom(providerProfileId));
      await this.leaveProviderConversations(providerProfileId);
    });
  }

  private async disconnectRoom(room: string): Promise<void> {
    if (!this.server) return;
    try {
      await this.server.in(room).disconnectSockets(true);
    } catch {
      // The mutation already committed. Per-delivery DB auth is the backstop.
      this.incidents?.capture('delivery');
      this.log.warn({ msg: 'socket.room.disconnect.failed' });
    }
  }

  private async leaveProviderConversations(providerProfileId: string): Promise<void> {
    if (!this.server) return;
    const marker = providerConversationsRoom(providerProfileId);
    try {
      const sockets = await this.server.in(marker).fetchSockets();
      for (const socket of sockets) {
        const data = socket.data as Partial<SocketData>;
        for (const room of data.providerConversationRooms ?? []) await socket.leave(room);
        await socket.leave(marker);
      }
    } catch {
      this.incidents?.capture('delivery');
      this.log.warn({ msg: 'socket.provider-conversations.leave.failed' });
    }
  }

  private async leaveRoom(room: string): Promise<void> {
    if (!this.server) return;
    try {
      await this.server.in(room).socketsLeave(room);
    } catch {
      this.incidents?.capture('delivery');
      this.log.warn({ msg: 'socket.room.leave.failed' });
    }
  }

  private transportReady(): boolean {
    return Boolean(
      this.config.get('REALTIME_SOCKET_IO') && realtimeTransport(this.server)?.isReady(),
    );
  }

  async handleConnection(client: Socket): Promise<void> {
    if (!this.config.get('REALTIME_SOCKET_IO')) return this.reject(client, 'REALTIME_DISABLED');
    if (!this.transportReady()) return this.reject(client, 'REALTIME_UNAVAILABLE');
    if (
      !realtimeOriginAllowed(
        this.config,
        client.handshake.headers.origin,
        Boolean(client.handshake.headers.cookie),
      )
    ) {
      return this.reject(client, 'AUTH_INVALID_CREDENTIALS');
    }
    this.metrics?.handshake(client);
    // Increment before the first await so concurrent handshakes cannot evade
    // the per-process budget while their database checks are in flight.
    if (this.clients.size + this.pendingHandshakes >= MAX_REALTIME_CONNECTIONS_PER_INSTANCE) {
      return this.reject(client, 'REALTIME_CONNECTION_LIMIT');
    }
    this.pendingHandshakes += 1;
    try {
      await this.establishConnection(client);
    } catch {
      this.reject(client, 'AUTH_INVALID_CREDENTIALS');
    } finally {
      this.pendingHandshakes -= 1;
    }
  }

  private async establishConnection(client: Socket): Promise<void> {
    const token = extractAccessToken(client, authCookieNames(this.config).access);
    if (!token || token.length > 8_192) throw new Error('Invalid credential');
    const claims: AccessTokenClaims = this.tokens.verifyAccessToken(token);
    if (
      !claims?.sub ||
      !claims.sid ||
      !claims.jti ||
      !Number.isSafeInteger(claims.exp) ||
      claims.exp * 1000 <= Date.now()
    ) {
      throw new Error('Invalid credential');
    }
    await this.sessionValidation.assertSessionActive({
      userId: claims.sub,
      sessionId: claims.sid,
      jti: claims.jti,
    });
    const identity = await this.identities.resolve(claims.sub);
    // Current technical-only membership stays in the isolated console. Dual
    // administrators still need fresh permissions before joining admin rooms.
    if (hasStaffRole(claims.roles ?? []) || isIsolatedSession(identity.roles))
      throw new Error('Forbidden isolated session');
    const transport = realtimeTransport(this.server);
    if (!transport?.isReady()) return this.reject(client, 'REALTIME_UNAVAILABLE');
    if (!(await transport.reserve(claims.sub, client.id))) {
      return this.reject(
        client,
        transport.isReady() ? 'REALTIME_CONNECTION_LIMIT' : 'REALTIME_UNAVAILABLE',
      );
    }

    const data: SocketData = {
      userId: claims.sub,
      sessionId: claims.sid,
      jti: claims.jti,
      expiresAt: claims.exp * 1000,
      leaseValidUntil: Date.now() + LOCAL_LEASE_VALIDITY_MS,
      roles: identity.roles,
      permissions: identity.permissions,
      providerProfileId: identity.providerProfileId,
      providerStatus: identity.providerStatus,
      joinedRooms: [],
      subscriptionBusy: false,
      subscriptionWindowAt: Date.now(),
      subscriptionCount: 0,
      typingWindowAt: Date.now(),
      typingCount: 0,
      typingBusy: false,
    };
    client.data = data;
    try {
      // Close the rotation/logout race while the role/grant and reservation
      // lookups were pending. Every later packet independently checks again.
      await this.assertSocketSession(client);
      if (!client.connected || !this.transportReady()) throw new Error('Connection unavailable');
      const join = async (room: string): Promise<void> => {
        await client.join(room);
        data.joinedRooms.push(room);
      };
      await join(userRoom(data.userId));
      await join(sessionRoom(data.sessionId));
      if (identity.providerProfileId && identity.mayViewMarketplace) {
        await join(providerRoom(identity.providerProfileId));
      }
      if (hasAdminAccess(identity.roles, identity.permissions)) await join(ADMIN_ROOM);
      if (hasSupportRead(identity.roles, identity.permissions)) await join(SUPPORT_STAFF_ROOM);
      if (!client.connected || !this.transportReady()) throw new Error('Connection unavailable');
      this.clients.set(client.id, client);
      this.metrics?.connected(client);
      const timer = setTimeout(
        () => this.reject(client, 'AUTH_INVALID_CREDENTIALS'),
        Math.min(data.expiresAt - Date.now(), 2_147_483_647),
      );
      timer.unref();
      this.expiryTimers.set(client.id, timer);
      const ack: RealtimeConnectionAck & {
        recovery: { mode: 'rest'; required: true; maxWindow: number };
      } = {
        userId: data.userId,
        joinedRooms: data.joinedRooms,
        recovery: { mode: 'rest', required: true, maxWindow: 200 },
      };
      client.emit('connection.ack', ack);
    } catch (error) {
      if (client.connected) this.incidents?.capture('connection', error);
      await transport.release(data.userId, client.id);
      this.reject(client, 'AUTH_INVALID_CREDENTIALS');
    }
  }

  private reject(client: Socket, code: string): void {
    if (code === 'REALTIME_BACKPRESSURE') this.incidents?.capture('delivery');
    client.emit('error', { code });
    client.disconnect(true);
    this.handleDisconnect(client);
  }

  private rejectFailedDelivery(client: Socket, error: unknown) {
    this.incidents?.capture('delivery', error);
    const code = 'AUTH_INVALID_CREDENTIALS';
    this.reject(client, code);
    return { ok: false, code } as const;
  }

  private rejectFailedRecheck(client: Socket, error: unknown): void {
    if (!this.isCurrent(client)) return;
    this.incidents?.capture('connection', error);
    this.reject(client, 'AUTH_INVALID_CREDENTIALS');
  }

  handleDisconnect(client: Socket): void {
    this.clients.delete(client.id);
    this.metrics?.disconnected(client);
    this.voice?.disconnect(client);
    const timer = this.expiryTimers.get(client.id);
    if (timer) clearTimeout(timer);
    this.expiryTimers.delete(client.id);
    const data = client.data as Partial<SocketData> | undefined;
    if (data?.userId) {
      void realtimeTransport(this.server)
        ?.release(data.userId, client.id)
        .catch(() => undefined);
    }
  }

  private async assertSocketSession(client: Socket): Promise<void> {
    const data = client.data as Partial<SocketData> | undefined;
    if (
      !data?.userId ||
      !data.sessionId ||
      !data.jti ||
      !data.expiresAt ||
      data.expiresAt <= Date.now() ||
      !data.leaseValidUntil ||
      data.leaseValidUntil <= Date.now()
    ) {
      throw new UnauthorizedException();
    }
    await this.sessionValidation.assertSessionActive({
      userId: data.userId,
      sessionId: data.sessionId,
      jti: data.jti,
    });
    // A database wait can cross a deadline before the event-loop timer runs.
    // Recheck the signed deadline immediately after that asynchronous gate.
    if (data.expiresAt <= Date.now() || data.leaseValidUntil <= Date.now()) {
      throw new UnauthorizedException();
    }
  }

  @SubscribeMessage('voice.command')
  async handleVoiceCommand(
    @ConnectedSocket() client: Socket,
    @MessageBody() input: unknown,
  ): Promise<VoiceAck> {
    if (!this.voice || !this.transportReady()) return { ok: false, code: 'UNAVAILABLE' };
    return this.voice.handle(client, input);
  }

  @SubscribeMessage('subscribe:conversation')
  async handleSubscribeConversation(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: SubscribeToConversationPayload,
  ): Promise<{ ok: true; room: string } | { ok: false; code: string }> {
    const data = client.data as SocketData | undefined;
    if (!data?.userId || !data.sessionId || !data.jti) {
      throw new WsException({ code: 'AUTH_INVALID_CREDENTIALS' });
    }
    if (!this.transportReady()) return { ok: false, code: 'REALTIME_UNAVAILABLE' };
    const conversationId = body?.conversationId;
    if (!validRoomId(conversationId)) {
      return { ok: false, code: 'VALIDATION_ERROR' };
    }
    if (Date.now() - data.subscriptionWindowAt >= 60_000) {
      data.subscriptionWindowAt = Date.now();
      data.subscriptionCount = 0;
    }
    if (data.subscriptionBusy || data.subscriptionCount >= 60) {
      return { ok: false, code: 'REALTIME_RATE_LIMIT' };
    }
    const room = `conversation:${conversationId}`;
    if (
      !client.rooms.has(room) &&
      data.joinedRooms.filter((name) => name.startsWith('conversation:')).length >=
        MAX_CONVERSATION_ROOMS
    ) {
      return { ok: false, code: 'REALTIME_ROOM_LIMIT' };
    }
    data.subscriptionCount += 1;
    data.subscriptionBusy = true;
    try {
      await this.assertSocketSession(client);
      const receipt = await this.conversationReceipt(data.userId, conversationId);
      if (!receipt.allowed) return { ok: false, code: 'FORBIDDEN' };
      await this.assertSocketSession(client);
      if (!client.connected || !this.transportReady())
        return { ok: false, code: 'REALTIME_UNAVAILABLE' };
      await client.join(room);
      if (!data.joinedRooms.includes(room)) data.joinedRooms.push(room);
      if (receipt.side === 'PROVIDER' && receipt.providerProfileId) {
        const rooms = (data.providerConversationRooms ??= []);
        if (!rooms.includes(room)) rooms.push(room);
        await client.join(providerConversationsRoom(receipt.providerProfileId));
      }
      return { ok: true, room };
    } catch (error) {
      return this.rejectFailedDelivery(client, error);
    } finally {
      data.subscriptionBusy = false;
    }
  }

  @SubscribeMessage('subscribe:support')
  async handleSubscribeSupport(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: SubscribeToSupportTicketPayload,
  ): Promise<{ ok: boolean; room?: string; code?: string }> {
    const data = client.data as SocketData | undefined;
    if (!data?.userId) return { ok: false, code: 'AUTH_INVALID_CREDENTIALS' };
    if (!this.transportReady()) return { ok: false, code: 'REALTIME_UNAVAILABLE' };
    if (!validRoomId(body?.ticketId)) return { ok: false, code: 'VALIDATION_ERROR' };
    if (Date.now() - data.subscriptionWindowAt >= 60_000) {
      data.subscriptionWindowAt = Date.now();
      data.subscriptionCount = 0;
    }
    if (data.subscriptionBusy || data.subscriptionCount >= 60)
      return { ok: false, code: 'REALTIME_RATE_LIMIT' };
    const room = supportTicketRoom(body.ticketId);
    if (
      !client.rooms.has(room) &&
      data.joinedRooms.filter((name) => name.startsWith('support:ticket:')).length >=
        MAX_SUPPORT_ROOMS
    )
      return { ok: false, code: 'REALTIME_ROOM_LIMIT' };
    data.subscriptionBusy = true;
    data.subscriptionCount += 1;
    const pendingJoin = { ticketId: body.ticketId, cancelled: false };
    data.pendingSupportJoin = pendingJoin;
    try {
      await this.assertSocketSession(client);
      if (!(await this.supportGate.mayRead(data.userId, body.ticketId)))
        return { ok: false, code: 'FORBIDDEN' };
      await this.assertSocketSession(client);
      if (!client.connected || !this.transportReady())
        return { ok: false, code: 'REALTIME_UNAVAILABLE' };
      if (pendingJoin.cancelled) return { ok: false, code: 'SUBSCRIPTION_CANCELLED' };
      await client.join(room);
      if (pendingJoin.cancelled) {
        await client.leave(room);
        return { ok: false, code: 'SUBSCRIPTION_CANCELLED' };
      }
      if (!data.joinedRooms.includes(room)) data.joinedRooms.push(room);
      return { ok: true, room };
    } catch (error) {
      return this.rejectFailedDelivery(client, error);
    } finally {
      if (data.pendingSupportJoin === pendingJoin) data.pendingSupportJoin = undefined;
      data.subscriptionBusy = false;
    }
  }

  @SubscribeMessage('unsubscribe:support')
  async handleUnsubscribeSupport(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: SubscribeToSupportTicketPayload,
  ): Promise<{ ok: boolean }> {
    if (!validRoomId(body?.ticketId)) return { ok: false };
    const room = supportTicketRoom(body.ticketId);
    const data = client.data as Partial<SocketData>;
    // A client may navigate away before authorization/ACK completes. Cancel
    // that pending join as well as an already joined room, so a late DB result
    // cannot consume a room slot after the client has released it.
    if (data.pendingSupportJoin?.ticketId === body.ticketId)
      data.pendingSupportJoin.cancelled = true;
    await client.leave(room);
    if (data.joinedRooms) data.joinedRooms = data.joinedRooms.filter((entry) => entry !== room);
    return { ok: true };
  }

  @SubscribeMessage('support:typing')
  async handleSupportTyping(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: SupportTypingRequest,
  ): Promise<{ ok: boolean; code?: string }> {
    const data = client.data as SocketData | undefined;
    if (!data?.userId) return { ok: false, code: 'AUTH_INVALID_CREDENTIALS' };
    if (!this.transportReady()) return { ok: false, code: 'REALTIME_UNAVAILABLE' };
    if (
      !validRoomId(body?.ticketId) ||
      typeof body.isTyping !== 'boolean' ||
      !['REQUESTER', 'SUPPORT'].includes(body.authorRole)
    )
      return { ok: false, code: 'VALIDATION_ERROR' };
    const room = supportTicketRoom(body.ticketId);
    if (!client.rooms.has(room)) return { ok: false, code: 'FORBIDDEN' };
    if (Date.now() - data.typingWindowAt >= 10_000) {
      data.typingWindowAt = Date.now();
      data.typingCount = 0;
    }
    if (data.typingBusy || data.typingCount >= 20)
      return { ok: false, code: 'REALTIME_RATE_LIMIT' };
    data.typingCount += 1;
    data.typingBusy = true;
    try {
      await this.assertSocketSession(client);
      if (!(await this.supportGate.mayType(data.userId, body.ticketId, body.authorRole)))
        return { ok: false, code: 'FORBIDDEN' };
      await this.assertSocketSession(client);
      if (!client.connected || !this.transportReady())
        return { ok: false, code: 'REALTIME_UNAVAILABLE' };
      const event: RealtimeEvent<SupportTypingPayload> = {
        v: 1,
        type: 'support.typing',
        userId: null,
        actorUserId: data.userId,
        occurredAt: new Date().toISOString(),
        payload: {
          ticketId: body.ticketId,
          authorRole: body.authorRole,
          isTyping: body.isTyping,
          expiresAt: new Date(Date.now() + SUPPORT_TYPING_TTL_MS).toISOString(),
        },
      };
      this.emitToRoom(room, event);
      return { ok: true };
    } catch (error) {
      return this.rejectFailedDelivery(client, error);
    } finally {
      data.typingBusy = false;
    }
  }

  /** Also used by the bounded SSE stream. Identity comes from its authenticated
   * request, never an event recipient or a client-supplied room. */
  async mayReceiveEvent(userId: string, room: string, event: RealtimeEvent): Promise<boolean> {
    if (event.userId !== null && event.userId !== userId) return false;
    if (event.type === 'annual.payments.changed') {
      const hint = event.payload as { countChanged?: unknown } | null;
      if (
        room !== ADMIN_ROOM ||
        event.userId !== null ||
        event.actorUserId != null ||
        typeof hint?.countChanged !== 'boolean' ||
        Object.keys(hint).length !== 1
      )
        return false;
      const identity = await this.identities.resolve(userId);
      return hasAdminAccess(identity.roles, identity.permissions);
    }
    if (event.type === 'resource.changed') {
      const payload = event.payload as { domain?: unknown } | null;
      return (
        room === userRoom(userId) &&
        event.userId === userId &&
        !!payload &&
        Object.keys(payload).length === 1 &&
        typeof payload.domain === 'string' &&
        ['jobs', 'notifications', 'chat', 'capabilities'].includes(payload.domain)
      );
    }
    if (room === SUPPORT_STAFF_ROOM) {
      const identity = await this.identities.resolve(userId);
      return (
        event.type === 'support.ticket.updated' &&
        hasSupportRead(identity.roles, identity.permissions)
      );
    }
    if (event.type === 'support.typing') {
      const value = event.payload as Partial<SupportTypingPayload> | null;
      if (
        !value ||
        !validRoomId(value.ticketId) ||
        room !== supportTicketRoom(value.ticketId) ||
        typeof value.isTyping !== 'boolean' ||
        !['REQUESTER', 'SUPPORT'].includes(value.authorRole ?? '') ||
        typeof event.actorUserId !== 'string' ||
        typeof value.expiresAt !== 'string'
      )
        return false;
      const expiresAt = Date.parse(value.expiresAt);
      if (!(expiresAt > Date.now() && expiresAt <= Date.now() + SUPPORT_TYPING_TTL_MS))
        return false;
      return (
        (await this.supportGate.mayRead(userId, value.ticketId)) &&
        (await this.supportGate.mayType(event.actorUserId, value.ticketId, value.authorRole!))
      );
    }
    if (event.type === 'support.ticket.updated') {
      const ticketId = (event.payload as { ticketId?: unknown } | null)?.ticketId;
      return (
        room === userRoom(userId) &&
        event.userId === userId &&
        validRoomId(ticketId) &&
        this.supportGate.mayRead(userId, ticketId)
      );
    }
    if (event.type === 'message.created' || room.startsWith('conversation:')) {
      const id = conversationDeliveryId(room, event);
      return id !== null && (await this.conversationReceipt(userId, id)).allowed;
    }
    if (room === ADMIN_ROOM) {
      const identity = await this.identities.resolve(userId);
      return (
        event.type === 'provider.status_changed' &&
        hasAdminAccess(identity.roles, identity.permissions)
      );
    }
    if (room.startsWith('provider:')) {
      const identity = await this.identities.resolve(userId);
      return identity.providerProfileId === room.slice(9) && identity.mayViewMarketplace;
    }
    if (room !== userRoom(userId) || event.userId !== userId) return false;
    if (event.type === 'request.available')
      return (await this.identities.resolve(userId)).mayViewMarketplace;
    // Notifications remain the owner's durable feed, including decisions that
    // explain lost provider access; this mirrors NotificationsController.
    return true;
  }

  private async conversationReceipt(
    userId: string,
    conversationId: string,
  ): Promise<ConversationReceipt> {
    const receipt = await this.participantGate.mayReceiveConversation(userId, conversationId);
    if (receipt.allowed && receipt.side === 'PROVIDER') {
      // Provider REST also requires the provider role. A current capability
      // cannot replace that role after it has been removed from the account.
      const identity = await this.identities.resolve(userId, 'roles');
      if (!identity.roles.includes('provider')) return { allowed: false };
    }
    return receipt;
  }

  emitPolicy(policy: RealtimePolicy): void {
    if (!this.transportReady()) return;
    try {
      this.policies?.publish(policy);
    } catch (error) {
      // The settings transaction already committed. REST recovers missed changes.
      this.incidents?.capture('delivery', error);
      this.log.warn({ msg: 'socket.policy.delivery.failed' });
    }
  }

  emitToRoom(room: string, event: RealtimeEvent): void {
    if (!this.transportReady()) return;
    const bytes = envelopeBytes(room, event);
    if (!bytes) return;
    this.enqueueRecipients(room, event, bytes);
    // serverSideEmit has no business acknowledgement: committed REST history
    // handles loss, duplicate delivery, process death and recovery.
    this.server.serverSideEmit(INTERNAL_DELIVERY_EVENT, room, event);
  }

  private enqueueLocal(room: unknown, event: unknown): void {
    if (!this.transportReady() || typeof room !== 'string') return;
    if (this.server.sockets?.adapter?.rooms?.has(room) === false) return;
    const bytes = envelopeBytes(room, event);
    if (bytes) this.enqueueRecipients(room, event as RealtimeEvent, bytes);
  }

  private enqueueRecipients(room: string, event: RealtimeEvent, bytes: number): void {
    // Socket.IO's local namespace already indexes rooms. Do not iterate every
    // user on each replica for a message that concerns only two accounts.
    // Always intersect membership with the fully authenticated socket map.
    const rooms = this.server.sockets?.adapter?.rooms;
    const members = rooms ? rooms.get(room) : this.clients.keys();
    if (!members) return;
    for (const id of members) {
      const client = this.clients.get(id);
      if (!client?.connected || !client.rooms.has(room)) continue;
      const pending = this.pendingBySocket.get(client.id) ?? 0;
      const pressure =
        pending >= MAX_PENDING_DELIVERIES_PER_SOCKET
          ? 'socket'
          : this.deliveries.length + this.activeDeliveries >= MAX_PENDING_REALTIME_DELIVERIES
            ? 'queue'
            : this.pendingBytes + bytes > MAX_PENDING_DELIVERY_BYTES
              ? 'bytes'
              : null;
      if (pressure) {
        this.metrics?.pressured(pressure);
        this.reject(client, 'REALTIME_BACKPRESSURE');
        continue;
      }
      this.pendingBySocket.set(client.id, pending + 1);
      this.pendingBytes += bytes;
      this.deliveries.push({ client, room, event, bytes, enqueuedAt: performance.now() });
    }
    this.drainDeliveries();
  }

  private drainDeliveries(): void {
    while (this.activeDeliveries < BATCHED_DELIVERY_CONCURRENCY) {
      const index = this.deliveries.findIndex(
        (delivery) => !this.busySockets.has(delivery.client.id),
      );
      if (index < 0) break;
      // Allow more independent sockets to share a fresh session, room or
      // role query. Keep the smaller limit for unbatched paths like support.
      // Never skip an earlier event on the same socket to fill these slots.
      const { type } = this.deliveries[index]!.event;
      if (
        this.activeDeliveries >= DELIVERY_CONCURRENCY &&
        type !== 'message.created' &&
        type !== 'notification.created' &&
        type !== 'resource.changed'
      )
        break;
      const delivery = this.deliveries.splice(index, 1)[0]!;
      this.busySockets.add(delivery.client.id);
      this.activeDeliveries += 1;
      void this.deliverAuthorized(delivery).finally(() => {
        this.activeDeliveries -= 1;
        this.busySockets.delete(delivery.client.id);
        this.pendingBytes = Math.max(0, this.pendingBytes - delivery.bytes);
        const remaining = (this.pendingBySocket.get(delivery.client.id) ?? 1) - 1;
        if (remaining <= 0) this.pendingBySocket.delete(delivery.client.id);
        else this.pendingBySocket.set(delivery.client.id, remaining);
        this.drainDeliveries();
      });
    }
  }

  private async deliverAuthorized({ client, room, event, enqueuedAt }: Delivery): Promise<void> {
    try {
      if (!client.connected || !this.transportReady() || !client.rooms.has(room)) return;
      const data = client.data as SocketData;
      if (!(await this.mayReceiveEvent(data.userId, room, event))) {
        // A typing packet can simply have expired, or its sender may have lost
        // assignment. Do not evict an otherwise authorized recipient for it.
        if (room !== userRoom(data.userId) && event.type !== 'support.typing')
          await client.leave(room);
        return;
      }
      // Last asynchronous gate before the packet: current DB session against
      // the original signed token, including access-token expiration.
      await this.assertSocketSession(client);
      if (!client.connected || !this.transportReady() || !client.rooms.has(room)) return;
      // A stalled transport must not accumulate private events or silently
      // miss durable changes in event-only mode. Queue one empty signal to
      // re-read authorized state after drain, coalescing any further misses.
      if (client.conn?.transport?.writable === false) {
        if (event.type !== 'support.typing' && !this.pendingRecovery.has(client)) {
          this.pendingRecovery.add(client);
          client.conn.once('drain', () => this.pendingRecovery.delete(client));
          client.emit('realtime.recover');
        }
        return;
      }
      client.volatile.emit('realtime.event', event);
      this.metrics?.delivered(performance.now() - enqueuedAt);
    } catch (error) {
      this.rejectFailedDelivery(client, error);
    }
  }

  private isCurrent(client: Socket): boolean {
    return client.connected && this.clients.get(client.id) === client;
  }

  private async recheckConnections(): Promise<void> {
    if (this.recheckRunning) return;
    this.recheckRunning = true;
    const started = performance.now();
    try {
      const clients = [...this.clients.values()];
      for (let offset = 0; offset < clients.length; offset += SESSION_RECHECK_BATCH) {
        const batch = clients.slice(offset, offset + SESSION_RECHECK_BATCH);
        // Keep renewal independent of the heavier grant projection. Group
        // sessions at the start of the wave and grants after Redis replies.
        await Promise.all(
          batch.map(async (client) => {
            if (!this.isCurrent(client)) return;
            try {
              const data = client.data as SocketData;
              const transport = realtimeTransport(this.server);
              if (!transport?.isReady() || !this.transportReady())
                return this.reject(client, 'REALTIME_UNAVAILABLE');
              await this.assertSocketSession(client);
              if (!this.isCurrent(client)) return;
              const requestedAt = Date.now();
              if (!(await transport.reserve(data.userId, client.id))) {
                return this.reject(client, 'REALTIME_CONNECTION_LIMIT');
              }
              if (!this.isCurrent(client)) {
                await transport.release(data.userId, client.id);
                return;
              }
              // Never revive an expired lease or advance beyond signed expiry.
              if (data.expiresAt <= Date.now() || data.leaseValidUntil <= Date.now()) {
                return this.reject(client, 'AUTH_INVALID_CREDENTIALS');
              }
              data.leaseValidUntil = Math.min(
                data.expiresAt,
                requestedAt + LOCAL_LEASE_VALIDITY_MS,
              );
            } catch (error) {
              this.rejectFailedRecheck(client, error);
            }
          }),
        );
        await Promise.all(
          batch.map(async (client) => {
            if (!this.isCurrent(client)) return;
            const data = client.data as SocketData;
            // Idle rechecks can remove privileged memberships, never grant
            // them. Every subscription and protected event still reads fresh
            // authority, including for personal and conversation rooms.
            const profileRoom = data.providerProfileId && providerRoom(data.providerProfileId);
            const needsGrants =
              client.rooms.has(ADMIN_ROOM) ||
              client.rooms.has(SUPPORT_STAFF_ROOM) ||
              (profileRoom && client.rooms.has(profileRoom));
            try {
              // Even personal-only sockets must enforce the same technical
              // account boundary when a role-change notification was missed.
              const identity = needsGrants ? await this.identities.resolve(data.userId) : null;
              const { roles } = identity ?? (await this.identities.resolve(data.userId, 'roles'));
              if (!this.isCurrent(client)) return;
              if (isIsolatedSession(roles)) return this.reject(client, 'AUTH_INVALID_CREDENTIALS');
              if (!identity) return;
              if (!hasAdminAccess(identity.roles, identity.permissions))
                await client.leave(ADMIN_ROOM);
              if (!hasSupportRead(identity.roles, identity.permissions))
                await client.leave(SUPPORT_STAFF_ROOM);
              if (
                profileRoom &&
                (data.providerProfileId !== identity.providerProfileId ||
                  !identity.mayViewMarketplace)
              )
                await client.leave(profileRoom);
            } catch (error) {
              this.rejectFailedRecheck(client, error);
            }
          }),
        );
      }
    } finally {
      this.recheckRunning = false;
      this.metrics?.rechecked(performance.now() - started);
    }
  }
}

function isIsolatedSession(roles: readonly string[]): boolean {
  return hasStaffRole(roles) || (roles.includes('technical') && !roles.includes('admin'));
}

// The conversation publisher sends message content only to the thread.
// Personal Socket.IO and SSE feeds receive an ID-only inbox refresh hint.
function conversationDeliveryId(room: string, event: Partial<RealtimeEvent>): string | null {
  if (event.type !== 'message.created') return null;
  const payload = event.payload as Partial<SubscribeToConversationPayload> | null;
  if (!payload || !validRoomId(payload.conversationId)) return null;
  const id = payload.conversationId;
  if (event.userId === null) return room === `conversation:${id}` ? id : null;
  if (!event.userId || room !== userRoom(event.userId)) return null;
  const keys = Object.keys(payload);
  return keys.length === 1 && keys[0] === 'conversationId' ? id : null;
}

function validRoomId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
}

function envelopeBytes(room: string, event: unknown): number {
  if (typeof room !== 'string' || room.length > 256 || !event || typeof event !== 'object')
    return 0;
  const envelope = event as Partial<RealtimeEvent>;
  if (envelope.v !== 1 || typeof envelope.type !== 'string') return 0;
  // Drop misrouted broadcasts before queueing. They say nothing about a
  // recipient's membership and must not evict an authorized subscriber.
  if (
    (room.startsWith('conversation:') || envelope.type === 'message.created') &&
    conversationDeliveryId(room, envelope) === null
  )
    return 0;
  try {
    const bytes = Buffer.byteLength(JSON.stringify(event));
    return bytes <= MAX_REALTIME_PAYLOAD_BYTES ? bytes : 0;
  } catch {
    return 0;
  }
}

// Existing socket transport precedence is retained: explicit native tokens,
// then bearer, then the browser's httpOnly access cookie. Origin is separately
// validated even if an explicit token accompanies a cookie.
function extractAccessToken(client: Socket, cookieName: string): string | null {
  const auth = client.handshake.auth as { token?: unknown } | undefined;
  if (typeof auth?.token === 'string' && auth.token.trim().length > 0) return auth.token.trim();
  const header = client.handshake.headers.authorization;
  if (typeof header === 'string' && header.toLowerCase().startsWith('bearer ')) {
    return header.slice('bearer '.length).trim() || null;
  }
  return readCookie(client.handshake.headers.cookie, cookieName);
}

function readCookie(cookieHeader: string | string[] | undefined, name: string): string | null {
  const raw = Array.isArray(cookieHeader) ? cookieHeader.join('; ') : cookieHeader;
  if (!raw) return null;
  for (const part of raw.split(';')) {
    const trimmed = part.trim();
    const eq = trimmed.indexOf('=');
    if (eq < 0 || trimmed.slice(0, eq) !== name) continue;
    const value = trimmed.slice(eq + 1);
    if (!value) return null;
    try {
      return decodeURIComponent(value);
    } catch {
      return null;
    }
  }
  return null;
}
