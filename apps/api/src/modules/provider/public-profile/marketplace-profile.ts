import {
  PROVIDER_PORTFOLIO_CONTENT_TYPES,
  type AnnualPlan,
  type PublicPortfolioImage,
} from '@homeservicemarketplace/contracts';
import type { Prisma, PrismaTx } from '@homeservicemarketplace/database';
import { isPortfolioStorageKey } from '../../../infrastructure/storage/portfolio-storage-policy';
import { publicMarketplaceText } from '../../../shared/identity/marketplace-contact';
import { LIVE_PORTFOLIO_ASSET } from '../../media/portfolio-media.service';
import { eligibleSpecialties } from '../available-requests/feed-category-scope';
import { publicProviderIdentity } from './marketplace-identity';
import { founderBadge } from '../../../infrastructure/persistence/provider/founder-badge';
import { buildPublicProfile } from './public-profile-projection';

// An authorized bid and a directory listing have different admission rules,
// but expose the same public profile. Neither reads the private onboarding draft.
export const marketplaceProfileFields = {
  id: true,
  userId: true,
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
  verificationState: true,
  programRewards: founderBadge,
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
type Profile = Prisma.ProviderProfileGetPayload<{ select: typeof marketplaceProfileFields }>;

export function specialties(
  profile: Profile,
  plan: Pick<AnnualPlan, 'maxSpecialties'> | null,
  locale: 'ar' | 'en',
) {
  const categories = profile.serviceCategories.map((link) => link.serviceCategory);
  const approved = eligibleSpecialties(
    categories.map((c) => c.id),
    profile.primaryServiceCategoryId,
    plan?.maxSpecialties ?? null,
  );
  const byId = new Map(categories.map((c) => [c.id, c]));
  return approved.flatMap((id) => {
    const category = byId.get(id);
    return category?.isActive && category.isLeaf && !category.deletedAt
      ? [{ id, label: locale === 'ar' ? category.labelAr || category.labelEn : category.labelEn }]
      : [];
  });
}

export function marketplaceProfile(
  row: Profile,
  approved: readonly { label: string }[],
  portfolio: PublicPortfolioImage[] = [],
) {
  return buildPublicProfile({
    ...publicProviderIdentity(row),
    headline: publicMarketplaceText(row.headline),
    bio: publicMarketplaceText(row.bio),
    serviceAreaCity: publicMarketplaceText(row.serviceAreaCity),
    serviceAreaCountry: publicMarketplaceText(row.serviceAreaCountry),
    ratingAvg: row.ratingAvg,
    reviewCount: row.reviewCount,
    completedJobs: row.completedJobs,
    verified: row.verificationState === 'VERIFIED',
    founder: row.programRewards?.length > 0,
    approvedPortfolio: portfolio,
    approvedServices: approved.map((s) => s.label),
  });
}

export async function approvedPortfolio(
  db: PrismaTx,
  profile: Pick<Profile, 'id' | 'userId'>,
  limit: number,
): Promise<PublicPortfolioImage[]> {
  if (limit <= 0 || !profile.userId) return [];
  const rows = await db.providerPortfolioItem.findMany({
    where: {
      providerProfileId: profile.id,
      deletedAt: null,
      moderationState: 'APPROVED',
      publicationRightAckAt: { not: null },
      mediaAsset: {
        ...LIVE_PORTFOLIO_ASSET,
        ownerUserId: profile.userId,
        declaredMimeType: { in: [...PROVIDER_PORTFOLIO_CONTENT_TYPES] },
        verificationCaseId: null,
        verificationDocument: null,
        serviceRequestId: null,
      },
    },
    orderBy: [{ position: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    take: limit,
    select: { title: true, description: true, mediaAsset: { select: { storageKey: true } } },
  });
  return rows
    .filter(({ mediaAsset }) => isPortfolioStorageKey(mediaAsset.storageKey))
    .map((row) => ({
      title: publicMarketplaceText(row.title),
      description: publicMarketplaceText(row.description),
      url:
        '/v1/media/files/' + row.mediaAsset.storageKey.split('/').map(encodeURIComponent).join('/'),
    }));
}
