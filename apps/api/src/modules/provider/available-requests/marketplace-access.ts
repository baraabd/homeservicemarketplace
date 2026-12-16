import {
  includesPreBidChat,
  type AnnualPlan,
  type ProviderMapAccess,
} from '@homeservicemarketplace/contracts';
import type { PrismaTx } from '@homeservicemarketplace/database';
import type { MarketplaceWindow } from '../../../shared/geo/marketplace-window';
import {
  isAnnualMarket,
  resolveAnnualMarketplace,
  resolveAnnualPlans,
} from '../../annual-plans/annual-plan-resolver';
import { jobCapacity } from '../../bookings/job-capacity';
import { hasPaidMembership, paidMembershipHolders } from '../../money/entitlements/paid-membership';
import { eligibleSpecialties, feedCategoryScope } from './feed-category-scope';

interface ProviderScope {
  id: string;
  annualEnrolled?: boolean;
  serviceAreaCountryCode?: string | null;
  serviceAreaCountry?: string | null;
  primaryServiceCategoryId?: string | null;
  serviceCategories?: readonly { serviceCategoryId: string }[];
}

export interface MarketplaceAccess {
  plan: AnnualPlan;
  window: MarketplaceWindow;
  capacity: ReturnType<typeof jobCapacity>;
}

/** One bounded set of reads per page of fan-out, also used by both feeds
 * and bid submission (inside the latter's lifecycle transaction). */
export async function loadMapAccess(
  db: PrismaTx,
  profiles: readonly ProviderScope[],
  now = new Date(),
): Promise<Map<string, MarketplaceAccess>> {
  const ids = profiles.filter(isAnnualMarket).map((p) => p.id);
  const access = new Map<string, MarketplaceAccess>();
  if (ids.length === 0) return access;
  const { plans, counts } = await resolveAnnualMarketplace(db, ids, now);
  for (const id of ids) {
    const plan = plans.get(id);
    const jobs = counts.get(id);
    if (!plan || !jobs) throw new Error('Missing annual marketplace entitlements.');
    const capacity = jobCapacity(jobs, plan);
    const window: MarketplaceWindow = {
      providerId: id,
      directBookingEnabled: plan.directBookingEnabled,
      now,
      mapDelayMinutes: plan.mapDelayMinutes,
      maxRadiusKm: plan.maxRadiusKm,
      canStart: capacity.canStart,
      canQueue: capacity.canQueue,
    };
    access.set(id, { plan, window, capacity });
  }
  return access;
}

/**
 * A paid plan permits inquiries even when direct booking is disabled.
 * Annual markets must never fall back to another market's subscription.
 * Visible request and provider capability checks still apply independently.
 */
export async function canInquireBeforeBid(
  db: PrismaTx,
  profile: ProviderScope,
  access: MarketplaceAccess | undefined,
  now = new Date(),
): Promise<boolean> {
  if (isAnnualMarket(profile)) {
    return access?.window.providerId === profile.id && includesPreBidChat(access.plan);
  }
  return hasPaidMembership(db, profile.id, now);
}

/** An existing bid or booking is independent of map range, work capacity and
 * placement. Resolve the current messaging benefit once per market on the page. */
export async function messagingPlanHolders(
  db: PrismaTx,
  profiles: readonly ProviderScope[],
  now = new Date(),
): Promise<Set<string>> {
  const annual = new Set<string>();
  const other = new Set<string>();
  for (const profile of profiles) {
    (isAnnualMarket(profile) ? annual : other).add(profile.id);
  }
  const plans = await resolveAnnualPlans(db, [...annual], now);
  const holders = await paidMembershipHolders(db, [...other], now);
  for (const [id, plan] of plans) {
    if (includesPreBidChat(plan)) holders.add(id);
  }
  return holders;
}

export async function canMessageOnPlan(
  db: PrismaTx,
  profile: ProviderScope,
  now = new Date(),
): Promise<boolean> {
  if (!isAnnualMarket(profile)) return hasPaidMembership(db, profile.id, now);
  return (await messagingPlanHolders(db, [profile], now)).has(profile.id);
}

export function marketCategories(
  profile: ProviderScope,
  access: MarketplaceAccess | undefined,
  requested?: string | null,
) {
  const ids = (profile.serviceCategories ?? []).map((link) => link.serviceCategoryId);
  const effective = access
    ? eligibleSpecialties(ids, profile.primaryServiceCategoryId, access.plan.maxSpecialties)
    : ids;
  return feedCategoryScope(effective, requested);
}

export function toMapAccess(
  access: MarketplaceAccess,
  radiusKm: number | null,
  nextVisibleAt?: Date | null,
): ProviderMapAccess {
  const { capacity, plan } = access;
  return {
    plan: { nameAr: plan.nameAr, nameEn: plan.nameEn, maxRadiusKm: plan.maxRadiusKm },
    activeJobs: capacity.active,
    maxConcurrentActiveJobs: plan.maxConcurrentActiveJobs,
    queuedJobs: capacity.queued,
    maxScheduledJobs: plan.allowScheduledQueueWhenBusy ? plan.maxScheduledJobs : 0,
    canStart: capacity.canStart,
    canQueue: capacity.canQueue,
    mapDelayMinutes: plan.mapDelayMinutes,
    radiusKm,
    priorityAlerts: plan.priorityAlerts,
    directBookingEnabled: plan.directBookingEnabled,
    nextVisibleAt: nextVisibleAt?.toISOString() ?? null,
  };
}
