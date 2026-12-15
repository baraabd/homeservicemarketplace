import { Injectable } from '@nestjs/common';
import {
  ProviderCapability,
  type AddressSnapshot,
  type AnnualPlan,
  type CertifiedDirectoryPage,
  type CertifiedProvider,
  type ProviderDirectoryCardResponse,
  type PublicPortfolioImage,
} from '@homeservicemarketplace/contracts';
import type { Prisma, PrismaTx } from '@homeservicemarketplace/database';
import { NotificationRepository } from '../../infrastructure/persistence/notifications/notification.repository';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { TransactionRunner } from '../../infrastructure/prisma/transaction.runner';
import { isPortfolioStorageKey } from '../../infrastructure/storage/portfolio-storage-policy';
import { AppError } from '../../shared/errors/app-error';
import { explicitAddressCountry, providerCountry } from '../../shared/geo/market-pricing';
import { matchServiceArea, normaliseCityKey } from '../../shared/geo/service-area';
import { resolveWorkAreaCity } from '../../shared/geo/work-area-city';
import {
  isAnnualMarket,
  readAnnualPlans,
  resolveAnnualPlan,
  resolveAnnualPlans,
} from '../annual-plans/annual-plan-resolver';
import { annualSandboxEnabled } from '../annual-plans/annual-payment-mode';
import { billingKeys } from '../annual-plans/annual-plan-policy';
import {
  assignJobSlot,
  jobCapacity,
  readJobCapacity,
  readJobCounts,
} from '../bookings/job-capacity';
import { LIVE_PORTFOLIO_ASSET } from '../media/portfolio-media.service';
import { toServiceArea } from '../provider/available-requests/available-requests.service';
import { eligibleSpecialties } from '../provider/available-requests/feed-category-scope';
import { ProviderCapabilityService } from '../provider/capability/provider-capability.service';
import { buildPublicProfile } from '../provider/public-profile/public-profile-projection';

type Locale = 'ar' | 'en';
type DirectoryFilters = {
  group: 'craftsmen' | 'workshops';
  locale?: Locale;
  city?: string;
  cursor?: string;
};
type Tier = CertifiedProvider['tier'];
const PAGE_SIZE = 20;
const directoryFields = {
  id: true,
  userId: true,
  directoryHandle: true,
  displayName: true,
  initials: true,
  headline: true,
  bio: true,
  profileImageUrl: true,
  avatarUrl: true,
  serviceAreaCity: true,
  annualEnrolled: true,
  serviceAreaCountry: true,
  serviceAreaCountryCode: true,
  ratingAvg: true,
  reviewCount: true,
  completedJobs: true,
  primaryServiceCategoryId: true,
  serviceCategories: {
    select: {
      serviceCategory: {
        select: {
          id: true,
          labelAr: true,
          labelEn: true,
          isLeaf: true,
          isActive: true,
          deletedAt: true,
        },
      },
    },
  },
} satisfies Prisma.ProviderProfileSelect;
type Candidate = Prisma.ProviderProfileGetPayload<{ select: typeof directoryFields }>;

function specialties(profile: Candidate, plan: AnnualPlan, locale: Locale) {
  const categories = profile.serviceCategories.map((link) => link.serviceCategory);
  const approved = eligibleSpecialties(
    categories.map((c) => c.id),
    profile.primaryServiceCategoryId,
    plan.maxSpecialties,
  );
  const byId = new Map(categories.map((c) => [c.id, c]));
  return approved.flatMap((id) => {
    const category = byId.get(id);
    return category?.isActive && category.isLeaf && !category.deletedAt
      ? [{ id, label: locale === 'ar' ? category.labelAr || category.labelEn : category.labelEn }]
      : [];
  });
}

function unavailable() {
  return new AppError('NOT_FOUND', 'Directory provider unavailable.', 404);
}

/** Coarse indexed candidate query only. The annual resolver verifies actual
 * payment, period, and refund facts before a single entry leaves the API. */
function tierCandidates(
  tier: Tier,
  plans: AnnualPlan[],
  now: Date,
): Prisma.ProviderProfileWhereInput | null {
  const codes = plans.filter((plan) => plan.directoryTier === tier).map((plan) => plan.code);
  if (!codes.length) return null;
  if (codes.includes('basic')) return {};
  const paid = {
    providerSubscriptions: {
      some: {
        status: 'ACTIVE',
        planVersion: { planKey: { in: codes.map((code) => billingKeys[code]) } },
        periods: { some: { startsAt: { lte: now }, endsAt: { gt: now } } },
      },
    },
  } satisfies Prisma.ProviderProfileWhereInput;
  // The shared resolver still checks the latest decision before projection.
  if (!annualSandboxEnabled()) return paid;
  return {
    OR: [
      paid,
      {
        annualPlanSimulations: {
          some: {
            planCode: { in: codes },
            startsAt: { lte: now },
            endsAt: { gt: now },
          },
        },
      },
    ],
  };
}

@Injectable()
export class CertifiedDirectoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly capabilities: ProviderCapabilityService,
    private readonly transactions: TransactionRunner,
    private readonly notifications: NotificationRepository,
  ) {}

  private scope(): Prisma.ProviderProfileWhereInput {
    return {
      AND: [
        this.capabilities.marketplaceCandidateWhere(),
        // Paying never confers an identity credential.
        { verificationState: 'VERIFIED' },
        {
          OR: [
            { annualEnrolled: true },
            { serviceAreaCountryCode: 'SY' },
            { serviceAreaCountryCode: null },
          ],
        },
      ],
    };
  }

  async list(viewerId: string, filters: DirectoryFilters): Promise<CertifiedDirectoryPage> {
    const db = this.prisma.client;
    const plans = await readAnnualPlans(db);
    const now = new Date();
    const tiers: Tier[] =
      filters.group === 'workshops'
        ? ['certified_workshop']
        : ['certified_craftsman_plus', 'certified_craftsman'];
    const items: CertifiedProvider[] = [];
    const [page, after] = filters.cursor?.split(':') ?? ['0'];
    // Traverse high-priority candidates first, even across page boundaries.
    // The cursor contains a public handle only, never a private profile id.
    for (let i = Number(page); i < tiers.length; i++) {
      const tier = tiers[i];
      const candidates = tierCandidates(tier, plans, now);
      if (!candidates) continue;
      const city = filters.city?.trim();
      const rows = await db.providerProfile.findMany({
        where: {
          AND: [this.scope(), candidates],
          userId: { not: viewerId },
          ...(city ? { serviceAreaCity: { contains: city, mode: 'insensitive' } } : {}),
          ...(i === Number(page) && after ? { directoryHandle: { gt: after } } : {}),
        },
        orderBy: { directoryHandle: 'asc' },
        take: PAGE_SIZE + 1,
        select: directoryFields,
      });
      const chunk = rows.slice(0, PAGE_SIZE);
      for (const entry of await this.project(chunk, filters.locale ?? 'ar', now)) {
        if (entry.tier !== tier) continue;
        items.push(entry);
        if (
          items.length === PAGE_SIZE &&
          (rows.length > chunk.length ||
            entry.handle !== chunk[chunk.length - 1].directoryHandle ||
            i + 1 < tiers.length)
        ) {
          return { items, nextCursor: i + ':' + entry.handle };
        }
      }
      if (rows.length > PAGE_SIZE) {
        return { items, nextCursor: i + ':' + chunk[chunk.length - 1].directoryHandle };
      }
    }
    return { items, nextCursor: null };
  }

  private async project(
    rows: Candidate[],
    locale: Locale,
    now: Date,
  ): Promise<CertifiedProvider[]> {
    if (!rows.length) return [];
    const db = this.prisma.client;
    const ids = rows.map((row) => row.id);
    const [allowed, plans, counts] = await Promise.all([
      this.capabilities.holdersAmong(
        rows.flatMap((row) => (row.userId ? [row.userId] : [])),
        ProviderCapability.SubmitBid,
      ),
      resolveAnnualPlans(db, ids, now),
      readJobCounts(db, ids),
    ]);
    const result: CertifiedProvider[] = [];
    for (const row of rows) {
      const plan = plans.get(row.id);
      if (
        !plan ||
        !row.userId ||
        !allowed.has(row.userId) ||
        !isAnnualMarket(row) ||
        plan.directoryTier === 'none'
      )
        continue;
      const approved = specialties(row, plan, locale);
      if (!approved.length) continue;
      const capacity = jobCapacity(counts.get(row.id)!, plan);
      result.push({
        handle: row.directoryHandle,
        tier: plan.directoryTier,
        planName: locale === 'ar' ? plan.nameAr : plan.nameEn,
        directBookingEnabled: plan.directBookingEnabled,
        availability: capacity.canStart ? 'available' : capacity.canQueue ? 'queue' : 'full',
        specialties: approved,
        profile: buildPublicProfile({
          displayName: row.displayName,
          initials: row.initials,
          avatarUrl: row.profileImageUrl ?? row.avatarUrl,
          headline: row.headline,
          bio: row.bio,
          serviceAreaCity: row.serviceAreaCity,
          serviceAreaCountry: row.serviceAreaCountry,
          ratingAvg: row.ratingAvg,
          reviewCount: row.reviewCount,
          completedJobs: row.completedJobs,
          verified: true,
          approvedPortfolio: [],
          approvedServices: approved.map((s) => s.label),
        }),
      });
    }
    return result;
  }

  async profile(viewerId: string, handle: string, locale: Locale): Promise<CertifiedProvider> {
    const db = this.prisma.client;
    const row = await db.providerProfile.findFirst({
      where: { ...this.scope(), directoryHandle: handle },
      select: directoryFields,
    });
    if (!row) throw unavailable();
    const [entry] = await this.project([row], locale, new Date());
    if (!entry) throw unavailable();
    const plan = await resolveAnnualPlan(db, row.id);
    if (plan.directoryTier !== entry.tier) throw unavailable();
    entry.directBookingEnabled = entry.directBookingEnabled && row.userId !== viewerId;
    entry.profile.portfolio = await this.portfolio(row.id, plan.maxPortfolioItems);
    return entry;
  }

  private async portfolio(id: string, limit: number): Promise<PublicPortfolioImage[]> {
    if (limit <= 0) return [];
    const rows = await this.prisma.client.providerPortfolioItem.findMany({
      where: {
        providerProfileId: id,
        deletedAt: null,
        moderationState: 'APPROVED',
        mediaAsset: LIVE_PORTFOLIO_ASSET,
      },
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
      take: limit,
      select: { title: true, description: true, mediaAsset: { select: { storageKey: true } } },
    });
    return rows
      .filter((row) => isPortfolioStorageKey(row.mediaAsset.storageKey))
      .map((row) => ({
        title: row.title,
        description: row.description,
        url: '/v1/media/files/' + row.mediaAsset.storageKey,
      }));
  }

  async card(userId: string): Promise<ProviderDirectoryCardResponse> {
    const db = this.prisma.client;
    const row = await db.providerProfile.findFirst({
      where: { ...this.scope(), userId },
      select: directoryFields,
    });
    if (
      !row ||
      !isAnnualMarket(row) ||
      !(await this.capabilities.can(userId, ProviderCapability.SubmitBid))
    )
      return { handle: null };
    const plan = await resolveAnnualPlan(db, row.id);
    return {
      handle:
        plan.qrCardEnabled && plan.directoryTier !== 'none' && specialties(row, plan, 'ar').length
          ? row.directoryHandle
          : null,
    };
  }

  async assertReplay(
    targetId: string | null,
    handle: string | undefined,
    db: PrismaTx = this.prisma.client,
  ) {
    if (!handle && !targetId) return;
    if (
      targetId &&
      handle &&
      (await db.providerProfile.findFirst({
        where: { id: targetId, directoryHandle: handle },
        select: { id: true },
      }))
    )
      return;
    throw new AppError('CONFLICT', 'A previous submission has a different audience.', 409);
  }

  /** A direct invitation is a private request for one quote. It never
   * reserves capacity before the customer agrees to the quoted price. */
  async resolveTarget(
    db: PrismaTx,
    customerId: string,
    target: { handle: string } | { id: string },
    categoryId: string | null,
    address: AddressSnapshot,
  ) {
    const where = 'handle' in target ? { directoryHandle: target.handle } : { id: target.id };
    const initial = await db.providerProfile.findFirst({ where, select: { userId: true } });
    if (
      !initial?.userId ||
      initial.userId === customerId ||
      !(await this.capabilities.canInTransaction(initial.userId, ProviderCapability.SubmitBid, db))
    )
      throw unavailable();
    const provider = await db.providerProfile.findFirst({
      where: { ...this.scope(), ...where, userId: initial.userId },
      select: {
        ...directoryFields,
        serviceAreaLat: true,
        serviceAreaLng: true,
        serviceAreaRadiusKm: true,
        serviceAreaCityKey: true,
        serviceAreaCityId: true,
      },
    });
    if (!provider || !isAnnualMarket(provider)) throw unavailable();
    const plan = await resolveAnnualPlan(db, provider.id);
    if (
      plan.directoryTier === 'none' ||
      !plan.directBookingEnabled ||
      !categoryId ||
      !specialties(provider, plan, 'ar').some((s) => s.id === categoryId)
    )
      throw unavailable();
    // A provider with an invalid or retired operating city cannot submit
    // quotes. Refuse the invitation before disclosing the customer's brief.
    const countryCode = providerCountry(provider);
    if (!countryCode || !provider.serviceAreaCity) throw unavailable();
    try {
      await resolveWorkAreaCity(db, {
        countryCode,
        cityId: provider.serviceAreaCityId,
        city: provider.serviceAreaCity,
      });
    } catch (error) {
      if (error instanceof AppError) throw unavailable();
      throw error;
    }
    if (
      !matchServiceArea(toServiceArea(provider, null), {
        lat: address.lat ?? null,
        lng: address.lng ?? null,
        cityKey: normaliseCityKey(address.cityKey ?? address.city),
        countryCode: explicitAddressCountry(address.country),
      }).matches
    )
      throw new AppError('VALIDATION_ERROR', 'Address outside provider work area.', 400, {
        reason: 'DIRECT_OUTSIDE_AREA',
      });
    const slot = assignJobSlot(await readJobCapacity(db, provider.id, plan), false, true);
    return { id: provider.id, mode: slot === 'active' ? 'immediate_active' : 'queued_while_busy' };
  }

  /** A refusal closes only this private invitation. It never republishes
   * the customer's brief or invalidates a quote that has already been sent. */
  async decline(userId: string, requestId: string): Promise<void> {
    await this.transactions.run(async (db) => {
      const [row] = await db.$queryRaw<{ seekerUserId: string }[]>`
        SELECT r."seekerUserId" FROM "ServiceRequest" r
        JOIN "ProviderProfile" p ON p.id = r."targetProviderId"
        WHERE r.id = ${requestId} AND p."userId" = ${userId}
          AND p."deletedAt" IS NULL AND r."deletedAt" IS NULL
          AND r.status = 'OPEN_FOR_BIDS' FOR UPDATE OF r`;
      if (
        !row ||
        !(await this.capabilities.canInTransaction(userId, ProviderCapability.SubmitBid, db))
      )
        throw unavailable();
      const changed = await db.serviceRequest.updateMany({
        where: {
          id: requestId,
          status: 'OPEN_FOR_BIDS',
          bids: { none: { deletedAt: null, status: { not: 'WITHDRAWN' } } },
        },
        data: { status: 'CANCELLED' },
      });
      if (!changed.count) throw new AppError('CONFLICT', 'An offer has already been sent.', 409);
      await db.serviceRequestEvent.create({
        data: {
          requestId,
          actorUserId: userId,
          type: 'REQUEST_CANCELLED',
          metadata: { reason: 'DIRECT_REQUEST_DECLINED' },
        },
      });
      await this.notifications.create(
        {
          userId: row.seekerUserId,
          type: 'SYSTEM',
          resourceType: 'REQUEST',
          resourceId: requestId,
          title: 'تعذّر قبول طلبك المباشر',
          body: 'يمكنك اختيار مهني آخر من الدليل.',
          deepLink: '/home/directory',
        },
        db,
      );
    });
  }
}
