import { enqueueMarketplaceEvent } from '../../notifications/marketplace/events';
import { isActiveBooking } from '../../conversations/conversation-lifecycle';
import { providerNotificationName } from '../public-profile/marketplace-identity';
import { assertInAppMessage } from '../../../shared/identity/marketplace-contact';
import {
  providerMessageAccess,
  providerMessageState,
} from '../../conversations/provider-message-access';
import { cashExecution } from '../../bookings/cash-execution';
import { Injectable, Optional } from '@nestjs/common';
import { ResourceChangeService } from '../../resource-change.service';
import type {
  ListMyBidsQuery,
  ListMyBidsResponse,
  MyBidSummary,
  SubmitBidRequest,
  SubmitBidResponse,
  WithdrawBidResponse,
} from '@homeservicemarketplace/contracts';
import {
  NotificationResourceType,
  NotificationType,
  ServiceRequestEventType,
} from '@homeservicemarketplace/database';
import type { Bid } from '@homeservicemarketplace/database';

import { BidRepository } from '../../../infrastructure/persistence/bids/bid.repository';
import { ProviderCapabilityService } from '../capability/provider-capability.service';
import { ProviderProfileRepository } from '../../../infrastructure/persistence/bids/provider-profile.repository';
import { ServiceRequestRepository } from '../../../infrastructure/persistence/requests/service-request.repository';
import { ServiceRequestEventRepository } from '../../../infrastructure/persistence/requests/service-request-event.repository';
import { MarketplaceWriteAdmission } from '../../../infrastructure/prisma/marketplace-write-admission';
import { TransactionRunner } from '../../../infrastructure/prisma/transaction.runner';
import { AppError } from '../../../shared/errors/app-error';
import {
  ProviderCapability,
  AmountUnitError,
  parseApprovedBidAmount,
  publicJobText,
} from '@homeservicemarketplace/contracts';
import { NotificationsService } from '../../notifications/notifications.service';
import {
  constrainsAnything,
  toServiceArea,
} from '../available-requests/available-requests.service';
import { loadMapAccess, marketCategories } from '../available-requests/marketplace-access';
import { requestCurrency } from '../../../shared/geo/market-pricing';
import { enforceSyrianMarket, SYRIAN_SERVICE_MARKET } from '../../../config/commercial-market';
import { requireQuotableMarket } from '../../requests/service-market';
import { toProviderProfileSummary } from '../provider-profile.mapper';
import {
  requestDistance,
  requestPoint,
  resolveDistanceOrigin,
  type DistanceOrigin,
} from '../request-distance';

const DEFAULT_PAGE_SIZE = 20;

// Provider bids module (Sprint 5 slice 5.3).
//
// Routes:
//   POST /v1/me/provider/bids          — submit a new PENDING bid
//   GET  /v1/me/provider/bids          — list my bids (any status)
//   POST /v1/me/provider/bids/:id/withdraw — flip own PENDING bid → WITHDRAWN
//
// Every method derives `providerUserId` from the authenticated session;
// the wire never carries providerId. The submit + withdraw transitions
// run inside one transaction so the bid row, the request timeline
// event, and the seeker's notification land atomically (or all roll
// back).
@Injectable()
export class ProviderBidsService {
  constructor(
    private readonly providers: ProviderProfileRepository,
    private readonly bids: BidRepository,
    private readonly requests: ServiceRequestRepository,
    private readonly events: ServiceRequestEventRepository,
    private readonly notifications: NotificationsService,
    private readonly tx: TransactionRunner,
    private readonly capabilities: ProviderCapabilityService,
    @Optional() private readonly changes?: ResourceChangeService,
    @Optional()
    private readonly writes: MarketplaceWriteAdmission = new MarketplaceWriteAdmission(),
  ) {}

  // ─── submit ──────────────────────────────────────────────────────────────────
  submit(providerUserId: string, input: SubmitBidRequest): Promise<SubmitBidResponse> {
    return this.writes.run(`request:${input.requestId}`, () =>
      this.submitBid(providerUserId, input),
    );
  }

  private async submitBid(
    providerUserId: string,
    input: SubmitBidRequest,
  ): Promise<SubmitBidResponse> {
    // K02 — the one decimal → minor-unit conversion, before any lock is
    // taken. The currency is server policy: only an approved currency is
    // accepted, and the stored scale comes from the policy, not the client.
    const price = parseBidPrice(input.amountDecimal, input.currency);
    if (input.note?.trim()) assertInAppMessage(input.note);
    const committed = await this.tx.run(async (tx) => {
      // Match acceptance's request → provider order to avoid a lock cycle.
      if (!(await this.requests.lockForLifecycle(input.requestId, tx)))
        throw new AppError('NOT_FOUND', 'Request not found.', 404);
      // The guard ran before admission. Recheck a possible suspension or
      // lapse under the same exclusive profile lock as the area decision.
      if (
        !(await this.capabilities.canInTransaction(
          providerUserId,
          ProviderCapability.SubmitBid,
          tx,
          'update',
        ))
      ) {
        throw new AppError('FORBIDDEN', 'You cannot submit a bid right now.', 403);
      }
      const profile = await this.providers.findByUserIdWithCategories(providerUserId, tx);
      if (!profile) {
        throw new AppError('NOT_FOUND', 'Provider profile not found.', 404);
      }

      // R07 — lock first, then authorize against the SAME category + service
      // area predicate as provider request detail. A guessed id cannot bypass
      // feed visibility, and cancel/accept cannot race the bid insert.
      const access = (await loadMapAccess(tx, [profile])).get(profile.id);
      const categoryIds = marketCategories(profile, access);
      const serviceArea = toServiceArea(profile, null);
      if (categoryIds.length === 0 || !constrainsAnything(serviceArea)) {
        throw new AppError('NOT_FOUND', 'Request not found.', 404);
      }
      const request = await this.requests.findAvailableForProvider(
        input.requestId,
        {
          excludeSeekerUserId: profile.userId ?? null,
          categoryIds,
          serviceArea,
          access: access?.window,
        },
        tx,
      );
      if (!request) throw new AppError('NOT_FOUND', 'Request not found.', 404);
      requireQuotableMarket(request);
      const summary = toProviderProfileSummary(profile);
      if (summary.pricing?.status !== 'AVAILABLE')
        throw new AppError('CONFLICT', 'Your operating area needs review before quoting.', 409, {
          reason: 'WORK_AREA_REVIEW_REQUIRED',
        });
      if (price.currency !== requestCurrency(request.currency))
        throw new AppError('VALIDATION_ERROR', 'Use the currency shown on this request.', 400, {
          reason: 'REQUEST_CURRENCY_MISMATCH',
          currency: requestCurrency(request.currency),
        });

      // One-active-bid invariant. Withdrawn bids do not count — the
      // provider may resubmit a fresh PENDING bid after withdrawing.
      const existing = await this.bids.findActiveBidForRequest(profile.id, input.requestId, tx);
      if (existing) {
        throw new AppError('CONFLICT', 'You already have an active bid on this request.', 409, {
          reason: 'ACTIVE_BID_EXISTS',
        });
      }

      const created = await this.bids.createForProvider(
        {
          requestId: input.requestId,
          providerId: profile.id,
          isPriorityRanked: access?.plan.priorityBidPlacement ?? false,
          amount: price.amount,
          currency: price.currency,
          amountScale: price.amountScale,
          pricingType: input.pricingType,
          note: input.note ?? null,
          responseTimeMinutes: input.responseTimeMinutes ?? null,
        },
        tx,
      );

      // Append a request-timeline event so the seeker's bid feed and
      // request timeline reflect the new bid without any guesswork.
      await this.events.create(
        {
          requestId: input.requestId,
          actorUserId: providerUserId,
          type: ServiceRequestEventType.REQUEST_UPDATED,
          metadata: { newBidId: created.id, providerId: profile.id },
        },
        tx,
      );

      // Notify the seeker that a new bid arrived. Body uses provider's
      // displayName — never the providerUserId.
      //
      // Sprint 7.6 — actor metadata threaded so the seeker's side-
      // effects bridge fires UX (provider is the actor, seeker is the
      // non-actor recipient → anti-echo passes). resourceId is the
      // BID id (not the request id) — the seeker UI's tap dispatcher
      // resolves the parent request from metadata.requestId.
      await this.notifications.createForUser(
        {
          userId: request.seekerUserId,
          type: NotificationType.BID_RECEIVED,
          title: 'New bid received',
          body: `${providerNotificationName(profile.displayName)} bid on your request.`,
          resourceType: NotificationResourceType.BID,
          resourceId: created.id,
          deepLink: `/home/requests/${input.requestId}/bids/${created.id}`,
          metadata: { requestId: input.requestId, providerId: profile.id },
          actorUserId: providerUserId,
        },
        tx,
      );

      await enqueueMarketplaceEvent(tx, { event: 'bidReceived', bidId: created.id });

      // Project from the same authorized request and profile before commit.
      const origin = await resolveDistanceOrigin(summary, this.providers, tx);
      return { bid: myBidSummary(created, request, origin, null) };
    });
    this.changes?.notify('jobs', providerUserId);
    return committed;
  }

  // ─── list mine ──────────────────────────────────────────────────────────────
  async list(providerUserId: string, query: ListMyBidsQuery): Promise<ListMyBidsResponse> {
    // Reuse the validated city centre from the marketplace projection so
    // the first-page totals do not cost an extra round trip for distance.
    const profile = await this.providers.findMarketplaceProfileByUserId(providerUserId);
    if (!profile) {
      throw new AppError('NOT_FOUND', 'Provider profile not found.', 404);
    }
    // A cursor names a position in this provider's own list. Prisma resolves
    // it by id alone, so a foreign or invented id would position the page.
    if (query.cursor && !(await this.bids.isCursorOwnedByProvider(query.cursor, profile.id))) {
      throw new AppError('VALIDATION_ERROR', 'Invalid cursor.', 400);
    }
    const take = Math.min(Math.max(query.limit ?? DEFAULT_PAGE_SIZE, 1), 100);
    const args = {
      providerId: profile.id,
      status: query.status,
      take: take + 1,
      cursor: query.cursor,
    };
    // Keep the first page, its owner-wide counts and message permissions on
    // the same snapshot. Cursor pages don't need to recompute the totals.
    const { page, statusCounts, access, nextCursor } = await this.tx.run(
      async (tx) => {
        const rows = await this.bids.listForProvider(args, tx);
        const page = rows.slice(0, take);
        const ids = page.map((bid) => bid.requestId);
        const summary = query.cursor
          ? undefined
          : await this.bids.providerPageSummary(profile, ids, tx);
        const access = await providerMessageAccess(tx, profile, ids, summary);
        return {
          page,
          statusCounts: summary?.statusCounts,
          access,
          nextCursor: rows.length > take ? page[page.length - 1].id : null,
        };
      },
      query.cursor ? undefined : { isolationLevel: 'RepeatableRead' },
    );
    const origin = page.length ? await resolveDistanceOrigin(profile, this.providers) : null;
    const items = page.map((row) => {
      const summary = myBidSummary(row, row.request, origin, row.booking);
      const active = row.status === 'PENDING' && row.request.status === 'OPEN_FOR_BIDS';
      const booked =
        row.status === 'ACCEPTED' &&
        summary.booking &&
        isActiveBooking(summary.booking.status, row.request.status);
      return !row.request.deletedAt && (active || booked)
        ? { ...summary, ...providerMessageState(access, row.requestId) }
        : { ...summary, canMessage: false };
    });
    return { items, nextCursor, ...(statusCounts && { statusCounts }) };
  }

  // ─── withdraw ────────────────────────────────────────────────────────────────
  async withdraw(providerUserId: string, bidId: string): Promise<WithdrawBidResponse> {
    const committed = await this.tx.run(async (tx) => {
      const profile = await this.providers.findByUserId(providerUserId, tx);
      if (!profile) {
        throw new AppError('NOT_FOUND', 'Provider profile not found.', 404);
      }
      const owned = await this.bids.findOwnedByProvider(profile.id, bidId, tx);
      if (!owned) {
        throw new AppError('NOT_FOUND', 'Bid not found.', 404);
      }
      if (owned.status === 'WITHDRAWN') {
        throw new AppError('CONFLICT', 'Bid already withdrawn.', 409);
      }
      if (owned.status !== 'PENDING') {
        // ACCEPTED / REJECTED bids are terminal — withdrawing them
        // would either undo a confirmed booking (too risky) or silently
        // mutate a rejected record.
        throw new AppError('CONFLICT', 'Only pending bids can be withdrawn.', 409);
      }
      // Serialize withdrawal with sends and acceptance on the same request.
      if (!(await this.requests.lockForLifecycle(owned.requestId, tx))) {
        throw new AppError('NOT_FOUND', 'Request not found.', 404);
      }
      const flipped = await this.bids.setStatusIf(bidId, 'PENDING', 'WITHDRAWN', tx);
      if (flipped.count === 0) {
        // Concurrent writer beat us — be honest.
        throw new AppError('CONFLICT', 'Bid is no longer withdraw-able.', 409);
      }
      // Reload the (now WITHDRAWN) bid so the response shows the final
      // state. We also need the request id for the timeline event.
      const reloaded = await this.bids.findOwnedByProvider(profile.id, bidId, tx);
      if (!reloaded) {
        throw new AppError('NOT_FOUND', 'Bid not found.', 404);
      }
      await this.events.create(
        {
          requestId: reloaded.requestId,
          actorUserId: providerUserId,
          type: ServiceRequestEventType.REQUEST_UPDATED,
          metadata: { withdrawnBidId: bidId, providerId: profile.id },
        },
        tx,
      );
      // No post-commit reads: a failed projection cannot report a successful
      // withdrawal to the caller as a failure.
      const request = await this.requests.findById(reloaded.requestId, tx);
      if (!request) {
        throw new AppError('INTERNAL_ERROR', 'Failed to load request for bid response.', 500);
      }
      const origin = await resolveDistanceOrigin(profile, this.providers, tx);
      return {
        bid: myBidSummary(reloaded, request, origin, null),
        seekerUserId: request.seekerUserId,
      };
    });
    this.changes?.notify('jobs', providerUserId, committed.seekerUserId);
    return { bid: committed.bid };
  }
}

type BidListRow = Awaited<ReturnType<BidRepository['listForProvider']>>[number];

// List, submit and withdraw share the same allowlist. Only rounded distances,
// never the request coordinates or the provider's work point, leave this DTO.
function myBidSummary(
  bid: Bid,
  request: BidListRow['request'],
  origin: DistanceOrigin,
  booking: BidListRow['booking'],
): MyBidSummary {
  const snapshot = (request.addressSnapshot ?? {}) as { city?: string; country?: string };
  return {
    id: bid.id,
    publicCode: bid.publicCode,
    amount: bid.amount,
    currency: bid.currency,
    amountScale: bid.amountScale,
    pricingType: bid.pricingType,
    note: bid.note,
    status: bid.status,
    responseTimeMinutes: bid.responseTimeMinutes,
    submittedAt: bid.submittedAt.toISOString(),
    request: {
      id: request.id,
      publicCode: request.publicCode,
      category: request.category
        ? {
            id: request.category.id,
            slug: request.category.slug,
            labelEn: request.category.labelEn,
            labelAr: request.category.labelAr,
          }
        : null,
      customServiceText: publicJobText(request.customServiceText),
      description: publicJobText(request.description),
      city: snapshot.city ?? '',
      country: snapshot.country ?? '',
      ...requestDistance(origin, requestPoint(request)),
    },
    booking:
      booking && booking.deletedAt === null
        ? {
            id: booking.id,
            publicCode: booking.publicCode,
            status: booking.status,
            ...cashExecution(booking.status, booking.execution),
          }
        : null,
  };
}

function parseBidPrice(
  amountDecimal: string,
  currency: string,
): ReturnType<typeof parseApprovedBidAmount> {
  if (enforceSyrianMarket() && currency !== SYRIAN_SERVICE_MARKET.currency) {
    throw new AppError('VALIDATION_ERROR', 'Quote this service in Syrian pounds.', 400, {
      reason: 'CURRENCY_NOT_APPROVED',
      currency: SYRIAN_SERVICE_MARKET.currency,
    });
  }
  try {
    return parseApprovedBidAmount(amountDecimal, currency);
  } catch (err) {
    if (err instanceof AmountUnitError) {
      throw new AppError('VALIDATION_ERROR', err.message, 400, { reason: err.code });
    }
    throw err;
  }
}
