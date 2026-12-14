import type { ProviderPortfolioItem } from '@homeservicemarketplace/contracts';

/** Pending photos can be previewed only by the owner through the authenticated reader.
 * Never fall back to a public image or another item's private path for them. */
export function ownerPortfolioImageUrl(
  item: Pick<ProviderPortfolioItem, 'id' | 'media' | 'moderationState'>,
): string | undefined {
  const url = item.media?.url;
  if (!url) return;
  if (item.moderationState === 'APPROVED') return url;
  if (
    item.moderationState === 'PENDING' &&
    item.id &&
    url === `/v1/me/provider/portfolio/${encodeURIComponent(item.id)}/media`
  ) {
    return url;
  }
}
