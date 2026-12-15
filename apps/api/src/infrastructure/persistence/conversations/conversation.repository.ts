import { Injectable } from '@nestjs/common';
import type {
  Conversation,
  ConversationParticipantRole,
  Prisma,
  PrismaTx,
} from '@homeservicemarketplace/database';

import { PrismaService } from '../../prisma/prisma.service';

// Shared by inboxes and thread headers. Keep contact details out of both
// projections, including for participants associated with a booking.
const PEER = {
  userId: true,
  providerProfileId: true,
  role: true,
  provider: {
    select: { displayName: true, initials: true, avatarUrl: true, profileImageUrl: true },
  },
  user: { select: { firstName: true, lastName: true } },
} as const;
const SERVICE = { select: { category: { select: { labelEn: true, labelAr: true } } } } as const;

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
  ): Promise<ConversationWithRelations | null> {
    return this.db(tx).conversation.findFirst({
      where: {
        id: conversationId,
        deletedAt: null,
        participants: { some: { userId, conversationId } },
      },
      include: SUMMARY,
    });
  }

  findExistingForBooking(
    bookingId: string,
    userId: string,
    role: ConversationParticipantRole,
    tx?: PrismaTx,
  ): Promise<ConversationWithRelations | null> {
    return this.db(tx).conversation.findFirst({
      where: {
        bookingId,
        deletedAt: null,
        participants: { some: { userId, role } },
      },
      include: SUMMARY,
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

  inquiryContext(conversationId: string, requestId: string, tx: PrismaTx) {
    return tx.conversation.findFirst({
      where: { id: conversationId, requestId, deletedAt: null },
      select: {
        bookingId: true,
        participants: { select: PEER },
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
        bids: {
          where: { provider, deletedAt: null, status: 'PENDING' },
          select: { id: true, providerId: true },
          take: 1,
        },
        bookings: {
          where: { id: bookingId, provider, deletedAt: null },
          select: { id: true, providerId: true, seekerUserId: true, bidId: true },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 1,
        },
      },
    });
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

  // Bumped on every new message so the conversations list stays in
  // freshness order without joining through Message.
  bumpUpdatedAt(conversationId: string, tx?: PrismaTx): Promise<Conversation> {
    return this.db(tx).conversation.update({
      where: { id: conversationId },
      data: { updatedAt: new Date() },
    });
  }
}
