import type {
  ProviderProfileSummary,
  ProviderServiceCategoryRef,
} from '@homeservicemarketplace/contracts';

import type { ProviderProfileWithCategories } from '../../infrastructure/persistence/bids/provider-profile.repository';
import { isQuotableMarket } from '../requests/service-market';
import {
  canonicalCountryName,
  marketPrice,
  providerCountry,
} from '../../shared/geo/market-pricing';

// Single wire mapper for a provider profile.
//
// Lives here rather than inside ProviderService so the onboarding service and
// any future provider surface map the row IDENTICALLY. Duplicating it is how
// one endpoint starts leaking a column another one hides.
//
// The wire shape deliberately omits `userId`, soft-delete columns, and raw
// timestamps, so a future schema change cannot accidentally widen it.
export function toProviderProfileSummary(
  row: ProviderProfileWithCategories,
): ProviderProfileSummary {
  const city = row.operatingCity;
  const country = providerCountry(row);
  const verified =
    !!city?.isActive &&
    city.countryCode === country &&
    [
      city.cityKey,
      city.labelEn.toLowerCase(),
      city.labelAr.toLowerCase(),
      ...city.aliases,
    ].includes(row.serviceAreaCity?.trim().toLowerCase() ?? '');
  const price = marketPrice(country);
  const categories: ProviderServiceCategoryRef[] = row.serviceCategories.map((link) => ({
    id: link.serviceCategory.id,
    slug: link.serviceCategory.slug,
    labelEn: link.serviceCategory.labelEn,
    labelAr: link.serviceCategory.labelAr,
    icon: link.serviceCategory.icon,
  }));
  return {
    publicCode: row.publicCode,
    id: row.id,
    displayName: row.displayName,
    initials: row.initials,
    // Match the customer directory and public profile projection.
    avatarUrl: row.profileImageUrl ?? row.avatarUrl,
    bio: row.bio,
    headline: row.headline,
    phoneNumber: row.phoneNumber,
    ratingAvg: row.ratingAvg,
    reviewCount: row.reviewCount,
    completedJobs: row.completedJobs,
    verified: row.verified,
    topPro: row.topPro,
    ...(row.programRewards?.some((grant) => grant.kind === 'FOUNDER') && { founder: true }),
    availability: row.availability,
    status: row.status,
    serviceAreaCity: row.serviceAreaCity,
    serviceAreaCityId: verified ? city!.id : (row.serviceAreaCityId ?? null),
    serviceAreaValidation: verified ? 'VERIFIED' : 'REVIEW_REQUIRED',
    serviceAreaCityCenter:
      verified && city?.latitude != null && city.longitude != null
        ? { lat: city.latitude, lng: city.longitude }
        : null,
    pricing: !country
      ? { status: 'UNAVAILABLE', reason: 'OPERATING_COUNTRY_REQUIRED' }
      : !verified
        ? { status: 'UNAVAILABLE', reason: 'WORK_AREA_REVIEW_REQUIRED' }
        : price && isQuotableMarket(price)
          ? { status: 'AVAILABLE', ...price }
          : { status: 'UNAVAILABLE', reason: 'MARKET_PRICING_UNAVAILABLE' },
    serviceAreaCountry: canonicalCountryName(country) ?? row.serviceAreaCountry,
    serviceAreaCountryCode: country,
    ...(row.annualEnrolled && { annualEnrolled: true }),
    serviceAreaRevision: row.serviceAreaRevision ?? 0,
    serviceAreaLat: row.serviceAreaLat,
    serviceAreaLng: row.serviceAreaLng,
    serviceAreaRadiusKm: row.serviceAreaRadiusKm,
    serviceCategories: categories,
    // Always present, empty array included. The repository's shared include
    // already filters to live PENDING rows, so a superseded duplicate never
    // shows up here as a second identical chip.
    pendingCategories: row.categoryApplications.map((application) => ({
      id: application.serviceCategory.id,
      slug: application.serviceCategory.slug,
      labelEn: application.serviceCategory.labelEn,
      labelAr: application.serviceCategory.labelAr,
      icon: application.serviceCategory.icon,
    })),
    // Phase 4 — onboarding lifecycle stamps. `submittedForReviewAt` is what
    // separates "a complete application is queued" from "someone pressed
    // Upgrade"; `rejectionReason` is surfaced so a REJECTED provider is told
    // what to fix instead of seeing a generic account-problem message.
    submittedForReviewAt: row.submittedForReviewAt ? row.submittedForReviewAt.toISOString() : null,
    reviewedAt: row.reviewedAt ? row.reviewedAt.toISOString() : null,
    rejectionReason: row.rejectionReason ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
