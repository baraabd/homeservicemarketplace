import { MessagePhotos, photoDigest, type PhotoUpload } from './message-photos';
import { PushService } from '../notifications/push/push.service';
import { Injectable, Optional } from '@nestjs/common';
import type {
  ConversationListResponse,
  ConversationSummary,
  CreateConversationResponse,
  MarkConversationReadResponse,
  MessageListResponse,
  MessageSummary,
  SendMessageResponse,
} from '@homeservicemarketplace/contracts';
import { ConversationParticipantRole, Prisma } from '@homeservicemarketplace/database';
import type { PrismaTx } from '@homeservicemarketplace/database';

import { BookingRepository } from '../../infrastructure/persistence/bookings/booking.repository';
import { ProviderProfileRepository } from '../../infrastructure/persistence/bids/provider-profile.repository';
import {
  ConversationRepository,
  type ConversationWithRelations,
  type OpenConversation,
} from '../../infrastructure/persistence/conversations/conversation.repository';
import {
  ConversationParticipantRepository,
  type ParticipantWithContext,
} from '../../infrastructure/persistence/conversations/conversation-participant.repository';
import {
  MessageRepository,
  type StoredMessage as Message,
} from '../../infrastructure/persistence/conversations/message.repository';
import {
  MarketplaceWriteAdmission,
  onWriteAuthorizationFailure,
  type WriteKey,
} from '../../infrastructure/prisma/marketplace-write-admission';
import { TransactionRunner } from '../../infrastructure/prisma/transaction.runner';
import { RealtimeEventsPublisher } from '../realtime/realtime-events.publisher';
import { invalidateUsers } from '../resource-change.service';
import { assertInAppMessage } from '../../shared/identity/marketplace-contact';
import { AppError } from '../../shared/errors/app-error';
import { canPlaceCall, isClosedInboxRoom, type InquiryPhase } from './conversation-lifecycle';
import { otherParticipant, serviceNames } from './conversation-projection';
import { RequestInquiryPolicy } from './request-inquiry.policy';

const DEFAULT_PAGE_SIZE = 50;

/**
 * Which side of a conversation a route acts for (R12).
 *
 * `/v1/me/conversations` acts for the SEEKER side, `/v1/provider/conversations`
 * for the PROVIDER side. The provider routes require the provider to be
 * allowed to manage bookings; before R12 the seeker routes resolved either
 * side, so a provider refused there could still open and post in the same
 * chat through `/v1/me`. Every read and write now matches the participant row
 * of the route's side, and anything else is not found.
 */
export type ConversationSide = ConversationParticipantRole;

interface ConversationTarget {
  requestId: string;
  providerUserId: string;
  providerId?: string;
  seekerUserId?: string;
  bookingId?: string;
  bidId?: string;
}

@Injectable()
export class ConversationsService {
  constructor(
    private readonly conversations: ConversationRepository,
    private readonly participants: ConversationParticipantRepository,
    private readonly messages: MessageRepository,
    private readonly bookings: BookingRepository,
    private readonly providers: ProviderProfileRepository,
    private readonly tx: TransactionRunner,
    // Realtime publisher is optional at the service layer — it's a
    // post-commit overlay (chat fan-out for connected sockets) and a
    // failure here must never roll back the REST write. The publisher
    // itself already swallows its own errors; we only depend on it
    // being present at runtime via the @Global RealtimeModule.
    private readonly realtime: RealtimeEventsPublisher,
    private readonly inquiries: RequestInquiryPolicy,
    @Optional()
    private readonly writes: MarketplaceWriteAdmission = new MarketplaceWriteAdmission(),
    @Optional() private readonly push?: PushService,
    @Optional() private readonly photos?: MessagePhotos,
  ) {}

  // ─── list ──────────────────────────────────────────────────────────────────
  async list(
    userId: string,
    side: ConversationSide,
    args: { limit?: number; cursor?: string } = {},
  ): Promise<ConversationListResponse> {
    if (args.cursor) {
      const anchor = await this.conversations.findOwnedByUser(args.cursor, userId);
      if (
        !anchor?.participants.some((p) => p.userId === userId && p.role === side) ||
        (anchor.requestId && !anchor.bookingId && !anchor.messages.length)
      ) {
        throw new AppError('NOT_FOUND', 'Conversation not found.', 404);
      }
    }
    const take = Math.min(Math.max(args.limit ?? DEFAULT_PAGE_SIZE, 1), 100);
    const rows = await this.conversations.listForUser({
      userId,
      role: side,
      take: take + 1,
      ...(args.cursor ? { cursor: args.cursor } : {}),
    });
    const page = rows.slice(0, take);
    const [summaries, bids] = await Promise.all([
      this.summaries(page, userId),
      this.conversations.inboxBids(page),
    ]);
    const items = summaries.map((item, index) =>
      isClosedInboxRoom(page[index], bids) ? { ...item, canReply: false, canCall: false } : item,
    );
    const nextCursor = rows.length > take ? items[items.length - 1].id : null;
    return { items, nextCursor };
  }

  getOrCreateForRequest(providerUserId: string, requestId: string) {
    return this.openConversation(`request:${requestId}`, providerUserId, 'PROVIDER', async () => ({
      providerUserId,
      requestId,
    }));
  }

  getOrCreateForBid(seekerUserId: string, bidId: string) {
    return this.openConversation(`bid:${bidId}`, seekerUserId, 'SEEKER', async (tx) => {
      const bid = await this.conversations.findOwnedBid(bidId, seekerUserId, tx);
      if (!bid?.provider.userId) throw new AppError('NOT_FOUND', 'Bid not found.', 404);
      return {
        requestId: bid.requestId,
        bidId,
        providerId: bid.providerId,
        providerUserId: bid.provider.userId,
        seekerUserId,
      };
    });
  }

  getOrCreateForBooking(userId: string, bookingId: string, side: ConversationSide) {
    return this.openConversation(`booking:${bookingId}`, userId, side, async (tx) => {
      const profile = side === 'PROVIDER' ? await this.providers.findByUserId(userId, tx) : null;
      const booking =
        side === 'SEEKER'
          ? await this.bookings.findOwned(bookingId, userId, tx)
          : profile && (await this.bookings.findOwnedByProvider(bookingId, profile.id, tx));
      if (
        !booking?.provider.userId ||
        (side === 'PROVIDER' && booking.provider.userId !== userId)
      ) {
        throw new AppError('NOT_FOUND', 'Booking not found.', 404);
      }
      return {
        requestId: booking.requestId,
        bookingId,
        providerId: booking.providerId,
        providerUserId: booking.provider.userId,
        seekerUserId: booking.seekerUserId,
      };
    });
  }

  private openConversation(
    key: WriteKey,
    userId: string,
    side: ConversationSide,
    resolve: (tx: PrismaTx) => Promise<ConversationTarget>,
  ) {
    return this.writes.run(key, () => this.openRoom(userId, side, resolve));
  }

  // Every entry point rechecks entitlement inside the lifecycle transaction,
  // even when a room already exists. The lock makes promotion to a booking
  // atomic with respect to a simultaneous open from either side.
  private async openRoom(
    userId: string,
    side: ConversationSide,
    resolve: (tx: PrismaTx) => Promise<ConversationTarget>,
    retry = true,
  ): Promise<CreateConversationResponse> {
    let row: OpenConversation | null;
    let bookingInboxChanged = false;
    let phase: InquiryPhase = 'REQUEST';
    try {
      row = await this.tx.run(async (tx) => {
        const target = await resolve(tx);
        const { providerUserId, requestId } = target;
        const access = await this.inquiries.open(providerUserId, requestId, tx, {
          ...target,
          side,
        });
        const { providerId, seekerUserId, bookingId } = access;
        phase = access.phase;
        if (bookingId) {
          const booked = await this.conversations.findExistingForBooking(
            bookingId,
            userId,
            side,
            tx,
          );
          if (booked) return booked;
        }

        const room = await this.conversations.findInquiry(
          requestId,
          providerUserId,
          providerId,
          seekerUserId,
          tx,
        );
        // SENT_OR_NOT_INQUIRY hides empty request composers. Opening one
        // changes neither inbox until the first message is actually sent.
        // An existing booking room already returned above.
        bookingInboxChanged = !!bookingId;
        if (room && bookingId) {
          await this.conversations.attachBooking(room.id, bookingId, tx);
        }
        const id =
          room?.id ??
          (await this.createConversationRows(
            { bookingId, requestId, providerUserId, providerId, seekerUserId },
            tx,
          ));
        return this.conversations.findOwnedByUser(id, userId, tx);
      });
    } catch (err) {
      // The database's one-live-room-per-booking constraint is the last
      // defense during a rolling upgrade. Re-authorize before using a winner.
      if (!isUniqueConversationBookingViolation(err)) throw err;
      if (retry) return this.openRoom(userId, side, resolve, false);
      throw new AppError('CONFLICT', 'Conversation could not be created at this time.', 409);
    }
    if (!row) throw new AppError('NOT_FOUND', 'Conversation not found.', 404);
    if (bookingInboxChanged)
      invalidateUsers(
        this.realtime,
        'chat',
        row.participants.map((p) => p.userId),
      );
    const [conversation] = await this.summaries([row], userId);
    const canCall = !!row.requestId && canPlaceCall(phase, row.participants);
    return { conversation: { ...conversation, canReply: !!row.requestId, canCall } };
  }

  private async summaries(rows: ConversationWithRelations[], userId: string) {
    const unread = await this.messages.countUnreadByConversation(
      userId,
      rows.map((row) => ({
        conversationId: row.id,
        lastReadAt: row.participants.find((p) => p.userId === userId)?.lastReadAt ?? null,
      })),
    );
    return rows.map((row) => toSummary(row, userId, unread.get(row.id) ?? 0));
  }

  private async createConversationRows(
    args: {
      bookingId: string | null;
      requestId: string;
      seekerUserId: string;
      providerId: string;
      providerUserId: string;
    },
    tx: PrismaTx,
  ): Promise<string> {
    const conversation = await this.conversations.create(
      { bookingId: args.bookingId, requestId: args.requestId },
      tx,
    );
    await this.participants.create(
      {
        conversationId: conversation.id,
        userId: args.seekerUserId,
        providerProfileId: null,
        role: ConversationParticipantRole.SEEKER,
      },
      tx,
    );
    await this.participants.create(
      {
        conversationId: conversation.id,
        userId: args.providerUserId,
        providerProfileId: args.providerId,
        role: ConversationParticipantRole.PROVIDER,
      },
      tx,
    );
    return conversation.id;
  }

  // ─── listMessages ──────────────────────────────────────────────────────────
  async listMessages(
    userId: string,
    conversationId: string,
    args: { limit?: number; cursor?: string },
    side: ConversationSide,
  ): Promise<MessageListResponse> {
    const participant = await this.assertParticipant(userId, conversationId, side);
    if (args.cursor && !(await this.messages.findInConversation(conversationId, args.cursor))) {
      throw new AppError('NOT_FOUND', 'Message not found.', 404);
    }
    const take = Math.min(Math.max(args.limit ?? DEFAULT_PAGE_SIZE, 1), 100);
    const rows = await this.messages.listForConversation({
      conversationId,
      take: take + 1,
      cursor: args.cursor,
    });
    const page = rows.slice(0, take);
    // Repository returns newest-first for cursor pagination; the
    // contract ships oldest-first so the renderer can append new
    // messages at the bottom.
    const oldestFirst = [...page].reverse();
    const items = oldestFirst.map((m) => toMessageSummary(m, userId));
    const nextCursor = rows.length > take ? page[page.length - 1].id : null;
    const { requestId } = participant.conversation;
    if (requestId) {
      const { inquiry } = await this.tx.run((tx) =>
        this.inquiries.inspect(participant, requestId, 'read', tx),
      );
      return { items, nextCursor, inquiry };
    }
    // Unlinked legacy rows are history only. No request means no evidence
    // of which provider's plan can authorize this conversation.
    return {
      items,
      nextCursor,
      inquiry: { canReply: false, canCall: false, reason: 'UNAVAILABLE', ...serviceNames(null) },
    };
  }

  async readPhoto(
    userId: string,
    conversationId: string,
    messageId: string,
    side: ConversationSide,
  ) {
    await this.assertParticipant(userId, conversationId, side);
    const message = await this.messages.findInConversation(conversationId, messageId);
    if (!message?.photo || !this.photos) throw new AppError('NOT_FOUND', 'Photo not found.', 404);
    return this.photos.read(message.photo);
  }

  // ─── sendMessage ───────────────────────────────────────────────────────────
  // Inside a transaction: insert the message + bump
  // Conversation.updatedAt so the conversations list re-orders this
  // conversation to the top. The sender's role is derived from the
  // resolved ConversationParticipant — NOT hardcoded — so provider
  // messages persist as PROVIDER and seeker messages as SEEKER.
  // After the commit, publish a `message.created` event into the
  // conversation room so connected clients update without polling.
  //
  // R12 — an `idempotencyKey` makes a retried send safe. The participant check
  // comes first, so a key never grants access. An earlier message from this
  // sender under the same key is returned as it is (`replayed`); the same key
  // with a different body is refused rather than replacing anything. Two
  // concurrent sends with one key race on the unique index; the loser reads
  // the winner. No other database error is treated as a replay.
  sendMessage(
    userId: string,
    conversationId: string,
    body: string,
    side: ConversationSide,
    idempotencyKey?: string,
    file?: PhotoUpload,
  ): Promise<SendMessageResponse> {
    return this.writes.run(
      `room:${conversationId}`,
      () => this.storeMessage(userId, conversationId, body, side, idempotencyKey, file),
      { retryAuthorization: Boolean(idempotencyKey) },
    );
  }

  private async storeMessage(
    userId: string,
    conversationId: string,
    body: string,
    side: ConversationSide,
    idempotencyKey?: string,
    file?: PhotoUpload,
  ): Promise<SendMessageResponse> {
    const participant = await this.assertParticipant(userId, conversationId, side);
    const digest = photoDigest(file);
    if (idempotencyKey) {
      const prior = await this.messages.findByIdempotencyKey(
        conversationId,
        userId,
        idempotencyKey,
      );
      if (prior) return replayOf(prior, body, userId, digest);
    }
    // Check access before any expensive media I/O and again under the write lock.
    if (file) {
      const requestId = participant.conversation.requestId;
      if (!requestId || !this.photos || !idempotencyKey)
        throw new AppError(
          'VALIDATION_ERROR',
          'Photo requires a writable room and a message key.',
          400,
        );
      assertInAppMessage(body);
      await this.tx.run((tx) => this.inquiries.authorizeSend(participant, requestId, tx));
    }
    const photo = file && digest && this.photos ? await this.photos.save(file, digest) : undefined;
    let created: Message;
    let recipientUserId: string | undefined;
    try {
      created = await this.tx.run(async (tx) => {
        const { requestId } = participant.conversation;
        if (!requestId) throw new AppError('FORBIDDEN', 'This conversation is read-only.', 403);
        const access = await this.inquiries
          .authorizeSend(participant, requestId, tx)
          .catch(onWriteAuthorizationFailure);
        assertInAppMessage(body);
        if (access.attachBookingId) {
          await this.conversations.attachBooking(conversationId, access.attachBookingId, tx);
        }
        recipientUserId = access.recipientUserId;
        const message = await this.messages.create(
          {
            conversationId,
            senderUserId: userId,
            senderRole: participant.role,
            body,
            idempotencyKey: idempotencyKey ?? null,
            ...(photo && { photo }),
          },
          tx,
        );
        await this.conversations.bumpUpdatedAt(conversationId, tx);
        return message;
      });
    } catch (err) {
      if (photo) await this.photos?.discard(photo);
      if (idempotencyKey && isMessageIdempotencyConflict(err)) {
        const winner = await this.messages.findByIdempotencyKey(
          conversationId,
          userId,
          idempotencyKey,
        );
        if (winner) return replayOf(winner, body, userId, digest);
      }
      throw err;
    }

    // Realtime fan-out — post-commit, best-effort. The publisher
    // swallows its own errors so a bus failure cannot roll back the
    // REST write. Payload mirrors the contract MessageSummary so a
    // connected client can drop it straight into its messages cache.
    // `sentByMe` is intentionally NOT included in the room broadcast
    // (the receiver's "is this mine" view is derived client-side
    // from `senderUserId` against the session); the wire DTO
    // exposes `senderRole` only.
    this.realtime.publishToRoom(`conversation:${conversationId}`, 'message.created', {
      conversationId,
      message: toMessageSummaryForBroadcast(created),
    });
    // The other party may not have opened the thread yet. Invalidate
    // their inbox without sending any message text outside the chat room.
    if (recipientUserId) {
      this.realtime.publishFor(recipientUserId, 'message.created', { conversationId });
      this.push?.publish(
        recipientUserId,
        `/${side === 'PROVIDER' ? 'home' : 'provider'}/messages/${conversationId}`,
      );
    }

    // The sender's other devices may be displaying only their inbox.
    invalidateUsers(this.realtime, 'chat', [userId]);
    return { message: toMessageSummary(created, userId) };
  }

  // ─── markRead ──────────────────────────────────────────────────────────────
  async markRead(
    userId: string,
    conversationId: string,
    side: ConversationSide,
    upToMessageId?: string,
  ): Promise<MarkConversationReadResponse> {
    const participant = await this.assertParticipant(userId, conversationId, side);
    // R17 — read up to the newest message the reader was shown, so a message
    // that arrived after it stays unread. The position is that message's own
    // stored time, not this replica's clock. Without an id: now, as before.
    let at = new Date();
    if (upToMessageId !== undefined) {
      const seen = await this.messages.findInConversation(conversationId, upToMessageId);
      if (!seen) throw new AppError('NOT_FOUND', 'Message not found.', 404);
      at = seen.createdAt;
    }
    const stored = await this.participants.advanceLastReadAt(participant.id, at);
    if (
      stored.lastReadAt &&
      (!participant.lastReadAt || stored.lastReadAt > participant.lastReadAt)
    )
      invalidateUsers(this.realtime, 'chat', [userId]);
    return { lastReadAt: (stored.lastReadAt ?? at).toISOString() };
  }

  // ─── invariants ────────────────────────────────────────────────────────────
  // Primary ownership gate. Any read / write surface that takes a
  // conversationId must call this first. Returns the participant row
  // so callers can derive the user's role (seeker vs provider) without
  // a second query — `sendMessage` uses the role to stamp `senderRole`
  // on the message.
  private async assertParticipant(
    userId: string,
    conversationId: string,
    side: ConversationSide,
  ): Promise<ParticipantWithContext> {
    const participant = await this.participants.findByConversationAndUser(
      conversationId,
      userId,
      side,
    );
    if (!participant) {
      throw new AppError('NOT_FOUND', 'Conversation not found.', 404);
    }
    return participant;
  }
}

// R12 — a send that names a message already stored under its key.
function replayOf(
  prior: Message,
  body: string,
  userId: string,
  digest?: string,
): SendMessageResponse {
  if (prior.body !== body || prior.photo?.digest !== digest) {
    throw new AppError(
      'CONFLICT',
      'This message key was already used for a different message.',
      409,
      { reason: 'IDEMPOTENCY_KEY_REUSED' },
    );
  }
  return { message: toMessageSummary(prior, userId), replayed: true };
}

// True only for the R12 message-key unique index. Any other failure is
// rethrown as it is.
function isMessageIdempotencyConflict(err: unknown): boolean {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== 'P2002') return false;
  const target = (err.meta as { target?: string | string[] } | undefined)?.target;
  const columns = Array.isArray(target) ? target : typeof target === 'string' ? [target] : [];
  return (
    columns.includes('idempotencyKey') ||
    columns.includes('Message_conversationId_senderUserId_idempotencyKey_key')
  );
}

// True when the error is the Sprint-7.3 partial unique index firing on
// Conversation.bookingId. Matched on Prisma's stable P2002 code plus
// the index name from the migration so a future, unrelated unique
// can't be misread as a booking conflict. Falls back to a `meta.target`
// check on engines that don't surface the constraint name verbatim.
function isUniqueConversationBookingViolation(err: unknown): boolean {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError)) return false;
  if (err.code !== 'P2002') return false;
  const meta = err.meta as { target?: string | string[] } | undefined;
  const target = meta?.target;
  if (typeof target === 'string') {
    return target === 'Conversation_bookingId_live_unique' || target.includes('bookingId');
  }
  if (Array.isArray(target)) {
    return target.includes('bookingId');
  }
  return false;
}

// ─── DTO mappers ──────────────────────────────────────────────────────────────

function toSummary(
  row: ConversationWithRelations,
  selfUserId: string,
  unreadCount: number,
): ConversationSummary {
  const self = row.participants.find((p) => p.userId === selfUserId);
  const other = row.participants.find((p) => p.userId !== selfUserId);
  const lastMessage = row.messages[0];
  return {
    publicCode: row.publicCode,
    id: row.id,
    bookingId: row.bookingId,
    requestId: row.requestId,
    ...serviceNames(row.request),
    otherParticipant: otherParticipant(self?.role ?? 'SEEKER', other),
    lastMessageBody: lastMessage ? lastMessage.body : null,
    lastMessageAt: lastMessage ? lastMessage.createdAt.toISOString() : null,
    unreadCount,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toMessageSummary(row: Message, selfUserId: string): MessageSummary {
  return {
    id: row.id,
    senderRole: row.senderRole,
    ...(row.photo && { hasPhoto: true }),
    body: row.body,
    sentByMe: row.senderUserId === selfUserId,
    createdAt: row.createdAt.toISOString(),
  };
}

// Broadcast variant — same wire fields except `sentByMe` is dropped
// because the receiver derives it client-side from `senderRole`
// against its own role in the conversation. `senderUserId` is NOT
// surfaced here for the same PII reason the REST DTO hides it.
function toMessageSummaryForBroadcast(row: Message): Omit<MessageSummary, 'sentByMe'> {
  return {
    id: row.id,
    senderRole: row.senderRole,
    ...(row.photo && { hasPhoto: true }),
    body: row.body,
    createdAt: row.createdAt.toISOString(),
  };
}
