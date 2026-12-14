import { Prisma, type PrismaTx } from '@homeservicemarketplace/database';

/**
 * Both entry points hold the owner's profile lock. A new, attached image
 * satisfies only an earlier optional photo reminder. Replaying a successful
 * upload or refreshing the draft must not advance its version a second time.
 */
export async function resolvePortfolioReminder(
  tx: PrismaTx,
  providerProfileId: string,
  photoCreatedAt: Date,
): Promise<void> {
  const resolved = await tx.providerOnboardingDeferral.updateMany({
    where: {
      providerProfileId,
      taskId: 'PORTFOLIO',
      resolvedAt: null,
      createdAt: { lte: photoCreatedAt },
    },
    data: { resolvedAt: new Date(), pendingData: Prisma.JsonNull },
  });
  if (resolved.count > 0) {
    await tx.providerOnboardingDraft.updateMany({
      where: { providerProfileId },
      data: { version: { increment: 1 } },
    });
  }
}
