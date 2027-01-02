import { Injectable } from '@nestjs/common';
import { ProviderCapability, SERVICE_SPECIALTIES } from '@homeservicemarketplace/contracts';
import type { NeighborhoodSeoPage, Prisma, PrismaTx } from '@homeservicemarketplace/database';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { resolveAnnualPlans } from '../annual-plans/annual-plan-resolver';
import { eligibleSpecialties } from '../provider/available-requests/feed-category-scope';
import { ProviderCapabilityService } from '../provider/capability/provider-capability.service';

// City keys are not globally unique. Only enable the reviewed Syrian catalog row.
const PILOT_CITY = { id: 'geonames-170063', cityKey: 'aleppo', countryCode: 'SY' };
const SERVICE_SLUGS = new Set<string>(SERVICE_SPECIALTIES.map((service) => service.slug));
const PROFILE_BATCH = 250;

/** Internal editorial data. Only the public document projection may leave the server. */
export interface NeighborhoodCatalogEntry extends NeighborhoodSeoPage {
  citySlug: string;
  cityAr: string;
  cityEn: string;
  neighborhoodSlug: string;
  neighborhoodAr: string;
  neighborhoodEn: string;
  aliases: string[];
  serviceSlug: string | null;
  serviceAr: string | null;
  serviceEn: string | null;
  isActive: boolean;
  verifiedProviderCount: number;
  hasUniqueLocalContent: boolean;
}

const categoryFields = {
  id: true,
  slug: true,
  isLeaf: true,
  isActive: true,
  deletedAt: true,
} satisfies Prisma.ServiceCategorySelect;
type Category = Prisma.ServiceCategoryGetPayload<{ select: typeof categoryFields }>;

function isSelectable(category: Category) {
  return (
    category.isActive && category.isLeaf && !category.deletedAt && SERVICE_SLUGS.has(category.slug)
  );
}

function normalize(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/[\p{M}ـ]/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

// A template varying only by location, service, diacritics or punctuation is still a duplicate.
// Human approval and minimum content requirements are independent policy checks.
function markUniqueContent(entries: NeighborhoodCatalogEntry[], now: Date) {
  const counts = new Map<string, number>();
  const candidates = new Map<NeighborhoodCatalogEntry, string>();
  for (const entry of entries) {
    if (!entry.isPublished || entry.removedAt || !entry.publishedAt || entry.publishedAt > now)
      continue;
    let signature = normalize(entry.contentAr);
    for (const term of [entry.neighborhoodAr, entry.cityAr, entry.serviceAr]) {
      if (term) signature = signature.replaceAll(normalize(term), ' ');
    }
    signature = normalize(signature);
    if (!signature) continue;
    candidates.set(entry, signature);
    counts.set(signature, (counts.get(signature) ?? 0) + 1);
  }
  for (const [entry, signature] of candidates) {
    entry.hasUniqueLocalContent = counts.get(signature) === 1;
  }
}

type Coverage = Map<string, Map<string | null, number>>;

@Injectable()
export class NeighborhoodCatalogService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly capabilities: ProviderCapabilityService,
  ) {}

  async load(city?: string): Promise<NeighborhoodCatalogEntry[]> {
    if (city !== undefined && city !== PILOT_CITY.cityKey) return [];
    return this.prisma.client.$transaction(
      async (db) => {
        const now = new Date();
        const pages = await db.neighborhoodSeoPage.findMany({
          where: { neighborhood: { district: { city: PILOT_CITY } } },
          orderBy: { id: 'asc' },
          include: {
            neighborhood: {
              select: {
                labelAr: true,
                labelEn: true,
                isActive: true,
                district: {
                  select: {
                    isActive: true,
                    city: {
                      select: { cityKey: true, labelAr: true, labelEn: true, isActive: true },
                    },
                  },
                },
                seoRoutes: {
                  where: { cityId: PILOT_CITY.id },
                  select: { neighborhoodSlug: true, isCurrent: true },
                  orderBy: { neighborhoodSlug: 'asc' },
                },
              },
            },
            serviceCategory: { select: { ...categoryFields, labelAr: true, labelEn: true } },
          },
        });
        if (!pages.length) return [];
        const ids = [...new Set(pages.map((page) => page.neighborhoodId))];
        const coverage = await this.coverage(db, ids, now);
        const entries: NeighborhoodCatalogEntry[] = [];
        for (const { neighborhood, serviceCategory, ...page } of pages) {
          const { district, seoRoutes } = neighborhood;
          const current = seoRoutes.find((route) => route.isCurrent);
          if (!current || (serviceCategory && !SERVICE_SLUGS.has(serviceCategory.slug))) continue;
          const isActive =
            neighborhood.isActive &&
            district.isActive &&
            district.city.isActive &&
            (!serviceCategory || isSelectable(serviceCategory));
          entries.push({
            ...page,
            citySlug: district.city.cityKey,
            cityAr: district.city.labelAr,
            cityEn: district.city.labelEn,
            neighborhoodSlug: current.neighborhoodSlug,
            neighborhoodAr: neighborhood.labelAr,
            neighborhoodEn: neighborhood.labelEn,
            aliases: seoRoutes
              .filter((route) => !route.isCurrent)
              .map((route) => route.neighborhoodSlug),
            serviceSlug: serviceCategory?.slug ?? null,
            serviceAr: serviceCategory?.labelAr ?? null,
            serviceEn: serviceCategory?.labelEn ?? null,
            isActive,
            verifiedProviderCount: isActive
              ? (coverage.get(page.neighborhoodId)?.get(page.serviceCategoryId) ?? 0)
              : 0,
            hasUniqueLocalContent: false,
          });
        }
        markUniqueContent(entries, now);
        return entries;
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }

  /** Count explicit neighborhood coverage only. City/district coverage and booking
   * hints cannot establish a match. One distinct account counts once per page. */
  private async coverage(db: PrismaTx, ids: string[], now: Date): Promise<Coverage> {
    const coverage: Coverage = new Map();
    const area = { neighborhoodId: { in: ids } };
    let after: string | undefined;
    for (;;) {
      const profiles = await db.providerProfile.findMany({
        where: {
          AND: [this.capabilities.marketplaceCandidateWhere(now)],
          status: 'ACTIVE',
          verificationState: 'VERIFIED',
          serviceAreaCityId: PILOT_CITY.id,
          serviceAreaCountryCode: PILOT_CITY.countryCode,
          serviceAreas: { some: area },
          ...(after ? { id: { gt: after } } : {}),
        },
        orderBy: { id: 'asc' },
        take: PROFILE_BATCH,
        select: {
          id: true,
          userId: true,
          primaryServiceCategoryId: true,
          serviceAreas: { where: area, select: { neighborhoodId: true } },
          serviceCategories: { select: { serviceCategory: { select: categoryFields } } },
        },
      });
      if (!profiles.length) break;
      const users = profiles.flatMap((p) => (p.userId ? [p.userId] : []));
      const holders = await this.capabilities.holdersAmong(users, ProviderCapability.SubmitBid, db);
      const eligible = profiles.filter((p) => p.userId && holders.has(p.userId));
      if (eligible.length) {
        // All Syrian accounts use annual plans. Apply their cap before narrowing to active leaves.
        const plans = await resolveAnnualPlans(
          db,
          eligible.map((p) => p.id),
          now,
        );
        for (const profile of eligible) {
          const plan = plans.get(profile.id);
          if (!plan) continue;
          const categories = profile.serviceCategories.map((link) => link.serviceCategory);
          const allowed = eligibleSpecialties(
            categories.map((c) => c.id),
            profile.primaryServiceCategoryId,
            plan.maxSpecialties,
          );
          const active = categories.filter((c) => allowed.includes(c.id) && isSelectable(c));
          if (!active.length) continue;
          const locations = new Set(profile.serviceAreas.map((link) => link.neighborhoodId));
          for (const location of locations) {
            if (!location) continue;
            const counts = coverage.get(location) ?? new Map<string | null, number>();
            counts.set(null, (counts.get(null) ?? 0) + 1);
            for (const category of active) {
              counts.set(category.id, (counts.get(category.id) ?? 0) + 1);
            }
            coverage.set(location, counts);
          }
        }
      }
      if (profiles.length < PROFILE_BATCH) break;
      after = profiles[profiles.length - 1].id;
    }
    return coverage;
  }
}
