import { Injectable } from '@nestjs/common';
import { ProviderCapability } from '@homeservicemarketplace/contracts';
import { ConversationParticipantRole } from '@homeservicemarketplace/database';

import { ConversationParticipantRepository } from '../../infrastructure/persistence/conversations/conversation-participant.repository';
import { FreshReadBatch } from '../../infrastructure/persistence/fresh-read-batch';
import { ProviderProfileRepository } from '../../infrastructure/persistence/bids/provider-profile.repository';
import { SessionRepository } from '../../infrastructure/persistence/iam/session.repository';
import { ProviderCapabilityService } from '../provider/capability/provider-capability.service';

/** Whether a user may receive a conversation's events, and as which side. */
export type ConversationReceipt =
  | { allowed: false }
  | { allowed: true; side: 'SEEKER' }
  | { allowed: true; side: 'PROVIDER'; providerProfileId: string | null };

type BatchReceipt = ConversationReceipt | 'individual';
const MAX_INDIVIDUAL_READS = 8;

// Sprint 7.0 (refined): minimal authorization helper used by the
// Socket.IO gateway to decide:
//   1. Whether the connecting user owns a provider profile (so the
//      gateway can server-join `provider:{profileId}`).
//   2. Whether the user is a participant of a conversation before
//      a `subscribe:conversation` joins `conversation:{id}`.
//
// Wraps the existing repositories the REST surface uses for the
// same checks — same gate, same answer; no separate authz path.
@Injectable()
export class ConversationParticipantGate {
  constructor(
    private readonly providerProfiles: ProviderProfileRepository,
    private readonly participants: ConversationParticipantRepository,
    // Retained constructor position for existing R12 integration composition.
    // Session authority lives in SessionValidationService and original claims.
    _sessions: SessionRepository,
    private readonly capabilities: ProviderCapabilityService,
  ) {}

  async findProviderProfileId(userId: string): Promise<string | null> {
    const profile = await this.providerProfiles.findByUserId(userId);
    return profile?.id ?? null;
  }

  /**
   * R12 — may this user receive this conversation's events?
   *
   * The same answer REST gives for reading it. A seeker-side participant reads
   * through /v1/me/conversations (session only). A provider-side participant
   * reads through /v1/provider/conversations, which also requires the provider
   * to be allowed to manage bookings; the realtime room must not be a way
   * round that. Both participants may share the room.
   */
  async mayReceiveConversation(
    userId: string,
    conversationId: string,
  ): Promise<ConversationReceipt> {
    const receipt = await this.receipts.get({ userId, conversationId });
    // The full inquiry lookup belongs to this caller. A slow or failed check
    // must not stall or disconnect unrelated members of a successful batch.
    if (receipt !== 'individual') return receipt;
    // A whole batch of private inquiries must not fan out into simultaneous
    // individual DB calls. Transfer a slot directly to the oldest waiter.
    if (this.activeIndividuals < MAX_INDIVIDUAL_READS) this.activeIndividuals++;
    else await new Promise<void>((ready) => this.individuals.push(ready));
    try {
      return await this.receiptForOne(userId, conversationId);
    } finally {
      const next = this.individuals.shift();
      if (next) next();
      else this.activeIndividuals--;
    }
  }

  private activeIndividuals = 0;
  private readonly individuals: Array<() => void> = [];

  private readonly receipts = new FreshReadBatch<
    { userId: string; conversationId: string },
    BatchReceipt
  >(async (pairs) => {
    if (pairs.length === 1) return ['individual'];
    const rows = await this.participants.realtimeParticipants(pairs);
    return pairs.map(({ userId, conversationId }): BatchReceipt => {
      const row = rows.find(
        (item) => item.userId === userId && item.conversationId === conversationId,
      );
      if (!row) return { allowed: false };
      if (row.role === ConversationParticipantRole.SEEKER) {
        // Unlike a booking thread, an empty request composer may be private.
        // Leave those decisions to the full bid + first-message predicate.
        if (row.conversation.requestId !== null && row.conversation.bookingId === null)
          return 'individual';
        return { allowed: true, side: 'SEEKER' };
      }
      const profile = row.provider;
      if (
        row.role !== ConversationParticipantRole.PROVIDER ||
        !profile ||
        profile.userId !== userId ||
        profile.id !== row.providerProfileId ||
        !this.capabilities.canFromProjection(profile, ProviderCapability.ManageBookings)
      )
        return { allowed: false };
      return { allowed: true, side: 'PROVIDER', providerProfileId: profile.id };
    });
  });

  private async receiptForOne(
    userId: string,
    conversationId: string,
  ): Promise<ConversationReceipt> {
    const participant = await this.participants.findByConversationAndUser(conversationId, userId);
    if (!participant) return { allowed: false };
    if (participant.role === ConversationParticipantRole.SEEKER) {
      return { allowed: true, side: 'SEEKER' };
    }
    if (
      participant.role !== ConversationParticipantRole.PROVIDER ||
      !participant.providerProfileId
    ) {
      return { allowed: false };
    }
    // A stale participant row must not transfer a former profile owner's
    // conversation to an unrelated provider profile now held by that user.
    const profile = await this.providerProfiles.findByUserId(userId);
    if (profile?.id !== participant.providerProfileId) return { allowed: false };
    const working = await this.capabilities.can(userId, ProviderCapability.ManageBookings);
    if (!working) return { allowed: false };
    return { allowed: true, side: 'PROVIDER', providerProfileId: participant.providerProfileId };
  }

  async userIsParticipant(userId: string, conversationId: string): Promise<boolean> {
    const participant = await this.participants.findByConversationAndUser(conversationId, userId);
    return participant !== null;
  }
}
