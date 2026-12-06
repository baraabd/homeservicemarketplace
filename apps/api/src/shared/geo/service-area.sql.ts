// Sprint 6 — the SQL half of the service-area predicate.
//
// `service-area.ts` decides matches in memory; this file expresses the SAME
// rule as a Prisma `where` fragment. They are kept in one directory and tested
// against shared fixtures precisely because two implementations of one rule is
// the failure mode this sprint is fixing.
//
// Why a Prisma fragment rather than raw SQL: the surrounding query already
// carries category, status, soft-delete, cursor pagination, and an
// already-bid-on NOT EXISTS. Dropping to `$queryRaw` for the geo term would
// mean hand-writing all of that too — and re-hand-writing it on every future
// change to visibility rules. The bounding box is expressible as ordinary
// range filters, which is the part that must hit the index.
//
// The exact Haversine term is NOT expressible in Prisma's query builder. It is
// applied as a post-filter in the repository over the box-selected candidates,
// which is sound because the box is a strict superset of the circle: the SQL
// can only ever return too many rows, never too few. See
// `filterByExactRadius` below and its caller.

import type { Prisma } from '@homeservicemarketplace/database';
import { matchingCityKeys } from './city-equivalence';

import {
  boundingBox,
  clampRadiusKm,
  exactDistanceKm,
  usesRadiusMatching,
  type ServiceArea,
} from './service-area';

/** Prisma `where` fragment restricting ServiceRequest rows to a service area.
 *
 *  Returns `null` when the area constrains nothing (no radius, no city) — the
 *  caller must treat that as "no rows", NOT as "no filter". An empty filter
 *  here would turn a half-onboarded provider's feed into the global feed,
 *  which is the exact leak the strict-filter rules were added to close. */
export function serviceAreaWhere(area: ServiceArea): Prisma.ServiceRequestWhereInput | null {
  if (!area.countryCode) return null;
  const country: Prisma.ServiceRequestWhereInput = {
    OR: [
      { countryCode: area.countryCode },
      // Older requests have no promoted country. Keep these as candidates,
      // then apply the exact, trimmed country-label rule below. JSON equality
      // cannot reliably express that normalization and would hide valid legacy
      // rows before the authoritative predicate gets to see them.
      { countryCode: null },
    ],
  };
  const withCountry = (geo: Prisma.ServiceRequestWhereInput): Prisma.ServiceRequestWhereInput => ({
    AND: [country, geo],
  });
  const cityKeys = matchingCityKeys(area.countryCode, area.cityKey, area.cityId);
  const cityWhere: Prisma.ServiceRequestWhereInput | null = cityKeys.length
    ? { locationCityKey: cityKeys.length === 1 ? cityKeys[0] : { in: [...cityKeys] } }
    : null;
  if (usesRadiusMatching(area)) {
    const box = boundingBox({ lat: area.lat!, lng: area.lng! }, area.radiusKm!);

    // Longitude ranges are OR-ed: an antimeridian-crossing box is two disjoint
    // windows, and collapsing them to one min/max would select the whole globe
    // except the intended sliver.
    const lngFilter: Prisma.ServiceRequestWhereInput[] = box.lngRanges.map((r) => ({
      locationLng: { gte: r.minLng, lte: r.maxLng },
    }));

    const withinBox: Prisma.ServiceRequestWhereInput = {
      locationLat: { gte: box.minLat, lte: box.maxLat },
      ...(box.wholeWorldLng ? {} : { OR: lngFilter }),
      // NOT NULL is implied by the range bounds, but stating it lets the
      // planner use the index without evaluating the range against nulls.
      NOT: { locationLat: null },
    };

    // A geocoded provider ALSO sees same-city requests that were never
    // geocoded — ADR 0003's "request has no coords" row. Without this arm,
    // turning on radius matching would silently hide every request whose
    // address failed to geocode, which is a seeker-visible outage caused by a
    // provider-side setting.
    const cityFallback: Prisma.ServiceRequestWhereInput | null = cityWhere
      ? { locationLat: null, ...cityWhere }
      : null;

    return withCountry(cityFallback ? { OR: [withinBox, cityFallback] } : withinBox);
  }

  // No usable centre or radius → today's behaviour, unchanged: city equality.
  if (cityWhere) {
    return withCountry(cityWhere);
  }

  return null;
}

/** Enforce the exact country rule and drop the bounding box's corners.
 *
 *  The box is a square around a circle, so it over-selects by up to
 *  4/π − 1 ≈ 27% at the corners. This removes exactly those rows. Applying it
 *  in application code rather than SQL is safe in one direction only, and this
 *  is that direction: the SQL is a superset, so filtering here can only ever
 *  remove false positives.
 *
 *  Rows the provider matched by CITY fallback (no coordinates) are kept — they
 *  were never selected by distance and have no distance to check. */
export function filterByExactRadius<T>(
  area: ServiceArea,
  rows: T[],
  // Explicit projection rather than a structural constraint: database rows
  // carry the promoted column names (locationLat / locationLng), while the
  // pure predicate speaks in lat / lng. Passing the mapping in keeps the
  // geo module free of persistence naming.
  project: (row: T) => {
    lat: number | null;
    lng: number | null;
    countryCode?: string | null;
  },
): T[] {
  if (!area.countryCode) return [];
  const radius = usesRadiusMatching(area) ? clampRadiusKm(area.radiusKm!) : null;
  return rows.filter((row) => {
    const point = project(row);
    if (point.countryCode !== area.countryCode) return false;
    if (radius === null) return true;
    // The unrounded distance: the same value `matchServiceArea` decides on.
    const distance = exactDistanceKm({ lat: area.lat, lng: area.lng }, point);
    // Ungeocoded row → it came in through the city-fallback arm. Keep it.
    if (distance == null) return true;
    return distance <= radius;
  });
}

/** K05 — the radius feed's per-page query budget.
 *
 *  The box over-selects by 4/π on AVERAGE over uniformly spread rows, but a
 *  page sees whichever rows are newest. A fixed over-fetch cannot guarantee a
 *  full page, so the repository scans keyset batches until the page fills,
 *  the candidates run out, or this many queries are spent. In the last case
 *  it returns the last scanned id as a truthful continuation. See ADR 0003,
 *  addendum K05. */
export const SCAN_MAX_ROUNDS = 8;

/** Rows per scan batch: twice the page plus its look-ahead row, so a page
 *  with typical corner density fills in one query. The floor keeps small
 *  pages from issuing many tiny queries. The cap bounds the rows one query
 *  can hydrate. */
export function scanBatchSize(take: number): number {
  return Math.min(Math.max((take + 1) * 2, 50), 250);
}
