import { Injectable, Logger, Optional } from '@nestjs/common';
import type {
  AddressSnapshot,
  CreateServiceRequestRequest,
  ListServiceRequestsQuery,
  ServiceRequestDetail,
  ServiceRequestListResponse,
  ServiceRequestSummary,
  ServiceRequestTimelineResponse,
  UpdateServiceRequestRequest,
} from '@homeservicemarketplace/contracts';
import {
  Prisma,
  ScheduleType,
  ServiceRequestEventType,
  ServiceRequestStatus,
} from '@homeservicemarketplace/database';

import { AddressRepository } from '../../infrastructure/persistence/addresses/address.repository';
import { ServiceCategoryRepository } from '../../infrastructure/persistence/services/service-category.repository';
import { ServiceRequestRepository } from '../../infrastructure/persistence/requests/service-request.repository';
import { ServiceRequestEventRepository } from '../../infrastructure/persistence/requests/service-request-event.repository';
import { MarketplaceWriteAdmission } from '../../infrastructure/prisma/marketplace-write-admission';
import { TransactionRunner } from '../../infrastructure/prisma/transaction.runner';
import { AppError } from '../../shared/errors/app-error';
import type { ServiceRequestWithCategory } from '../../infrastructure/persistence/requests/service-request.repository';
import { OutboxRepository } from '../../infrastructure/outbox/outbox.repository';
import { OutboxEventType } from '../../infrastructure/outbox/outbox.tokens';
import { RequestMediaService } from '../media/request-media.service';
import { normaliseCityKey as normaliseGeoCityKey } from '../../shared/geo/service-area';
import {
  explicitAddressCountry,
  marketPrice,
  requestCurrency,
} from '../../shared/geo/market-pricing';
import { APPROVED_CURRENCY_SCALES } from '@homeservicemarketplace/contracts';
import { CertifiedDirectoryService } from './certified-directory.service';
import { RequestIntakeService } from '../request-intake/request-intake.service';
import { RequestAvailableAudience } from './outbox/request-available.handler';
import { isQuotableMarket, requireQuotableMarket } from './service-market';
import { ResourceChangeService } from '../resource-change.service';

// Default page size when the query carries no explicit limit. Matches
// the upper bound on the addresses module for consistency.
const DEFAULT_PAGE_SIZE = 50;

@Injectable()
export class RequestsService {
  private readonly log = new Logger(RequestsService.name);

  constructor(
    private readonly requests: ServiceRequestRepository,
    private readonly events: ServiceRequestEventRepository,
    private readonly addresses: AddressRepository,
    private readonly categories: ServiceCategoryRepository,
    private readonly tx: TransactionRunner,
    // Sprint 6 — fan-out is enqueued here and delivered by OutboxWorker.
    // This service no longer knows who the recipients are, how many there
    // are, or how to reach them; it only records that the announcement is
    // owed. NotificationsService / RealtimeEventsPublisher / the provider
    // repository moved to the handler with the work.
    private readonly outbox: OutboxRepository,
    // R06 — the attachment authority. Request creation claims assets through
    // it inside the same transaction that inserts the request.
    private readonly requestMedia: RequestMediaService,
    // Optional only for existing isolated legacy constructors. RequestsModule
    // always supplies this service; intake-bearing calls fail closed without it.
    @Optional() private readonly intakes?: RequestIntakeService,
    @Optional() private readonly directory?: CertifiedDirectoryService,
    @Optional() private readonly changes?: ResourceChangeService,
    @Optional() private readonly audience?: RequestAvailableAudience,
    @Optional()
    private readonly writes: MarketplaceWriteAdmission = new MarketplaceWriteAdmission(),
  ) {}

  // ─── list ──────────────────────────────────────────────────────────────────
  async list(
    seekerUserId: string,
    query: ListServiceRequestsQuery,
  ): Promise<ServiceRequestListResponse> {
    const take = Math.min(Math.max(query.limit ?? DEFAULT_PAGE_SIZE, 1), 100);
    const rows = await this.requests.listForSeeker({
      seekerUserId,
      status: query.status,
      take: take + 1, // fetch one extra to detect a next page
      cursor: query.cursor,
    });
    const items = rows.slice(0, take).map(toSummary);
    const nextCursor = rows.length > take ? items[items.length - 1].id : null;
    return { items, nextCursor };
  }

  // ─── detail ────────────────────────────────────────────────────────────────
  async detail(seekerUserId: string, requestId: string): Promise<ServiceRequestDetail> {
    const row = await this.requests.findOwned(requestId, seekerUserId);
    if (!row) {
      throw new AppError('NOT_FOUND', 'Request not found.', 404);
    }
    return toSummary(row);
  }

  // ─── create ────────────────────────────────────────────────────────────────
  // Transactional: address validation + snapshot capture + insert + initial
  // timeline event happen atomically. If any step fails the whole thing
  // rolls back, so a request never lives without a REQUEST_CREATED event
  // and never references an address the seeker doesn't own.
  create(seekerUserId: string, input: CreateServiceRequestRequest): Promise<ServiceRequestSummary> {
    return this.writes.run(
      input.targetProviderHandle
        ? `target:${input.targetProviderHandle.toLowerCase()}`
        : `seeker:${seekerUserId}`,
      () => this.publishRequest(seekerUserId, input),
    );
  }

  private async publishRequest(
    seekerUserId: string,
    input: CreateServiceRequestRequest,
  ): Promise<ServiceRequestSummary> {
    if (
      !this.intakes &&
      (input.intakeId !== undefined ||
        input.intakeRevision !== undefined ||
        input.intakeLocale !== undefined)
    ) {
      throw new AppError(
        'DEPENDENCY_UNAVAILABLE',
        'Guided request creation is temporarily unavailable.',
        503,
      );
    }
    if (input.targetProviderHandle !== undefined) {
      this.requireDirectory();
      // Legacy attachment URLs are anonymously readable. They must never be
      // used to transmit a private invitation's photographs.
      if (
        !input.targetProviderHandle ||
        input.mediaAssetIds?.length ||
        !input.categoryId ||
        input.customServiceText
      ) {
        throw new AppError(
          'VALIDATION_ERROR',
          'A private request requires one listed specialty and no public attachments.',
          400,
        );
      }
    }
    this.intakes?.assertPublicationInput(input);
    this.assertHasService(input.categoryId, input.customServiceText);
    this.assertHasLocation(input.addressId, input.manualAddress);
    this.assertScheduledAtMatchesType(input.scheduleType, input.scheduledAt ?? null);

    // R07 — fast replay path. A response can be lost after the original
    // transaction commits and the scheduled time may pass before the retry.
    // Resolve an existing idempotent write before time-dependent validation,
    // otherwise a successful request could be reported as failed on replay.
    // Intake identity is a second, durable replay key, including retries made
    // with a new transport idempotency key after a lost successful response.
    const intakeReplayId =
      input.intakeId && this.intakes
        ? await this.intakes.submittedRequestId(seekerUserId, input)
        : null;
    if (input.idempotencyKey) {
      const replay = await this.requests.findByIdempotencyKey(seekerUserId, input.idempotencyKey);
      if (replay) {
        await this.intakes?.assertReplayBinding(replay.id, input.intakeId);
        await this.checkAudience(replay, input);
        return toSummary(replay);
      }
    }
    if (intakeReplayId) {
      const replay = await this.requests.findOwned(intakeReplayId, seekerUserId);
      if (!replay) throw new AppError('NOT_FOUND', 'Request not found.', 404);
      await this.checkAudience(replay, input);
      return toSummary(replay);
    }

    this.assertNotInThePast(input.scheduledAt ?? null);

    let created: ServiceRequestWithCategory;
    let inserted = false;
    try {
      created = await this.tx.run(async (tx) => {
        await this.requirePublicationAccess(seekerUserId, tx);
        const intake =
          input.intakeId && this.intakes
            ? await this.intakes.claimPublication(tx, seekerUserId, input)
            : null;
        if (intake?.kind === 'replay') {
          const replay = await this.requests.findOwned(intake.requestId, seekerUserId, tx);
          if (!replay) throw new AppError('NOT_FOUND', 'Request not found.', 404);
          await this.checkAudience(replay, input, tx);
          return replay;
        }
        const categoryId = await this.resolveCategory(input.categoryId ?? null, tx);
        const { addressId, snapshot } = await this.resolveAddress(seekerUserId, input, tx);
        const pricing = requestMarketPrice(snapshot.country);
        const direct = input.targetProviderHandle
          ? await this.requireDirectory().resolveTarget(
              tx,
              seekerUserId,
              { handle: input.targetProviderHandle },
              categoryId,
              snapshot,
            )
          : null;

        // R06 — resolve the attachments from MediaAsset rows the seeker owns.
        // Anything unknown, foreign, unfinished, expired or already attached
        // throws here and the request is never created.
        const mediaAssetIds = input.mediaAssetIds ?? [];
        const attachments = await this.requestMedia.resolveClaimable(
          tx,
          seekerUserId,
          mediaAssetIds,
        );

        const row = await this.requests.create(
          {
            seekerUserId,
            categoryId,
            ...(direct ? { targetProviderId: direct.id } : {}),
            customServiceText: intake ? null : (input.customServiceText ?? null),
            description: intake?.description ?? input.description ?? null,
            idempotencyKey: input.idempotencyKey ?? null,
            // R06 — a server-derived projection of the claimed assets, kept so
            // every existing reader of `mediaUrls` is unchanged. No value here
            // originates from the request body.
            mediaUrls: attachments.map((attachment) => attachment.fileUrl),
            scheduleType: input.scheduleType,
            scheduledAt: input.scheduledAt ? new Date(input.scheduledAt) : null,
            addressId,
            addressSnapshot: snapshot as unknown as Prisma.InputJsonValue,
            currency: pricing.currency,
            countryCode: pricing.countryCode,
          },
          tx,
        );
        // R06 — THE CLAIM. Same transaction as the insert above, so a failure
        // anywhere below rolls the claim back with the request, and a lost
        // race for an asset rolls the request back with the claim.
        await this.requestMedia.claim(tx, {
          userId: seekerUserId,
          requestId: row.id,
          assetIds: mediaAssetIds,
        });
        if (intake?.kind === 'new') await this.intakes!.attachSnapshot(tx, row.id, intake);
        await this.events.create(
          {
            requestId: row.id,
            actorUserId: seekerUserId,
            type: ServiceRequestEventType.REQUEST_CREATED,
            ...(direct ? { metadata: { type: 'direct_booking', mode: direct.mode } } : {}),
          },
          tx,
        );

        // Sprint 6 — fan-out is now an OUTBOX EVENT written in THIS transaction.
        //
        // It replaced a post-commit loop that resolved every matching provider
        // and wrote their notifications inline, logging and swallowing each
        // failure. That was at-most-once delivery with no record: a crash
        // between the commit above and the loop below lost the fan-out
        // entirely, and nothing anywhere knew it should have happened.
        //
        // Writing the event here means the request and the obligation to
        // announce it commit together. If this insert fails, the request is not
        // created either — which is the correct coupling, because a request no
        // provider is told about is not a request.
        //
        // The payload is a SNAPSHOT for recipient matching: later edits must not
        // retroactively change who matched at creation time. R07 adds a separate
        // live-status gate in the delivery handlers, so a delayed worker still
        // suppresses a request that has since been cancelled or accepted.
        await this.outbox.enqueue(
          {
            aggregateType: 'ServiceRequest',
            aggregateId: row.id,
            eventType: OutboxEventType.REQUEST_AVAILABLE,
            payload: {
              requestId: row.id,
              seekerUserId,
              categoryId: row.categoryId,
              categoryLabel: row.category?.labelEn ?? 'service',
              city: snapshot.city ?? null,
              cityKey: normaliseGeoCityKey(snapshot.cityKey ?? snapshot.city ?? null),
              lat: row.locationLat,
              lng: row.locationLng,
            },
            // The request id is created fresh in this transaction, so this key
            // cannot collide — it exists so a future retry-the-whole-mutation
            // path cannot double-announce.
            dedupeKey: `request-available:${row.id}`,
          },
          tx,
        );

        inserted = true;
        return row;
      });
    } catch (error) {
      // R07 — the unique index arbitrates concurrent replays. The losing
      // transaction waits for the winner, then re-fetches it on P2002.
      if (input.idempotencyKey && isRequestIdempotencyConflict(error)) {
        const replay = await this.requests.findByIdempotencyKey(seekerUserId, input.idempotencyKey);
        if (replay) {
          await this.intakes?.assertReplayBinding(replay.id, input.intakeId);
          await this.checkAudience(replay, input);
          return toSummary(replay);
        }
      }
      throw error;
    }

    if (inserted) this.changes?.notify('jobs', seekerUserId);
    return toSummary(created);
  }

  // Sprint 6 — the in-request fan-out that used to live here is gone.
  //
  // It resolved every matching provider and wrote their notifications in a
  // post-commit loop, swallowing each failure. Delivery is now an outbox
  // event enqueued in the creation transaction above and delivered by
  // OutboxWorker, so a crash mid-fan-out retries instead of losing the
  // announcement. See modules/requests/outbox/request-available.handler.ts.

  // ─── update ────────────────────────────────────────────────────────────────
  // Patches an owned request and emits a REQUEST_UPDATED event carrying
  // the changed field set. Status changes are NOT permitted here — those
  // go through cancel / reopen so the transition stays explicit.
  async update(
    seekerUserId: string,
    requestId: string,
    input: UpdateServiceRequestRequest,
  ): Promise<ServiceRequestDetail> {
    if (input.scheduleType !== undefined || input.scheduledAt !== undefined) {
      this.assertScheduledAtMatchesType(
        input.scheduleType ?? ScheduleType.LATER,
        input.scheduledAt ?? null,
        // When the patch only carries scheduledAt without scheduleType,
        // we don't know the resulting type — the resolveSchedule call
        // below loads the existing row to check.
        true,
      );
    }
    // R07 — only when the seeker is CHANGING the time. An unrelated edit to a
    // request whose time has already passed must still be possible.
    if (input.scheduledAt !== undefined) this.assertNotInThePast(input.scheduledAt);

    let prior: { scope: ServiceRequestWithCategory; eventId: string } | undefined;
    let rematch = false;
    const updated = await this.tx.run(async (tx) => {
      // K04 — lock, THEN read. The state checked below must be the state the
      // write lands on: an acceptance or cancellation that commits between an
      // unlocked read and the write would otherwise be silently overwritten.
      const existing = await this.lockAndReadOwned(requestId, seekerUserId, tx);
      if (
        input.categoryId !== undefined ||
        input.customServiceText !== undefined ||
        input.description !== undefined
      ) {
        await this.intakes?.assertScopeEditable(tx, requestId);
      }
      // Forbid editing terminal-state requests so the audit trail stays
      // honest. CANCELLED is recoverable via reopen — patching a
      // cancelled record would silently mutate the cancelled state.
      if (existing.status !== ServiceRequestStatus.OPEN_FOR_BIDS) {
        throw new AppError('CONFLICT', 'This request is no longer editable.', 409);
      }
      requireQuotableMarket(existing);

      const data: Record<string, unknown> = {};
      const changedFields: string[] = [];

      if (input.categoryId !== undefined) {
        if (input.categoryId !== null) {
          const resolved = await this.resolveCategory(input.categoryId, tx);
          data.categoryId = resolved;
        } else {
          data.categoryId = null;
        }
        changedFields.push('categoryId');
      }
      if (input.customServiceText !== undefined) {
        data.customServiceText = input.customServiceText;
        changedFields.push('customServiceText');
      }
      if (input.description !== undefined) {
        data.description = input.description;
        changedFields.push('description');
      }
      if (input.scheduleType !== undefined) {
        data.scheduleType = input.scheduleType;
        changedFields.push('scheduleType');
      }
      if (input.scheduledAt !== undefined) {
        data.scheduledAt = input.scheduledAt ? new Date(input.scheduledAt) : null;
        changedFields.push('scheduledAt');
      }
      if (input.addressId !== undefined || input.manualAddress !== undefined) {
        const resolution = await this.resolveAddress(
          seekerUserId,
          {
            addressId: input.addressId ?? null,
            manualAddress: input.manualAddress ?? null,
          },
          tx,
        );
        data.addressId = resolution.addressId;
        // A published request keeps its monetary terms when its address is edited.
        // Existing bids/bookings are never re-labelled after a country move.
        const originalCountry =
          existing.countryCode ??
          explicitAddressCountry((existing.addressSnapshot as unknown as AddressSnapshot).country);
        if (requestMarketPrice(resolution.snapshot.country).countryCode !== originalCountry)
          throw new AppError(
            'CONFLICT',
            'Create a new request to work in a different currency.',
            409,
            {
              reason: 'REQUEST_CURRENCY_IMMUTABLE',
            },
          );
        data.addressSnapshot = resolution.snapshot;
        changedFields.push('address');
      }
      // After applying the patch we still need to satisfy the same
      // invariants the create path enforces. Reload the row with the
      // pending changes merged in to validate.
      const merged = { ...existing, ...data } as ServiceRequestWithCategory;
      this.assertHasService(
        (merged.categoryId as string | null) ?? null,
        (merged.customServiceText as string | null) ?? null,
      );
      this.assertScheduledAtMatchesType(
        merged.scheduleType,
        merged.scheduledAt ? merged.scheduledAt.toISOString() : null,
      );

      // No-op patch (every key undefined) → still emit an event? No:
      // skip the event so the timeline stays meaningful.
      if (changedFields.length === 0) {
        return existing;
      }

      if (existing.targetProviderId) {
        if (merged.customServiceText)
          throw new AppError('VALIDATION_ERROR', 'Choose a listed specialty.', 400);
        await this.requireDirectory().resolveTarget(
          tx,
          seekerUserId,
          { id: existing.targetProviderId },
          merged.categoryId,
          merged.addressSnapshot as unknown as AddressSnapshot,
        );
      }
      const result = await this.requests.updateOwned(
        requestId,
        seekerUserId,
        data,
        ServiceRequestStatus.OPEN_FOR_BIDS,
        tx,
      );
      if (result.count === 0) {
        // Unreachable while the lifecycle lock is held; the predicate is the
        // database-level backstop if a future writer skips the lock.
        throw new AppError('CONFLICT', 'This request is no longer editable.', 409);
      }
      const reloaded = await this.requests.findOwned(requestId, seekerUserId, tx);
      if (!reloaded) {
        throw new AppError('NOT_FOUND', 'Request not found.', 404);
      }
      // Compare stored matching columns, not patch keys. Editing an address
      // label or rescheduling an already scheduled job does not widen its feed.
      rematch =
        !reloaded.targetProviderId &&
        !!reloaded.categoryId &&
        (existing.categoryId !== reloaded.categoryId ||
          existing.locationCityKey !== reloaded.locationCityKey ||
          existing.locationLat !== reloaded.locationLat ||
          existing.locationLng !== reloaded.locationLng ||
          (!existing.scheduledAt && !!reloaded.scheduledAt));
      const event = await this.events.create(
        {
          requestId,
          actorUserId: seekerUserId,
          type: ServiceRequestEventType.REQUEST_UPDATED,
          metadata: {
            changed: changedFields,
            ...(rematch ? { marketplaceScopeChanged: true } : {}),
          },
        },
        tx,
      );
      prior = { scope: existing, eventId: event.id };
      return reloaded;
    });
    if (prior) {
      this.changes?.notify('jobs', seekerUserId);
      this.changes?.requestChanged(
        requestId,
        [seekerUserId],
        rematch ? this.audience : undefined,
        this.audience && { ...prior, matcher: this.audience },
      );
    }
    return toSummary(updated);
  }

  // ─── cancel ────────────────────────────────────────────────────────────────
  // OPEN_FOR_BIDS → CANCELLED. Idempotent return semantics: re-cancelling
  // an already-CANCELLED request returns 409 so the client knows the
  // transition didn't actually happen. Other terminal-or-active statuses
  // (BID_ACCEPTED / BOOKED / IN_PROGRESS / COMPLETED) are out of scope
  // for this slice; if a future slice introduces them, a request in
  // those states cannot be cancelled here either.
  async cancel(seekerUserId: string, requestId: string): Promise<ServiceRequestDetail> {
    const updated = await this.tx.run(async (tx) => {
      const existing = await this.lockAndReadOwned(requestId, seekerUserId, tx);
      if (existing.status === ServiceRequestStatus.CANCELLED) {
        throw new AppError('CONFLICT', 'Request is already cancelled.', 409);
      }
      if (existing.status !== ServiceRequestStatus.OPEN_FOR_BIDS) {
        throw new AppError('CONFLICT', 'This request can no longer be cancelled.', 409);
      }
      const result = await this.requests.setStatusOwned(
        requestId,
        seekerUserId,
        [ServiceRequestStatus.OPEN_FOR_BIDS],
        ServiceRequestStatus.CANCELLED,
        tx,
      );
      if (result.count === 0) {
        throw new AppError('CONFLICT', 'This request can no longer be cancelled.', 409);
      }
      await this.events.create(
        {
          requestId,
          actorUserId: seekerUserId,
          type: ServiceRequestEventType.REQUEST_CANCELLED,
        },
        tx,
      );
      const reloaded = await this.requests.findOwned(requestId, seekerUserId, tx);
      if (!reloaded) {
        throw new AppError('NOT_FOUND', 'Request not found.', 404);
      }
      return reloaded;
    });
    this.changes?.notify('jobs', seekerUserId);
    this.changes?.requestChanged(
      requestId,
      [seekerUserId],
      undefined,
      this.audience && { scope: updated, matcher: this.audience },
    );
    return toSummary(updated);
  }

  // ─── reopen ────────────────────────────────────────────────────────────────
  // CANCELLED → OPEN_FOR_BIDS. Only a cancelled request is reopenable;
  // attempting to reopen anything else returns 409.
  async reopen(seekerUserId: string, requestId: string): Promise<ServiceRequestDetail> {
    const updated = await this.tx.run(async (tx) => {
      await this.requirePublicationAccess(seekerUserId, tx);
      const existing = await this.lockAndReadOwned(requestId, seekerUserId, tx);
      if (existing.status !== ServiceRequestStatus.CANCELLED) {
        throw new AppError('CONFLICT', 'Only cancelled requests can be reopened.', 409);
      }
      requireQuotableMarket(existing);
      if (existing.targetProviderId) {
        await this.requireDirectory().resolveTarget(
          tx,
          seekerUserId,
          { id: existing.targetProviderId },
          existing.categoryId,
          existing.addressSnapshot as unknown as AddressSnapshot,
        );
      }
      const result = await this.requests.setStatusOwned(
        requestId,
        seekerUserId,
        [ServiceRequestStatus.CANCELLED],
        ServiceRequestStatus.OPEN_FOR_BIDS,
        tx,
      );
      if (result.count === 0) {
        throw new AppError('CONFLICT', 'Only cancelled requests can be reopened.', 409);
      }
      const event = await this.events.create(
        {
          requestId,
          actorUserId: seekerUserId,
          type: ServiceRequestEventType.REQUEST_REOPENED,
        },
        tx,
      );
      if (existing.targetProviderId) {
        const address = existing.addressSnapshot as unknown as AddressSnapshot;
        await this.outbox.enqueue(
          {
            aggregateType: 'ServiceRequest',
            aggregateId: requestId,
            eventType: OutboxEventType.REQUEST_AVAILABLE,
            payload: {
              requestId,
              seekerUserId,
              categoryId: existing.categoryId,
              categoryLabel: existing.category?.labelEn ?? 'service',
              city: address.city,
              cityKey: existing.locationCityKey,
              lat: existing.locationLat,
              lng: existing.locationLng,
              reopenEventId: event.id,
            },
            dedupeKey: 'request-available:' + requestId + ':reopen:' + event.id,
          },
          tx,
        );
      }
      const reloaded = await this.requests.findOwned(requestId, seekerUserId, tx);
      if (!reloaded) {
        throw new AppError('NOT_FOUND', 'Request not found.', 404);
      }
      return reloaded;
    });
    this.changes?.notify('jobs', seekerUserId);
    this.changes?.requestChanged(
      requestId,
      [seekerUserId],
      undefined,
      this.audience && { scope: updated, matcher: this.audience },
    );
    return toSummary(updated);
  }

  // ─── timeline ──────────────────────────────────────────────────────────────
  async timeline(seekerUserId: string, requestId: string): Promise<ServiceRequestTimelineResponse> {
    // Ownership check first — never reveal the existence of someone
    // else's request via a timeline endpoint.
    const owned = await this.requests.findOwned(requestId, seekerUserId);
    if (!owned) {
      throw new AppError('NOT_FOUND', 'Request not found.', 404);
    }
    const rows = await this.events.listForRequest(requestId);
    return {
      items: rows.map((row) => ({
        id: row.id,
        type: row.type,
        metadata: (row.metadata as Record<string, unknown> | null) ?? null,
        createdAt: row.createdAt.toISOString(),
      })),
    };
  }

  // ─── invariants ────────────────────────────────────────────────────────────
  private requireDirectory() {
    if (!this.directory)
      throw new AppError('DEPENDENCY_UNAVAILABLE', 'Private requests are unavailable.', 503);
    return this.directory;
  }

  private async checkAudience(
    request: ServiceRequestWithCategory,
    input: CreateServiceRequestRequest,
    tx?: Prisma.TransactionClient,
  ) {
    if (request.targetProviderId || input.targetProviderHandle) {
      await this.requireDirectory().assertReplay(
        request.targetProviderId,
        input.targetProviderHandle,
        tx,
      );
    }
  }

  private async requirePublicationAccess(userId: string, tx: Prisma.TransactionClient) {
    if (!(await this.requests.lockPublicationAccess(userId, tx))) {
      throw new AppError('FORBIDDEN', 'Customer publication access is unavailable.', 403);
    }
  }

  private assertHasService(
    categoryId: string | null | undefined,
    customServiceText: string | null | undefined,
  ): void {
    const hasCategory = typeof categoryId === 'string' && categoryId.length > 0;
    const hasCustom = typeof customServiceText === 'string' && customServiceText.trim().length > 0;
    if (!hasCategory && !hasCustom) {
      throw new AppError(
        'VALIDATION_ERROR',
        'Either categoryId or customServiceText is required.',
        400,
      );
    }
  }

  private assertHasLocation(
    addressId: string | null | undefined,
    manualAddress: { line1?: string } | null | undefined,
  ): void {
    const hasAddressId = typeof addressId === 'string' && addressId.length > 0;
    const hasManual =
      manualAddress !== null &&
      manualAddress !== undefined &&
      typeof manualAddress.line1 === 'string';
    if (!hasAddressId && !hasManual) {
      throw new AppError('VALIDATION_ERROR', 'Either addressId or manualAddress is required.', 400);
    }
  }

  /**
   * R07 — a request cannot be scheduled for a moment that has already gone.
   *
   * Kept apart from the type check on purpose. `update` re-runs the type
   * check against the MERGED row, so a past-time rule living there refused
   * every edit — even to the description — of a request whose time had
   * simply passed. This runs only where the seeker is setting the time.
   */
  private assertNotInThePast(scheduledAt: string | null): void {
    if (!scheduledAt) return;
    const at = Date.parse(scheduledAt);
    if (!Number.isFinite(at) || at <= Date.now()) {
      throw new AppError(
        'VALIDATION_ERROR',
        'scheduledAt must be in the future when scheduleType is LATER.',
        400,
        { reason: 'SCHEDULE_IN_PAST' },
      );
    }
  }

  private assertScheduledAtMatchesType(
    scheduleType: ScheduleType,
    scheduledAt: string | null,
    isPatch = false,
  ): void {
    if (scheduleType === ScheduleType.LATER) {
      if (!scheduledAt && !isPatch) {
        throw new AppError(
          'VALIDATION_ERROR',
          'scheduledAt is required when scheduleType is LATER.',
          400,
        );
      }
    } else if (scheduleType === ScheduleType.ASAP && scheduledAt) {
      throw new AppError(
        'VALIDATION_ERROR',
        'scheduledAt must not be set when scheduleType is ASAP.',
        400,
      );
    }
  }

  // Verify the supplied category exists and is active. Returns the
  // resolved categoryId (echoes the input on success) so the caller
  // can use it directly. Throws VALIDATION_ERROR / NOT_FOUND otherwise.
  // K04 — every seeker command that changes a request takes the request's
  // lifecycle row lock before reading it, in the same order as bid
  // submission and acceptance (request row first). The lock is owner-scoped,
  // so a foreign or unknown id is refused as NOT_FOUND without touching any
  // other seeker's row.
  private async lockAndReadOwned(
    requestId: string,
    seekerUserId: string,
    tx: Prisma.TransactionClient,
  ): Promise<ServiceRequestWithCategory> {
    if (!(await this.requests.lockOwnedForLifecycle(requestId, seekerUserId, tx))) {
      throw new AppError('NOT_FOUND', 'Request not found.', 404);
    }
    const existing = await this.requests.findOwned(requestId, seekerUserId, tx);
    if (!existing) {
      throw new AppError('NOT_FOUND', 'Request not found.', 404);
    }
    return existing;
  }

  private async resolveCategory(
    categoryId: string | null,
    tx: Prisma.TransactionClient,
  ): Promise<string | null> {
    if (!categoryId) return null;
    const category = await this.categories.findById(categoryId, tx);
    if (!category) {
      throw new AppError('VALIDATION_ERROR', 'Selected category does not exist.', 400);
    }
    if (!category.isActive || !category.isLeaf) {
      throw new AppError('VALIDATION_ERROR', 'Selected category is no longer available.', 400);
    }
    return categoryId;
  }

  // Resolve the address payload into (addressId, addressSnapshot).
  //
  // When `addressId` is supplied, the address is loaded from the DB
  // via the OWNERSHIP-checked finder and snapshotted from the
  // server-side row — any address fields the client also sent are
  // ignored. When only `manualAddress` is supplied, we snapshot the
  // user-typed values directly.
  private async resolveAddress(
    seekerUserId: string,
    input: {
      addressId?: string | null;
      manualAddress?: {
        label?: string | null;
        line1?: string;
        city?: string;
        country?: string | null;
        lat?: number | null;
        lng?: number | null;
      } | null;
    },
    tx: Prisma.TransactionClient,
  ): Promise<{ addressId: string | null; snapshot: AddressSnapshot }> {
    if (input.addressId) {
      const address = await this.addresses.findOwned(input.addressId, seekerUserId, tx);
      if (!address) {
        // Same NOT_FOUND-vs-FORBIDDEN reasoning as the addresses
        // module: don't distinguish ownership from existence.
        throw new AppError('NOT_FOUND', 'Address not found.', 404);
      }
      return {
        addressId: address.id,
        snapshot: {
          label: address.label,
          line1: address.line1,
          city: address.city,
          cityKey: normaliseCityKey(address.city),
          country: address.country,
          lat: address.lat,
          lng: address.lng,
        },
      };
    }
    const m = input.manualAddress;
    if (!m || typeof m.line1 !== 'string' || typeof m.city !== 'string') {
      throw new AppError('VALIDATION_ERROR', 'manualAddress requires line1 and city.', 400);
    }
    return {
      addressId: null,
      snapshot: {
        label: m.label ?? null,
        line1: m.line1,
        city: m.city,
        cityKey: normaliseCityKey(m.city),
        country: m.country ?? '',
        lat: m.lat ?? null,
        lng: m.lng ?? null,
      },
    };
  }
}

/** Lowercase-trimmed key for case-insensitive city matching. Single
 *  source of truth for both the snapshot writer above and the
 *  available-requests filter — keeping it in one place means the two
 *  sides can never drift on what "the same city" means.
 *
 *  Exported so the available-requests service can normalise the
 *  provider's serviceAreaCity exactly the same way before it hits
 *  the repository's JSON-path equality filter on `cityKey`. */
export function normaliseCityKey(city: string): string {
  return city.trim().toLowerCase();
}

// Persistence row → wire DTO. Drops infra-only fields and re-shapes the
// bundled category to the lightweight ref the request views need.
//
// Sprint 7.x — also surfaces the latest live booking's id / status /
// updatedAt onto activeBooking* so the seeker's Active Leads card can
// derive the lifecycle state (e.g. "In Progress") even after a hard
// refresh (the parent ServiceRequest stays at BID_ACCEPTED across
// booking transitions). When no booking exists yet — or the request
// is still OPEN_FOR_BIDS — all three fields are null and the card
// falls back to the request status.
function toSummary(row: ServiceRequestWithCategory): ServiceRequestSummary {
  const snapshot = row.addressSnapshot as unknown as AddressSnapshot;
  const latestBooking = row.bookings && row.bookings.length > 0 ? row.bookings[0] : null;
  return {
    id: row.id,
    publicCode: row.publicCode,
    ...(row.targetProviderId ? { isDirectBooking: true } : {}),
    currency: requestCurrency(row.currency),
    amountScale: APPROVED_CURRENCY_SCALES[requestCurrency(row.currency)],
    status: row.status,
    category: row.category
      ? {
          id: row.category.id,
          slug: row.category.slug,
          labelEn: row.category.labelEn,
          labelAr: row.category.labelAr,
        }
      : null,
    customServiceText: row.customServiceText,
    description: row.description,
    scheduleType: row.scheduleType,
    scheduledAt: row.scheduledAt ? row.scheduledAt.toISOString() : null,
    addressSnapshot: snapshot,
    // Sprint 7.13 — surface the persisted media so the seeker sees
    // their own photos on request/booking detail after a hard refresh.
    mediaUrls: row.mediaUrls ?? [],
    // Sprint 7.12 — repository's `_count.bids` projection (scoped to
    // non-WITHDRAWN non-deleted bids). Falls back to 0 only for rows
    // that come from finders without the projection — never silently
    // hides bids on the seeker-side surfaces.
    bidsCount: row._count?.bids ?? 0,
    activeBookingId: latestBooking?.id ?? null,
    activeBookingStatus: latestBooking?.status ?? null,
    activeBookingUpdatedAt: latestBooking?.updatedAt ? latestBooking.updatedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function requestMarketPrice(country: string) {
  const pricing = marketPrice(explicitAddressCountry(country));
  if (!pricing || !isQuotableMarket(pricing))
    throw new AppError('VALIDATION_ERROR', 'Choose a supported country for this request.', 400, {
      reason: 'REQUEST_COUNTRY_REQUIRED',
    });
  return pricing;
}

// R07 — narrow P2002 classifier: never reinterpret an unrelated uniqueness
// violation as a successful replay.
function isRequestIdempotencyConflict(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002')
    return false;
  const target = (error.meta as { target?: string | string[] } | undefined)?.target;
  const columns = Array.isArray(target) ? target : typeof target === 'string' ? [target] : [];
  return columns.includes('seekerUserId') && columns.includes('idempotencyKey');
}
