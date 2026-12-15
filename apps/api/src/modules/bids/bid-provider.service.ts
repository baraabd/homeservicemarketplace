import { Injectable } from '@nestjs/common';
import { ADMIN_SETTINGS_SCHEMA, type BidProviderResponse } from '@homeservicemarketplace/contracts';
import type { PrismaTx } from '@homeservicemarketplace/database';
import { capabilityInclude } from '../../infrastructure/persistence/provider/provider-capability.query';
import { TransactionRunner } from '../../infrastructure/prisma/transaction.runner';
import { AppError } from '../../shared/errors/app-error';
import { publicMarketplaceText } from '../../shared/identity/marketplace-contact';
import { isAnnualMarket, resolveAnnualPlan } from '../annual-plans/annual-plan-resolver';
import { ProviderCapabilityService } from '../provider/capability/provider-capability.service';
import { yearsSince } from '../provider/onboarding/provider-onboarding.policy';
import { PORTFOLIO_MAX_ITEMS_KEY } from '../provider/portfolio/portfolio-policy';
import {
  approvedPortfolio,
  marketplaceProfile,
  marketplaceProfileFields,
  specialties,
} from '../provider/public-profile/marketplace-profile';
import { canAccessBidProvider } from './bid-provider-access';

const REVIEW_PAGE_SIZE = 8;
// Platform limits cap new uploads. Lowering a limit does not remove existing
// publications. Annual markets also cap the displayed gallery by current plan.
const MAX_GALLERY_SIZE =
  ADMIN_SETTINGS_SCHEMA.find((item) => item.key === PORTFOLIO_MAX_ITEMS_KEY)?.max ?? 0;

@Injectable()
export class BidProviderService {
  constructor(
    private readonly transactions: TransactionRunner,
    private readonly capabilities: ProviderCapabilityService,
  ) {}

  get(
    seekerUserId: string,
    requestId: string,
    bidId: string,
    locale: 'ar' | 'en',
    cursor?: string,
  ): Promise<BidProviderResponse> {
    // The moderation state, R11 reputation aggregates and review page must be
    // read from the same snapshot, including on every continuation request.
    return this.transactions.run(
      async (db) => {
        const now = new Date();
        const bid = await db.bid.findFirst({
          where: {
            id: bidId,
            requestId,
            deletedAt: null,
            request: { seekerUserId, deletedAt: null },
          },
          select: {
            status: true,
            request: { select: { status: true } },
            provider: {
              select: {
                ...marketplaceProfileFields,
                ...capabilityInclude(now),
                status: true,
                deletedAt: true,
                onboardingState: true,
                standingState: true,
                yearsOfExperience: true,
                professionSince: true,
              },
            },
          },
        });
        if (
          !bid ||
          !canAccessBidProvider(this.capabilities, bid, seekerUserId, bid.request.status)
        ) {
          throw new AppError('NOT_FOUND', 'Bid profile unavailable.', 404);
        }

        const provider = bid.provider;
        const plan = isAnnualMarket(provider)
          ? await resolveAnnualPlan(db, provider.id, now)
          : null;
        const approved = specialties(provider, plan, locale);
        const gallery = await approvedPortfolio(
          db,
          provider,
          plan?.maxPortfolioItems ?? MAX_GALLERY_SIZE,
        );
        const lastCompletedAt = await latestCompletion(db, provider.id);
        const experience =
          provider.yearsOfExperience ??
          (provider.professionSince ? yearsSince(provider.professionSince, now) : null);
        return {
          profile: marketplaceProfile(provider, approved, gallery),
          yearsOfExperience: experience !== null && experience >= 0 ? experience : null,
          lastCompletedAt,
          ...(await reviewPage(db, provider.id, cursor)),
        };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }
}

// Take the maximum completion time, not the most recently edited booking.
// Older imported jobs may have neither an execution nor a lifecycle event.
async function latestCompletion(db: PrismaTx, providerId: string): Promise<string | null> {
  const [last] = await db.$queryRaw<{ completedAt: Date | null }[]>`
    SELECT MAX(COALESCE(x."completedAt", (
      SELECT MAX(e."createdAt") FROM "BookingEvent" e
      WHERE e."bookingId" = b.id AND e.type = 'BOOKING_STATUS_CHANGED'
        AND e.metadata->>'to' = 'COMPLETED'
    ), b."updatedAt")) AS "completedAt"
    FROM "Booking" b
    LEFT JOIN "JobExecution" x ON x."bookingId" = b.id
    WHERE b."providerId" = ${providerId} AND b.status = 'COMPLETED' AND b."deletedAt" IS NULL
  `;
  return last.completedAt?.toISOString() ?? null;
}

async function reviewPage(
  db: PrismaTx,
  providerId: string,
  cursor?: string,
): Promise<Pick<BidProviderResponse, 'reviews' | 'nextCursor'>> {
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
