import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  ADMIN_SETTINGS_SCHEMA,
  CURRENT_PUBLICATION_ACK_VERSION,
} from '@homeservicemarketplace/contracts';
import type {
  CreateProviderPortfolioItemRequest,
  ProviderPortfolioItem,
  ProviderPortfolioListResponse,
  UpdateProviderPortfolioItemRequest,
} from '@homeservicemarketplace/contracts';
import type { PrismaTx } from '@homeservicemarketplace/database';

import { PrismaService } from '../../../infrastructure/prisma/prisma.service';
import { PlatformSettingRepository } from '../../../infrastructure/persistence/settings/platform-setting.repository';
import { TransactionRunner } from '../../../infrastructure/prisma/transaction.runner';
import { AppError } from '../../../shared/errors/app-error';
import { AppConfigService } from '../../../config/app-config.service';
import { STORAGE_PORT, StoragePort } from '../../../infrastructure/storage/storage.port';
import {
  isStagedPortfolioKey,
  isPortfolioStorageKey,
} from '../../../infrastructure/storage/portfolio-storage-policy';
import { ALLOWED_IMAGE_TYPES } from '../../../infrastructure/storage/content-type';
import { isAnnualMarket, resolveAnnualPlan } from '../../annual-plans/annual-plan-resolver';
import { resolvePortfolioReminder } from '../onboarding/resolve-portfolio-reminder';
import { LIVE_PORTFOLIO_ASSET } from '../../media/portfolio-media.service';
import {
  PortfolioImageDecoderUnavailableError,
  PortfolioImageStorageUnavailableError,
  PortfolioImageValidationError,
  validateStoredPortfolioImage,
} from '../../../infrastructure/storage/portfolio-image-validation';
import {
  PORTFOLIO_MAX_FILE_BYTES_KEY,
  PORTFOLIO_MAX_ITEMS_KEY,
  PortfolioPolicyError,
  assertHasRoom,
  assertPublicationRight,
  assertPublishableContentType,
  assertPublishableKey,
  assertWithinFileLimit,
  portfolioOwnerRef,
  resolvePublicationAckText,
  resolveReorder,
} from './portfolio-policy';

// Sprint 9B.10 — the provider's public gallery.
//
// docs/sprint-09b10/PROVIDER_PORTFOLIO.md
//
// OWNERSHIP IS A WHERE CLAUSE, NEVER A CHECK
//
// Every read and every write in this file is scoped to the caller's own
// providerProfileId inside the query. Not "load it, then compare the owner" —
// that pattern has an if-statement someone can forget, and its failure mode is
// editing a stranger's gallery. A row that is not yours simply is not found,
// and "not found" and "not yours" are the same 404 so the surface cannot be
// probed for which items exist.
//
// PUBLIC MEDIA, AND ONLY PUBLIC MEDIA
//
// The MediaAsset this creates is `visibility: 'PUBLIC'` and its key lives under
// the portfolio prefix. Portfolio never reads, writes or references anything in
// the RESTRICTED evidence namespace — see portfolio-policy.ts for the checks
// and the reason they are on the key rather than only on the column.

const PORTFOLIO_DELETION_REASON = 'PROVIDER_REMOVED_PORTFOLIO_ITEM';

/** The columns the wire needs. Named so a later `include` cannot widen the
 *  projection by accident. */
const ITEM_SELECT = {
  id: true,
  title: true,
  description: true,
  serviceCategoryId: true,
  position: true,
  moderationState: true,
  moderationReason: true,
  createdAt: true,
  revision: true,
  mediaAsset: { select: { storageKey: true, declaredMimeType: true } },
} as const;

interface GalleryProfile {
  id: string;
  annualEnrolled: boolean;
  serviceAreaCountryCode: string | null;
  serviceAreaCountry: string | null;
}

interface PortfolioLimits {
  maxItems: number;
  maxFileBytes: number;
}

@Injectable()
export class ProviderPortfolioService {
  private readonly log = new Logger(ProviderPortfolioService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: PlatformSettingRepository,
    private readonly tx: TransactionRunner,
    private readonly config: AppConfigService,
    @Inject(STORAGE_PORT) private readonly storage: StoragePort,
  ) {}

  async list(userId: string): Promise<ProviderPortfolioListResponse> {
    const profile = await this.requireProfile(userId);
    const profileId = profile.id;
    const limits = await this.limits(profile);
    const rows = await this.prisma.client.providerPortfolioItem.findMany({
      where: { providerProfileId: profileId, deletedAt: null },
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
      select: ITEM_SELECT,
    });
    return this.page(rows, limits);
  }

  /**
   * Publish an uploaded image.
   *
   * Idempotent on the STORAGE KEY, which is unique on MediaAsset. A client
   * retrying after a network timeout still holds the same key, so the retry
   * returns the item the first attempt created rather than a duplicate — and
   * the guarantee is the database's, not this method's memory of it.
   */
  async create(
    userId: string,
    input: CreateProviderPortfolioItemRequest,
  ): Promise<ProviderPortfolioItem> {
    const profile = await this.requireProfile(userId);
    const profileId = profile.id;
    const maxFileBytes = await this.boundedSetting(PORTFOLIO_MAX_FILE_BYTES_KEY);

    let ackText: string;
    try {
      assertPublicationRight(input.publicationRightAck);
      // Sprint 9B.22 — WHICH wording, not merely that a box was ticked.
      ackText = resolvePublicationAckText(input.publicationRightAckVersion);
      assertPublishableKey(input.storageKey, this.ownerRef(userId));
      assertPublishableContentType(input.contentType);
      assertWithinFileLimit(input.sizeBytes, maxFileBytes);
    } catch (err) {
      throw toAppError(err);
    }

    // The idempotent replay, checked BEFORE the limit. A retry of a create
    // that already succeeded must not be refused for having filled the last
    // slot it itself occupies.
    const existing = await this.findAttachedItem(this.prisma.client, profileId, input.storageKey);
    if (existing) return this.toItem(existing);

    // Existing uploads retain readable history. Every new attachment must
    // come from private staging, even when an old presigned URL still works.
    if (!isStagedPortfolioKey(input.storageKey)) {
      throw new AppError(
        'CONFLICT',
        'Please upload this image again using the current upload flow.',
        409,
        { reason: 'MEDIA_MIGRATION_REQUIRED' },
      );
    }
    // Prove the caller owns a live reservation before touching its bytes.
    // The conditional transaction claim below rechecks this after inspection.
    const reservation = {
      storageKey: input.storageKey,
      ownerUserId: userId,
      visibility: 'PUBLIC' as const,
      uploadCompletedAt: null,
      deletedAt: null,
      retainUntil: null,
      erasureStartedAt: null,
      purpose: null,
      uploadExpiresAt: { gt: new Date() },
      declaredMimeType: input.contentType,
      sizeBytes: input.sizeBytes,
    };
    const reserved = await this.prisma.client.mediaAsset.findFirst({
      where: reservation,
      select: { id: true },
    });
    if (!reserved) {
      // Another attach can commit between the idempotency read above and the
      // reservation read. Its now-claimed reservation is still a valid replay.
      const replay = await this.findAttachedItem(this.prisma.client, profileId, input.storageKey);
      if (replay) return this.toItem(replay);
      throw uploadNotReserved();
    }

    let detectedMimeType: string;
    try {
      detectedMimeType = await validateStoredPortfolioImage(this.storage, {
        storageKey: input.storageKey,
        contentType: input.contentType,
        sizeBytes: input.sizeBytes,
        maxBytes: maxFileBytes,
      });
    } catch (error) {
      if (!(error instanceof PortfolioImageValidationError))
        throw new AppError(
          'DEPENDENCY_UNAVAILABLE',
          error instanceof PortfolioImageDecoderUnavailableError
            ? error.message
            : new PortfolioImageStorageUnavailableError().message,
          503,
        );
      throw new AppError(
        'VALIDATION_ERROR',
        'The uploaded image could not be decoded. Please upload a valid image again.',
        400,
        { reason: 'INVALID_IMAGE' },
      );
    }

    const created = await this.tx
      .run(
        async (trx) => {
          const client = trx;
          const locked = await this.lockGallery(userId, profileId, client);
          // A contender may have attached this key while this request decoded
          // its bytes or waited for the owner lock. Replay before capacity.
          const replay = await this.findAttachedItem(client, profileId, input.storageKey);
          if (replay) return replay;
          // All membership/order writers take the same owner lock before
          // reading. The next statement sees the committed gallery after any
          // wait, so two uploads cannot claim one slot or append position.
          const currentCount = await client.providerPortfolioItem.count({
            where: { providerProfileId: profileId, deletedAt: null },
          });
          try {
            // The profile lock also serializes plan switches. Existing images
            // remain manageable after a downgrade, but cannot occupy new slots.
            assertHasRoom(currentCount, await this.maxItems(locked, client));
          } catch (error) {
            throw toAppError(error);
          }
          // Sprint 09B.29 Phase 4 — CLAIM the reservation, do not mint a new row.
          //
          // The MediaAsset is created at PRESIGN now, before the upload URL is
          // issued, so that an upload abandoned between the PUT and this call is
          // still discoverable and can be swept (O-4). Creating a second row here
          // would collide on the unique storageKey, and — worse — would mean the
          // only row for an abandoned upload never existed.
          //
          // The claim is conditional on owner + key + PUBLIC + unclaimed, so a
          // client cannot attach a key it was never issued, cannot attach another
          // provider's reservation, and two concurrent creates resolve to one.
          const claimedAsset = await client.mediaAsset.updateMany({
            where: { ...reservation, uploadExpiresAt: { gt: new Date() } },
            data: { uploadCompletedAt: new Date(), detectedMimeType },
          });
          if (claimedAsset.count !== 1) {
            // No reservation to claim: either it was never made, it belongs to
            // somebody else, or it is already attached. All three are the same
            // answer to the caller, so the surface cannot be probed for which.
            throw uploadNotReserved();
          }
          const asset = await client.mediaAsset.findUniqueOrThrow({
            where: { storageKey: input.storageKey },
            select: { id: true },
          });
          const item = await client.providerPortfolioItem.create({
            data: {
              providerProfileId: profileId,
              mediaAssetId: asset.id,
              title: input.title ?? null,
              description: input.description ?? null,
              serviceCategoryId: input.serviceCategoryId ?? null,
              publicationRightAckAt: new Date(),
              // The VERSION of the wording, resolved above — or the pre-9B.22
              // sentinel when the client did not name one.
              publicationRightAckText: ackText,
              // New work goes to the END of the gallery. Prepending would silently
              // reorder a gallery the provider arranged deliberately.
              position: currentCount,
            },
            select: ITEM_SELECT,
          });
          // A photo added from the profile after onboarding also fulfils the reminder.
          await resolvePortfolioReminder(client, profileId, item.createdAt);
          return item;
        },
        { isolationLevel: 'ReadCommitted' },
      )
      .catch((error: unknown) => {
        if ((error as { code?: string })?.code === 'P2034') {
          throw new AppError('CONFLICT', 'Your portfolio changed. Reload and try again.', 409);
        }
        throw error;
      });

    this.log.log({ msg: 'portfolio.item.created', providerProfileId: profileId });
    return this.toItem(created);
  }

  /** Caption and metadata only. Media is immutable: replacing the image behind
   *  an approved item would launder unmoderated content through a moderation
   *  decision that was made about something else. */
  async update(
    userId: string,
    itemId: string,
    input: UpdateProviderPortfolioItemRequest,
  ): Promise<ProviderPortfolioItem> {
    const { id: profileId } = await this.requireProfile(userId);

    const row = await this.tx.run(async (trx) => {
      const client = trx;
      const before = await client.providerPortfolioItem.findFirst({
        where: { id: itemId, providerProfileId: profileId, deletedAt: null },
        select: ITEM_SELECT,
      });
      if (!before) throw notFound();
      const changed = (['title', 'description', 'serviceCategoryId'] as const).filter(
        (field) => input[field] !== undefined && input[field] !== before[field],
      );
      if (changed.length === 0) return before;
      if (
        ['s3', 'b2'].includes(this.config.get('STORAGE_DRIVER')) &&
        !isStagedPortfolioKey(before.mediaAsset.storageKey)
      ) {
        throw new AppError(
          'CONFLICT',
          'This older image must be migrated before editing. Please contact support.',
          409,
          { reason: 'MEDIA_MIGRATION_REQUIRED' },
        );
      }
      const { count } = await client.providerPortfolioItem.updateMany({
        where: {
          id: itemId,
          providerProfileId: profileId,
          deletedAt: null,
          revision: before.revision,
        },
        data: {
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.serviceCategoryId !== undefined
            ? { serviceCategoryId: input.serviceCategoryId }
            : {}),
          moderationState: 'PENDING',
          moderatedAt: null,
          moderatedByUserId: null,
          moderationReason: null,
          revision: { increment: 1 },
        },
      });
      if (count !== 1)
        throw new AppError(
          'CONFLICT',
          'This image changed while you were editing. Reload and try again.',
          409,
        );
      await client.auditEvent.create({
        data: {
          userId,
          type: 'PORTFOLIO_CONTENT_UPDATED',
          metadata: {
            providerProfileId: profileId,
            itemId,
            previousRevision: before.revision,
            revision: before.revision + 1,
            previousState: before.moderationState,
            newState: 'PENDING',
            changedFields: changed,
          },
        },
      });
      return client.providerPortfolioItem.findFirst({
        where: { id: itemId, providerProfileId: profileId, deletedAt: null },
        select: ITEM_SELECT,
      });
    });
    if (!row) throw notFound();
    return this.toItem(row);
  }

  async reorder(userId: string, itemIds: string[]): Promise<ProviderPortfolioListResponse> {
    const profile = await this.requireProfile(userId);
    const profileId = profile.id;
    const limits = await this.limits(profile);

    const rows = await this.tx.run(async (trx) => {
      const client = trx;
      await this.lockGallery(userId, profileId, client);
      const live = await client.providerPortfolioItem.findMany({
        where: { providerProfileId: profileId, deletedAt: null },
        orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
        select: { id: true },
      });
      const positions = resolveReorder(
        itemIds,
        live.map((r: { id: string }) => r.id),
      );

      for (const [id, position] of positions) {
        // Each write re-asserts ownership. Inside a transaction that already
        // proved it, this is belt and braces — and it is the cheap kind.
        await client.providerPortfolioItem.updateMany({
          where: { id, providerProfileId: profileId, deletedAt: null },
          data: { position },
        });
      }

      return client.providerPortfolioItem.findMany({
        where: { providerProfileId: profileId, deletedAt: null },
        orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
        select: ITEM_SELECT,
      });
    });

    return this.page(rows, limits);
  }

  /**
   * Remove an item, and mark its bytes for cleanup.
   *
   * SOFT delete, and the media is marked rather than erased. Two reasons, and
   * the second is the one that matters: a moderation decision was recorded
   * against this image, and destroying the bytes the moment a provider taps
   * delete would leave a moderation record about a file nobody can look at
   * again. The retention sweep owns the bytes; this owns the intent.
   *
   * Idempotent: deleting an already-deleted item is a no-op, not a 404. A
   * double-tap on a phone must not produce an error the provider cannot act
   * on.
   */
  async remove(userId: string, itemId: string): Promise<void> {
    const { id: profileId } = await this.requireProfile(userId);

    await this.tx.run(async (trx) => {
      const client = trx;
      await this.lockGallery(userId, profileId, client);
      const now = new Date();

      const item = await client.providerPortfolioItem.findFirst({
        where: { id: itemId, providerProfileId: profileId },
        select: { id: true, deletedAt: true, mediaAssetId: true },
      });
      // Not found AND not yours produce the same answer, so the surface cannot
      // be probed for which item ids exist.
      if (!item) throw notFound();
      if (item.deletedAt) return;

      await client.providerPortfolioItem.updateMany({
        where: { id: itemId, providerProfileId: profileId, deletedAt: null },
        data: { deletedAt: now },
      });
      await client.mediaAsset.updateMany({
        // Scoped to a PUBLIC asset owned by this user. A portfolio delete must
        // never be able to mark a RESTRICTED evidence asset for cleanup, even
        // if a mis-linked row pointed at one.
        where: { id: item.mediaAssetId, ownerUserId: userId, visibility: 'PUBLIC' },
        // Sprint 09B.29 Phase 4 — INTENT, NOT FACT.
        //
        // This used to write `deletedAt` here. `schema.prisma` says of that
        // column: "Set only after the object is confirmed gone from storage.
        // Marking first would produce rows claiming a deletion that did not
        // happen." That is exactly what it did — and because no sweep existed
        // for PUBLIC media, the bytes stayed in the bucket and stayed readable
        // at their URL while the database asserted they were gone. A false
        // retention record is worse than a leak, because it is the record a
        // data-protection answer would be drawn from.
        //
        // `retainUntil` is the column for "eligible for deletion", and the
        // schema indexes `[deletedAt, retainUntil]` precisely for the query
        // "due for deletion and not yet deleted". `now` because a provider
        // removing their own photo asks for it to go immediately; the worker's
        // grace period does not apply to a deliberate removal, only to
        // reservations that may still be mid-upload.
        //
        // `PublicMediaCleanupService` writes `deletedAt`, after `deleteObject`
        // has confirmed the bytes are gone.
        data: { retainUntil: now, deletionReason: PORTFOLIO_DELETION_REASON },
      });

      // Close the gap the removal left, so positions stay dense and a client
      // can keep rendering by index.
      const live = await client.providerPortfolioItem.findMany({
        where: { providerProfileId: profileId, deletedAt: null },
        orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
        select: { id: true },
      });
      for (const [index, row] of live.entries()) {
        await client.providerPortfolioItem.updateMany({
          where: { id: row.id, providerProfileId: profileId },
          data: { position: index },
        });
      }
    });

    this.log.log({ msg: 'portfolio.item.removed', providerProfileId: profileId });
  }

  // ── internals ───────────────────────────────────────────────────────────

  private findAttachedItem(client: PrismaTx, profileId: string, storageKey: string) {
    return client.providerPortfolioItem.findFirst({
      where: {
        providerProfileId: profileId,
        deletedAt: null,
        mediaAsset: { storageKey },
      },
      select: ITEM_SELECT,
    });
  }

  /** One gallery, one mutation at a time. Lock the owner before any child
   * rows: opposite reorder requests and delete's renumbering otherwise lock
   * items in opposite orders and deadlock. Image decoding stays outside this
   * transaction. Caption/moderation writes affect one item and take no later
   * owner lock, so they cannot reverse this lock order. */
  private async lockGallery(
    userId: string,
    profileId: string,
    tx: PrismaTx,
  ): Promise<GalleryProfile> {
    const profiles = await tx.$queryRaw<GalleryProfile[]>`
      SELECT "id", "annualEnrolled", "serviceAreaCountryCode", "serviceAreaCountry" FROM "ProviderProfile"
      WHERE "id" = ${profileId} AND "userId" = ${userId} AND "deletedAt" IS NULL
      FOR UPDATE
    `;
    if (profiles.length !== 1) throw notFound();
    return profiles[0];
  }

  /** The opaque owner segment the presign step put in the key. Recomputed
   *  rather than stored: one function owns the derivation, so the two sides
   *  cannot drift. */
  private ownerRef(userId: string): string {
    return portfolioOwnerRef(userId, String(this.config.get('JWT_ACCESS_SECRET')));
  }

  private async requireProfile(userId: string): Promise<GalleryProfile> {
    const profile = await this.prisma.client.providerProfile.findFirst({
      where: { userId, deletedAt: null },
      select: {
        id: true,
        annualEnrolled: true,
        serviceAreaCountryCode: true,
        serviceAreaCountry: true,
      },
    });
    if (!profile) throw notFound();
    return profile;
  }

  private async limits(profile: GalleryProfile): Promise<PortfolioLimits> {
    return {
      maxItems: await this.maxItems(profile),
      maxFileBytes: await this.boundedSetting(PORTFOLIO_MAX_FILE_BYTES_KEY),
    };
  }

  private async maxItems(profile: GalleryProfile, tx?: PrismaTx): Promise<number> {
    if (!isAnnualMarket(profile)) return this.boundedSetting(PORTFOLIO_MAX_ITEMS_KEY, tx);
    // An explicit platform ceiling applies to all markets. Without one,
    // annual plans replace the legacy default, including expanded galleries.
    const plan = await resolveAnnualPlan(tx ?? this.prisma.client, profile.id);
    const ceiling = await this.boundedSetting(PORTFOLIO_MAX_ITEMS_KEY, tx, plan.maxPortfolioItems);
    return Math.min(ceiling, plan.maxPortfolioItems);
  }

  /** Same shape as VerificationSettingsService.boundedInteger: a limit that can
   *  only ever REFUSE falls back to its schema default rather than failing
   *  closed, because a settings outage must not empty every provider's
   *  gallery. */
  private async boundedSetting(key: string, tx?: PrismaTx, whenAbsent?: number): Promise<number> {
    const spec = ADMIN_SETTINGS_SCHEMA.find((f) => f.key === key);
    const fallback = spec?.default as number;
    try {
      const row = await this.settings.findByKey(key, tx);
      if (!row) return whenAbsent ?? fallback;
      const value = row?.value;
      if (typeof value !== 'number' || !Number.isInteger(value)) return fallback;
      if (spec && 'min' in spec && typeof spec.min === 'number' && value < spec.min) {
        return fallback;
      }
      if (spec && 'max' in spec && typeof spec.max === 'number' && value > spec.max) {
        return spec.max;
      }
      return value;
    } catch (err) {
      this.log.warn({ msg: 'portfolio.setting.read.failed', key, err: (err as Error).message });
      return fallback;
    }
  }

  private async page(
    rows: PortfolioRow[],
    limits: PortfolioLimits,
  ): Promise<ProviderPortfolioListResponse> {
    // Keep unavailable items in the owner's gallery so they can be replaced or
    // removed. Eligibility is exactly the same database predicate as the reader.
    const live = rows.length
      ? await this.prisma.client.providerPortfolioItem.findMany({
          where: {
            id: { in: rows.map((row) => row.id) },
            deletedAt: null,
            providerProfile: { deletedAt: null },
            mediaAsset: LIVE_PORTFOLIO_ASSET,
          },
          select: { id: true },
        })
      : [];
    const liveIds = new Set(live.map((row) => row.id));
    const items = await Promise.all(
      rows.map(async (row) => {
        const item = this.toItem(row);
        let available = false;
        if (
          liveIds.has(row.id) &&
          isPortfolioStorageKey(row.mediaAsset.storageKey) &&
          (ALLOWED_IMAGE_TYPES as readonly string[]).includes(row.mediaAsset.declaredMimeType)
        ) {
          try {
            const head = await this.storage.readObjectHead(row.mediaAsset.storageKey, 1);
            available = Boolean(head && head.sizeBytes > 0);
          } catch {
            /* The owner sees an explicit unavailable state and can retry. */
          }
        }
        return { ...item, media: { ...item.media, available } };
      }),
    );
    return {
      items,
      // Never negative: an operator who lowered the ceiling below what a
      // provider already has must see "no room", not a negative number the UI
      // renders as text.
      remainingSlots: Math.max(0, limits.maxItems - rows.length),
      maxItems: limits.maxItems,
    };
  }

  private toItem(row: PortfolioRow): ProviderPortfolioItem {
    return {
      id: row.id,
      media: {
        url: `/v1/me/provider/portfolio/${encodeURIComponent(row.id)}/media`,
        contentType: row.mediaAsset.declaredMimeType,
      },
      title: row.title,
      description: row.description,
      serviceCategoryId: row.serviceCategoryId,
      position: row.position,
      moderationState: row.moderationState as ProviderPortfolioItem['moderationState'],
      // Only surfaced on a rejection. A pending or approved item has no reason
      // to show, and an empty string in the UI reads as a missing translation.
      moderationReason: row.moderationState === 'REJECTED' ? row.moderationReason : null,
      createdAt: row.createdAt.toISOString(),
    };
  }
}

interface PortfolioRow {
  id: string;
  title: string | null;
  description: string | null;
  serviceCategoryId: string | null;
  position: number;
  moderationState: string;
  moderationReason: string | null;
  createdAt: Date;
  mediaAsset: { storageKey: string; declaredMimeType: string };
}

/** The public read path the media module already serves. Composed here rather
 *  than stored, so moving the CDN is a one-line change instead of a backfill. */
function notFound(): AppError {
  return new AppError('NOT_FOUND', 'That portfolio item does not exist.', 404);
}

/** Policy refusals become safe, stable client errors. The `reason` code is what
 *  the UI maps to localised copy; the message is a fallback, never the
 *  contract. */
function toAppError(err: unknown): AppError {
  if (err instanceof PortfolioPolicyError) {
    // A stale publication acknowledgement is a CONFLICT rather than a bad
    // request: what the client sent was valid until the wording moved, and the
    // fix is to reload and re-read it, not to correct a field.
    if (err.code === 'STALE_PUBLICATION_ACK') {
      return new AppError('CONFLICT', err.message, 409, {
        reason: err.code,
        currentVersion: CURRENT_PUBLICATION_ACK_VERSION,
      });
    }
    return new AppError('VALIDATION_ERROR', err.message, 400, { reason: err.code });
  }
  return err as AppError;
}

function uploadNotReserved(): AppError {
  return new AppError('VALIDATION_ERROR', 'We could not find that upload. Please try again.', 400, {
    reason: 'UPLOAD_NOT_RESERVED',
  });
}
