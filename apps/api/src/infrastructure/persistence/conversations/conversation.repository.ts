import { Injectable } from '@nestjs/common';
import type {
  Conversation,
  ConversationParticipant,
  ConversationParticipantRole,
  Message,
  Prisma,
  PrismaTx,
  ProviderProfile,
  User,
} from '@homeservicemarketplace/database';

import { PrismaService } from '../../prisma/prisma.service';

// Lightweight User projection eager-loaded onto each participant so the
// role-aware summary mapper can render a seeker label / initials for
// the provider-side view without a second fetch. Only the fields needed
// for the avatar pill are selected — email / passwordHash / status etc.
// are NOT loaded so the projection cannot leak PII into the wire DTO
// even if a future mapper change is careless.
export type ParticipantUserSummary = Pick<User, 'id' | 'firstName' | 'lastName'>;

// Eager-loaded shape returned by the list / detail finders. Carries the
// participants (so the renderer can find the "other" party for the
// avatar pill) and the most recent message (for the preview line).
export type ConversationWithRelations = Conversation & {
  participants: (ConversationParticipant & {
    provider: ProviderProfile | null;
    user: ParticipantUserSummary | null;
  })[];
  messages: Message[];
};

const PARTICIPANT_INCLUDE = {
  provider: true,
  user: { select: { id: true, firstName: true, lastName: true } },
} as const;

// Opening the composer is private to the provider. The seeker's inbox,
// REST participant checks and realtime gate all wait for a sent question.
export const SENT_OR_NOT_INQUIRY: Prisma.ConversationWhereInput = {
  OR: [
    { bookingId: { not: null } },
    { requestId: null },
    { messages: { some: { deletedAt: null, senderRole: 'PROVIDER' } } },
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
      include: {
        participants: { include: PARTICIPANT_INCLUDE },
        // Most recent message powers the list preview line; only one
        // is needed.
        messages: {
          where: { deletedAt: null },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 1,
        },
      },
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
      include: {
        participants: { include: PARTICIPANT_INCLUDE },
        messages: {
          where: { deletedAt: null },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 1,
        },
      },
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

  inquiryContext(conversationId: string, requestId: string, tx: PrismaTx) {
    return tx.conversation.findFirst({
      where: { id: conversationId, requestId, bookingId: null, deletedAt: null },
      select: {
        participants: { select: { role: true, userId: true, providerProfileId: true } },
        request: { select: { category: { select: { labelEn: true, labelAr: true } } } },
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
      include: {
        participants: { include: PARTICIPANT_INCLUDE },
        messages: {
          where: { deletedAt: null },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 1,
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
