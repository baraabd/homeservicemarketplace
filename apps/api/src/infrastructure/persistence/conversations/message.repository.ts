import { Injectable } from '@nestjs/common';
import type {
  ConversationParticipantRole,
  Message,
  Prisma,
  PrismaTx,
} from '@homeservicemarketplace/database';

import { PrismaService } from '../../prisma/prisma.service';

export interface CreateMessageInput {
  conversationId: string;
  senderUserId: string | null;
  senderRole: ConversationParticipantRole;
  body: string;
  idempotencyKey?: string | null;
}

@Injectable()
export class MessageRepository {
  constructor(private readonly prisma: PrismaService) {}

  private db(tx?: PrismaTx) {
    return tx ?? this.prisma.client;
  }

  create(input: CreateMessageInput, tx?: PrismaTx): Promise<Message> {
    return this.db(tx).message.create({
      data: {
        conversationId: input.conversationId,
        senderUserId: input.senderUserId,
        senderRole: input.senderRole,
        body: input.body,
        idempotencyKey: input.idempotencyKey ?? null,
      },
    });
  }

  /**
   * The message this sender already stored in this conversation under
   * `idempotencyKey` (R12). The sender is part of the lookup, so a key can
   * only ever find the caller's own message.
   */
  findByIdempotencyKey(
    conversationId: string,
    senderUserId: string,
    idempotencyKey: string,
    tx?: PrismaTx,
  ): Promise<Message | null> {
    return this.db(tx).message.findFirst({
      where: { conversationId, senderUserId, idempotencyKey },
    });
  }

  /** A live message of this conversation, or null (R17 read position). */
  findInConversation(
    conversationId: string,
    messageId: string,
    tx?: PrismaTx,
  ): Promise<Message | null> {
    return this.db(tx).message.findFirst({
      where: { id: messageId, conversationId, deletedAt: null },
    });
  }

  // Cursor-paginated, newest-first. The contract returns
  // chronologically (oldest-first) but we paginate from the bottom up
  // (infinite-scroll-up). The service reverses the page so the
  // renderer sees oldest-first.
  listForConversation(
    args: { conversationId: string; take: number; cursor?: string },
    tx?: PrismaTx,
  ): Promise<Message[]> {
    const where: Prisma.MessageWhereInput = {
      conversationId: args.conversationId,
      deletedAt: null,
    };
    return this.db(tx).message.findMany({
      where,
      take: args.take,
      ...(args.cursor ? { cursor: { id: args.cursor }, skip: 1 } : {}),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  }

  // One grouped read for the inbox page, preserving each room's own cursor.
  // Empty rooms have no group and map to zero at the call site.
  async countUnreadByConversation(
    userId: string,
    cursors: readonly { conversationId: string; lastReadAt: Date | null }[],
    tx?: PrismaTx,
  ): Promise<Map<string, number>> {
    if (!cursors.length) return new Map();
    const counts = await this.db(tx).message.groupBy({
      by: ['conversationId'],
      where: {
        deletedAt: null,
        NOT: { senderUserId: userId },
        OR: cursors.map(({ conversationId, lastReadAt }) => ({
          conversationId,
          ...(lastReadAt ? { createdAt: { gt: lastReadAt } } : {}),
        })),
      },
      _count: { _all: true },
    });
    return new Map(counts.map((row) => [row.conversationId, row._count._all]));
  }
}
