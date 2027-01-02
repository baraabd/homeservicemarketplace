import { enqueueMarketplaceEvent } from '../notifications/marketplace/events';
import { isActiveBooking } from '../conversations/conversation-lifecycle';
import { publicMarketplaceText } from '../../shared/identity/marketplace-contact';
import { canAccessBidProvider } from './bid-provider-access';
import { toProviderSummary } from './provider-bid-summary';
import { Injectable, Optional } from '@nestjs/common';
import { RequestAvailableAudience } from '../requests/outbox/request-available.handler';
import { ResourceChangeService, invalidateUsers } from '../resource-change.service';
import { isAnnualMarket } from '../annual-plans/annual-plan-resolver';
import { reserveAnnualSlot } from './reserve-annual-slot';
import { cashExecution } from '../bookings/cash-execution';
import type {
  AcceptBidResponse,
  BidAcceptedRealtimePayload,
  BidListResponse,
  BidSummary,
  BookingCreatedRealtimePayload,
  BookingSummary,
  ListBidsQuery,
} from '@homeservicemarketplace/contracts';
import { APPROVED_CURRENCY_SCALES, ProviderCapability } from '@homeservicemarketplace/contracts';
import { isQuotableMarket } from '../requests/service-market';
import {
  BookingEventType,
  NotificationResourceType,
  NotificationType,
  ServiceRequestEventType,
  ServiceRequestStatus,
} from '@homeservicemarketplace/database';
import type { Booking } from '@homeservicemarketplace/database';

import {
  BidRepository,
  type BidWithProvider,
  type SeekerBid,
  type BidSortKey as RepoSortKey,
} from '../../infrastructure/persistence/bids/bid.repository';
import { BookingEventRepository } from '../../infrastructure/persistence/bookings/booking-event.repository';
import { BookingRepository } from '../../infrastructure/persistence/bookings/booking.repository';
import { ServiceRequestRepository } from '../../infrastructure/persistence/requests/service-request.repository';
import { ServiceRequestEventRepository } from '../../infrastructure/persistence/requests/service-request-event.repository';
import { MarketplaceWriteAdmission } from '../../infrastructure/prisma/marketplace-write-admission';
import { TransactionRunner } from '../../infrastructure/prisma/transaction.runner';
import { AppError } from '../../shared/errors/app-error';
import { NotificationsService } from '../notifications/notifications.service';
import { ProviderCapabilityService } from '../provider/capability/provider-capability.service';
import { RealtimeEventsPublisher } from '../realtime/realtime-events.publisher';

/** Only pending quotes can become new bookings. A missing scale cannot
 * establish a Syrian-pound price. Never re-interpret a past agreement. */
function isStaleQuote(
  request: { countryCode: string | null; currency: string | null },
  bid: { status: string; currency: string; amountScale: number | null },
) {
  if (bid.status !== 'PENDING') return false;
  if (!isQuotableMarket(request)) return true;
  return (
    (request.countryCode === 'SY' || request.currency === 'SYP') &&
    (bid.currency !== 'SYP' || bid.amountScale !== APPROVED_CURRENCY_SCALES.SYP)
  );
}

@Injectable()
export class BidsService {
  constructor(
    private readonly bids: BidRepository,
    private readonly requests: ServiceRequestRepository,
    private readonly bookings: BookingRepository,
    private readonly events: ServiceRequestEventRepository,
    private readonly bookingEvents: BookingEventRepository,
    private readonly notifications: NotificationsService,
    private readonly tx: TransactionRunner,
    // Sprint 7.5 — realtime fan-out for bid.accepted + booking.created.
    // The publisher is @Global (RealtimeModule) so no module-level import
    // is required; it swallows its own errors so a bus outage cannot
    // roll back the REST write.
    private readonly realtime: RealtimeEventsPublisher,
    // R17-E — the provider's CURRENT authority to take new work, decided by
    // the one capability service inside the accept transaction.
    private readonly capabilities: ProviderCapabilityService,
    @Optional() private readonly changes?: ResourceChangeService,
    @Optional() private readonly audience?: RequestAvailableAudience,
    @Optional()
    private readonly writes: MarketplaceWriteAdmission = new MarketplaceWriteAdmission(),
  ) {}

  // List active bids on a Seeker-owned request. Ownership is checked
  // FIRST so a foreign request id never leaks the existence of any
  // bids — the response is identical to "request does not exist"
  // (NOT_FOUND) for both "not yours" and "doesn't exist".
  async listForRequest(
    seekerUserId: string,
    requestId: string,
    query: ListBidsQuery = {},
  ): Promise<BidListResponse> {
    const request = await this.requireOwnedRequest(seekerUserId, requestId);
    const rows = await this.bids.listForRequest({
      requestId,
      sort: (query.sort ?? 'recommended') as RepoSortKey,
    });
    return {
      items: rows
        .filter((row) => !isStaleQuote(request, row))
        .map((row) => this.seekerBid(row, request.status, seekerUserId)),
      // Slice 2.1 returns all bids in one envelope; pagination is a
      // future concern.
      nextCursor: null,
    };
  }

  // Optional safe detail endpoint — same ownership contract as list.
  async detail(seekerUserId: string, requestId: string, bidId: string): Promise<BidSummary> {
    const request = await this.requireOwnedRequest(seekerUserId, requestId);
    const row = await this.bids.findSeekerBid(requestId, bidId);
    if (!row || isStaleQuote(request, row)) {
      throw new AppError('NOT_FOUND', 'Bid not found.', 404);
    }
    return this.seekerBid(row, request.status, seekerUserId);
  }

  private seekerBid(row: SeekerBid, requestStatus: ServiceRequestStatus, seekerUserId: string) {
    const canViewProvider = canAccessBidProvider(
      this.capabilities,
      row,
      seekerUserId,
      requestStatus,
    );
    // A profile may remain visible in bid history after contact closes.
    const canMessage =
      canViewProvider &&
      (row.status === 'PENDING' ||
        (row.status === 'ACCEPTED' &&
          row.booking?.deletedAt === null &&
          isActiveBooking(row.booking.status, requestStatus)));
    return { ...toSummary(row), canViewProvider, canMessage };
  }

  // ─── accept-bid ─────────────────────────────────────────────────────────────
  // Accepts ONE bid on the Seeker's request inside a single transaction:
  //   1. ownership + state guards (request still OPEN_FOR_BIDS, bid still
  //      PENDING and belongs to this request)
  //   2. flip the chosen bid PENDING → ACCEPTED (conditional update is
  //      the optimistic-concurrency lock)
  //   3. flip every sibling PENDING bid on the same request to REJECTED
  //      so the bid feed never shows "still pending" rows next to a booked
  //      request and so a future race cannot create two ACCEPTED bids
  //   4. flip the request OPEN_FOR_BIDS → BID_ACCEPTED (also conditional)
  //   5. create the Booking row (one-per-bid invariant pinned by the DB
  //      unique index on bookings.bidId)
  //   6. write a REQUEST_UPDATED event with { acceptedBidId, bookingId }
  //      so the timeline reflects the lifecycle change without needing a
  //      dedicated event type yet
  //
  // Any failure in steps 2–6 rolls the whole thing back, so the system
  // can never end up with an accepted bid + no booking, or a booking
  // with no event row, or two accepted bids.
  accept(seekerUserId: string, requestId: string, bidId: string): Promise<AcceptBidResponse> {
    return this.writes.run(`request:${requestId}`, () =>
      this.acceptBid(seekerUserId, requestId, bidId),
    );
  }

  private async acceptBid(
    seekerUserId: string,
    requestId: string,
    bidId: string,
  ): Promise<AcceptBidResponse> {
    const promotedSeekers = new Set<string>();
    const result = await this.tx.run(async (tx) => {
      // R07 — take the lifecycle lock before reading anything.
      //
      // Bid submission takes this lock, but acceptance did not, and its
      // steps run in an order that lets a concurrent bid slip through:
      // siblings are rejected (step 3) BEFORE the request row is flipped
      // (step 4). A bid inserted in between is not seen by step 3 and is
      // committed before step 4, leaving a PENDING bid on a booked request.
      // Locking here makes that bid either commit first (and be rejected
      // below) or wait and then find the request closed.
      await this.requests.lockForLifecycle(requestId, tx);

      // 1a. Request must exist + be owned + still OPEN_FOR_BIDS.
      const request = await this.requests.findOwned(requestId, seekerUserId, tx);
      if (!request) {
        throw new AppError('NOT_FOUND', 'Request not found.', 404);
      }
      if (request.status === ServiceRequestStatus.CANCELLED) {
        throw new AppError('CONFLICT', 'This request has been cancelled.', 409);
      }
      if (request.status !== ServiceRequestStatus.OPEN_FOR_BIDS) {
        throw new AppError('CONFLICT', 'A bid has already been accepted for this request.', 409);
      }

      // 1b. Bid must exist on THIS request, not be soft-deleted, and
      //     still be PENDING. findOwned filters by requestId so a
      //     bid that belongs to a different request surfaces as 404.
      const bid = await this.bids.findOwned(requestId, bidId, tx);
      if (!bid) {
        throw new AppError('NOT_FOUND', 'Bid not found.', 404);
      }
      if (bid.status === 'ACCEPTED') {
        throw new AppError('CONFLICT', 'This bid has already been accepted.', 409);
      }
      if (bid.status !== 'PENDING') {
        throw new AppError('CONFLICT', 'This bid is no longer accept-able.', 409);
      }
      if (isStaleQuote(request, bid)) {
        throw new AppError('CONFLICT', 'A new offer in Syrian pounds is required.', 409, {
          reason: 'REQUEST_CURRENCY_MISMATCH',
        });
      }

      // 1c. R17-E (E-3) — the provider must be able to take NEW work now, not
      //     merely when they bid. A booking is a new obligation, so this is
      //     SUBMIT_BID: withheld from a restricted, suspended or terminated
      //     provider, and from one whose verification or work-access grant has
      //     lapsed. Decided in this transaction with the provider's rows locked,
      //     so a concurrent suspension either lands first and refuses this, or
      //     waits for it (ProviderCapabilityService.canInTransaction). A profile
      //     with no account cannot hold any capability.
      //
      //     The bid is left PENDING: no approved rule says a lost capability
      //     rejects or expires an offer, and the smallest fail-closed change is
      //     to refuse the booking. R17_E_PROVIDER_POLICY.md, decision E-3.
      const bidder = bid.provider.userId;
      const slot =
        bidder &&
        (isAnnualMarket(bid.provider) ||
          request.targetProviderId ||
          request.countryCode === 'SY' ||
          request.currency === 'SYP')
          ? await reserveAnnualSlot(
              tx,
              bid.providerId,
              bidder,
              request,
              this.requests,
              promotedSeekers,
            )
          : null;
      if (
        !bidder ||
        !(await this.capabilities.canInTransaction(bidder, ProviderCapability.SubmitBid, tx))
      ) {
        throw new AppError('CONFLICT', 'This provider cannot take this booking now.', 409, {
          reason: 'PROVIDER_UNAVAILABLE',
        });
      }

      // 2. Flip the chosen bid PENDING → ACCEPTED.
      const flipped = await this.bids.setStatusIf(bidId, 'PENDING', 'ACCEPTED', tx);
      if (flipped.count === 0) {
        // Concurrent writer beat us to it — be honest about the race.
        throw new AppError('CONFLICT', 'This bid is no longer accept-able.', 409);
      }

      // 3. Reject every sibling PENDING bid on the same request.
      await this.bids.rejectSiblings(requestId, bidId, tx);

      // 4. Flip the request OPEN_FOR_BIDS → BID_ACCEPTED. This is the
      //    second optimistic lock — if the request was concurrently
      //    cancelled / accepted on another worker, count will be 0.
      const reqFlip = await this.requests.setStatusOwned(
        requestId,
        seekerUserId,
        [ServiceRequestStatus.OPEN_FOR_BIDS],
        ServiceRequestStatus.BID_ACCEPTED,
        tx,
      );
      if (reqFlip.count === 0) {
        throw new AppError('CONFLICT', 'A bid has already been accepted for this request.', 409);
      }

      // 5. Create the booking. Snapshots `priceAmount` and `currency`
      //    from the bid so a future Provider edit cannot mutate the
      //    booked amount.
      const booking = await this.bookings.create(
        {
          requestId,
          bidId,
          seekerUserId,
          providerId: bid.providerId,
          priceAmount: bid.amount,
          currency: bid.currency,
          // K02 — the unit travels with the amount. A legacy bid (null)
          // yields a legacy booking; it is never upgraded by guesswork.
          amountScale: bid.amountScale,
          scheduledAt: request.scheduledAt,
        },
        tx,
      );

      // Existing quotes keep their original price and completion policy.
      // Only current Syrian cash bookings carry this additional declaration.
      const execution =
        slot && request.currency === 'SYP'
          ? await tx.jobExecution.create({
              data: { bookingId: booking.id, queued: slot === 'queued' },
            })
          : null;

      // 6a. Append the request-side timeline event. REQUEST_UPDATED
      //     carries the transition payload; a dedicated REQUEST_BOOKED
      //     event type can replace this in a future slice without a
      //     forced migration.
      await this.events.create(
        {
          requestId,
          actorUserId: seekerUserId,
          type: ServiceRequestEventType.REQUEST_UPDATED,
          metadata: { acceptedBidId: bidId, bookingId: booking.id },
        },
        tx,
      );

      // 6b. Append the booking-side timeline event (slice 2.3). The
      //     booking and request timelines are kept separate because
      //     they answer different questions on different surfaces;
      //     they are written inside the same transaction so the two
      //     audit trails can never diverge.
      await this.bookingEvents.create(
        {
          bookingId: booking.id,
          actorUserId: seekerUserId,
          type: BookingEventType.BOOKING_CREATED,
          metadata: {
            requestId,
            bidId,
            providerId: bid.providerId,
            ...(execution ? { slot, paymentMethod: 'CASH', commissionAmountSyp: 0 } : {}),
          },
        },
        tx,
      );

      await enqueueMarketplaceEvent(tx, { event: 'bidAccepted', bookingId: booking.id });

      // 6c. Notification fan-out (slice 3.1; provider-side fan-out
      //     added in slice 5.5; Sprint 7.6 removed the seeker-side
      //     self-notifications).
      //
      //     Rationale (Sprint 7.6 — anti-echo): the seeker is the
      //     actor of the accept-bid action and already sees an
      //     in-screen confirmation (BidsScreen success overlay +
      //     snackbar with "View booking" CTA). Persisting a
      //     BID_ACCEPTED / BOOKING_CREATED notification for them
      //     produced an echo in the notifications drawer for an
      //     action they had just performed — bad UX. The audit
      //     history of the transition still lives in the
      //     ServiceRequestEvent + BookingEvent timelines, so no
      //     observability is lost.
      //
      //     Provider side: KEEPS both notifications (the provider did
      //     NOT trigger this — they're the non-actor recipient).
      //     actorUserId = seekerUserId is threaded onto the realtime
      //     envelope so the provider's client side-effects bridge can
      //     fire toast / sound while a hypothetical seeker tab with
      //     the same socket does NOT.
      const providerUserId = bid.provider.userId;
      if (providerUserId) {
        await this.notifications.createForUser(
          {
            userId: providerUserId,
            type: NotificationType.BID_ACCEPTED,
            title: 'Your bid was accepted',
            body: `Your bid on the request was accepted.`,
            resourceType: NotificationResourceType.BID,
            resourceId: bidId,
            deepLink: `/provider/bids/${bidId}`,
            metadata: { requestId, bookingId: booking.id },
            actorUserId: seekerUserId,
          },
          tx,
        );
        await this.notifications.createForUser(
          {
            userId: providerUserId,
            type: NotificationType.BOOKING_CREATED,
            title: 'New booking',
            body: `You have a new scheduled booking.`,
            resourceType: NotificationResourceType.BOOKING,
            resourceId: booking.id,
            deepLink: `/provider/bookings/${booking.id}`,
            metadata: { requestId, bidId },
            actorUserId: seekerUserId,
          },
          tx,
        );
      }

      // 7. Re-read the bid for the response so the caller sees the
      //    final ACCEPTED state plus the eager-loaded provider summary.
      const reloaded = await this.bids.findOwned(requestId, bidId, tx);
      if (!reloaded) {
        throw new AppError('NOT_FOUND', 'Bid not found.', 404);
      }
      return { bid: reloaded, booking, providerUserId, execution, request };
    });

    // 8. Realtime fan-out — POST-COMMIT. The events fire only after the
    //    transaction succeeds so a rolled-back write can never leak a
    //    "bid.accepted" notification to connected sockets. The seeker
    //    always receives both events (for cache invalidation across
    //    their own tabs/devices); the provider side only when their
    //    profile has a linked userId (older detached profiles have no
    //    user surface to deliver to).
    //
    //    Payload shapes mirror the REST response so a connected client
    //    can drop them straight into its React Query cache without a
    //    second fetch:
    //      - bid.accepted    → BidAcceptedRealtimePayload
    //      - booking.created → BookingCreatedRealtimePayload
    //
    //    Sprint 7.6 — every publish carries `actorUserId: seekerUserId`
    //    on the envelope so the client side-effects bridge can
    //    suppress UX feedback for the actor's own tabs (silent
    //    cache invalidation still runs). The same field is also
    //    duplicated on the payload for self-contained subscribers.
    //
    //    The publisher swallows its own errors; a failure here cannot
    //    surface to the caller and cannot roll back the REST write.
    const bidSummary = toSummary(result.bid);
    const bookingSummary = {
      ...toBookingSummary(result.booking),
      ...cashExecution(result.booking.status, result.execution),
    };
    const bidAcceptedPayload: BidAcceptedRealtimePayload = {
      requestId,
      bid: bidSummary,
      bookingId: result.booking.id,
      actorUserId: seekerUserId,
      actorRole: 'SEEKER',
    };
    const bookingCreatedPayload: BookingCreatedRealtimePayload = {
      requestId,
      booking: bookingSummary,
      actorUserId: seekerUserId,
      actorRole: 'SEEKER',
    };
    const actorMeta = { actorUserId: seekerUserId };
    this.realtime.publishFor(seekerUserId, 'bid.accepted', bidAcceptedPayload, actorMeta);
    this.realtime.publishFor(seekerUserId, 'booking.created', bookingCreatedPayload, actorMeta);
    if (result.providerUserId) {
      this.realtime.publishFor(
        result.providerUserId,
        'bid.accepted',
        bidAcceptedPayload,
        actorMeta,
      );
      this.realtime.publishFor(
        result.providerUserId,
        'booking.created',
        bookingCreatedPayload,
        actorMeta,
      );
    }

    invalidateUsers(this.realtime, 'jobs', promotedSeekers);
    // Losing bids and pre-bid conversations close too. Never share the chosen bid with them.
    this.changes?.requestChanged(
      requestId,
      [seekerUserId, result.providerUserId],
      undefined,
      this.audience && { scope: result.request, matcher: this.audience },
    );

    return {
      bid: bidSummary,
      booking: bookingSummary,
      requestStatus: ServiceRequestStatus.BID_ACCEPTED,
    };
  }

  private async requireOwnedRequest(seekerUserId: string, requestId: string) {
    const owned = await this.bids.findOwnedRequestStatus(requestId, seekerUserId);
    if (!owned) {
      throw new AppError('NOT_FOUND', 'Request not found.', 404);
    }
    return owned;
  }
}

// Persistence row → wire DTO. Drops infra-only fields and re-shapes
// the bundled provider into the lightweight summary the BidsScreen
// renders. Provider userId / contact info are NEVER included.
function toSummary(row: BidWithProvider): BidSummary {
  return {
    publicCode: row.publicCode,
    id: row.id,
    requestId: row.requestId,
    amount: row.amount,
    currency: row.currency,
    amountScale: row.amountScale,
    pricingType: row.pricingType,
    note: publicMarketplaceText(row.note),
    status: row.status,
    responseTimeMinutes: row.responseTimeMinutes,
    // R17-E (E-8) — no product code writes a bid badge; only the dev seed
    // does. A "Best match" the platform never decided is fabricated, so the
    // seeker projection carries none until an approved writer exists.
    badge: null,
    ...(row.isPriorityRanked ? { isPriorityRanked: true } : {}),
    submittedAt: row.submittedAt.toISOString(),
    provider: toProviderSummary(row.provider),
  };
}

function toBookingSummary(row: Booking): BookingSummary {
  return {
    publicCode: row.publicCode,
    id: row.id,
    requestId: row.requestId,
    bidId: row.bidId,
    status: row.status,
    scheduledAt: row.scheduledAt ? row.scheduledAt.toISOString() : null,
    priceAmount: row.priceAmount,
    currency: row.currency,
    amountScale: row.amountScale,
    createdAt: row.createdAt.toISOString(),
  };
}
