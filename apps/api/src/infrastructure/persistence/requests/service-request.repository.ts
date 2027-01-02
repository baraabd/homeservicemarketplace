import { Injectable } from '@nestjs/common';
import { Prisma } from '@homeservicemarketplace/database';
import type {
  BookingStatus,
  PrismaTx,
  ScheduleType,
  ServiceCategory,
  ServiceRequest,
  ServiceRequestStatus,
  User,
} from '@homeservicemarketplace/database';

import {
  normaliseCityKey,
  usesRadiusMatching,
  type ServiceArea,
} from '../../../shared/geo/service-area';
import {
  filterByExactRadius,
  SCAN_MAX_ROUNDS,
  scanBatchSize,
  serviceAreaWhere,
} from '../../../shared/geo/service-area.sql';

import { PrismaService } from '../../prisma/prisma.service';
import { requestCountry } from '../../../shared/geo/market-pricing';
import {
  publicMapArea,
  visibleFrom,
  type MarketplaceWindow,
} from '../../../shared/geo/marketplace-window';
import { marketplaceWindowWhere } from './marketplace-window.query';
import { enforceSyrianMarket, SYRIAN_SERVICE_MARKET } from '../../../config/commercial-market';

// Scope live work before pagination, including the delayed visibility hint
// and both stages of notification delivery. Owner history is never filtered.
function availableMarketScope() {
  return enforceSyrianMarket() ? SYRIAN_SERVICE_MARKET : {};
}

// Sprint 7.4 — privacy-safe seeker projection eager-loaded for the
// provider available-requests feed. ONLY first + last name are
// selected so the mapper can build the public label ("Layla M.")
// without ever touching email / phone / status / MFA fields. Even a
// careless future mapper change cannot leak PII because those fields
// never reach the application layer.
export type ServiceRequestSeekerPreview = Pick<User, 'id' | 'firstName' | 'lastName'>;

export interface CreateServiceRequestInput {
  targetProviderId?: string;
  seekerUserId: string;
  categoryId: string | null;
  customServiceText: string | null;
  description: string | null;
  idempotencyKey?: string | null;
  /** R06 — public URLs of the assets being claimed, derived by the server
   *  from MediaAsset rows. Never client input. Empty when the seeker
   *  attached no media. */
  mediaUrls?: string[];
  scheduleType: ScheduleType;
  scheduledAt: Date | null;
  addressId: string | null;
  addressSnapshot: Prisma.InputJsonValue;
  currency?: string;
  countryCode?: string;
}

export interface UpdateServiceRequestInput {
  categoryId?: string | null;
  customServiceText?: string | null;
  description?: string | null;
  scheduleType?: ScheduleType;
  scheduledAt?: Date | null;
  addressId?: string | null;
  addressSnapshot?: Prisma.InputJsonValue;
}

// Row shape returned by the listing/detail finders. Includes the
// related ServiceCategory because the response DTO needs the category
// labels and we'd rather pay one join than N+1 lookups in the service.
//
// Sprint 7.x — seeker-side reads also eager-load the LATEST live
// booking row (one row max; ordered by updatedAt desc) so the wire
// DTO can surface activeBookingStatus + activeBookingUpdatedAt.
// Without this, Active Leads cards stay visually stuck at
// "Pro Assigned" (BID_ACCEPTED) after the provider transitions the
// booking to IN_PROGRESS / COMPLETED / CANCELLED, because the
// parent ServiceRequest.status intentionally never changes across
// booking lifecycle.
export type ServiceRequestWithCategory = ServiceRequest & {
  category: ServiceCategory | null;
  // OPTIONAL — only populated by the seeker finders (listForSeeker /
  // findOwned). Provider-side finders don't include it.
  bookings?: { id: string; status: BookingStatus; updatedAt: Date }[];
  // Sprint 7.12 — Prisma `_count` projection. The seeker finders
  // request `_count.bids` with a relational `where` so the wire DTO
  // can expose `bidsCount` (drives the Active Leads "X bids" label)
  // without N+1. Provider-side finders skip this projection — the
  // provider feed has its own bid filter.
  _count?: { bids: number };
};

// Provider-feed row shape — adds the privacy-safe seeker preview on
// top of the seeker-side projection. Used ONLY by
// listAvailableForProvider / findAvailableForProvider; the seeker-
// side surfaces do NOT need the seeker join because the row belongs
// to them.
export type ServiceRequestForProvider = ServiceRequestWithCategory & {
  seeker: ServiceRequestSeekerPreview;
};

/** One page of the provider feed.
 *
 *  `nextCursor` is owned here, not by the services, because only the
 *  repository knows how far it scanned. Null means the feed truly ended. A
 *  non-null cursor with a short (even empty) page means the scan budget was
 *  spent: more matching rows may exist. Pass the cursor back to resume. */
export interface AvailableRequestsPage {
  nextVisibleAt?: Date | null;
  rows: ServiceRequestForProvider[];
  nextCursor: string | null;
}

function pageOf(rows: ServiceRequestForProvider[], take: number): AvailableRequestsPage {
  return {
    rows: rows.slice(0, take),
    nextCursor: rows.length > take ? rows[take - 1].id : null,
  };
}

type SeekerPageDetails = { requestId: string; bidsCount: bigint } & (
  | ServiceCategory
  | { [Key in keyof ServiceCategory]: null }
);

function pageCategory(row: SeekerPageDetails): ServiceCategory | null {
  if (row.id === null) return null;
  return {
    id: row.id,
    slug: row.slug,
    labelEn: row.labelEn,
    labelAr: row.labelAr,
    icon: row.icon,
    sortOrder: row.sortOrder,
    isActive: row.isActive,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    deletedAt: row.deletedAt,
    parentId: row.parentId,
    isLeaf: row.isLeaf,
  };
}

// Service-request persistence. Every read site filters `deletedAt: null`
// so soft-deleted rows never escape the repository. Mutating call sites
// match on { id, seekerUserId, deletedAt: null } so a foreign id from
// one user can never touch another user's row.
@Injectable()
export class ServiceRequestRepository {
  constructor(private readonly prisma: PrismaService) {}

  private db(tx?: PrismaTx) {
    return tx ?? this.prisma.client;
  }

  /** Shared locks allow independent submissions while serializing publication
   * with the account lock held by an admin changing this user's roles. */
  async lockPublicationAccess(userId: string, tx: PrismaTx): Promise<boolean> {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "User"
      WHERE "id" = ${userId} AND "deletedAt" IS NULL AND "customerRoleRevokedAt" IS NULL
      FOR SHARE`;
    return rows.length === 1;
  }

  async listForSeeker(
    args: { seekerUserId: string; status?: ServiceRequestStatus; take: number; cursor?: string },
    tx?: PrismaTx,
  ): Promise<ServiceRequestWithCategory[]> {
    const where: Prisma.ServiceRequestWhereInput = {
      seekerUserId: args.seekerUserId,
      deletedAt: null,
      ...(args.status ? { status: args.status } : {}),
    };
    const db = this.db(tx);
    const rows = await db.serviceRequest.findMany({
      where,
      take: args.take,
      ...(args.cursor ? { cursor: { id: args.cursor }, skip: 1 } : {}),
      // Compound order: createdAt DESC plus id DESC tie-breaker so
      // cursor-by-id is deterministic even when two rows share a
      // createdAt — without the secondary key, cursor pagination can
      // skip or duplicate rows.
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: {
        // Sprint 7.x — latest non-deleted booking, projected narrowly
        // (id / status / updatedAt only). The service maps this onto
        // ServiceRequestSummary.activeBooking* so the seeker's Active
        // Leads carousel renders the booking lifecycle status (e.g.
        // "In Progress") even though the parent ServiceRequest stays
        // at BID_ACCEPTED across the booking transitions.
        bookings: {
          where: { deletedAt: null },
          orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
          take: 1,
          select: { id: true, status: true, updatedAt: true },
        },
      },
    });
    if (rows.length === 0) return [];
    // G2/R27: hydrate the category and count bids in ONE page-bounded read.
    // The authorized page supplies both IDs: do not re-read a request's
    // category after it may have changed, or restore Prisma's whole-Bid
    // aggregate (CR-R27-05). Each correlated count uses the requestId index.
    // All values, including nullable category IDs, remain bound parameters.
    // The fixed status literal takes its enum type from the bid column, even
    // when a schema-local table reuses an enum defined in another schema.
    const details = await db.$queryRaw<SeekerPageDetails[]>(Prisma.sql`
      SELECT page."requestId", category.*,
        (SELECT COUNT(*) FROM "Bid" bid
         WHERE bid."requestId" = page."requestId"
           AND bid."deletedAt" IS NULL
           AND bid.status <> 'WITHDRAWN') AS "bidsCount"
      FROM (VALUES ${Prisma.join(
        rows.map((row) => Prisma.sql`(${row.id}::text, ${row.categoryId}::text)`),
      )}) AS page("requestId", "categoryId")
      LEFT JOIN "ServiceCategory" category ON category.id = page."categoryId"
    `);
    const byRequest = new Map(details.map((row) => [row.requestId, row]));
    return rows.map((row) => {
      const detail = byRequest.get(row.id);
      return {
        ...row,
        category: detail ? pageCategory(detail) : null,
        _count: { bids: Number(detail?.bidsCount ?? 0) },
      };
    });
  }

  // Provider-side feed. Returns only OPEN_FOR_BIDS rows, scoped away
  // from the calling provider's own seeker user (a provider who is
  // also a seeker should not see their own request in the feed) and
  // away from soft-deleted rows.
  //
  // `categoryIds` is the caller's already-authorised category scope
  // (feedCategoryScope). It is REQUIRED and an empty set returns nothing:
  // R17-E found that "empty means no filter" handed a zero-category
  // provider every open request through the legacy feed.
  //
  // `city`, when set, filters by the request's snapshotted city. The
  // snapshot is JSON, so we use Prisma's `path` filter on the
  // `addressSnapshot` column, equality + case-insensitive.
  async listAvailableForProvider(
    args: {
      excludeSeekerUserId: string | null;
      categoryIds: string[];
      // Sprint 6 — the provider's service area replaces the bare `city`
      // string. The predicate lives in shared/geo so list, detail, and
      // fan-out cannot drift; see docs/adr/0003-service-area-geo-strategy.md.
      serviceArea: ServiceArea;
      access?: MarketplaceWindow;
      take: number;
      cursor?: string;
      ids?: string[];
      // Sprint 5.2 (canonical): when set, hide every request the
      // calling provider has already submitted a non-WITHDRAWN bid
      // on. Implemented via the relational `bids: { none: ... }`
      // filter so the SQL stays one round-trip — a single LEFT JOIN
      // + correlated NOT EXISTS plan from Postgres.
      excludeBidsByProviderId?: string;
      // K05 — scan budget override for tests that must exhaust it with a
      // small fixture. Not reachable from any request: the services never
      // pass it, and the HTTP layer has no field that maps onto it.
      scan?: { batchSize: number; maxRounds: number };
    },
    tx?: PrismaTx,
  ): Promise<AvailableRequestsPage> {
    // A null fragment means the area constrains NOTHING — an unonboarded
    // provider with neither a city nor a service-area centre. That must be an
    // empty feed, never an unfiltered one: omitting the clause would hand
    // them the global request list.
    const geoWhere = serviceAreaWhere(args.serviceArea);
    if (!geoWhere || args.categoryIds.length === 0) return { rows: [], nextCursor: null };

    const where: Prisma.ServiceRequestWhereInput = {
      status: 'OPEN_FOR_BIDS' as ServiceRequestStatus,
      ...availableMarketScope(),
      deletedAt: null,
      ...(args.excludeSeekerUserId ? { seekerUserId: { not: args.excludeSeekerUserId } } : {}),
      categoryId: { in: args.categoryIds },
      // Sprint 6 — service-area predicate over the PROMOTED columns.
      //
      // This replaced `addressSnapshot: { path: ['cityKey'], equals }`, a
      // JSON-path equality that no index can serve: every feed page was a
      // sequential scan of ServiceRequest. `locationCityKey` /
      // `locationLat` / `locationLng` are real columns with composite
      // indexes behind them, and the same fragment expresses both the
      // city-equality fallback and the bounding-box radius filter.
      AND: [geoWhere, marketplaceWindowWhere(args.serviceArea, args.access)],
      ...(args.excludeBidsByProviderId
        ? {
            bids: {
              none: {
                providerId: args.excludeBidsByProviderId,
                deletedAt: null,
                status: { not: 'WITHDRAWN' },
              },
            },
          }
        : {}),
    };
    const publicArea = publicMapArea(args.serviceArea, args.access);
    const exactMatch = (row: ServiceRequestForProvider) =>
      filterByExactRadius(args.serviceArea, [row], toRequestPoint).length === 1 &&
      (row.targetProviderId !== null ||
        publicArea === args.serviceArea ||
        filterByExactRadius(publicArea, [row], toRequestPoint).length === 1);

    // Countdown is a hint only. Check an ordered, bounded projection on
    // the first page. A bounding-box false positive must not even reveal
    // the date of an out-of-range request.
    let nextVisibleAt: Date | null = null;
    if (args.access && !args.cursor && args.access.mapDelayMinutes > 0) {
      const waiting = await this.db(tx).serviceRequest.findMany({
        where: {
          ...where,
          AND: [geoWhere, marketplaceWindowWhere(args.serviceArea, args.access, true)],
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: scanBatchSize(args.take),
        select: {
          createdAt: true,
          locationLat: true,
          locationLng: true,
          countryCode: true,
          addressSnapshot: true,
        },
      });
      const first = filterByExactRadius(publicArea, waiting, toRequestPoint)[0];
      if (first) nextVisibleAt = visibleFrom(first.createdAt, args.access.mapDelayMinutes);
    }
    const page = (rows: ServiceRequestForProvider[]): AvailableRequestsPage => ({
      ...pageOf(rows, args.take),
      ...(nextVisibleAt ? { nextVisibleAt } : {}),
    });
    // A changed-ID scan narrows the regular eligible feed. Leave the global
    // countdown above unfiltered so an ID probe cannot reveal a waiting job.
    const fetchBatch = (take: number, cursor: string | undefined) =>
      this.db(tx).serviceRequest.findMany({
        where: args.ids ? { ...where, id: { in: args.ids } } : where,
        take,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        // createdAt alone is not a total order; id makes the keyset stable
        // across equal timestamps, so a page boundary can never duplicate or
        // skip a row.
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        include: {
          category: true,
          // Sprint 7.4 — narrow projection: id + first + last only. Email /
          // phone / status / MFA cannot reach the mapper.
          seeker: { select: { id: true, firstName: true, lastName: true } },
        },
      }) as Promise<ServiceRequestForProvider[]>;

    // Modern city rows are exact in SQL: retain one query and one look-ahead
    // row. Legacy country labels still need the same normalized country check
    // as detail and bids. If any candidate is refused, continue the bounded
    // scan below rather than returning an incorrectly short terminal page.
    let firstBatch: ServiceRequestForProvider[] | undefined;
    if (!usesRadiusMatching(args.serviceArea)) {
      firstBatch = await fetchBatch(args.take + 1, args.cursor);
      const rows = firstBatch.filter(exactMatch);
      if (rows.length === firstBatch.length) return page(rows);
    }

    // K05 — radius matching. The SQL selects the bounding box, a superset of
    // the circle; the exact Haversine runs here. A fixed over-fetch (the old
    // ceil(take * 4/π) + 1) is NOT a pagination guarantee: the 4/π figure is
    // an average over uniformly spread rows, and when the newest box rows sit
    // in the corners the page came back short — or empty — and the caller
    // read that as the end of the feed.
    //
    // Instead, scan forward in keyset batches until the page and its
    // look-ahead row are filled, the candidates run out, or the query budget
    // is spent. In the last case the continuation is the last row SCANNED, so
    // a short page still says, truthfully, "there may be more" — the next
    // call resumes exactly where this one stopped, never re-reading or
    // skipping a candidate.
    const batchSize = args.scan?.batchSize ?? scanBatchSize(args.take);
    const maxRounds = args.scan?.maxRounds ?? SCAN_MAX_ROUNDS;
    const matched: ServiceRequestForProvider[] = [];
    let scanCursor = args.cursor;
    for (let round = 0; round < maxRounds; round += 1) {
      const reusedFirstBatch = round === 0 && firstBatch !== undefined;
      const batch = reusedFirstBatch ? firstBatch! : await fetchBatch(batchSize, scanCursor);
      for (const row of batch) {
        scanCursor = row.id;
        if (exactMatch(row)) {
          matched.push(row);
          if (matched.length > args.take) return page(matched);
        }
      }
      // A short batch means the candidates are exhausted: the end is real.
      const queriedTake = reusedFirstBatch ? args.take + 1 : batchSize;
      if (batch.length < queriedTake) return page(matched);
    }
    // Budget spent with the page not full. More candidates may exist.
    return { ...page(matched), nextCursor: scanCursor ?? null };
  }

  // Sprint 5.2 (canonical): single-row variant of the above. Returns
  // a non-deleted, OPEN_FOR_BIDS request only when it passes the
  // same per-provider visibility rules. Used by the detail endpoint
  // — invisible rows surface as null and the service maps that to
  // 404, identical to "doesn't exist".
  async findAvailableForProvider(
    requestId: string,
    args: {
      excludeSeekerUserId: string | null;
      categoryIds: string[];
      // Sprint 6 — the SAME service-area predicate the list uses. Detail
      // visibility and list visibility must be one rule: a request the feed
      // hides but the detail endpoint serves is an access-control hole that
      // an id guess walks straight through.
      serviceArea: ServiceArea;
      access?: MarketplaceWindow;
      excludeBidsByProviderId?: string;
    },
    tx?: PrismaTx,
  ): Promise<ServiceRequestForProvider | null> {
    const geoWhere = serviceAreaWhere(args.serviceArea);
    // Constrains nothing → sees nothing. Same rule as the list, for both the
    // area and the category scope.
    if (!geoWhere || args.categoryIds.length === 0) return null;

    const row = (await this.db(tx).serviceRequest.findFirst({
      where: {
        id: requestId,
        status: 'OPEN_FOR_BIDS' as ServiceRequestStatus,
        ...availableMarketScope(),
        deletedAt: null,
        ...(args.excludeSeekerUserId ? { seekerUserId: { not: args.excludeSeekerUserId } } : {}),
        categoryId: { in: args.categoryIds },
        AND: [geoWhere, marketplaceWindowWhere(args.serviceArea, args.access)],
        ...(args.excludeBidsByProviderId
          ? {
              bids: {
                none: {
                  providerId: args.excludeBidsByProviderId,
                  deletedAt: null,
                  status: { not: 'WITHDRAWN' },
                },
              },
            }
          : {}),
      },
      include: {
        category: true,
        // Same narrow projection as the list variant.
        seeker: { select: { id: true, firstName: true, lastName: true } },
      },
    })) as ServiceRequestForProvider | null;

    if (!row) return null;
    // The bounding box admits the square's corners; the list trims them and so
    // must this. Without it a provider could open a request that their own
    // feed correctly refuses to show.
    if (!filterByExactRadius(args.serviceArea, [row], toRequestPoint).length) return null;
    if (row.targetProviderId !== null) return row;
    return (
      filterByExactRadius(publicMapArea(args.serviceArea, args.access), [row], toRequestPoint)[0] ??
      null
    );
  }

  // Returns the row only when it belongs to the given seeker AND is not
  // soft-deleted. Used at every ownership-checked call site.
  //
  // Sprint 7.x — also includes the latest live booking for the
  // ServiceRequestSummary.activeBooking* mapping. Identical to the
  // listForSeeker include block so the wire DTO is uniform across
  // list + detail (Active Leads card → detail overlay both see the
  // same status without the second fetch returning stale data).
  findOwned(
    requestId: string,
    seekerUserId: string,
    tx?: PrismaTx,
  ): Promise<ServiceRequestWithCategory | null> {
    return this.db(tx).serviceRequest.findFirst({
      where: { id: requestId, seekerUserId, deletedAt: null },
      include: {
        category: true,
        bookings: {
          where: { deletedAt: null },
          orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
          take: 1,
          select: { id: true, status: true, updatedAt: true },
        },
        // Sprint 7.12 — same bidsCount projection as the list path so
        // detail + summary stay in lockstep on a hard refresh.
        _count: {
          select: {
            bids: {
              where: { deletedAt: null, status: { not: 'WITHDRAWN' } },
            },
          },
        },
      },
    }) as Promise<ServiceRequestWithCategory | null>;
  }

  // R07 — replay lookup. Route a hit through findOwned so a late retry
  // returns the same seeker projection as a normal read.
  async findByIdempotencyKey(
    seekerUserId: string,
    idempotencyKey: string,
    tx?: PrismaTx,
  ): Promise<ServiceRequestWithCategory | null> {
    const hit = await this.db(tx).serviceRequest.findFirst({
      where: { seekerUserId, idempotencyKey, deletedAt: null },
      select: { id: true },
    });
    return hit ? this.findOwned(hit.id, seekerUserId, tx) : null;
  }

  // R07 — serialize bid submission against request lifecycle transitions.
  // PostgreSQL holds this row lock until the surrounding transaction commits.
  async lockForLifecycle(requestId: string, tx: PrismaTx): Promise<boolean> {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id"
      FROM "ServiceRequest"
      WHERE "id" = ${requestId}
        AND "deletedAt" IS NULL
      FOR UPDATE
    `;
    return rows.length === 1;
  }

  // K04 — the seeker-side twin of lockForLifecycle, for the seeker's own
  // edit / cancel / reopen commands. Same row, same lock, so a seeker command
  // and an acceptance or bid on the request serialize in one order (request
  // row first, everything else after).
  //
  // Scoped to the owner: a foreign or unknown id locks nothing and returns
  // false, so one seeker can neither stall another seeker's transactions nor
  // tell a foreign request from a missing one by how long the refusal took.
  async lockOwnedForLifecycle(
    requestId: string,
    seekerUserId: string,
    tx: PrismaTx,
  ): Promise<boolean> {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id"
      FROM "ServiceRequest"
      WHERE "id" = ${requestId}
        AND "seekerUserId" = ${seekerUserId}
        AND "deletedAt" IS NULL
      FOR UPDATE
    `;
    return rows.length === 1;
  }

  /** Notification dispatch and delivery both re-read the live request.
   * Neither needs media, the description or another category lookup. */
  findForFanout(requestId: string, tx: PrismaTx) {
    return tx.serviceRequest.findFirst({
      where: { id: requestId, deletedAt: null, ...availableMarketScope() },
      select: {
        status: true,
        categoryId: true,
        createdAt: true,
        scheduledAt: true,
        targetProviderId: true,
        locationLat: true,
        locationLng: true,
        locationCityKey: true,
        countryCode: true,
        addressSnapshot: true,
      },
    });
  }

  // Plain non-ownership-scoped finder. Used on the provider side
  // where the caller is NOT the seeker (submit-bid). Soft-deleted
  // rows are still filtered out. Callers must enforce their own
  // authorisation rule on the returned row.
  findById(requestId: string, tx?: PrismaTx): Promise<ServiceRequestWithCategory | null> {
    return this.db(tx).serviceRequest.findFirst({
      where: { id: requestId, deletedAt: null },
      include: { category: true },
    });
  }

  create(input: CreateServiceRequestInput, tx?: PrismaTx): Promise<ServiceRequestWithCategory> {
    return this.db(tx).serviceRequest.create({
      data: {
        seekerUserId: input.seekerUserId,
        targetProviderId: input.targetProviderId,
        categoryId: input.categoryId,
        customServiceText: input.customServiceText,
        description: input.description,
        currency: input.currency,
        countryCode: input.countryCode,
        idempotencyKey: input.idempotencyKey ?? null,
        // Empty array when the seeker attached nothing — same shape
        // the column's default produces, but explicit so a future
        // schema change doesn't silently flip the wire behaviour.
        mediaUrls: input.mediaUrls ?? [],
        scheduleType: input.scheduleType,
        scheduledAt: input.scheduledAt,
        addressId: input.addressId,
        addressSnapshot: input.addressSnapshot,
        // Sprint 6 — the queryable mirror, derived HERE rather than by the
        // caller. One writer means the columns cannot drift from the snapshot
        // because some future call site forgot to set them.
        ...deriveLocationColumns(input.addressSnapshot),
      },
      include: { category: true },
    });
  }

  // Updates only when the row is owned, not soft-deleted AND still in
  // `expectedStatus`; the composite where prevents cross-user mutation even
  // if the caller passes a foreign id.
  //
  // K04 — the status predicate is the conditional write. Without it an edit
  // that read OPEN_FOR_BIDS could land after an acceptance or cancellation
  // committed and rewrite a request whose booking was made from the old
  // values. Callers hold lockOwnedForLifecycle, so count 0 here means the
  // state moved; it is reported as a conflict, never as success.
  updateOwned(
    requestId: string,
    seekerUserId: string,
    input: UpdateServiceRequestInput,
    expectedStatus: ServiceRequestStatus,
    tx?: PrismaTx,
  ): Promise<Prisma.BatchPayload> {
    return this.db(tx).serviceRequest.updateMany({
      where: { id: requestId, seekerUserId, deletedAt: null, status: expectedStatus },
      data: {
        ...input,
        // Re-derive whenever the address changes. Editing a request's address
        // without updating the promoted columns would leave it matching its
        // OLD location — the failure would look like a geo bug rather than a
        // missing write.
        ...(input.addressSnapshot !== undefined
          ? deriveLocationColumns(input.addressSnapshot)
          : {}),
      },
    });
  }

  // Status transition helper used by cancel/reopen. Only applies the
  // transition when the row is in one of the expected `from` states —
  // an unexpected status returns count: 0, which the service maps to
  // a CONFLICT response.
  setStatusOwned(
    requestId: string,
    seekerUserId: string,
    from: ServiceRequestStatus[],
    to: ServiceRequestStatus,
    tx?: PrismaTx,
  ): Promise<Prisma.BatchPayload> {
    return this.db(tx).serviceRequest.updateMany({
      where: {
        id: requestId,
        seekerUserId,
        deletedAt: null,
        status: { in: from },
      },
      data: { status: to },
    });
  }
}

// Sprint 6 — persistence row → the shape the geo predicate speaks.
//
// One place that knows the promoted columns are called locationLat/locationLng,
// so shared/geo stays free of persistence naming and the two exact-radius call
// sites (list and detail) cannot project differently.
function toRequestPoint(row: {
  locationLat: number | null;
  locationLng: number | null;
  countryCode: string | null;
  addressSnapshot: Prisma.JsonValue;
}): {
  lat: number | null;
  lng: number | null;
  countryCode: string | null;
} {
  return { lat: row.locationLat, lng: row.locationLng, countryCode: requestCountry(row) };
}

/** Snapshot JSON → the three promoted, indexable columns.
 *
 *  Mirrors the SQL backfill in the Sprint 6 migration exactly: same
 *  normalisation (btrim + lower), same cityKey-then-city preference, same
 *  range validation. If these two ever disagree, rows written before and
 *  after the migration match differently — a bug with no visible symptom
 *  except a feed that is subtly wrong for old data.
 *
 *  Invalid coordinates land as NULL rather than as a stored bad value: the
 *  predicate reads NULL as "unknown location" and falls back to city, which
 *  is the safe direction. */
function deriveLocationColumns(snapshot: Prisma.InputJsonValue): {
  locationCityKey: string | null;
  locationLat: number | null;
  locationLng: number | null;
} {
  const snap = (snapshot ?? {}) as {
    city?: unknown;
    cityKey?: unknown;
    lat?: unknown;
    lng?: unknown;
  };

  const rawCity =
    typeof snap.cityKey === 'string' && snap.cityKey.trim() !== ''
      ? snap.cityKey
      : typeof snap.city === 'string'
        ? snap.city
        : null;

  const lat = typeof snap.lat === 'number' && Number.isFinite(snap.lat) ? snap.lat : null;
  const lng = typeof snap.lng === 'number' && Number.isFinite(snap.lng) ? snap.lng : null;
  const coordsUsable = lat != null && lng != null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;

  return {
    locationCityKey: normaliseCityKey(rawCity),
    // Both or neither: a half-known coordinate is not a location, and storing
    // one of the pair would make `locationLat IS NOT NULL` lie.
    locationLat: coordsUsable ? lat : null,
    locationLng: coordsUsable ? lng : null,
  };
}
