import { Injectable } from '@nestjs/common';
import { Prisma } from '@homeservicemarketplace/database';
import type {
  PrismaTx,
  City,
  ProviderProfile,
  ProviderAvailability,
  ProviderOnboardingState,
  ProviderProfileServiceCategory,
  ProviderProfileStatus,
  ServiceCategory,
} from '@homeservicemarketplace/database';

import {
  splitAccountFacts,
  type ProfileAccountFacts,
  type ProfileAccountRow,
} from '../provider/provider-capability.query';
import { PrismaService } from '../../prisma/prisma.service';
import { founderBadge } from '../provider/founder-badge';
import {
  resolveWorkAreaCity,
  type WorkAreaCitySelection,
} from '../../../shared/geo/work-area-city';
import { AppError } from '../../../shared/errors/app-error';
import { canonicalCountryName, providerCountry } from '../../../shared/geo/market-pricing';
import { matchingCatalogCityId, matchingCityKeys } from '../../../shared/geo/city-equivalence';
import {
  adminProviderInclude,
  adminProviderWhere,
  type AdminProviderDirectoryFilters,
  type AdminProviderDirectoryRow,
} from './admin-provider-directory.query';
import {
  boundingBox,
  isValidCoordinate,
  normaliseCityKey,
  MAX_SERVICE_AREA_RADIUS_KM,
  type RequestLocation,
} from '../../../shared/geo/service-area';

/** The narrow projection fan-out needs: enough to evaluate the service-area
 *  predicate per provider, and nothing else. Loading whole profile rows for a
 *  ten-thousand-recipient fan-out is a lot of bytes for four numbers. */
export interface EligibleRecipient {
  facts?: ProfileAccountFacts;
  annualEnrolled: boolean;
  primaryServiceCategoryId?: string | null;
  serviceCategories?: { serviceCategoryId: string }[];
  id: string;
  userId: string | null;
  serviceAreaLat: number | null;
  serviceAreaLng: number | null;
  serviceAreaRadiusKm: number | null;
  serviceAreaCityKey: string | null;
  serviceAreaCityId?: string | null;
  serviceAreaCountryCode?: string | null;
  serviceAreaCountry?: string | null;
}

export interface UpsertProviderProfileInput {
  // Upsert key — typically the slug-style external id used by the
  // dev seed and (later) the Provider sign-up flow. Slice 2.1 only
  // uses this from the seed script.
  id: string;
  userId?: string | null;
  displayName: string;
  initials: string;
  avatarUrl?: string | null;
  ratingAvg?: number;
  reviewCount?: number;
  completedJobs?: number;
  verified?: boolean;
  topPro?: boolean;
}

// Sprint 5 slice 5.1 introduces a real provider sign-up path; the upgrade
// service writes new ProviderProfile rows linked to the upgrading user.
// `id` is left to Prisma's cuid default — only the userId is required to
// pin the row to its session.
export interface CreateProviderProfileInput {
  userId: string;
  displayName: string;
  initials: string;
  /** Canonical WhatsApp identity is proved on User, never from onboarding form input. */
  phoneNumber?: string | null;
  phoneVerifiedAt?: Date | null;
  // Optional status override. Defaults to the column default (DRAFT) when
  // omitted. The /v1/me/provider/upgrade service explicitly passes
  // ACTIVE for the local/dev auto-approval flow; production will tighten
  // to PENDING_REVIEW once admin moderation lands.
  status?: ProviderProfileStatus;
}

// PATCH /v1/me/provider/profile body. Every field is optional so the
// caller can send a partial PATCH. `null` clears an optional column;
// `undefined` leaves it untouched.
export interface UpdateProviderProfileInput {
  displayName?: string;
  bio?: string | null;
  headline?: string | null;
  phoneNumber?: string | null;
  /** Derived by the service from account proof; never accepted from a PATCH body. */
  phoneVerifiedAt?: Date | null;
  serviceAreaCity?: string | null;
  serviceAreaCityId?: string | null;
  serviceAreaCountry?: string | null;
  serviceAreaLat?: number | null;
  serviceAreaLng?: number | null;
  serviceAreaRadiusKm?: number | null;
}

// Returned by the read paths so the service layer can hand the controller
// a single denormalised row + its category links without a second query.
export type ProviderProfileWithCategories = ProviderProfile & {
  programRewards?: { kind: string }[];
  operatingCity?: City | null;
  serviceCategories: (ProviderProfileServiceCategory & {
    serviceCategory: ServiceCategory;
  })[];
  // Live PENDING category applications, eager-loaded so every provider-profile
  // response can carry `pendingCategories`.
  //
  // It hangs off the shared include rather than being fetched separately by
  // whichever endpoint remembers to, because "the profile shows what's pending"
  // is a property of the profile read-model, not of one route. Attaching it
  // here means GET, PATCH, availability, and the onboarding responses all
  // report the same thing without four chances to diverge.
  categoryApplications: { serviceCategory: ServiceCategory }[];
};

/** The marketplace needs category membership and matching coordinates, not
 * profile presentation, pending applications or category catalogue details.
 * This is a read projection, never a substitute for the capability guard. */
export type ProviderMarketplaceProfile = Pick<
  ProviderProfile,
  | 'id'
  | 'userId'
  | 'annualEnrolled'
  | 'serviceAreaLat'
  | 'serviceAreaLng'
  | 'serviceAreaRadiusKm'
  | 'serviceAreaCity'
  | 'serviceAreaCityKey'
  | 'serviceAreaCityId'
  | 'serviceAreaCountryCode'
  | 'serviceAreaCountry'
> & {
  primaryServiceCategoryId?: string | null;
  /** Display only. Never substitutes for an approved work point. */
  serviceAreaCityCenter?: { lat: number; lng: number } | null;
  serviceCategories: Pick<ProviderProfileServiceCategory, 'serviceCategoryId'>[];
};

const PROFILE_INCLUDE = {
  programRewards: founderBadge,
  operatingCity: true,
  serviceCategories: { include: { serviceCategory: true } },
  // "Live pending" is narrower than status=PENDING: a superseded row is still
  // PENDING (no admin ever decided it) but it lost its slot to an identical
  // earlier application, so showing it would put two identical chips on the
  // provider's Skills screen. Same predicate as the partial unique index in
  // 20260822091000_sprint02_one_pending_category_application.
  categoryApplications: {
    where: { status: 'PENDING', supersededAt: null },
    include: { serviceCategory: true },
    orderBy: { createdAt: 'asc' },
  },
} as const;

@Injectable()
export class ProviderProfileRepository {
  constructor(private readonly prisma: PrismaService) {}

  private db(tx?: PrismaTx) {
    return tx ?? this.prisma.client;
  }

  resolveOperatingCity(selection: WorkAreaCitySelection, tx?: PrismaTx) {
    return resolveWorkAreaCity(this.db(tx), selection);
  }

  findById(id: string, tx?: PrismaTx): Promise<ProviderProfile | null> {
    return this.db(tx).providerProfile.findFirst({
      where: { id, deletedAt: null },
    });
  }

  /** For a whole category that fits on one small page, follow the indexed
   * category links directly. Fetch the exact account/profile inputs with
   * the service areas. The caller still resolves grants, plan and geography.
   * Check overflow BEFORE filtering anyone, including detached profiles. */
  async smallCategoryRecipients(categoryId: string, take: number, tx: PrismaTx) {
    type Row = EligibleRecipient & ProfileAccountRow & { categoryIds: string[] };
    const rows = await tx.$queryRaw<Row[]>`
      SELECT p.*, u.status AS "accountStatus",
        u."isActive", u."deletedAt" AS "accountDeletedAt", u."providerRoleRevokedAt",
        ARRAY(SELECT other."serviceCategoryId" FROM "ProviderProfileServiceCategory" other
              WHERE other."providerProfileId" = p.id) AS "categoryIds"
      FROM (SELECT "providerProfileId" FROM "ProviderProfileServiceCategory"
            WHERE "serviceCategoryId" = ${categoryId} LIMIT ${take + 1}) link
      JOIN LATERAL (
        SELECT id, "userId", "annualEnrolled", "primaryServiceCategoryId",
          "serviceAreaLat", "serviceAreaLng", "serviceAreaRadiusKm", "serviceAreaCityKey",
          "serviceAreaCityId", "serviceAreaCountryCode", "serviceAreaCountry",
          status, "deletedAt", "onboardingState", "standingState", "verificationState"
        FROM "ProviderProfile" WHERE id = link."providerProfileId" LIMIT 1
      ) p ON TRUE
      LEFT JOIN LATERAL (SELECT status, "isActive", "deletedAt", "providerRoleRevokedAt"
                         FROM "User" WHERE id = p."userId" LIMIT 1) u ON TRUE
      ORDER BY p.id`;
    if (rows.length > take) return undefined;
    return rows.flatMap((row) => {
      const joined = splitAccountFacts(row);
      if (!joined) return [];
      const { categoryIds, ...recipient } = joined.profile;
      return [
        {
          ...recipient,
          serviceCategories: categoryIds.map((serviceCategoryId) => ({ serviceCategoryId })),
          facts: joined.facts,
        },
      ];
    });
  }

  // Sprint 7.x — list provider profiles that should receive a
  // notification when a seeker creates a new service request.
  // Eligibility mirrors the rules in `AvailableRequestsService.list`
  // strict mode so a provider only gets a notification for a request
  // that ALSO surfaces in their available-requests feed — no surprise
  // notifications without a matching feed entry.
  //
  // Filters (all must be true):
  //   - status = ACTIVE (DRAFT / PENDING_REVIEW / SUSPENDED / REJECTED
  //     do not receive notifications)
  //   - deletedAt IS NULL
  //   - userId IS NOT NULL (older detached seed rows are skipped —
  //     no userId means no surface to deliver to)
  //   - userId != excludeSeekerUserId (a provider who also happens
  //     to be the request's seeker on the same account must NEVER
  //     receive a notification for their own request)
  //   - profile has the request's categoryId in serviceCategories
  //     (when categoryId is non-null; null-category requests are
  //     custom-text only and do not target by category)
  //   - profile.serviceAreaCity (lowercase-trimmed) === cityKey
  //
  // Selecting only the userId keeps the projection narrow — the
  // notification fan-out doesn't need any other field, and a
  // narrow select is the privacy-safe default.
  // Sprint 6 — fan-out recipients, page by page, using the SAME service-area
  // rule the feed uses. See docs/adr/0003-service-area-geo-strategy.md.
  //
  // Two changes from the previous version, both load-bearing:
  //
  //   1. It applies the RADIUS. Before, it compared the display-cased
  //      `serviceAreaCity` to an already-normalised cityKey with
  //      `mode: 'insensitive'` — unindexable, and it ignored the radius
  //      entirely, so notifications went to providers whose feed would not
  //      even show the job.
  //
  //   2. It is KEYSET-PAGINATED. The old version loaded every recipient into
  //      memory in one array, then looped issuing one transaction each. In a
  //      dense city that is an unbounded result set and an unbounded loop
  //      inside an HTTP request.
  //
  // The SQL side cannot evaluate each provider's own radius (that needs a
  // per-row Haversine term Prisma cannot express), so it selects a superset —
  // providers whose centre lies within the widest permitted radius of the
  // request, plus same-city providers — and the caller applies
  // `matchServiceArea` per row for the exact answer.
  //
  // R17-E closure (E-13) — WHO may work is not this query's decision. It used
  // to read `status: 'ACTIVE'`, the legacy column, while the feed and detail
  // routes enforce VIEW_MARKETPLACE; a suspended account, a RESTRICTED or
  // unverified provider, or one without a live grant was notified about work
  // the feed refused them. The caller now passes `authority`, the capability
  // service's superset predicate (marketplaceCandidateWhere), and decides
  // every returned row exactly (holdersAmong) before notifying anyone.
  // `onlyUserIds` re-reads a known slice of recipients (the batch stage).
  async listEligibleRecipientsPage(
    args: {
      categoryId: string | null;
      location: RequestLocation;
      excludeSeekerUserId: string;
      authority: Prisma.ProviderProfileWhereInput;
      targetProviderId?: string | null;
      onlyUserIds?: readonly string[];
      take: number;
      cursorId?: string;
    },
    tx?: PrismaTx,
  ): Promise<EligibleRecipient[]> {
    // Superset selector. Ordered so the cheap equality columns lead and the
    // composite indexes added in the Sprint 6 migration are usable.
    const geoCandidates: Prisma.ProviderProfileWhereInput[] = [];

    if (isValidCoordinate(args.location.lat, args.location.lng)) {
      // Widest box any provider could match from: their radius is capped, so
      // a provider further than the cap cannot reach this request whatever
      // they configured.
      const box = boundingBox(
        { lat: args.location.lat!, lng: args.location.lng! },
        MAX_SERVICE_AREA_RADIUS_KM,
      );
      geoCandidates.push({
        serviceAreaLat: { gte: box.minLat, lte: box.maxLat },
        ...(box.wholeWorldLng
          ? {}
          : {
              OR: box.lngRanges.map((r) => ({
                serviceAreaLng: { gte: r.minLng, lte: r.maxLng },
              })),
            }),
      });
    }
    const cityKeys = matchingCityKeys(args.location.countryCode, args.location.cityKey);
    if (cityKeys.length) {
      const cityId = matchingCatalogCityId(args.location.countryCode, args.location.cityKey);
      const cityKeyWhere = {
        serviceAreaCityKey: cityKeys.length === 1 ? cityKeys[0] : { in: [...cityKeys] },
      };
      geoCandidates.push({
        ...(cityId ? { OR: [cityKeyWhere, { serviceAreaCityId: cityId }] } : cityKeyWhere),
      });
    }
    // Neither coordinates nor a city — nothing can match. Returning [] here
    // rather than an unfiltered query is the difference between "no
    // recipients" and "every provider on the platform".
    if (geoCandidates.length === 0 || !args.location.countryCode) return [];

    return this.db(tx).providerProfile.findMany({
      where: {
        AND: [
          args.authority,
          ...(args.targetProviderId ? [{ id: args.targetProviderId }] : []),
          {
            userId: {
              not: null,
              notIn: [args.excludeSeekerUserId],
              ...(args.onlyUserIds ? { in: [...args.onlyUserIds] } : {}),
            },
          },
          { OR: geoCandidates },
          {
            OR: [
              { serviceAreaCountryCode: args.location.countryCode },
              // Legacy labels are normalized by the exact audience predicate.
              // This indexed, bounded selector must remain a safe superset.
              { serviceAreaCountryCode: null },
            ],
          },
          ...(args.categoryId
            ? [{ serviceCategories: { some: { serviceCategoryId: args.categoryId } } }]
            : []),
        ],
      },
      select: {
        id: true,
        userId: true,
        serviceAreaLat: true,
        serviceAreaLng: true,
        serviceAreaRadiusKm: true,
        serviceAreaCityKey: true,
        serviceAreaCityId: true,
        serviceAreaCountryCode: true,
        serviceAreaCountry: true,
        // Providers in the same city may have different billing models.
        // The exact audience check applies each annual buyer's specialty cap.
        annualEnrolled: true,
        primaryServiceCategoryId: true,
        serviceCategories: { select: { serviceCategoryId: true } },
      },
      // Keyset pagination on the primary key. `skip`-based paging would drift
      // as rows are inserted mid-fan-out and could deliver twice or skip a
      // recipient entirely.
      orderBy: { id: 'asc' },
      ...(args.cursorId ? { cursor: { id: args.cursorId }, skip: 1 } : {}),
      take: args.take,
    });
  }

  // Single source of truth for "the provider profile attached to this
  // user". The `userId` index is unique so only one row can ever match;
  // soft-deleted rows are filtered out so a re-upgrade after delete will
  // create a fresh record (currently unreachable — provider profiles
  // are never soft-deleted in slice 5.1 — but the filter is consistent
  // with the rest of the persistence layer).
  findByUserId(userId: string, tx?: PrismaTx): Promise<ProviderProfile | null> {
    return this.db(tx).providerProfile.findFirst({
      where: { userId, deletedAt: null },
    });
  }

  // Compatibility entry point for the G2 projection evidence. Both consumers
  // share the same bounded read and transaction boundary.
  findByUserIdForAvailableRequests(
    userId: string,
    tx?: PrismaTx,
  ): Promise<ProviderMarketplaceProfile | null> {
    return this.findMarketplaceProfileByUserId(userId, tx);
  }

  async lockByUserId(userId: string, tx: PrismaTx): Promise<void> {
    await tx.$queryRaw`SELECT "id" FROM "ProviderProfile" WHERE "userId" = ${userId} AND "deletedAt" IS NULL FOR UPDATE`;
  }

  async findByUserIdWithCategories(
    userId: string,
    tx?: PrismaTx,
  ): Promise<ProviderProfileWithCategories | null> {
    const row = await this.db(tx).providerProfile.findFirst({
      where: { userId, deletedAt: null },
      include: PROFILE_INCLUDE,
    });
    return this.withCatalogCity(row, tx);
  }

  async findMarketplaceProfileByUserId(
    userId: string,
    tx?: PrismaTx,
  ): Promise<ProviderMarketplaceProfile | null> {
    const rows = await this.db(tx).$queryRaw<
      (Omit<ProviderMarketplaceProfile, 'serviceCategories' | 'serviceAreaCityCenter'> & {
        categoryIds: string[];
        centerCountry: string | null;
        centerName: string | null;
        centerLat: number | null;
        centerLng: number | null;
      })[]
    >(Prisma.sql`
      SELECT profile.id, profile."userId", profile."annualEnrolled",
        profile."primaryServiceCategoryId", profile."serviceAreaLat", profile."serviceAreaLng",
        profile."serviceAreaRadiusKm", profile."serviceAreaCity", profile."serviceAreaCityKey",
        profile."serviceAreaCountryCode", profile."serviceAreaCountry", profile."serviceAreaCityId",
        city."countryCode" AS "centerCountry", city."labelEn" AS "centerName",
        city.latitude AS "centerLat", city.longitude AS "centerLng",
        ARRAY(SELECT link."serviceCategoryId"
              FROM "ProviderProfileServiceCategory" link
              WHERE link."providerProfileId" = profile.id
              ORDER BY link."serviceCategoryId") AS "categoryIds"
      FROM "ProviderProfile" profile
      LEFT JOIN "City" city ON city.id = profile."serviceAreaCityId" AND city."isActive"
        AND profile."serviceAreaLat" IS NULL AND profile."serviceAreaLng" IS NULL
      WHERE profile."userId" = ${userId} AND profile."deletedAt" IS NULL
      LIMIT 1
    `);
    if (!rows[0]) return null;
    const { categoryIds, centerCountry, centerName, centerLat, centerLng, ...profile } = rows[0];
    // Onboarding saves the catalog's English label. Only this exact match
    // can reuse the joined center. Leave aliases and legacy selections to
    // resolveDistanceOrigin's normal country-scoped catalog validation.
    const canonical =
      profile.serviceAreaCityId &&
      centerName &&
      centerName === profile.serviceAreaCity?.trim() &&
      centerCountry === providerCountry(profile);
    return {
      ...profile,
      ...(canonical
        ? {
            serviceAreaCityCenter:
              centerLat != null && centerLng != null ? { lat: centerLat, lng: centerLng } : null,
          }
        : {}),
      serviceCategories: categoryIds.map((serviceCategoryId) => ({ serviceCategoryId })),
    };
  }

  async findByIdWithCategories(
    id: string,
    tx?: PrismaTx,
  ): Promise<ProviderProfileWithCategories | null> {
    const row = await this.db(tx).providerProfile.findFirst({
      where: { id, deletedAt: null },
      include: PROFILE_INCLUDE,
    });
    return this.withCatalogCity(row, tx);
  }

  /** Verify a legacy exact alias without changing its approved stored area. */
  private async withCatalogCity(row: ProviderProfileWithCategories | null, tx?: PrismaTx) {
    if (!row || row.operatingCity || !row.serviceAreaCity) return row;
    const country = providerCountry(row);
    if (!country) return row;
    try {
      const city = await resolveWorkAreaCity(this.db(tx), {
        countryCode: country,
        city: row.serviceAreaCity,
      });
      return { ...row, operatingCity: city };
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      return row;
    }
  }

  // Used by /upgrade. The service layer guarantees no row exists for the
  // user before calling — we keep the create simple and let the
  // userId-unique index catch a race-condition retry.
  createForUser(input: CreateProviderProfileInput, tx?: PrismaTx): Promise<ProviderProfile> {
    return this.db(tx).providerProfile.create({
      data: {
        userId: input.userId,
        displayName: input.displayName,
        initials: input.initials,
        phoneNumber: input.phoneNumber ?? null,
        phoneVerifiedAt: input.phoneVerifiedAt ?? null,
        // availability defaults to OFFLINE in the schema — be explicit
        // here so the row's intent is obvious from the application
        // layer too.
        availability: 'OFFLINE',
        ...(input.status ? { status: input.status } : {}),
      },
    });
  }

  // Used by an admin moderation surface. Bypasses `availability` — operators
  // flip status, providers flip availability.
  updateStatusById(
    id: string,
    status: ProviderProfileStatus,
    tx?: PrismaTx,
  ): Promise<ProviderProfile> {
    return this.db(tx).providerProfile.update({
      where: { id, deletedAt: null },
      data: { status },
    });
  }

  // Phase 4 — provider-initiated submission for review.
  //
  // Scoped to `status: 'DRAFT'` so the DRAFT → PENDING_REVIEW edge is atomic:
  // two concurrent submissions produce exactly one winner, and a profile an
  // admin has since suspended or rejected cannot be dragged back into the
  // queue by a stale client. Returns the affected row count; the caller treats
  // 0 as "not in a submittable state".
  async submitForReviewIfDraft(id: string, tx?: PrismaTx): Promise<number> {
    const result = await this.db(tx).providerProfile.updateMany({
      where: { id, status: 'DRAFT', deletedAt: null },
      data: {
        status: 'PENDING_REVIEW',
        submittedForReviewAt: new Date(),
        // A resubmission clears the previous rejection so the provider is not
        // shown a stale reason while their new application is queued.
        rejectionReason: null,
      },
    });
    return result.count;
  }

  // Phase 4 — provider withdraws their own queued application.
  //
  // The counterpart to the edit lock: because a PENDING_REVIEW profile cannot
  // be edited, the provider needs a visible way OUT of the queue. Scoped to
  // PENDING_REVIEW so it can never pull an already-approved or already-rejected
  // profile backwards.
  async withdrawFromReviewIfPending(id: string, tx?: PrismaTx): Promise<number> {
    const result = await this.db(tx).providerProfile.updateMany({
      where: { id, status: 'PENDING_REVIEW', deletedAt: null },
      data: { status: 'DRAFT', submittedForReviewAt: null },
    });
    return result.count;
  }

  // Phase 4 — admin decision on a submitted application.
  //
  // Scoped to the statuses each decision is legal from, so the state machine
  // is enforced by the WRITE rather than by a read-then-write that can race:
  //   DRAFT | PENDING_REVIEW | SUSPENDED  → REJECTED
  //   PENDING_REVIEW | SUSPENDED          → ACTIVE
  //   ACTIVE                              → SUSPENDED
  //
  // Sprint 9B.29 — `onboardingState` moves in the SAME statement.
  //
  // It used to be left behind, and that was a deadlock. A rejected application
  // kept the `DOCUMENTS_REQUIRED` its submission had written, so
  // `lifecycleState` — which prefers the explicit axis and only falls back to
  // the legacy status when the axis is NULL — never reported `RETURNED`.
  // `assertEditable` then refused the edit (409) and the submit claim, which
  // accepts only NULL/NOT_STARTED/DRAFT/RETURNED, silently matched nothing. The
  // provider was told to wait for a decision that had already been made, and
  // could neither correct nor resubmit.
  //
  // Writing both axes together, under the same conditional WHERE, is what keeps
  // them from disagreeing: there is no window in which one has moved and the
  // other has not.
  async decideIfInStatus(
    id: string,
    input: {
      from: ProviderProfileStatus[];
      to: ProviderProfileStatus;
      reviewedByUserId: string;
      rejectionReason: string | null;
      /** The onboarding axis this decision implies. Omitted leaves the axis
       *  untouched, for callers that are not deciding an application. */
      onboardingState?: ProviderOnboardingState;
    },
    tx?: PrismaTx,
  ): Promise<number> {
    let reviewedCity:
      | {
          serviceAreaCityId: string;
          serviceAreaCountryCode: string;
          serviceAreaCountry: string | null;
        }
      | undefined;
    if (input.to === 'ACTIVE' && input.onboardingState === 'ACCEPTED') {
      const profile = await this.db(tx).providerProfile.findFirst({
        where: { id, status: { in: input.from }, deletedAt: null },
      });
      if (!profile) return 0;
      const country = providerCountry(profile);
      if (!country)
        throw new AppError(
          'CONFLICT',
          'The operating country needs correction before approval.',
          409,
          { reason: 'COUNTRY_REQUIRED' },
        );
      const city = await resolveWorkAreaCity(this.db(tx), {
        countryCode: country,
        cityId: profile.serviceAreaCityId,
        city: profile.serviceAreaCity,
      });
      reviewedCity = {
        serviceAreaCityId: city.id,
        serviceAreaCountryCode: country,
        serviceAreaCountry: canonicalCountryName(country),
      };
    }
    const result = await this.db(tx).providerProfile.updateMany({
      where: { id, status: { in: input.from }, deletedAt: null },
      data: {
        status: input.to,
        reviewedAt: new Date(),
        reviewedByUserId: input.reviewedByUserId,
        rejectionReason: input.rejectionReason,
        ...(input.onboardingState ? { onboardingState: input.onboardingState } : {}),
        ...reviewedCity,
      },
    });
    return result.count;
  }

  /**
   * Sprint 9B.29 — stamp a reviewer's decision onto the submission it decided.
   *
   * `ProviderOnboardingSubmission` has carried `decidedAt`, `decidedByUserId`
   * and `decision` since Sprint 8, described in the schema as "written once
   * when a reviewer acts". Nothing wrote them, so the submission history could
   * not answer who decided an application or how — the first question an appeal
   * asks.
   *
   * Stamps EXACTLY ONE row: the most recent undecided submission, which is the
   * application the reviewer was looking at.
   *
   * It used to be an `updateMany` over every undecided submission, and that was
   * wrong. Two undecided rows are reachable through ordinary use — submit,
   * withdraw, submit — and the withdrawn first attempt was never reviewed by
   * anybody. Stamping it with the verdict on a LATER application puts a
   * decision in the permanent record that nobody made about it, attributed to a
   * reviewer who never saw it.
   *
   * The `decidedAt: null` predicate is kept in the UPDATE as well as the read,
   * so two concurrent decisions cannot both write the same row: the second
   * moves zero rows rather than overwriting the first reviewer's verdict.
   *
   * Returns the number of rows stamped (0 or 1), so a caller can tell "decided
   * one" from "there was nothing outstanding to decide".
   */
  async stampSubmissionDecision(
    providerProfileId: string,
    input: { decidedByUserId: string; decision: ProviderOnboardingState },
    tx?: PrismaTx,
  ): Promise<number> {
    const target = await this.db(tx).providerOnboardingSubmission.findFirst({
      where: { providerProfileId, decidedAt: null },
      orderBy: { submittedAt: 'desc' },
      select: { id: true },
    });
    if (!target) return 0;

    const result = await this.db(tx).providerOnboardingSubmission.updateMany({
      where: { id: target.id, decidedAt: null },
      data: {
        decidedAt: new Date(),
        decidedByUserId: input.decidedByUserId,
        decision: input.decision,
      },
    });
    return result.count;
  }

  // Sprint 6.2 — admin-facing review notes upsert. Takes the new
  // notes string verbatim (the controller's DTO already trimmed +
  // length-checked) and persists it on the row. An empty string is
  // stored as-is so the operator can clear the notes back to "".
  updateReviewNotesById(id: string, notes: string, tx?: PrismaTx): Promise<ProviderProfile> {
    return this.db(tx).providerProfile.update({
      where: { id, deletedAt: null },
      data: { reviewNotes: notes },
    });
  }

  updateById(
    id: string,
    input: UpdateProviderProfileInput,
    tx?: PrismaTx,
  ): Promise<ProviderProfile> {
    const data: Prisma.ProviderProfileUncheckedUpdateInput = {};
    if (input.displayName !== undefined) data.displayName = input.displayName;
    if (input.bio !== undefined) data.bio = input.bio;
    if (input.headline !== undefined) data.headline = input.headline;
    if (input.phoneNumber !== undefined) data.phoneNumber = input.phoneNumber;
    if (input.phoneVerifiedAt !== undefined) data.phoneVerifiedAt = input.phoneVerifiedAt;
    if (input.serviceAreaCityId !== undefined) data.serviceAreaCityId = input.serviceAreaCityId;
    if (input.serviceAreaCity !== undefined) {
      data.serviceAreaCity = input.serviceAreaCity;
      // Sprint 6 — the normalised mirror is written by the same branch that
      // writes the display value, so the two cannot drift. A provider who
      // edits their city and silently keeps the old match key is a fan-out
      // bug that only shows up as "I stopped getting notifications".
      data.serviceAreaCityKey = normaliseCityKey(input.serviceAreaCity);
    }
    if (input.serviceAreaCountry !== undefined) data.serviceAreaCountry = input.serviceAreaCountry;
    if (input.serviceAreaLat !== undefined) data.serviceAreaLat = input.serviceAreaLat;
    if (input.serviceAreaLng !== undefined) data.serviceAreaLng = input.serviceAreaLng;
    if (input.serviceAreaRadiusKm !== undefined)
      data.serviceAreaRadiusKm = input.serviceAreaRadiusKm;
    return this.db(tx).providerProfile.update({
      where: { id, deletedAt: null },
      data,
    });
  }

  updateAvailabilityById(
    id: string,
    availability: ProviderAvailability,
    tx?: PrismaTx,
  ): Promise<ProviderProfile> {
    return this.db(tx).providerProfile.update({
      where: { id, deletedAt: null },
      data: { availability },
    });
  }

  // Replaces the provider's full set of service categories. Set
  // semantics — sending an empty array clears all categories. Done as
  // delete-all-then-create-many inside the caller's transaction so the
  // join table is never partially updated.
  // Sprint 2 — detach approved skills. REMOVAL ONLY, by design.
  //
  // This replaces `replaceServiceCategories`, which took the desired final set
  // and made it so. That primitive was the whole of the self-grant defect: the
  // profile PATCH handed it a client-supplied `categoryIds` array, so any
  // provider could award themselves any active category and appear in that
  // category's match results immediately, with no application and no admin
  // ever involved. The moderation queue sat beside it, unused and unenforced.
  //
  // Deleting the primitive rather than adding a check above it is deliberate.
  // A guarded write is only as good as every future caller remembering the
  // guard; a repository that has no method capable of granting a skill cannot
  // be talked into granting one. The only path that inserts into this join
  // table is now the admin approval in
  // AdminCategoryApplicationsService.review.
  //
  // No-ops on an empty list, and on ids the provider does not hold — removal is
  // idempotent so a double-submit from a flaky connection is not an error.
  async removeServiceCategories(
    providerProfileId: string,
    categoryIds: string[],
    tx?: PrismaTx,
  ): Promise<number> {
    if (categoryIds.length === 0) return 0;
    const { count } = await this.db(tx).providerProfileServiceCategory.deleteMany({
      where: { providerProfileId, serviceCategoryId: { in: categoryIds } },
    });
    return count;
  }

  /** Bounded eager projection: one relation query per kind, never per provider.
   * Portfolio aggregates are grouped once across this page instead of loading
   * unbounded image records or issuing one count query for each row. */
  async listForAdmin(
    args: AdminProviderDirectoryFilters & {
      status?: ProviderProfileStatus;
      take: number;
      cursor?: string;
    },
    tx?: PrismaTx,
  ): Promise<AdminProviderDirectoryRow[]> {
    const rows = await this.db(tx).providerProfile.findMany({
      where: { ...adminProviderWhere(args), ...(args.status ? { status: args.status } : {}) },
      take: args.take,
      ...(args.cursor ? { cursor: { id: args.cursor }, skip: 1 } : {}),
      orderBy:
        args.sort === 'SUBMITTED_OLDEST'
          ? [{ submittedForReviewAt: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }]
          : [{ updatedAt: 'desc' }, { id: 'desc' }],
      include: adminProviderInclude(new Date()),
    });
    return this.withAdminPortfolioCounts(rows, tx);
  }

  countForAdmin(args: AdminProviderDirectoryFilters, tx?: PrismaTx) {
    return this.db(tx).providerProfile.groupBy({
      by: ['status'],
      where: adminProviderWhere(args),
      _count: { _all: true },
    });
  }

  async findByIdForAdmin(
    id: string,
    tx?: PrismaTx,
    options?: { lockForMutation: boolean },
  ): Promise<AdminProviderDirectoryRow | null> {
    if (options?.lockForMutation) {
      if (!tx) throw new Error('An admin mutation read requires a transaction.');
      // Same profile-first lock order as onboarding writes. Read the deferrals
      // only AFTER acquiring it, so withdrawal/resubmission cannot hide a new
      // required step behind a PENDING_REVIEW -> PENDING_REVIEW ABA race.
      await tx.$queryRaw`SELECT "id" FROM "ProviderProfile" WHERE "id" = ${id} AND "deletedAt" IS NULL FOR UPDATE`;
    }
    const row = await this.db(tx).providerProfile.findFirst({
      where: { id, deletedAt: null },
      include: adminProviderInclude(new Date()),
    });
    return row ? (await this.withAdminPortfolioCounts([row], tx))[0] : null;
  }

  private async withAdminPortfolioCounts(
    rows: Omit<AdminProviderDirectoryRow, 'portfolioSummary'>[],
    tx?: PrismaTx,
  ): Promise<AdminProviderDirectoryRow[]> {
    if (rows.length === 0) return [];
    const counts = await this.db(tx).providerPortfolioItem.groupBy({
      by: ['providerProfileId', 'moderationState'],
      where: { providerProfileId: { in: rows.map((row) => row.id) }, deletedAt: null },
      _count: { _all: true },
    });
    const byProvider = new Map<string, AdminProviderDirectoryRow['portfolioSummary']>();
    for (const count of counts) {
      const summary = byProvider.get(count.providerProfileId) ?? {
        total: 0,
        pending: 0,
        approved: 0,
        rejected: 0,
      };
      summary.total += count._count._all;
      if (count.moderationState === 'PENDING') summary.pending += count._count._all;
      if (count.moderationState === 'APPROVED') summary.approved += count._count._all;
      if (count.moderationState === 'REJECTED') summary.rejected += count._count._all;
      byProvider.set(count.providerProfileId, summary);
    }
    return rows.map((row) => ({
      ...row,
      portfolioSummary: byProvider.get(row.id) ?? {
        total: 0,
        pending: 0,
        approved: 0,
        rejected: 0,
      },
    }));
  }

  upsert(input: UpsertProviderProfileInput, tx?: PrismaTx): Promise<ProviderProfile> {
    const data: Prisma.ProviderProfileCreateInput = {
      id: input.id,
      displayName: input.displayName,
      initials: input.initials,
      avatarUrl: input.avatarUrl ?? null,
      ratingAvg: input.ratingAvg ?? 0,
      reviewCount: input.reviewCount ?? 0,
      completedJobs: input.completedJobs ?? 0,
      verified: input.verified ?? false,
      topPro: input.topPro ?? false,
      ...(input.userId ? { user: { connect: { id: input.userId } } } : {}),
    };
    return this.db(tx).providerProfile.upsert({
      where: { id: input.id },
      update: {
        displayName: data.displayName,
        initials: data.initials,
        avatarUrl: data.avatarUrl,
        ratingAvg: data.ratingAvg,
        reviewCount: data.reviewCount,
        completedJobs: data.completedJobs,
        verified: data.verified,
        topPro: data.topPro,
      },
      create: data,
    });
  }
}
