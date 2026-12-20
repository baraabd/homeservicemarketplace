import { Injectable } from '@nestjs/common';
import { ProviderCapability } from '@homeservicemarketplace/contracts';
import type { ConversationParticipant, PrismaTx } from '@homeservicemarketplace/database';

import { ProviderProfileRepository } from '../../infrastructure/persistence/bids/provider-profile.repository';
import { ConversationRepository } from '../../infrastructure/persistence/conversations/conversation.repository';
import { ServiceRequestRepository } from '../../infrastructure/persistence/requests/service-request.repository';
import { AppError } from '../../shared/errors/app-error';
import { findVisibleRequest } from '../provider/available-requests/available-requests.service';
import {
  canInquireBeforeBid,
  loadMapAccess,
} from '../provider/available-requests/marketplace-access';
import { ProviderCapabilityService } from '../provider/capability/provider-capability.service';
import {
  canPlaceCall,
  isActiveBooking,
  type InquiryPhase as Phase,
} from './conversation-lifecycle';
import { otherParticipant, serviceNames } from './conversation-projection';
import { providerMessageAccess } from './provider-message-access';

type InquiryMode = 'read' | 'write' | 'call' | 'answer';
type MessagingRestriction = 'PAID_PLAN_REQUIRED' | 'CUSTOMER_MESSAGE_REQUIRED';
type InquiryDecision = { phase: Phase } & (
  | { allowed: true; providerId: string; seekerUserId: string; bookingId: string | null }
  | { allowed: false; reason: 'UNAVAILABLE' | MessagingRestriction }
);

/** Values already resolved from an owned bid, booking or room, never from
 * a client-supplied identity. Revalidated after taking the request lock. */
interface ExpectedLink {
  side: ConversationParticipant['role'];
  conversationId?: string;
  providerId?: string;
  seekerUserId?: string;
  bookingId?: string;
  bidId?: string;
}

const unavailable = (phase: Phase): InquiryDecision => ({
  allowed: false,
  phase,
  reason: 'UNAVAILABLE',
});

function restricted(reason: MessagingRestriction) {
  const message =
    reason === 'CUSTOMER_MESSAGE_REQUIRED'
      ? 'You can reply once the customer sends you a message about this request.'
      : 'Starting an inquiry before bidding requires a paid subscription.';
  return new AppError('FORBIDDEN', message, 403, { reason });
}

/** Pre-bid inquiries are paid. After a quote the customer may always
 * initiate, and the same conversation follows the pair into a booking. */
@Injectable()
export class RequestInquiryPolicy {
  constructor(
    private readonly conversations: ConversationRepository,
    private readonly requests: ServiceRequestRepository,
    private readonly providers: ProviderProfileRepository,
    private readonly capabilities: ProviderCapabilityService,
  ) {}

  async open(providerUserId: string, requestId: string, tx: PrismaTx, expected: ExpectedLink) {
    const decision = await this.decide(providerUserId, requestId, 'write', tx, expected);
    if (!decision.allowed) {
      if (decision.reason !== 'UNAVAILABLE') throw restricted(decision.reason);
      throw new AppError('NOT_FOUND', 'Request not found.', 404);
    }
    return decision;
  }

  async authorizeSend(participant: ConversationParticipant, requestId: string, tx: PrismaTx) {
    const context = await this.conversations.messageContext(
      participant.conversationId,
      requestId,
      tx,
    );
    const { attachBookingId, other } = await this.authorizeRoom(
      participant,
      requestId,
      'write',
      tx,
      context,
    );
    return { attachBookingId, recipientUserId: other?.userId ?? undefined };
  }

  async inspect(
    participant: ConversationParticipant,
    requestId: string,
    mode: InquiryMode,
    tx: PrismaTx,
  ) {
    const context = await this.conversations.inquiryContext(
      participant.conversationId,
      requestId,
      tx,
    );
    if (!context) throw new AppError('NOT_FOUND', 'Conversation not found.', 404);
    const { self, other, decision, attachBookingId } = await this.authorizeRoom(
      participant,
      requestId,
      mode,
      tx,
      context,
    );
    return {
      attachBookingId,
      recipientUserId: other?.userId ?? undefined,
      bookingId: decision.allowed ? decision.bookingId : null,
      callerName: other ? otherParticipant(other.role, self).displayName : undefined,
      inquiry: {
        requestId,
        phase: decision.phase,
        canReply: decision.allowed,
        canCall: decision.allowed && canPlaceCall(decision.phase, context.participants),
        ...(!decision.allowed && { reason: decision.reason }),
        ...serviceNames(context.request),
        otherParticipant: otherParticipant(participant.role, other),
      },
    };
  }

  // The write projection intentionally omits presentation and voice data.
  // Both projections go through the same authority and booking checks.
  private async authorizeRoom<
    T extends Pick<ConversationParticipant, 'role' | 'providerProfileId' | 'userId'>,
  >(
    participant: ConversationParticipant,
    requestId: string,
    mode: InquiryMode,
    tx: PrismaTx,
    context: { bookingId: string | null; participants: readonly T[] } | null,
  ) {
    const provider = context?.participants.find((p) => p.role === 'PROVIDER');
    const seeker = context?.participants.find((p) => p.role === 'SEEKER');
    const asProvider = participant.role === 'PROVIDER';
    const self = asProvider ? provider : seeker;
    const other = asProvider ? seeker : provider;
    if (!context || !self?.userId || self.userId !== participant.userId) {
      throw new AppError('NOT_FOUND', 'Conversation not found.', 404);
    }

    // A missing provider can never grant access. A removed customer receives
    // no notifications; paid providers retain their own booking history.
    let decision =
      provider?.userId && provider.providerProfileId && (seeker?.userId || context.bookingId)
        ? await this.decide(provider.userId, requestId, mode, tx, {
            side: participant.role,
            conversationId: participant.conversationId,
            providerId: provider.providerProfileId,
            seekerUserId: seeker?.userId ?? undefined,
            bookingId: context.bookingId ?? undefined,
          })
        : unavailable(context.bookingId ? 'BOOKING' : 'REQUEST');
    // A customer can reply in an already open room just after accepting a
    // quote. Promote it on that first write. Older deployments could create
    // a separate booking room; retain their inquiry as read-only history.
    let attachBookingId: string | undefined;
    if (decision.allowed && decision.bookingId && !context.bookingId) {
      const room = await this.conversations.findLiveBookingRoom(decision.bookingId, tx);
      if (!room && mode === 'write') attachBookingId = decision.bookingId;
      if (room && room.id !== participant.conversationId) decision = unavailable('BOOKING');
    }
    if (mode === 'write' && !decision.allowed) {
      if (decision.reason !== 'UNAVAILABLE') throw restricted(decision.reason);
      throw new AppError('FORBIDDEN', 'This conversation is read-only.', 403, {
        reason: 'INQUIRY_CLOSED',
      });
    }
    return { self, other, decision, attachBookingId };
  }

  private async decide(
    providerUserId: string,
    requestId: string,
    mode: InquiryMode,
    tx: PrismaTx,
    expected: ExpectedLink,
  ): Promise<InquiryDecision> {
    // Same lock order as bid acceptance: request → user → profile.
    // The lock spans lookup, any booking attachment and both participants.
    const lock = mode !== 'read';
    if (lock && !(await this.requests.lockForLifecycle(requestId, tx))) {
      return unavailable('REQUEST');
    }
    let link;
    if (mode === 'write' && expected.bookingId && expected.conversationId) {
      await this.capabilities.lockProvidersForShare([providerUserId], tx);
      link = await this.conversations.bookedMessageLink(
        requestId,
        providerUserId,
        expected.bookingId,
        expected.conversationId,
        tx,
      );
    } else {
      link = await this.conversations.requestLink(
        requestId,
        providerUserId,
        tx,
        expected.bookingId,
      );
    }
    const booking = link?.bookings[0];
    const bid = link?.bids?.[0];
    const phase: Phase = booking || expected.bookingId ? 'BOOKING' : bid ? 'BID' : 'REQUEST';
    if (
      !link ||
      (expected.side === 'SEEKER' && !expected.seekerUserId) ||
      (expected.seekerUserId && link.seekerUserId !== expected.seekerUserId) ||
      (expected.bookingId && booking?.id !== expected.bookingId) ||
      (expected.bidId && (booking?.bidId ?? bid?.id) !== expected.bidId) ||
      (booking && booking.seekerUserId !== link.seekerUserId) ||
      (booking && !isActiveBooking(booking.status, link.status)) ||
      (!booking && link.status !== 'OPEN_FOR_BIDS') ||
      (phase === 'REQUEST' && (link._count?.bids !== 0 || mode === 'answer' || mode === 'call'))
    )
      return unavailable(phase);

    const capability = booking ? ProviderCapability.ManageBookings : ProviderCapability.SubmitBid;
    // Even in an established room, resolve live grants after taking the
    // locks. Only the account and profile facts come from the locked join.
    const { lockedProfile } = link;
    const eligible =
      lock && !lockedProfile
        ? await this.capabilities.canInTransaction(providerUserId, capability, tx)
        : (
            await this.capabilities.holdersAmong(
              [providerUserId],
              capability,
              tx,
              lockedProfile ? [lockedProfile] : undefined,
            )
          ).has(providerUserId);
    if (!eligible) return unavailable(phase);

    const marketplace = lockedProfile
      ? null
      : await this.providers.findMarketplaceProfileByUserId(providerUserId, tx);
    const profile = lockedProfile ?? marketplace;
    if (
      !profile ||
      (expected.providerId && profile.id !== expected.providerId) ||
      (link.targetProviderId && profile.id !== link.targetProviderId) ||
      (booking && booking.providerId !== profile.id) ||
      (bid && bid.providerId !== profile.id)
    )
      return unavailable(phase);

    if (booking && lock && !lockedProfile) {
      const current = await this.conversations.lockBookingStatus(booking.id, requestId, tx);
      if (!current || !isActiveBooking(current, link.status)) return unavailable(phase);
    }

    if (phase === 'REQUEST') {
      if (!marketplace) return unavailable(phase);
      const now = new Date();
      const access = (await loadMapAccess(tx, [marketplace], now)).get(marketplace.id);
      const request = await findVisibleRequest(tx, this.requests, requestId, marketplace, access);
      if (!request || request.seekerUserId !== link.seekerUserId) return unavailable(phase);
      if (!(await canInquireBeforeBid(tx, marketplace, access, now))) {
        return { allowed: false, reason: 'PAID_PLAN_REQUIRED', phase };
      }
    } else if (expected.side !== 'SEEKER' && mode !== 'answer') {
      // A reply-only provider may answer a call the customer initiated.
      // Answering never grants permission to start a new call or message.
      const writable = await providerMessageAccess(tx, profile, [requestId], {
        conversationId: expected.conversationId,
      });
      if (!writable.has(requestId)) {
        return { allowed: false, reason: 'CUSTOMER_MESSAGE_REQUIRED', phase };
      }
    }
    return {
      allowed: true,
      phase,
      providerId: profile.id,
      seekerUserId: link.seekerUserId,
      bookingId: booking?.id ?? null,
    };
  }
}
