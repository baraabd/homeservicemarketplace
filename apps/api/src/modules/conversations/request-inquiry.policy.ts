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

type InquiryDecision =
  | { allowed: true; providerId: string; seekerUserId: string }
  | { allowed: false; reason: 'UNAVAILABLE' | 'PAID_PLAN_REQUIRED' };

const unavailable: InquiryDecision = { allowed: false, reason: 'UNAVAILABLE' };

/** A request thread is a private question between one eligible provider
 * and the request owner. Past messages remain readable, but opening the
 * composer never grants a right to send after eligibility changes. */
@Injectable()
export class RequestInquiryPolicy {
  constructor(
    private readonly conversations: ConversationRepository,
    private readonly requests: ServiceRequestRepository,
    private readonly providers: ProviderProfileRepository,
    private readonly capabilities: ProviderCapabilityService,
  ) {}

  async open(providerUserId: string, requestId: string, tx: PrismaTx) {
    const decision = await this.decide(providerUserId, requestId, 'write', tx);
    if (!decision.allowed) {
      if (decision.reason === 'PAID_PLAN_REQUIRED') {
        throw new AppError('FORBIDDEN', 'Inquiries require a paid subscription.', 403, {
          reason: decision.reason,
        });
      }
      throw new AppError('NOT_FOUND', 'Request not found.', 404);
    }
    return decision;
  }

  async inspect(
    participant: ConversationParticipant,
    requestId: string,
    mode: 'read' | 'write',
    tx: PrismaTx,
  ) {
    const context = await this.conversations.inquiryContext(
      participant.conversationId,
      requestId,
      tx,
    );
    const provider = context?.participants.find((p) => p.role === 'PROVIDER');
    const seeker = context?.participants.find((p) => p.role === 'SEEKER');
    const self = participant.role === 'PROVIDER' ? provider : seeker;
    if (!provider?.userId || !seeker?.userId || self?.userId !== participant.userId) {
      throw new AppError('NOT_FOUND', 'Conversation not found.', 404);
    }
    // Even for a seeker reply, eligibility belongs to the provider.
    const decision = await this.decide(provider.userId, requestId, mode, tx);
    const canReply =
      decision.allowed &&
      decision.providerId === provider.providerProfileId &&
      decision.seekerUserId === seeker.userId;
    if (mode === 'write' && !canReply) {
      throw new AppError('FORBIDDEN', 'This inquiry is read-only.', 403, {
        reason: 'INQUIRY_CLOSED',
      });
    }
    const category = context?.request?.category;
    return {
      recipientUserId: participant.role === 'PROVIDER' ? seeker.userId : provider.userId,
      inquiry: {
        canReply,
        serviceName: category?.labelEn ?? 'Service request',
        serviceNameAr: category?.labelAr ?? 'طلب خدمة',
      },
    };
  }

  private async decide(
    providerUserId: string,
    requestId: string,
    mode: 'read' | 'write',
    tx: PrismaTx,
  ): Promise<InquiryDecision> {
    const capability = ProviderCapability.SubmitBid;
    if (mode === 'write') {
      // Same lock order as bid acceptance: request → user → profile.
      // This also serializes concurrent opens for the same request.
      if (!(await this.requests.lockForLifecycle(requestId, tx))) return unavailable;
      if (!(await this.capabilities.canInTransaction(providerUserId, capability, tx)))
        return unavailable;
    } else {
      const holders = await this.capabilities.holdersAmong([providerUserId], capability, tx);
      if (!holders.has(providerUserId)) return unavailable;
    }

    const profile = await this.providers.findMarketplaceProfileByUserId(providerUserId, tx);
    if (!profile) return unavailable;
    const now = new Date();
    const access = (await loadMapAccess(tx, [profile], now)).get(profile.id);
    const request = await findVisibleRequest(tx, this.requests, requestId, profile, access);
    if (!request) return unavailable;
    if (!(await canInquireBeforeBid(tx, profile, access, now))) {
      return { allowed: false, reason: 'PAID_PLAN_REQUIRED' };
    }
    return { allowed: true, providerId: profile.id, seekerUserId: request.seekerUserId };
  }
}
