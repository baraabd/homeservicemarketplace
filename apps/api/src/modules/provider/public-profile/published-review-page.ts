import type { BidProviderReview } from '@homeservicemarketplace/contracts';
import type { PrismaTx } from '@homeservicemarketplace/database';
import { AppError } from '../../../shared/errors/app-error';
import { publicMarketplaceText } from '../../../shared/identity/marketplace-contact';

const REVIEW_PAGE_SIZE = 8;

/** Callers must separately authorize the profile. Never expose the private
 * paging anchor in an anonymous directory preview. */
export async function publishedReviewPage(
  db: PrismaTx,
  providerId: string,
  cursor?: string,
): Promise<{ reviews: BidProviderReview[]; nextCursor: string | null }> {
  const scope = { providerId, state: 'PUBLISHED' } as const;
  // A raw Prisma cursor can anchor the page on an unrelated customer's row.
  // Resolve the anchor within this provider's visible reviews before paging.
  const anchor = cursor
    ? await db.bookingReview.findFirst({
        where: { ...scope, id: cursor },
        select: { id: true, createdAt: true },
      })
    : null;
  if (cursor && !anchor) throw new AppError('VALIDATION_ERROR', 'Invalid review cursor.', 400);
  const rows = await db.bookingReview.findMany({
    where: {
      ...scope,
      ...(anchor
        ? {
            OR: [
              { createdAt: { lt: anchor.createdAt } },
              { createdAt: anchor.createdAt, id: { lt: anchor.id } },
            ],
          }
        : {}),
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: REVIEW_PAGE_SIZE + 1,
    select: { id: true, rating: true, comment: true, createdAt: true },
  });
  return {
    reviews: rows.slice(0, REVIEW_PAGE_SIZE).map((review) => ({
      rating: review.rating,
      comment: publicMarketplaceText(review.comment),
      createdAt: review.createdAt.toISOString(),
    })),
    nextCursor: rows.length > REVIEW_PAGE_SIZE ? rows[REVIEW_PAGE_SIZE - 1].id : null,
  };
}
