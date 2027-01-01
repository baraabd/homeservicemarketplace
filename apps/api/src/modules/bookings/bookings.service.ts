import { isActiveBooking } from '../conversations/conversation-lifecycle';
import { publicMarketplaceText } from '../../shared/identity/marketplace-contact';
import { toProviderSummary } from '../bids/provider-bid-summary';
import { Injectable } from '@nestjs/common';
import { invalidateUsers } from '../resource-change.service';
import { ProviderCapability } from '@homeservicemarketplace/contracts';
import { ProviderCapabilityService } from '../provider/capability/provider-capability.service';
import { isAnnualMarket, lockAnnualProvider } from '../annual-plans/annual-plan-resolver';
import { cashExecution } from './cash-execution';
import { type CashClosure, lockCashClosure } from './cash-lifecycle';
import { releaseJobSlot } from './job-capacity';
import type {
  AddressSnapshot,
  BookingDetail,
  BookingListItem,
  BookingListResponse,
  BookingTimelineEvent,
  BookingTimelineResponse,
  ListBookingsQuery,
} from '@homeservicemarketplace/contracts';
import {
  BookingEventType,
  BookingStatus,
  NotificationResourceType,
  NotificationType,
} from '@homeservicemarketplace/database';
import type { BookingEvent } from '@homeservicemarketplace/database';

import {
  BookingRepository,
  type BookingWithRelations,
} from '../../infrastructure/persistence/bookings/booking.repository';
import { BookingEventRepository } from '../../infrastructure/persistence/bookings/booking-event.repository';
import { TransactionRunner } from '../../infrastructure/prisma/transaction.runner';
import { AppError } from '../../shared/errors/app-error';
import { NotificationsService } from '../notifications/notifications.service';
import { RealtimeEventsPublisher } from '../realtime/realtime-events.publisher';
import type { BookingStatusChangedRealtimePayload } from '@homeservicemarketplace/contracts';

const DEFAULT_PAGE_SIZE = 50;

@Injectable()
export class BookingsService {
  constructor(
    private readonly bookings: BookingRepository,
    private readonly events: BookingEventRepository,
    private readonly notifications: NotificationsService,
    private readonly tx: TransactionRunner,
    // Sprint 7.x — realtime fan-out on seeker-initiated booking
    // transitions (today: cancel). Injected via the `@Global`
    // RealtimeModule; failures are swallowed by the publisher so a
    // bus outage cannot roll back the REST mutation.
    private readonly realtime: RealtimeEventsPublisher,
    private readonly capabilities: ProviderCapabilityService,
  ) {}

  // ─── list ──────────────────────────────────────────────────────────────────
  async list(seekerUserId: string, query: ListBookingsQuery): Promise<BookingListResponse> {
    const take = Math.min(Math.max(query.limit ?? DEFAULT_PAGE_SIZE, 1), 100);
    const rows = await this.bookings.listForSeeker({
      seekerUserId,
      status: query.status,
      take: take + 1, // fetch one extra to detect a next page
      cursor: query.cursor,
    });
    const items = rows.slice(0, take).map(toListItem);
    const nextCursor = rows.length > take ? items[items.length - 1].id : null;
    return { items, nextCursor };
  }

  // ─── detail ────────────────────────────────────────────────────────────────
  // Ownership check via the composite where in findOwned: a foreign
  // bookingId surfaces as 404, identical to "doesn't exist" — no
  // distinction between "not yours" and "not found" so an attacker
  // cannot enumerate other seekers' bookings.
  async detail(seekerUserId: string, bookingId: string): Promise<BookingDetail> {
    const row = await this.bookings.findOwned(bookingId, seekerUserId);
    if (!row) {
      throw new AppError('NOT_FOUND', 'Booking not found.', 404);
    }
    const detail = toDetail(row);
    const provider = row.provider;
    if (
      !isActiveBooking(row.status, row.request.status) ||
      !provider.userId ||
      provider.userId === seekerUserId ||
      provider.deletedAt ||
      row.request.deletedAt ||
      !(await this.capabilities.can(provider.userId, ProviderCapability.ManageBookings))
    ) {
      return { ...detail, canMessage: false, messageUnavailableReason: 'UNAVAILABLE' };
    }
    return { ...detail, canMessage: true };
  }

  // ─── timeline ──────────────────────────────────────────────────────────────
  async timeline(seekerUserId: string, bookingId: string): Promise<BookingTimelineResponse> {
    // Ownership check first — never reveal the existence of someone
    // else's booking through the timeline endpoint.
    const owned = await this.bookings.findOwned(bookingId, seekerUserId);
    if (!owned) {
      throw new AppError('NOT_FOUND', 'Booking not found.', 404);
    }
    const rows = await this.events.listForBooking(bookingId);
    return { items: rows.map(toTimelineEvent) };
  }

  async confirmCash(seekerUserId: string, bookingId: string): Promise<BookingDetail> {
    const closed = await this.closeCash(bookingId, { mode: 'customer', userId: seekerUserId });
    if (!closed) throw new AppError('CONFLICT', 'Booking cannot be confirmed.', 409);
    return closed;
  }

  async autoCloseCash(bookingId: string): Promise<boolean> {
    return Boolean(await this.closeCash(bookingId, { mode: 'timeout' }));
  }

  private async closeCash(bookingId: string, closure: CashClosure) {
    const committed = await this.tx.run(async (tx) => {
      if (!(await lockCashClosure(tx, bookingId, closure, new Date()))) return null;
      const updated = await tx.booking.update({
        where: { id: bookingId },
        data: { status: BookingStatus.COMPLETED },
        select: { providerId: true, seekerUserId: true },
      });
      const actorUserId = closure.mode === 'customer' ? closure.userId : null;
      await this.events.create(
        {
          bookingId,
          actorUserId,
          type: BookingEventType.BOOKING_STATUS_CHANGED,
          metadata: {
            from: 'IN_PROGRESS',
            to: 'COMPLETED',
            execution: actorUserId ? 'completed' : 'auto_closed',
          },
        },
        tx,
      );
      await this.bookings.recomputeCompletedJobsForProvider(updated.providerId, tx);
      const row = await this.bookings.findOwned(bookingId, updated.seekerUserId, tx);
      if (!row) throw new AppError('NOT_FOUND', 'Booking not found.', 404);
      for (const userId of [row.provider.userId, row.seekerUserId]) {
        if (!userId || userId === actorUserId) continue;
        const path = userId === row.seekerUserId ? 'home' : 'provider';
        await this.notifications.createForUser(
          {
            userId,
            actorUserId,
            type: NotificationType.BOOKING_COMPLETED,
            title: 'Booking completed',
            body: actorUserId
              ? 'The customer confirmed the work.'
              : 'The confirmation period ended.',
            resourceType: NotificationResourceType.BOOKING,
            resourceId: bookingId,
            deepLink: `/${path}/bookings/${bookingId}`,
            metadata: {
              bookingId,
              requestId: row.requestId,
              to: 'COMPLETED',
              autoClosed: !actorUserId,
            },
          },
          tx,
        );
      }
      return { detail: toDetail(row), recipients: [row.seekerUserId, row.provider.userId] };
    });
    if (!committed) return null;
    invalidateUsers(this.realtime, 'jobs', committed.recipients);
    return committed.detail;
  }

  // ─── cancel ────────────────────────────────────────────────────────────────
  // SCHEDULED → CANCELLED inside one transaction. IN_PROGRESS / COMPLETED
  // are NOT cancellable here — those flows ship with the Provider /
  // tracking slices. Already-CANCELLED returns 409 so the client knows
  // the transition didn't actually fire.
  //
  // The parent ServiceRequest's status is intentionally NOT auto-reverted
  // back to OPEN_FOR_BIDS — re-opening for new bids is an explicit
  // user action that belongs to a future "cancel + repost" flow. Keeping
  // the request at BID_ACCEPTED preserves the original transition record.
  async cancel(seekerUserId: string, bookingId: string): Promise<BookingDetail> {
    const promotedSeekers = new Set<string>();
    const committed = await this.tx.run(async (tx) => {
      const existing = await this.bookings.findOwned(bookingId, seekerUserId, tx);
      if (!existing) {
        throw new AppError('NOT_FOUND', 'Booking not found.', 404);
      }
      if (existing.status === BookingStatus.CANCELLED) {
        throw new AppError('CONFLICT', 'Booking is already cancelled.', 409);
      }
      if (existing.status !== BookingStatus.SCHEDULED) {
        throw new AppError('CONFLICT', 'This booking can no longer be cancelled.', 409);
      }
      if (existing.execution) await lockAnnualProvider(tx, existing.providerId);
      const result = await this.bookings.setStatusOwned(
        bookingId,
        seekerUserId,
        [BookingStatus.SCHEDULED],
        BookingStatus.CANCELLED,
        tx,
      );
      if (result.count === 0) {
        // Race: another worker flipped the status between findOwned
        // and setStatusOwned. Be honest about the race.
        throw new AppError('CONFLICT', 'This booking can no longer be cancelled.', 409);
      }
      if (existing.execution || isAnnualMarket(existing.provider)) {
        await releaseJobSlot(tx, existing.providerId, promotedSeekers);
      }
      await this.events.create(
        {
          bookingId,
          actorUserId: seekerUserId,
          type: BookingEventType.BOOKING_CANCELLED,
        },
        tx,
      );

      // Sprint 7.x — notify the PROVIDER (non-actor recipient) that
      // the seeker cancelled. The seeker self-notification that
      // previously fired here was removed per the Sprint 7.6 anti-
      // echo rule: the seeker just performed the action and sees an
      // in-screen confirmation; persisting a notification for them
      // produced an echo in their drawer. Audit history of the
      // transition still lives in BookingEvent.
      //
      // Only fan out when the provider has a linked userId — older
      // detached seed profiles have no surface to deliver to.
      const providerUserId = existing.provider.userId;
      if (providerUserId) {
        await this.notifications.createForUser(
          {
            userId: providerUserId,
            type: NotificationType.BOOKING_CANCELLED,
            title: 'Booking cancelled',
            // Body intentionally vague — never leak why or who.
            body: 'The seeker cancelled the booking.',
            resourceType: NotificationResourceType.BOOKING,
            resourceId: bookingId,
            deepLink: `/provider/bookings/${bookingId}`,
            metadata: {
              bookingId,
              requestId: existing.requestId,
              cancelledBy: 'seeker',
              // Sprint 7.x — explicit `to` so the provider-side
              // frontend status-normalizer can derive the lifecycle
              // status from this notification.created event without
              // needing the paired booking.status_changed.
              from: existing.status,
              to: BookingStatus.CANCELLED,
            },
            actorUserId: seekerUserId,
          },
          tx,
        );
      }

      const reloaded = await this.bookings.findOwned(bookingId, seekerUserId, tx);
      if (!reloaded) {
        throw new AppError('NOT_FOUND', 'Booking not found.', 404);
      }
      return {
        reloaded,
        prevStatus: existing.status,
        providerUserId,
      };
    });

    // Sprint 7.x — POST-COMMIT realtime fan-out. Mirrors the typed
    // payload used by the provider-side lifecycle service so a
    // single client dispatcher case handles every booking transition
    // regardless of who initiated it.
    //
    //   - Seeker recipient → cache invalidation only (anti-echo
    //     silences UX since they're the actor).
    //   - Provider recipient → cache invalidation + UX feedback
    //     (toast + sound), gated by the side-effects bridge against
    //     the envelope's `actorUserId`.
    const payload: BookingStatusChangedRealtimePayload = {
      bookingId: committed.reloaded.id,
      requestId: committed.reloaded.requestId,
      bidId: committed.reloaded.bidId,
      from: committed.prevStatus,
      to: committed.reloaded.status,
      actorUserId: seekerUserId,
      actorRole: 'SEEKER',
    };
    const actorMeta = { actorUserId: seekerUserId };
    this.realtime.publishFor(seekerUserId, 'booking.status_changed', payload, actorMeta);
    if (committed.providerUserId) {
      this.realtime.publishFor(
        committed.providerUserId,
        'booking.status_changed',
        payload,
        actorMeta,
      );
    }

    invalidateUsers(this.realtime, 'jobs', promotedSeekers);
    return toDetail(committed.reloaded);
  }
}

// ─── DTO mappers ──────────────────────────────────────────────────────────────

function toListItem(row: BookingWithRelations): BookingListItem {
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
    createdAt: row.createdAt.toISOString(),
    service: {
      categorySlug: row.request.category?.slug ?? null,
      categoryLabelEn: row.request.category?.labelEn ?? null,
      categoryLabelAr: row.request.category?.labelAr ?? null,
      customServiceText: row.request.customServiceText,
    },
    provider: toProviderSummary(row.provider),
    addressSnapshot: snapshot,
  };
}

function toDetail(row: BookingWithRelations): BookingDetail {
  return {
    ...toListItem(row),
    updatedAt: row.updatedAt.toISOString(),
    description: row.request.description,
    bidNote: publicMarketplaceText(row.bid.note),
    // Sprint 7.12 — surface the parent request's createdAt so the
    // booking-side JobDetailView "Posted" step shows the original
    // post time. The eager-loaded `request` relation already carries
    // it; no extra query.
    requestCreatedAt: row.request.createdAt.toISOString(),
    // Sprint 7.13 — surface the parent request's media from the same
    // eager-loaded relation so the booking-side detail shows the
    // seeker's photos after a hard refresh.
    requestMediaUrls: row.request.mediaUrls ?? [],
  };
}

function toTimelineEvent(row: BookingEvent): BookingTimelineEvent {
  return {
    id: row.id,
    type: row.type,
    metadata: (row.metadata as Record<string, unknown> | null) ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}
