import { Injectable } from '@nestjs/common';
import type {
  Bid,
  BidStatus,
  Prisma,
  PrismaTx,
  ProviderProfile,
} from '@homeservicemarketplace/database';

import { customerContactQuery } from '../conversations/customer-contact';
import { capabilityInclude } from '../provider/provider-capability.query';
import { PrismaService } from '../../prisma/prisma.service';

// Row shape returned by the listing/detail finders. The provider
// summary is eager-loaded because every BidsScreen render needs it
// and a separate query per bid would be N+1.
export type BidWithProvider = Bid & { provider: ProviderProfile };

function seekerBidInclude() {
  return {
    provider: { include: capabilityInclude(new Date()) },
    booking: { select: { status: true, deletedAt: true } },
  } satisfies Prisma.BidInclude;
}

export type SeekerBid = Prisma.BidGetPayload<{ include: ReturnType<typeof seekerBidInclude> }>;

export type BidSortKey = 'recommended' | 'price' | 'rating' | 'submittedAt';

export interface AvailableRequestBidStats {
  bidsCount: number;
  hasPriorBid: boolean;
}

export interface ListBidsArgs {
  requestId: string;
  status?: BidStatus;
  sort?: BidSortKey;
}

export interface CreateBidInput {
  // Slice 2.1 doesn't expose this through any HTTP surface — the seed
  // script is the only call site. Keeping the shape aligned with the
  // future Provider write surface so slice 2.2 can reuse it.
  requestId: string;
  providerId: string;
  amount: number;
  /** K02 — required; no currency is ever defaulted. */
  currency: string;
  /** K02 — minor-unit scale, or null for an explicitly legacy fixture. */
  amountScale: number | null;
  pricingType: 'HOURLY' | 'FIXED';
  note?: string | null;
  responseTimeMinutes?: number | null;
  badge?: 'BEST_MATCH' | 'BEST_VALUE' | 'FASTEST' | null;
  // Override `submittedAt` so the seed script can produce a stable
  // sort across re-runs. Defaults to now() when omitted.
  submittedAt?: Date;
}

@Injectable()
export class BidRepository {
  constructor(private readonly prisma: PrismaService) {}

  private db(tx?: PrismaTx) {
    return tx ?? this.prisma.client;
  }

  // Only ownership, market and lifecycle are needed here. Avoid fetching
  // request media, category, bid counts and booking history on this path.
  findOwnedRequestStatus(requestId: string, seekerUserId: string) {
    return this.db().serviceRequest.findFirst({
      where: { id: requestId, seekerUserId, deletedAt: null },
      select: { status: true, countryCode: true, currency: true },
    });
  }

  // List seeker-visible bids for a request. Soft-deleted, rejected and
  // withdrawn rows are not active offers and must never render a Book Now
  // action. A caller may still narrow the active set to one explicit status.
  // Sort orderings are pinned here so the BidsScreen sort tabs and any backend
  // caller see identical ordering.
  async listForRequest(args: ListBidsArgs, tx?: PrismaTx): Promise<SeekerBid[]> {
    const where: Prisma.BidWhereInput = {
      requestId: args.requestId,
      deletedAt: null,
      status: args.status ?? { in: ['PENDING', 'ACCEPTED'] },
    };
    const orderBy = orderByForSort(args.sort);
    const rows = await this.db(tx).bid.findMany({
      where,
      orderBy,
      include: seekerBidInclude(),
    });
    // Unknown units are never comparable, even to another legacy quote.
    // Price order places this legacy suffix last. Keep it in stable ID order.
    if (args.sort === 'price' && rows.at(-1)?.amountScale === null) {
      const start = rows.findIndex((bid) => bid.amountScale === null);
      const legacy = rows.splice(start);
      legacy.sort((a, b) => a.id.localeCompare(b.id));
      return rows.concat(legacy);
    }
    return rows;
  }

  findSeekerBid(requestId: string, bidId: string): Promise<SeekerBid | null> {
    return this.db().bid.findFirst({
      where: { id: bidId, requestId, deletedAt: null },
      include: seekerBidInclude(),
    });
  }

  findOwned(requestId: string, bidId: string, tx?: PrismaTx): Promise<BidWithProvider | null> {
    return this.db(tx).bid.findFirst({
      where: { id: bidId, requestId, deletedAt: null },
      include: { provider: true },
    });
  }

  // Active-bid count per request. Returns a Map keyed by requestId.
  // PENDING + ACCEPTED only (rejected / withdrawn don't contribute to
  // a feed's competition signal). Used by the available-jobs feed.
  async countActiveByRequestIds(requestIds: string[], tx?: PrismaTx): Promise<Map<string, number>> {
    if (requestIds.length === 0) return new Map();
    const rows = await this.db(tx).bid.groupBy({
      by: ['requestId'],
      where: {
        requestId: { in: requestIds },
        deletedAt: null,
        status: { in: ['PENDING', 'ACCEPTED'] },
      },
      _count: { _all: true },
    });
    const map = new Map<string, number>();
    for (const r of rows) map.set(r.requestId, r._count._all);
    return map;
  }

  // Count live bids and detect this provider's prior offers in one read
  // bounded to the authorized page. Withdrawn and removed offers close the
  // paid inquiry without increasing the public bid count.
  async availableRequestBidStats(providerId: string, requestIds: string[], tx?: PrismaTx) {
    if (!requestIds.length) return new Map<string, AvailableRequestBidStats>();
    const rows = await this.db(tx).$queryRaw<(AvailableRequestBidStats & { requestId: string })[]>`
      SELECT "requestId",
        COUNT(*) FILTER (WHERE "deletedAt" IS NULL AND status IN ('PENDING','ACCEPTED'))::int AS "bidsCount",
        BOOL_OR("providerId" = ${providerId}) AS "hasPriorBid"
      FROM "Bid"
      WHERE "requestId" = ANY(${requestIds}::text[])
      GROUP BY "requestId"
    `;
    return new Map(rows.map(({ requestId, ...stats }) => [requestId, stats]));
  }

  // Returns the set of requestIds in `requestIds` for which the given
  // provider already has a non-WITHDRAWN, non-deleted bid. Used by the
  // available-jobs feed to compute the `hasOwnBid` flag in a single
  // query rather than N+1.
  async findRequestIdsBidByProvider(
    providerId: string,
    requestIds: string[],
    tx?: PrismaTx,
  ): Promise<Set<string>> {
    if (requestIds.length === 0) return new Set();
    const rows = await this.db(tx).bid.findMany({
      where: {
        providerId,
        requestId: { in: requestIds },
        deletedAt: null,
        status: { not: 'WITHDRAWN' },
      },
      select: { requestId: true },
    });
    return new Set(rows.map((r) => r.requestId));
  }

  // R17-E closure — of these providers, which already hold a non-WITHDRAWN,
  // non-deleted bid on this request? The provider detail route answers 404
  // for exactly those (findAvailableForProvider's excludeBidsByProviderId),
  // so the fan-out must not point them at it. One query per slice.
  async findProviderIdsWithActiveBid(
    requestId: string,
    providerIds: readonly string[],
    tx?: PrismaTx,
  ): Promise<Set<string>> {
    if (providerIds.length === 0) return new Set();
    const rows = await this.db(tx).bid.findMany({
      where: {
        requestId,
        providerId: { in: [...providerIds] },
        deletedAt: null,
        status: { not: 'WITHDRAWN' },
      },
      select: { providerId: true },
    });
    return new Set(rows.map((r) => r.providerId));
  }

  // The provider's existing non-WITHDRAWN bid on a specific request,
  // if any. Used by the submit-bid path to enforce the
  // one-active-bid-per-(provider, request) invariant before insert —
  // the database has no partial-unique index on this and Prisma can't
  // express it, so the application layer is the gate.
  findActiveBidForRequest(
    providerId: string,
    requestId: string,
    tx?: PrismaTx,
  ): Promise<Bid | null> {
    return this.db(tx).bid.findFirst({
      where: {
        providerId,
        requestId,
        deletedAt: null,
        status: { not: 'WITHDRAWN' },
      },
    });
  }

  // The provider's bid by id, scoped to provider. Returns null when
  // the bid doesn't exist OR doesn't belong to the calling provider —
  // ownership-vs-existence is intentionally not distinguishable on the
  // wire (both surface as 404).
  findOwnedByProvider(
    providerId: string,
    bidId: string,
    tx?: PrismaTx,
  ): Promise<BidWithProvider | null> {
    return this.db(tx).bid.findFirst({
      where: { id: bidId, providerId, deletedAt: null },
      include: { provider: true },
    });
  }

  // The totals cover every live bid by this provider, regardless of filter.
  // The independent subquery reads contact evidence for this page only.
  async providerPageSummary(
    provider: Pick<ProviderProfile, 'id' | 'userId'>,
    requestIds: readonly string[],
    tx: PrismaTx,
  ) {
    type Summary = Record<BidStatus, number> & { contacted: string[] };
    const [row] = await tx.$queryRaw<Summary[]>`
      SELECT count(*) FILTER (WHERE status = 'PENDING')::int AS "PENDING",
             count(*) FILTER (WHERE status = 'ACCEPTED')::int AS "ACCEPTED",
             count(*) FILTER (WHERE status = 'REJECTED')::int AS "REJECTED",
             count(*) FILTER (WHERE status = 'WITHDRAWN')::int AS "WITHDRAWN",
             ARRAY(${customerContactQuery(provider, requestIds)}) AS contacted
        FROM "Bid"
       WHERE "providerId" = ${provider.id} AND "deletedAt" IS NULL
    `;
    const { contacted, ...statusCounts } = row;
    return { statusCounts, contacted: new Set(contacted) };
  }

  // Provider-side cursor-paginated listing. Includes the linked
  // ServiceRequest (with category) so the my-bids screen renders
  // without an extra round-trip per row.
  listForProvider(
    args: {
      providerId: string;
      status?: BidStatus;
      take: number;
      cursor?: string;
    },
    tx?: PrismaTx,
  ) {
    const where: Prisma.BidWhereInput = {
      providerId: args.providerId,
      deletedAt: null,
      ...(args.status ? { status: args.status } : {}),
    };
    return this.db(tx).bid.findMany({
      where,
      take: args.take,
      ...(args.cursor ? { cursor: { id: args.cursor }, skip: 1 } : {}),
      orderBy: [{ submittedAt: 'desc' }, { id: 'desc' }],
      include: {
        request: {
          select: {
            id: true,
            publicCode: true,
            status: true,
            deletedAt: true,
            customServiceText: true,
            description: true,
            addressSnapshot: true,
            locationLat: true,
            locationLng: true,
            category: {
              select: { id: true, slug: true, labelEn: true, labelAr: true },
            },
          },
        },
        // Booking.bidId is unique: one indexed lookup per row, in this query.
        booking: {
          select: { id: true, publicCode: true, status: true, deletedAt: true, execution: true },
        },
      },
    });
  }

  /** True when `bidId` is one of the provider's own bids (deleted or not).
   *  A list cursor is a position in the caller's own list; one naming any
   *  other row is refused rather than used to position the page. */
  async isCursorOwnedByProvider(
    bidId: string,
    providerId: string,
    tx?: PrismaTx,
  ): Promise<boolean> {
    const row = await this.db(tx).bid.findFirst({
      where: { id: bidId, providerId },
      select: { id: true },
    });
    return row !== null;
  }

  // Insert a new PENDING bid. Caller is responsible for validating
  // request ownership / state and the one-active-bid invariant; the
  // repository is a thin write helper.
  createForProvider(
    input: {
      requestId: string;
      providerId: string;
      amount: number;
      isPriorityRanked?: boolean;
      /** K02 — required; there is no USD (or any) fallback. */
      currency: string;
      /** K02 — the approved minor-unit scale of `currency`. */
      amountScale: number;
      pricingType: 'HOURLY' | 'FIXED';
      note?: string | null;
      responseTimeMinutes?: number | null;
    },
    tx?: PrismaTx,
  ): Promise<Bid> {
    return this.db(tx).bid.create({
      data: {
        requestId: input.requestId,
        providerId: input.providerId,
        isPriorityRanked: input.isPriorityRanked ?? false,
        amount: input.amount,
        currency: input.currency,
        amountScale: input.amountScale,
        pricingType: input.pricingType,
        note: input.note ?? null,
        responseTimeMinutes: input.responseTimeMinutes ?? null,
        // PENDING is the default; be explicit so the intent is obvious
        // when reading the call site.
        status: 'PENDING',
      },
    });
  }

  // Status-flip helper used by accept-bid (slice 2.2). Conditional on
  // the current status being `from` so concurrent writers cannot both
  // promote the same bid — only one wins, the loser sees count: 0
  // and the service maps that to a CONFLICT response.
  setStatusIf(
    bidId: string,
    from: BidStatus,
    to: BidStatus,
    tx?: PrismaTx,
  ): Promise<Prisma.BatchPayload> {
    return this.db(tx).bid.updateMany({
      where: { id: bidId, status: from, deletedAt: null },
      data: { status: to },
    });
  }

  // Bulk-flip every other PENDING bid on a request to REJECTED — the
  // sibling-rejection step in the accept-bid transaction. The
  // exclude-id clause skips the just-accepted bid.
  rejectSiblings(
    requestId: string,
    exceptBidId: string,
    tx?: PrismaTx,
  ): Promise<Prisma.BatchPayload> {
    return this.db(tx).bid.updateMany({
      where: {
        requestId,
        deletedAt: null,
        status: 'PENDING',
        id: { not: exceptBidId },
      },
      data: { status: 'REJECTED' },
    });
  }

  // Used by the dev seed only in slice 2.1. Idempotent at the (requestId,
  // providerId) level so re-running the seed doesn't accumulate
  // duplicate bids; relies on the application-layer one-active-bid
  // invariant rather than a partial unique index (Prisma can't reflect
  // partial uniques into schema.prisma without drift).
  async upsertSeedBid(input: CreateBidInput, tx?: PrismaTx): Promise<Bid> {
    const existing = await this.db(tx).bid.findFirst({
      where: {
        requestId: input.requestId,
        providerId: input.providerId,
        deletedAt: null,
      },
    });
    const data = {
      amount: input.amount,
      currency: input.currency,
      amountScale: input.amountScale,
      pricingType: input.pricingType,
      note: input.note ?? null,
      responseTimeMinutes: input.responseTimeMinutes ?? null,
      badge: input.badge ?? null,
      ...(input.submittedAt ? { submittedAt: input.submittedAt } : {}),
    };
    if (existing) {
      return this.db(tx).bid.update({ where: { id: existing.id }, data });
    }
    return this.db(tx).bid.create({
      data: {
        request: { connect: { id: input.requestId } },
        provider: { connect: { id: input.providerId } },
        ...data,
      },
    });
  }
}

// Amount orders only quotes with the same verified unit, currency and
// basis. It is not a tie-breaker for otherwise unrelated recommendations.
export function orderByForSort(sort: BidSortKey | undefined): Prisma.BidOrderByWithRelationInput[] {
  switch (sort) {
    case 'price':
      return [
        { amountScale: { sort: 'asc', nulls: 'last' } },
        { currency: 'asc' },
        { pricingType: 'desc' },
        { amount: 'asc' },
        { id: 'asc' },
      ];
    case 'rating':
      return [{ provider: { ratingAvg: 'desc' } }, { id: 'asc' }];
    case 'submittedAt':
      return [{ submittedAt: 'desc' }, { id: 'desc' }];
    case 'recommended':
    default:
      // Priority is captured at submission and only affects the recommended
      // order. Never override an explicit price, rating or time preference.
      return [
        { isPriorityRanked: 'desc' },
        { badge: 'asc' },
        { provider: { ratingAvg: 'desc' } },
        { submittedAt: 'asc' },
        { id: 'asc' },
      ];
  }
}
