import type { Prisma } from '@homeservicemarketplace/database';
import {
  publicCutoff,
  publicMapArea,
  type MarketplaceWindow,
} from '../../../shared/geo/marketplace-window';
import { serviceAreaWhere } from '../../../shared/geo/service-area.sql';
import type { ServiceArea } from '../../../shared/geo/service-area';

/** Never make invitations public, even on legacy callers without a plan.
 * The surrounding query independently checks the approved operating area,
 * the category, request status, ownership and existing bids. */
export function marketplaceWindowWhere(
  area: ServiceArea,
  access: MarketplaceWindow | undefined,
  waiting = false,
): Prisma.ServiceRequestWhereInput {
  if (!access) return { targetProviderId: null };
  if (!access.canStart && !access.canQueue) return { id: { in: [] } };
  const cutoff = publicCutoff(access);
  const publicArea = serviceAreaWhere(publicMapArea(area, access));
  const map: Prisma.ServiceRequestWhereInput = {
    targetProviderId: null,
    createdAt: waiting ? { gt: cutoff, lte: access.now } : { lte: cutoff },
    ...(access.canStart ? {} : { scheduledAt: { not: null } }),
    ...(publicArea ?? { id: { in: [] } }),
  };
  if (waiting || !access.directBookingEnabled) return map;
  return { OR: [map, { targetProviderId: access.providerId }] };
}
