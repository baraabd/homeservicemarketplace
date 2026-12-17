import { Injectable } from '@nestjs/common';

import { ConversationParticipantRepository } from '../../infrastructure/persistence/conversations/conversation-participant.repository';
import { TransactionRunner } from '../../infrastructure/prisma/transaction.runner';
import { AppError } from '../../shared/errors/app-error';
import { RequestInquiryPolicy } from './request-inquiry.policy';

/** Resolve both identities from the room and revalidate the live offer or
 * booking. Only the server handling an existing invite may pass answering. */
@Injectable()
export class ConversationVoiceAccess {
  constructor(
    private readonly participants: ConversationParticipantRepository,
    private readonly inquiries: RequestInquiryPolicy,
    private readonly tx: TransactionRunner,
  ) {}

  async authorize(
    userId: string,
    conversationId: string,
    { answering = false }: { answering?: boolean } = {},
  ) {
    try {
      return await this.tx.run(async (tx) => {
        const participant = await this.participants.findByConversationAndUser(
          conversationId,
          userId,
          undefined,
          tx,
        );
        const requestId = participant?.conversation.requestId;
        if (!participant || !requestId) return null;
        const access = await this.inquiries.inspect(
          participant,
          requestId,
          answering ? 'answer' : 'call',
          tx,
        );
        if (!access.inquiry.canCall || !access.recipientUserId || !access.callerName) return null;
        return {
          peerUserId: access.recipientUserId,
          callerName: access.callerName,
          peerName: access.inquiry.otherParticipant.displayName,
          role: participant.role,
          requestId,
          bookingId: access.bookingId,
        };
      });
    } catch (error) {
      if (error instanceof AppError && error.code === 'NOT_FOUND') return null;
      throw error;
    }
  }
}
