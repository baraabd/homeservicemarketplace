import { publicCustomerIdentity } from '../../../shared/identity/marketplace-contact';
import { Injectable } from '@nestjs/common';
import type { PrismaTx } from '@homeservicemarketplace/database';
import { APPROVED_CURRENCY_SCALES, publicJobText } from '@homeservicemarketplace/contracts';
import { providerCountry, requestCurrency } from '../../../shared/geo/market-pricing';
import type {
  ProviderAvailableRequestDetail,
  ProviderAvailableRequestListResponse,
  ProviderAvailableRequestSeekerPreview,
  ProviderAvailableRequestSummary,
  ProviderAvailableRequestsQuery,
} from '@homeservicemarketplace/contracts';

import {
  BidRepository,
  type AvailableRequestBidStats,
} from '../../../infrastructure/persistence/bids/bid.repository';
import {
  ProviderProfileRepository,
  type ProviderMarketplaceProfile,
} from '../../../infrastructure/persistence/bids/provider-profile.repository';
import {
  ServiceRequestRepository,
  type ServiceRequestForProvider,
} from '../../../infrastructure/persistence/requests/service-request.repository';
import { ServiceCategoryRepository } from '../../../infrastructure/persistence/services/service-category.repository';
import { AppError } from '../../../shared/errors/app-error';
import {
  haversineKm,
  normaliseCityKey,
  usesRadiusMatching,
  type ServiceArea,
} from '../../../shared/geo/service-area';
import { PrismaService } from '../../../infrastructure/prisma/prisma.service';
import {
  canInquireBeforeBid,
  loadMapAccess,
  marketCategories,
  toMapAccess,
  type MarketplaceAccess,
} from './marketplace-access';
import { publicMapArea } from '../../../shared/geo/marketplace-window';
import {
  requestDistance,
  requestPoint,
  resolveDistanceOrigin,
  type DistanceOrigin,
} from '../request-distance';

const DEFAULT_PAGE_SIZE = 20;

// Sprint 5.2 (canonical) — provider available-requests feed.
// Sprint 7.x — STRICT location + category match (was: optional).
// Sprint 7.4 — completed the privacy-safe summary projection
//   (distanceKm, seekerPublicLabel, seekerRating).
// R14 — removed the all-null budget projection: no seeker budget authority
//   exists, so the provider feed carries no budget field at all
//   (docs/production-readiness/r14/BUDGET_POLICY.md).
//
// Visibility rules applied (in this order):
//   1. status = OPEN_FOR_BIDS, deletedAt = null (always)
//   2. seekerUserId != provider.userId — providers don't see their own
//      requests in the feed.
//   3. categoryId — the provider's configured serviceCategories, narrowed
//      by an explicit `category` query only when it is one of them
//      (feedCategoryScope, R17-E; the query used to REPLACE them). A
//      provider with NO categories sees an empty feed (was: global feed).
//   4. city — explicit `near` query wins, else strict-filter by the
//      provider's `serviceAreaCity`. A provider with no city configured
//      AND no `near` query sees an empty feed. Same onboarding intent
//      as categories: a provider must declare where they work.
//   5. providers.findActiveBidForRequest = none — hide every request
//      this provider already bid on (non-WITHDRAWN). The strict
//      "hide-already-bid" semantics in this slice replace the older
//      `hasOwnBid` flag the legacy /me/provider/jobs surface emitted.
//
// The wire DTO is a NARROW privacy projection — see `toSummary` for
// what is intentionally stripped (seekerUserId, line1, last name,
// email, phone). Sprint 7.4 added the seeker preview + distance
// fields on top of the existing media/location surface; nothing in the
// new shape exposes the seeker's identifying information.
@Injectable()
export class AvailableRequestsService {
  constructor(
    private readonly providers: ProviderProfileRepository,
    private readonly requests: ServiceRequestRepository,
    private readonly bids: BidRepository,
    private readonly categories: ServiceCategoryRepository,
    private readonly database: PrismaService,
  ) {}

  async list(
    providerUserId: string,
    query: ProviderAvailableRequestsQuery,
  ): Promise<ProviderAvailableRequestListResponse> {
    const profile = await this.providers.findMarketplaceProfileByUserId(providerUserId);
    if (!profile) {
      // ProviderActiveGuard already proved a profile exists; this
      // covers the concurrent soft-delete race only.
      throw new AppError('NOT_FOUND', 'Provider profile not found.', 404);
    }

    if (query.category) {
      const cat = await this.categories.findById(query.category);
      if (!cat || !cat.isActive) {
        throw new AppError(
          'VALIDATION_ERROR',
          'Selected category does not exist or is inactive.',
          400,
        );
      }
    }

    const now = new Date();
    const access = (await loadMapAccess(this.database.client, [profile], now)).get(profile.id);
    const effectiveCategoryIds = marketCategories(profile, access, query.category);
    // A caller-supplied city must never widen a plan's approved work area.
    const serviceArea = toServiceArea(profile, access ? null : (query.near ?? null));
    const publicArea = publicMapArea(serviceArea, access?.window);
    const accessInfo = (nextVisibleAt?: Date | null) =>
      access ? { mapAccess: toMapAccess(access, publicArea.radiusKm, nextVisibleAt) } : {};

    // Strict mode: an empty filter set → empty page, never a global feed.
    //
    // Sprint 6 — the second condition is now "the service area constrains
    // nothing", not "there is no city". A provider who set a map pin and a
    // radius but never typed a city name is fully onboarded for matching
    // purposes and must get results; under the old check they got an empty
    // feed forever with no indication why.
    if (
      effectiveCategoryIds.length === 0 ||
      !constrainsAnything(serviceArea) ||
      (access && !access.capacity.canStart && !access.capacity.canQueue)
    ) {
      return { items: [], nextCursor: null, ...accessInfo() };
    }

    const take = Math.min(Math.max(query.limit ?? DEFAULT_PAGE_SIZE, 1), 100);
    // K05 — the repository owns the continuation: only it knows how far it
    // scanned, and a short page is not necessarily the end of the feed.
    const {
      rows: page,
      nextCursor,
      nextVisibleAt,
    } = await this.requests.listAvailableForProvider({
      excludeSeekerUserId: profile.userId ?? null,
      categoryIds: effectiveCategoryIds,
      serviceArea,
      access: access?.window,
      excludeBidsByProviderId: profile.id,
      take,
      cursor: query.cursor,
      ids: query.ids?.split(','),
    });
    const requestIds = page.map((r) => r.id);
    const [bidStats, origin, mayInquire] = await Promise.all([
      this.bids.availableRequestBidStats(profile.id, requestIds),
      page.length ? resolveDistanceOrigin(profile, this.providers) : null,
      page.length || nextCursor
        ? canInquireBeforeBid(this.database.client, profile, access, now)
        : false,
    ]);
    const items = page.map((row) => toSummary(row, bidStats.get(row.id), origin));
    return { items, nextCursor, canInquireBeforeBid: mayInquire, ...accessInfo(nextVisibleAt) };
  }

  async detail(providerUserId: string, requestId: string): Promise<ProviderAvailableRequestDetail> {
    const profile = await this.providers.findMarketplaceProfileByUserId(providerUserId);
    if (!profile) {
      throw new AppError('NOT_FOUND', 'Provider profile not found.', 404);
    }
    const access = (await loadMapAccess(this.database.client, [profile])).get(profile.id);
    const row = await findVisibleRequest(
      this.database.client,
      this.requests,
      requestId,
      profile,
      access,
    );
    if (!row) {
      // Foreign / deleted / cancelled / assigned / category-mismatch /
      // already-bid all collapse to 404 so a probing provider cannot
      // distinguish "not visible to me" from "doesn't exist".
      throw new AppError('NOT_FOUND', 'Request not found.', 404);
    }
    const [bidStats, origin] = await Promise.all([
      this.bids.availableRequestBidStats(profile.id, [row.id]),
      resolveDistanceOrigin(profile, this.providers),
    ]);
    return toSummary(row, bidStats.get(row.id), origin);
  }
}

/** Detail and pre-bid conversations have identical visibility. A browse
 * override must never widen the approved categories or work area. */
export async function findVisibleRequest(
  db: PrismaTx,
  requests: ServiceRequestRepository,
  requestId: string,
  profile: ProviderMarketplaceProfile,
  access: MarketplaceAccess | undefined,
): Promise<ServiceRequestForProvider | null> {
  const categoryIds = marketCategories(profile, access);
  const serviceArea = toServiceArea(profile, null);
  if (!categoryIds.length || !constrainsAnything(serviceArea)) return null;
  return requests.findAvailableForProvider(
    requestId,
    {
      excludeSeekerUserId: profile.userId,
      categoryIds,
      serviceArea,
      access: access?.window,
      excludeBidsByProviderId: profile.id,
    },
    db,
  );
}

function toSummary(
  row: ServiceRequestForProvider,
  bids: AvailableRequestBidStats | undefined,
  origin: DistanceOrigin,
): ProviderAvailableRequestSummary {
  const point = requestPoint(row);
  const snapshot = row.addressSnapshot as unknown as {
    city: string;
    country: string;
  };
  // Sprint 7.x — `mediaUrls` is a Postgres text[] column with a default
  // of '{}', so it's always an array on the wire (never null). Defensive
  // `?? []` covers a hypothetical Prisma client returning undefined for
  // a row that was inserted via raw SQL bypassing the default.
  const media = (row as ServiceRequestForProvider & { mediaUrls?: string[] }).mediaUrls ?? [];

  // Sprint 7.4 — privacy-safe seeker preview. NEVER exposes userId,
  // last name, email, phone, or avatar; matches the conversation
  // summary's seeker projection so the provider sees the same label
  // across both surfaces.
  const seeker = toSeekerPreview(row.seeker);

  return {
    publicCode: row.publicCode,
    id: row.id,
    ...(bids?.hasPriorBid ? { inquiryRequiresNewBid: true } : {}),
    ...(row.targetProviderId ? { isDirectBooking: true } : {}),
    currency: requestCurrency(row.currency),
    amountScale: APPROVED_CURRENCY_SCALES[requestCurrency(row.currency)],
    category: row.category
      ? {
          id: row.category.id,
          slug: row.category.slug,
          labelEn: row.category.labelEn,
          labelAr: row.category.labelAr,
        }
      : null,
    customServiceText: publicJobText(row.customServiceText),
    description: publicJobText(row.description),
    media,
    scheduleType: row.scheduleType,
    scheduledAt: row.scheduledAt ? row.scheduledAt.toISOString() : null,
    location: {
      city: snapshot.city,
      country: snapshot.country,
      lat: point.lat,
      lng: point.lng,
    },
    ...requestDistance(origin, point),
    seeker,
    bidsCount: bids?.bidsCount ?? 0,
    createdAt: row.createdAt.toISOString(),
  };
}

// ─── helpers ───────────────────────────────────────────────────────────────

// First name + last initial. Identical to the conversation summary's
// seeker projection so a provider sees the same label across surfaces.
// "Customer" fallback when the User row has no usable name.
function toSeekerPreview(
  user: ServiceRequestForProvider['seeker'],
): ProviderAvailableRequestSeekerPreview {
  const { displayName: publicLabel } = publicCustomerIdentity(user);
  return {
    publicLabel,
    // Reputation source not implemented yet — explicit null on the
    // wire so the UI doesn't render a fabricated zero.
    rating: null,
  };
}

// Sprint 6 — the private Haversine copy that used to live here is gone.
// Its formula is now shared/geo/service-area.ts:haversineKm, which is also
// what the matching predicate uses, so a displayed distance and the radius
// that admitted the row can no longer disagree.
//
// Re-exported under the old name so existing importers keep compiling.
export function computeDistanceKm(
  fromLat: number | null,
  fromLng: number | null,
  toLat: number | null,
  toLng: number | null,
): number | null {
  return haversineKm({ lat: fromLat, lng: fromLng }, { lat: toLat, lng: toLng });
}

// ─── service area ──────────────────────────────────────────────────────────

/** Provider profile → the geo predicate's view of it.
 *
 *  `near` is the caller's explicit city override. It replaces the profile's
 *  city for BROWSING only — the detail endpoint deliberately passes null, so
 *  a query parameter can never widen what a provider is allowed to open. */
export function toServiceArea(
  profile: {
    serviceAreaLat: number | null;
    serviceAreaLng: number | null;
    serviceAreaRadiusKm: number | null;
    serviceAreaCity: string | null;
    serviceAreaCityKey?: string | null;
    serviceAreaCityId?: string | null;
    serviceAreaCountryCode?: string | null;
    serviceAreaCountry?: string | null;
  },
  near: string | null,
): ServiceArea {
  // Prefer the stored normalised key; fall back to normalising the display
  // value for rows written before the column existed and not yet re-saved.
  const cityKey = near
    ? normaliseCityKey(near)
    : (profile.serviceAreaCityKey ?? normaliseCityKey(profile.serviceAreaCity));

  return {
    lat: profile.serviceAreaLat,
    countryCode: providerCountry(profile),
    lng: profile.serviceAreaLng,
    radiusKm: profile.serviceAreaRadiusKm,
    cityKey,
    cityId: near ? null : (profile.serviceAreaCityId ?? null),
  };
}

/** True when the area restricts the feed to something narrower than "all
 *  requests". A false here must produce an EMPTY feed, never an unfiltered
 *  one — see the strict-mode comment at the call site. */
export function constrainsAnything(area: ServiceArea): boolean {
  return !!area.countryCode && (usesRadiusMatching(area) || area.cityKey != null);
}
