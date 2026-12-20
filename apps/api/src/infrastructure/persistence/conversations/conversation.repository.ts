import { Injectable } from '@nestjs/common';
import type {
  BookingStatus,
  Conversation,
  ConversationParticipantRole,
  Prisma,
  PrismaTx,
} from '@homeservicemarketplace/database';

import { PrismaService } from '../../prisma/prisma.service';

// Shared by inboxes and thread headers. Keep contact details out of both
// projections, including for participants associated with a booking.
const PARTICIPANT = { userId: true, providerProfileId: true, role: true } as const;
const PEER = {
  ...PARTICIPANT,
  provider: {
    select: { displayName: true, initials: true, avatarUrl: true, profileImageUrl: true },
  },
  user: { select: { firstName: true, lastName: true } },
} as const;
const CALL_PEER = {
  ...PEER,
  user: {
    select: {
      ...PEER.user.select,
      status: true,
      isActive: true,
      deletedAt: true,
      customerRoleRevokedAt: true,
      _count: { select: { userRoles: { where: { role: { name: 'provider', deletedAt: null } } } } },
    },
  },
} as const;
const SERVICE = {
  select: { status: true, deletedAt: true, category: { select: { labelEn: true, labelAr: true } } },
} as const;

const SUMMARY = {
  participants: { select: { ...PEER, lastReadAt: true } },
  request: SERVICE,
  messages: {
    where: { deletedAt: null },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 1,
    select: { body: true, createdAt: true },
  },
} satisfies Prisma.ConversationInclude;

const OPEN_ROOM = {
  ...SUMMARY,
  participants: { select: { ...CALL_PEER, lastReadAt: true } },
} satisfies Prisma.ConversationInclude;

export type OpenConversation = Prisma.ConversationGetPayload<{ include: typeof OPEN_ROOM }>;
export type CallPeer = Prisma.ConversationParticipantGetPayload<{ select: typeof CALL_PEER }>;
export type ConversationWithRelations = Prisma.ConversationGetPayload<{ include: typeof SUMMARY }>;
export type ConversationPeer = Prisma.ConversationParticipantGetPayload<{ select: typeof PEER }>;

// Opening a request composer alone should not notify the other participant.
// Entitlement to send the first message is checked by RequestInquiryPolicy.
export const SENT_OR_NOT_INQUIRY: Prisma.ConversationWhereInput = {
  OR: [
    { bookingId: { not: null } },
    { requestId: null },
    { messages: { some: { deletedAt: null } } },
  ],
};

export interface CreateConversationInput {
  bookingId: string | null;
  requestId: string | null;
}

@Injectable()
export class ConversationRepository {
  constructor(private readonly prisma: PrismaService) {}

  private db(tx?: PrismaTx) {
    return tx ?? this.prisma.client;
  }

  create(input: CreateConversationInput, tx?: PrismaTx): Promise<Conversation> {
    return this.db(tx).conversation.create({
      data: {
        bookingId: input.bookingId,
        requestId: input.requestId,
      },
    });
  }

  // Returns the conversation only when the requesting user is a
  // participant. The participant join is the primary ownership gate;
  // a non-participant gets `null` and the service maps that to 404.
  findOwnedByUser(
    conversationId: string,
    userId: string,
    tx?: PrismaTx,
  ): Promise<OpenConversation | null> {
    return this.db(tx).conversation.findFirst({
      where: {
        id: conversationId,
        deletedAt: null,
        participants: { some: { userId, conversationId } },
      },
      include: OPEN_ROOM,
    });
  }

  findExistingForBooking(
    bookingId: string,
    userId: string,
    role: ConversationParticipantRole,
    tx?: PrismaTx,
  ): Promise<OpenConversation | null> {
    return this.db(tx).conversation.findFirst({
      where: {
        bookingId,
        deletedAt: null,
        participants: { some: { userId, role } },
      },
      include: OPEN_ROOM,
    });
  }

  // Called with the request lifecycle lock held. Two providers viewing
  // the same request must never share an inquiry or see each other's bids.
  findInquiry(
    requestId: string,
    providerUserId: string,
    providerProfileId: string,
    seekerUserId: string,
    tx: PrismaTx,
  ) {
    return tx.conversation.findFirst({
      where: {
        requestId,
        bookingId: null,
        deletedAt: null,
        AND: [
          {
            participants: { some: { userId: providerUserId, providerProfileId, role: 'PROVIDER' } },
          },
          { participants: { some: { userId: seekerUserId, role: 'SEEKER' } } },
        ],
      },
      select: { id: true },
    });
  }

  findLiveBookingRoom(bookingId: string, tx: PrismaTx) {
    return tx.conversation.findFirst({
      where: { bookingId, deletedAt: null },
      select: { id: true },
    });
  }

  attachBooking(id: string, bookingId: string, tx: PrismaTx) {
    return tx.conversation.update({
      where: { id, bookingId: null, deletedAt: null },
      data: { bookingId },
      select: { id: true },
    });
  }

  // Sending needs the current room binding and both participants, not
  // profile photos, category names, user names or call-specific role counts.
  messageContext(conversationId: string, requestId: string, tx: PrismaTx) {
    return tx.conversation.findFirst({
      where: { id: conversationId, requestId, deletedAt: null },
      select: { bookingId: true, participants: { select: PARTICIPANT } },
    });
  }

  inquiryContext(conversationId: string, requestId: string, tx: PrismaTx) {
    return tx.conversation.findFirst({
      where: { id: conversationId, requestId, deletedAt: null },
      select: {
        bookingId: true,
        participants: { select: CALL_PEER },
        request: SERVICE,
      },
    });
  }

  findOwnedBid(bidId: string, seekerUserId: string, tx: PrismaTx) {
    return tx.bid.findFirst({
      where: {
        id: bidId,
        deletedAt: null,
        status: { in: ['PENDING', 'ACCEPTED'] },
        request: { seekerUserId, deletedAt: null },
      },
      select: { requestId: true, providerId: true, provider: { select: { userId: true } } },
    });
  }

  // A submitted quote leaves the discovery feed. Its owner still has a
  // relationship to this request. A competitor's quote never counts.
  requestLink(requestId: string, providerUserId: string, tx: PrismaTx, bookingId?: string) {
    const provider = { userId: providerUserId, deletedAt: null };
    return tx.serviceRequest.findFirst({
      where: { id: requestId, seekerUserId: { not: providerUserId }, deletedAt: null },
      select: {
        seekerUserId: true,
        targetProviderId: true,
        status: true,
        // A room bound to a booking must verify that exact booking and can
        // never fall back to an older offer. Avoid loading the offer and
        // its history on every message in those rooms.
        ...(!bookingId && {
          // A withdrawn quote rules out a new paid pre-bid inquiry.
          _count: { select: { bids: { where: { provider, requestId } } } },
          bids: {
            where: { provider, deletedAt: null, status: 'PENDING' as const },
            select: { id: true, providerId: true },
            take: 1,
          },
        }),
        bookings: {
          where: { id: bookingId, provider, deletedAt: null },
          select: { id: true, providerId: true, seekerUserId: true, bidId: true, status: true },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 1,
        },
      },
    });
  }

  // Booking transitions can update the booking independently of its request.
  // Keep the shared lock through message insertion. Fail closed if a writer
  // already holds the booking to avoid a booking/profile lock inversion.
  async lockBookingStatus(bookingId: string, requestId: string, tx: PrismaTx) {
    const rows = await tx.$queryRaw<{ status: BookingStatus }[]>`
      SELECT status FROM "Booking"
      WHERE id = ${bookingId} AND "requestId" = ${requestId} AND "deletedAt" IS NULL
      FOR SHARE SKIP LOCKED
    `;
    return rows[0]?.status;
  }

  // List every non-deleted conversation the user participates in, in
  // active-newest-first order (driven by Conversation.updatedAt which
  // is bumped whenever a new message is sent).
  listForUser(
    args: {
      userId: string;
      role: ConversationParticipantRole;
      take: number;
      cursor?: string;
    },
    tx?: PrismaTx,
  ): Promise<ConversationWithRelations[]> {
    const where: Prisma.ConversationWhereInput = {
      deletedAt: null,
      ...SENT_OR_NOT_INQUIRY,
      participants: { some: { userId: args.userId, role: args.role } },
    };
    return this.db(tx).conversation.findMany({
      where,
      take: args.take,
      ...(args.cursor ? { cursor: { id: args.cursor }, skip: 1 } : {}),
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      include: SUMMARY,
    });
  }

  // Fetch only the exact request/provider pairs on this inbox page. Include
  // old quotes to distinguish a withdrawn bid from a first paid inquiry.
  async inboxBids(rooms: readonly ConversationWithRelations[]) {
    const pairs = rooms.flatMap(({ requestId, participants }) => {
      const providerId = participants.find((p) => p.role === 'PROVIDER')?.providerProfileId;
      return requestId && providerId ? [{ requestId, providerId }] : [];
    });
    if (!pairs.length) return [];
    return this.db().bid.findMany({
      where: { OR: pairs },
      select: {
        providerId: true,
        requestId: true,
        status: true,
        deletedAt: true,
        booking: {
          select: {
            id: true,
            status: true,
            deletedAt: true,
            conversations: { where: { deletedAt: null }, select: { id: true }, take: 1 },
          },
        },
      },
    });
  }

  // Bumped on every new message so the conversations list stays in
  // freshness order without joining through Message.
  bumpUpdatedAt(conversationId: string, tx?: PrismaTx): Promise<Conversation> {
    return this.db(tx).conversation.update({
      where: { id: conversationId },
      data: { updatedAt: new Date() },
    });
  }
}
