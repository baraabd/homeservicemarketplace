import { Injectable } from '@nestjs/common';
import type {
  ConversationParticipantRole,
  Message,
  Prisma,
  PrismaTx,
} from '@homeservicemarketplace/database';

import { PrismaService } from '../../prisma/prisma.service';

type Photo = { objectKey: string; sizeBytes: number; digest: string };
export type StoredMessage = Message & { photo?: Photo | null };
export interface CreateMessageInput {
  photo?: Photo;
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

  create(input: CreateMessageInput, tx?: PrismaTx): Promise<StoredMessage> {
    return this.db(tx).message.create({
      include: { photo: true },
      data: {
        ...(input.photo && { photo: { create: input.photo } }),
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
  ): Promise<StoredMessage | null> {
    return this.db(tx).message.findFirst({
      include: { photo: true },
      where: { conversationId, senderUserId, idempotencyKey },
    });
  }

  /** A live message of this conversation, or null (R17 read position). */
  findInConversation(
    conversationId: string,
    messageId: string,
    tx?: PrismaTx,
  ): Promise<StoredMessage | null> {
    return this.db(tx).message.findFirst({
      include: { photo: true },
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
  ): Promise<StoredMessage[]> {
    const where: Prisma.MessageWhereInput = {
      conversationId: args.conversationId,
      deletedAt: null,
    };
    return this.db(tx).message.findMany({
      include: { photo: true },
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
