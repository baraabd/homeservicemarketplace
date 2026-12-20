import { Injectable } from '@nestjs/common';
import type {
  Conversation,
  ConversationParticipant,
  ConversationParticipantRole,
  PrismaTx,
} from '@homeservicemarketplace/database';

import { PrismaService } from '../../prisma/prisma.service';
import { capabilityInclude } from '../provider/provider-capability.query';
import { SENT_OR_NOT_INQUIRY } from './conversation.repository';

export type ParticipantWithContext = ConversationParticipant & {
  conversation: Pick<Conversation, 'requestId' | 'bookingId'>;
};

export interface CreateParticipantInput {
  conversationId: string;
  userId: string | null;
  providerProfileId: string | null;
  role: ConversationParticipantRole;
}

@Injectable()
export class ConversationParticipantRepository {
  constructor(private readonly prisma: PrismaService) {}

  private db(tx?: PrismaTx) {
    return tx ?? this.prisma.client;
  }

  create(input: CreateParticipantInput, tx?: PrismaTx): Promise<ConversationParticipant> {
    return this.db(tx).conversationParticipant.create({
      data: {
        conversationId: input.conversationId,
        userId: input.userId,
        providerProfileId: input.providerProfileId,
        role: input.role,
      },
    });
  }

  /** Only the requested identities in live rooms. Request-only seeker rooms
   * still require the complete inquiry visibility rule below. */
  realtimeParticipants(pairs: Array<{ conversationId: string; userId: string }>) {
    return this.db().conversationParticipant.findMany({
      where: { OR: pairs, conversation: { deletedAt: null } },
      select: {
        userId: true,
        conversationId: true,
        providerProfileId: true,
        role: true,
        conversation: { select: { bookingId: true, requestId: true } },
        provider: {
          select: {
            id: true,
            userId: true,
            deletedAt: true,
            status: true,
            onboardingState: true,
            standingState: true,
            verificationState: true,
            ...capabilityInclude(new Date()),
          },
        },
      },
    });
  }

  // Primary ownership gate. Returns null if the user is not a
  // participant of the conversation; service maps that to 404.
  /**
   * The user's participation in a conversation. With `role`, only as that
   * side: the seeker routes act for the SEEKER side and the provider routes
   * for the PROVIDER side (R12). Without it, either side, which only the
   * realtime room gate uses.
   */
  async findByConversationAndUser(
    conversationId: string,
    userId: string,
    role?: ConversationParticipantRole,
    tx?: PrismaTx,
  ): Promise<ParticipantWithContext | null> {
    // A provider, a booked room or a room without a request satisfies a
    // direct visibility branch below. Avoid planning the offer/history
    // subqueries on every send. Seeker inquiries still need the full rule.
    if (role && !tx) {
      const [row] = await this.db().$queryRaw<
        Array<ConversationParticipant & ParticipantWithContext['conversation']>
      >`
        SELECT p.id, p."conversationId", p."userId", p."providerProfileId", p.role,
               p."lastReadAt", p."createdAt", c."requestId", c."bookingId"
        FROM "ConversationParticipant" p
        JOIN "Conversation" c ON c.id = p."conversationId"
        WHERE p."conversationId" = ${conversationId} AND p."userId" = ${userId}
          AND p.role = ${role}::"ConversationParticipantRole"
          AND c."deletedAt" IS NULL
      `;
      if (!row) return null;
      if (role === 'PROVIDER' || row.bookingId !== null || row.requestId === null) {
        const { requestId, bookingId, ...participant } = row;
        return { ...participant, conversation: { requestId, bookingId } };
      }
    }
    return this.db(tx).conversationParticipant.findFirst({
      where: {
        conversationId,
        userId,
        ...(role ? { role } : {}),
        conversation: { deletedAt: null },
        OR: [
          { role: 'PROVIDER' },
          { conversation: SENT_OR_NOT_INQUIRY },
          // Customers can initiate contact about a submitted bid even
          // when there is no message yet. Require the exact provider
          // in this room, never just any bid on the same request.
          {
            conversation: {
              request: {
                seekerUserId: userId,
                deletedAt: null,
                bids: {
                  some: {
                    status: { in: ['PENDING', 'ACCEPTED'] },
                    deletedAt: null,
                    provider: {
                      conversationParticipants: { some: { conversationId, role: 'PROVIDER' } },
                    },
                  },
                },
              },
            },
          },
        ],
      },
      include: { conversation: { select: { requestId: true, bookingId: true } } },
    });
  }

  /**
   * Moves the participant's read position forward to `at`, never backwards
   * (R17). A late request from another tab, or a clock behind another
   * replica's, cannot un-read what a newer request already read. Returns the
   * row as stored after the call.
   */
  async advanceLastReadAt(
    participantId: string,
    at: Date,
    tx?: PrismaTx,
  ): Promise<ConversationParticipant> {
    const db = this.db(tx);
    await db.conversationParticipant.updateMany({
      where: { id: participantId, OR: [{ lastReadAt: null }, { lastReadAt: { lt: at } }] },
      data: { lastReadAt: at },
    });
    return db.conversationParticipant.findUniqueOrThrow({ where: { id: participantId } });
  }
}
