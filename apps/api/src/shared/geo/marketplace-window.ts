import type { ServiceArea } from './service-area';
import { isValidRadiusKm } from './service-area';

/** Capture one server clock instant for the whole page, including its
 * continuation scan. Private invitations share the approved area but not
 * the public-map embargo or the additional plan radius. */
export interface MarketplaceWindow {
  providerId: string;
  directBookingEnabled: boolean;
  canStart: boolean;
  canQueue: boolean;
  now: Date;
  mapDelayMinutes: number;
  maxRadiusKm: number | null;
}

export function publicMapArea(area: ServiceArea, access?: MarketplaceWindow): ServiceArea {
  if (access?.maxRadiusKm == null) return area;
  return {
    ...area,
    radiusKm: isValidRadiusKm(area.radiusKm)
      ? Math.min(area.radiusKm!, access.maxRadiusKm)
      : access.maxRadiusKm,
  };
}

export function publicCutoff(access: MarketplaceWindow): Date {
  return new Date(access.now.getTime() - access.mapDelayMinutes * 60_000);
}

export function visibleFrom(createdAt: Date, delayMinutes: number): Date {
  return new Date(createdAt.getTime() + delayMinutes * 60_000);
}

/** For notification dispatch. The delivery stage checks this instant again
 * under the provider lock before disclosing even a notification title. */
export function deliveryTime(
  request: { targetProviderId: string | null; scheduledAt: Date | null; createdAt: Date },
  access?: MarketplaceWindow,
): Date | null {
  if (!access) return request.targetProviderId ? null : request.createdAt;
  if (!access.canStart && !access.canQueue) return null;
  if (request.targetProviderId) {
    return access.directBookingEnabled && request.targetProviderId === access.providerId
      ? request.createdAt
      : null;
  }
  if (!access.canStart && !request.scheduledAt) return null;
  return visibleFrom(request.createdAt, access.mapDelayMinutes);
}
