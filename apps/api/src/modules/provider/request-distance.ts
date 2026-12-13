import type { ProviderProfileSummary } from '@homeservicemarketplace/contracts';
import type { PrismaTx, ServiceRequest } from '@homeservicemarketplace/database';

import type { ProviderProfileRepository } from '../../infrastructure/persistence/bids/provider-profile.repository';
import { AppError } from '../../shared/errors/app-error';
import { providerCountry } from '../../shared/geo/market-pricing';
import { haversineKm, isValidCoordinate, type Coordinates } from '../../shared/geo/service-area';

type WorkArea = Pick<
  ProviderProfileSummary,
  | 'serviceAreaLat'
  | 'serviceAreaLng'
  | 'serviceAreaCity'
  | 'serviceAreaCityId'
  | 'serviceAreaCityCenter'
  | 'serviceAreaCountry'
  | 'serviceAreaCountryCode'
>;

export type DistanceOrigin = (Coordinates & { estimated: boolean }) | null;

/** Resolve once per page. The city reference is for display only and never
 * enters service-area matching, request visibility or permission checks. */
export async function resolveDistanceOrigin(
  profile: WorkArea,
  providers: Pick<ProviderProfileRepository, 'resolveOperatingCity'>,
  tx?: PrismaTx,
): Promise<DistanceOrigin> {
  const { serviceAreaLat: lat, serviceAreaLng: lng } = profile;
  if (lat != null || lng != null) {
    // A partial or malformed saved point needs review, not a silent fallback.
    return lat != null && lng != null && isValidCoordinate(lat, lng)
      ? { lat, lng, estimated: false }
      : null;
  }

  // Submit has already loaded and verified the city inside its transaction.
  // Reuse that result, including a known missing centre, with no second read.
  const center = profile.serviceAreaCityCenter;
  if (center !== undefined) {
    return center && isValidCoordinate(center.lat, center.lng)
      ? { lat: center.lat, lng: center.lng, estimated: true }
      : null;
  }

  const countryCode = providerCountry(profile);
  if (!countryCode || !profile.serviceAreaCity?.trim()) return null;
  try {
    const { latitude, longitude } = await providers.resolveOperatingCity(
      {
        countryCode,
        cityId: profile.serviceAreaCityId,
        city: profile.serviceAreaCity,
      },
      tx,
    );
    return latitude != null && longitude != null && isValidCoordinate(latitude, longitude)
      ? { lat: latitude, lng: longitude, estimated: true }
      : null;
  } catch (error) {
    // Unverified, ambiguous or retired cities cannot supply a reliable estimate.
    if (error instanceof AppError && error.code === 'VALIDATION_ERROR') return null;
    throw error;
  }
}

/** Use the same promoted point and rounding as the radius display. Preserve
 * legacy snapshots as a whole pair without ever mixing coordinate sources. */
export function requestPoint(
  request: Pick<ServiceRequest, 'locationLat' | 'locationLng' | 'addressSnapshot'>,
) {
  const { locationLat, locationLng, addressSnapshot } = request;
  const snapshot = (addressSnapshot ?? {}) as { lat?: number; lng?: number };
  const point =
    locationLat == null && locationLng == null
      ? { lat: snapshot.lat ?? null, lng: snapshot.lng ?? null }
      : { lat: locationLat, lng: locationLng };
  return isValidCoordinate(point.lat, point.lng) ? point : { lat: null, lng: null };
}

export function requestDistance(origin: DistanceOrigin, point: ReturnType<typeof requestPoint>) {
  if (!origin) return { distanceKm: null, estimatedDistanceKm: null };
  const km = haversineKm(origin, point);
  return origin.estimated
    ? { distanceKm: null, estimatedDistanceKm: km }
    : { distanceKm: km, estimatedDistanceKm: null };
}
