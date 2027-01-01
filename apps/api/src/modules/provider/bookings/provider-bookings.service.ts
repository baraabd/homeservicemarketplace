import { isActiveBooking } from '../../conversations/conversation-lifecycle';
import { publicMarketplaceText } from '../../../shared/identity/marketplace-contact';
import { providerNotificationName } from '../public-profile/marketplace-identity';
import {
  providerMessageAccess,
  providerMessageState,
} from '../../conversations/provider-message-access';
import { Injectable } from '@nestjs/common';
import { invalidateUsers } from '../../resource-change.service';
import { isAnnualMarket, lockAnnualProvider } from '../../annual-plans/annual-plan-resolver';
import { cashExecution } from '../../bookings/cash-execution';
import { beginCashJob, markCashReceived } from '../../bookings/cash-lifecycle';
import { releaseJobSlot } from '../../bookings/job-capacity';
import {
  publicJobText,
  type AddressSnapshot,
  type BookingStatusChangedRealtimePayload,
  type ListProviderBookingsQuery,
  type ListProviderBookingsResponse,
  type ProviderBookingDetail,
  type ProviderBookingMutationResponse,
  type ProviderBookingTimelineResponse,
  type ProviderBookingSummary,
} from '@homeservicemarketplace/contracts';
import {
  BookingEventType,
  BookingStatus,
  NotificationResourceType,
  NotificationType,
} from '@homeservicemarketplace/database';

// Sprint 7.x — defensive lookup mirroring the REQUEST_AVAILABLE
// pattern. `BOOKING_IN_PROGRESS` lands via the
// 20260601120000 migration; until the generated Prisma client is
// regenerated on a clean checkout, the runtime enum object may not
// yet include the new value. We reference the literal directly + cast
// so the start-transition fan-out works the moment the migration is
// applied — regenerate is purely a TS-side concern.
const BOOKING_IN_PROGRESS_TYPE: NotificationType =
  (NotificationType as Record<string, NotificationType>).BOOKING_IN_PROGRESS ??
  ('BOOKING_IN_PROGRESS' as NotificationType);

import { BookingEventRepository } from '../../../infrastructure/persistence/bookings/booking-event.repository';
import {
  BookingRepository,
  type ProviderBookingListRow,
  type BookingWithProviderRelations,
} from '../../../infrastructure/persistence/bookings/booking.repository';
import { ProviderProfileRepository } from '../../../infrastructure/persistence/bids/provider-profile.repository';
import { TransactionRunner } from '../../../infrastructure/prisma/transaction.runner';
import { AppError } from '../../../shared/errors/app-error';
import { NotificationsService } from '../../notifications/notifications.service';
import { RealtimeEventsPublisher } from '../../realtime/realtime-events.publisher';

const DEFAULT_PAGE_SIZE = 50;

// Provider booking lifecycle (Sprint 5 slice 5.4).
//
// Routes (all class-level guards Jwt + Roles + ProviderActiveGuard;
// mutations additionally use CsrfGuard):
//
//   GET  /v1/me/provider/bookings                      — list mine
//   GET  /v1/me/provider/bookings/:id                  — detail
//   GET  /v1/me/provider/bookings/:id/timeline         — audit
//   POST /v1/me/provider/bookings/:id/start            — SCHEDULED → IN_PROGRESS
//   POST /v1/me/provider/bookings/:id/complete         — IN_PROGRESS → COMPLETED
//   POST /v1/me/provider/bookings/:id/cancel           — SCHEDULED → CANCELLED
//
// Each transition runs inside one transaction so the booking row, the
// timeline event, and the seeker notification land atomically.
@Injectable()
export class ProviderBookingsService {
  constructor(
    private readonly providers: ProviderProfileRepository,
    private readonly bookings: BookingRepository,
    private readonly events: BookingEventRepository,
    private readonly notifications: NotificationsService,
    private readonly tx: TransactionRunner,
    // Sprint 7.5.1 — realtime fan-out for booking lifecycle. Injected
    // alongside the existing notification service so the two channels
    // stay in lockstep. The publisher is `@Global` (RealtimeModule)
    // and swallows its own errors, so a bus outage cannot roll back
    // the REST mutation; the publish call is also POST-COMMIT so a
    // rolled-back transition never leaks an event to subscribers.
    private readonly realtime: RealtimeEventsPublisher,
  ) {}

  async list(
    providerUserId: string,
    query: ListProviderBookingsQuery,
  ): Promise<ListProviderBookingsResponse> {
    const profile = await this.providers.findByUserId(providerUserId);
    if (!profile) {
      throw new AppError('NOT_FOUND', 'Provider profile not found.', 404);
    }
    const take = Math.min(Math.max(query.limit ?? DEFAULT_PAGE_SIZE, 1), 100);
    // R17-E closure — a cursor is a position in the caller's OWN list. Prisma
    // resolves it by id alone, so a foreign or invented id would otherwise
    // be accepted and position this provider's page relative to a booking
    // they cannot read. A soft-deleted own booking still counts: it may have
    // been the last row of a page the provider already holds.
    if (query.cursor && !(await this.bookings.isCursorOwnedByProvider(query.cursor, profile.id))) {
      throw new AppError('VALIDATION_ERROR', 'Invalid cursor.', 400);
    }
    const rows = await this.bookings.listForProviderSummary({
      providerId: profile.id,
      status: query.status,
      scope: query.scope,
      take: take + 1,
      cursor: query.cursor,
    });
    const page = rows.slice(0, take);
    const items: ProviderBookingSummary[] = page.map(toSummary);
    const nextCursor = rows.length > take ? items[items.length - 1].id : null;
    return { items, nextCursor };
  }

  async detail(providerUserId: string, bookingId: string): Promise<ProviderBookingDetail> {
    const profile = await this.providers.findByUserId(providerUserId);
    if (!profile) {
      throw new AppError('NOT_FOUND', 'Provider profile not found.', 404);
    }
    const row = await this.bookings.findOwnedByProvider(bookingId, profile.id);
    if (!row) {
      throw new AppError('NOT_FOUND', 'Booking not found.', 404);
    }
    if (
      !isActiveBooking(row.status, row.request.status) ||
      row.request.deletedAt ||
      !row.seekerUserId ||
      row.seekerUserId === providerUserId
    ) {
      return { ...toDetail(row), canMessage: false };
    }
    const access = await this.tx.run((tx) => providerMessageAccess(tx, profile, [row.requestId]));
    return { ...toDetail(row), ...providerMessageState(access, row.requestId) };
  }

  async timeline(
    providerUserId: string,
    bookingId: string,
  ): Promise<ProviderBookingTimelineResponse> {
    const profile = await this.providers.findByUserId(providerUserId);
    if (!profile) {
      throw new AppError('NOT_FOUND', 'Provider profile not found.', 404);
    }
    const owned = await this.bookings.findOwnedByProvider(bookingId, profile.id);
    if (!owned) {
      throw new AppError('NOT_FOUND', 'Booking not found.', 404);
    }
    const rows = await this.events.listForBooking(bookingId);
    return {
      items: rows.map((row) => ({
        id: row.id,
        type: row.type,
        metadata: (row.metadata as Record<string, unknown> | null) ?? null,
        createdAt: row.createdAt.toISOString(),
      })),
    };
  }

  async start(providerUserId: string, bookingId: string): Promise<ProviderBookingMutationResponse> {
    return this.transition(
      providerUserId,
      bookingId,
      [BookingStatus.SCHEDULED],
      BookingStatus.IN_PROGRESS,
      BookingEventType.BOOKING_STATUS_CHANGED,
      // Sprint 7.x — reversal of the original "no notification on
      // start" choice. The polling fallback (when the seeker's socket
      // is offline) cannot surface an "In Progress" toast without a
      // persisted notification row; the booking.status_changed event
      // alone is socket-only. The new BOOKING_IN_PROGRESS type covers
      // the start transition with a distinct semantic name (vs.
      // overloading BOOKING_CREATED).
      {
        type: BOOKING_IN_PROGRESS_TYPE,
        title: 'Booking started',
        body: (name) => `${name} started your booking.`,
      },
      'Cannot start a booking that is not scheduled.',
    );
  }

  async complete(
    providerUserId: string,
    bookingId: string,
  ): Promise<ProviderBookingMutationResponse> {
    return this.transition(
      providerUserId,
      bookingId,
      [BookingStatus.IN_PROGRESS],
      BookingStatus.COMPLETED,
      BookingEventType.BOOKING_STATUS_CHANGED,
      {
        type: NotificationType.BOOKING_COMPLETED,
        title: 'Booking completed',
        body: (name) => `${name} marked your booking as completed.`,
      },
      'Only an in-progress booking can be marked complete.',
    );
  }

  async cancel(
    providerUserId: string,
    bookingId: string,
  ): Promise<ProviderBookingMutationResponse> {
    return this.transition(
      providerUserId,
      bookingId,
      [BookingStatus.SCHEDULED],
      BookingStatus.CANCELLED,
      BookingEventType.BOOKING_CANCELLED,
      {
        type: NotificationType.BOOKING_CANCELLED,
        title: 'Booking cancelled',
        body: (name) => `${name} cancelled the booking.`,
      },
      'Only a scheduled booking can be cancelled.',
    );
  }

  // ─── helpers ─────────────────────────────────────────────────────────────────
  private async transition(
    providerUserId: string,
    bookingId: string,
    from: BookingStatus[],
    to: BookingStatus,
    eventType: BookingEventType,
    notify: null | {
      type: NotificationType;
      title: string;
      body: (name: string) => string;
    },
    invalidStateMsg: string,
  ): Promise<ProviderBookingMutationResponse> {
    // Transition runs inside one transaction; the post-commit realtime
    // publish is deliberately OUTSIDE so a rolled-back transition can
    // never leak a booking.status_changed event to connected sockets.
    const promotedSeekers = new Set<string>();
    const committed = await this.tx.run(async (tx) => {
      const profile = await this.providers.findByUserId(providerUserId, tx);
      if (!profile) {
        throw new AppError('NOT_FOUND', 'Provider profile not found.', 404);
      }
      const existing = await this.bookings.findOwnedByProvider(bookingId, profile.id, tx);
      if (!existing) {
        throw new AppError('NOT_FOUND', 'Booking not found.', 404);
      }
      if (!from.includes(existing.status)) {
        throw new AppError('CONFLICT', invalidStateMsg, 409);
      }
      if (existing.execution && to === BookingStatus.COMPLETED) {
        await markCashReceived(tx, existing, providerUserId, this.notifications, promotedSeekers);
        const reloaded = await this.bookings.findOwnedByProvider(bookingId, profile.id, tx);
        if (!reloaded) throw new AppError('NOT_FOUND', 'Booking not found.', 404);
        return { reloaded, prevStatus: existing.status, seekerUserId: existing.seekerUserId };
      }
      if (existing.execution && to === BookingStatus.IN_PROGRESS) {
        await beginCashJob(tx, existing, promotedSeekers);
      }
      if (existing.execution && to === BookingStatus.CANCELLED) {
        await lockAnnualProvider(tx, profile.id);
      }
      const flipped = await this.bookings.setStatusOwnedByProvider(
        bookingId,
        profile.id,
        from,
        to,
        tx,
      );
      if (flipped.count === 0) {
        // Concurrent writer beat us — be honest.
        throw new AppError('CONFLICT', invalidStateMsg, 409);
      }
      await this.events.create(
        {
          bookingId,
          actorUserId: providerUserId,
          type: eventType,
          metadata: { from: existing.status, to },
        },
        tx,
      );
      if (to === BookingStatus.COMPLETED) {
        // R11 — the completed-jobs count seekers see is the provider's real
        // COMPLETED bookings, kept in step in this same transaction. Booking
        // row first (the flip above), provider row second: the order every
        // reputation change takes.
        await this.bookings.recomputeCompletedJobsForProvider(profile.id, tx);
      }
      if (to !== BookingStatus.IN_PROGRESS && (existing.execution || isAnnualMarket(profile))) {
        await releaseJobSlot(tx, profile.id, promotedSeekers);
      }
      if (notify) {
        // Sprint 7.6 — seeker is the non-actor recipient for this
        // provider-initiated transition. actorUserId = providerUserId
        // is threaded through so the realtime envelope's anti-echo
        // gate can suppress UX on the provider's own tabs (the seeker
        // is never the actor here, so they always see the toast).
        //
        // Sprint 7.x — metadata now carries `from` + `to` + `bookingId`
        // so the frontend status-normalizer can derive the lifecycle
        // status from notification.created (REST polling path) WITHOUT
        // needing the paired booking.status_changed realtime event.
        // This is what makes polling fallback fire toast + sound +
        // vibration with the right copy when the socket is offline.
        await this.notifications.createForUser(
          {
            userId: existing.seekerUserId,
            type: notify.type,
            title: notify.title,
            body: notify.body(providerNotificationName(existing.provider.displayName)),
            resourceType: NotificationResourceType.BOOKING,
            resourceId: bookingId,
            deepLink: `/home/bookings/${bookingId}`,
            metadata: {
              requestId: existing.requestId,
              providerId: profile.id,
              bookingId,
              from: existing.status,
              to,
            },
            actorUserId: providerUserId,
          },
          tx,
        );
      }
      const reloaded = await this.bookings.findOwnedByProvider(bookingId, profile.id, tx);
      if (!reloaded) {
        throw new AppError('NOT_FOUND', 'Booking not found.', 404);
      }
      // Carry the pre-flip status + seekerUserId out of the tx so the
      // post-commit publish can build a typed BookingStatusChangedRealtimePayload.
      return {
        reloaded,
        prevStatus: existing.status,
        seekerUserId: existing.seekerUserId,
      };
    });

    invalidateUsers(this.realtime, 'jobs', promotedSeekers);
    // The durable confirmation notification refreshes the booking without
    // announcing a second IN_PROGRESS transition.
    if (
      committed.reloaded.execution?.markedFinishedAt &&
      committed.prevStatus === committed.reloaded.status
    ) {
      invalidateUsers(this.realtime, 'jobs', [providerUserId, committed.seekerUserId]);
      return { booking: toDetail(committed.reloaded) };
    }
    // Post-commit realtime fan-out. Targets BOTH parties:
    //   - seeker  → /home/bookings list + active overlays refresh
    //                 (non-actor → toast + sound fire)
    //   - provider → other tabs/devices on the same account refresh
    //                 (actor → cache invalidation only; the
    //                 side-effects bridge silences UX feedback via
    //                 the envelope's `actorUserId` check)
    // Provider userId is the caller; we don't need to re-resolve the
    // profile. The publisher swallows its own errors so a bus outage
    // cannot surface to the REST caller.
    const payload: BookingStatusChangedRealtimePayload = {
      bookingId: committed.reloaded.id,
      requestId: committed.reloaded.requestId,
      bidId: committed.reloaded.bidId,
      from: committed.prevStatus,
      to: committed.reloaded.status,
      actorUserId: providerUserId,
      actorRole: 'PROVIDER',
    };
    const actorMeta = { actorUserId: providerUserId };
    this.realtime.publishFor(committed.seekerUserId, 'booking.status_changed', payload, actorMeta);
    this.realtime.publishFor(providerUserId, 'booking.status_changed', payload, actorMeta);

    return { booking: toDetail(committed.reloaded) };
  }
}

function toSummary(row: ProviderBookingListRow): ProviderBookingSummary {
  const snapshot = row.request.addressSnapshot as unknown as AddressSnapshot;
  return {
    publicCode: row.publicCode,
    id: row.id,
    requestId: row.requestId,
    bidId: row.bidId,
    status: row.status,
    ...cashExecution(row.status, row.execution),
    scheduledAt: row.scheduledAt ? row.scheduledAt.toISOString() : null,
    priceAmount: row.priceAmount,
    currency: row.currency,
    amountScale: row.amountScale,
    pricingType: row.bid.pricingType,
    bidNote: row.bid.note,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    service: {
      categorySlug: row.request.category?.slug ?? null,
      categoryLabelEn: row.request.category?.labelEn ?? null,
      categoryLabelAr: row.request.category?.labelAr ?? null,
      customServiceText: publicJobText(row.request.customServiceText),
    },
    seeker: {
      firstName: publicMarketplaceText(row.seeker.firstName) ?? 'Customer',
      city: snapshot.city,
    },
    addressSnapshot: snapshot,
  };
}

function toDetail(row: BookingWithProviderRelations): ProviderBookingDetail {
  return {
    ...toSummary(row),
    description: publicJobText(row.request.description),
    requestMediaUrls: row.request.mediaUrls ?? [],
  };
}
