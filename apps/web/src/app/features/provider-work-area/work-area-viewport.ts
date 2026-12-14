import type { ProviderWorkAreaCity, SupportedMarketView } from '@homeservicemarketplace/contracts';

export type ServiceAreaBounds = NonNullable<SupportedMarketView['bounds']>;
export interface ServiceAreaPoint {
  lat: number;
  lng: number;
}

export function outsideMarket(point: ServiceAreaPoint, bounds?: ServiceAreaBounds | null) {
  return (
    !!bounds &&
    (point.lat < bounds.south ||
      point.lat > bounds.north ||
      point.lng < bounds.west ||
      point.lng > bounds.east)
  );
}

export function cityCenter(
  { lat, lng }: Pick<ProviderWorkAreaCity, 'lat' | 'lng'>,
  bounds?: ServiceAreaBounds | null,
): ServiceAreaPoint | null {
  if (
    lat == null ||
    lng == null ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    Math.abs(lat) > 90 ||
    Math.abs(lng) > 180 ||
    outsideMarket({ lat, lng }, bounds)
  ) {
    return null;
  }
  return { lat, lng };
}

/** For markets without published bounds, frame the active cities for this country.
 * This extent is only a camera fallback. It must never restrict a provider's pin. */
export function catalogExtent(cities: readonly ProviderWorkAreaCity[]): ServiceAreaBounds | null {
  return cities.reduce<ServiceAreaBounds | null>((extent, city) => {
    const center = cityCenter(city);
    if (!center) return extent;
    const { lat, lng } = center;
    return {
      south: Math.min(extent?.south ?? lat, lat),
      west: Math.min(extent?.west ?? lng, lng),
      north: Math.max(extent?.north ?? lat, lat),
      east: Math.max(extent?.east ?? lng, lng),
    };
  }, null);
}
