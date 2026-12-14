import type { Prisma, PrismaTx } from '@homeservicemarketplace/database';
import { annualLedgerMode } from '../../annual-plans/annual-payment-mode';
import { billingKeys } from '../../annual-plans/annual-plan-policy';

/** Annual catalogue purchase snapshots are invoices. Only the annual resolver
 * can turn one into a current marketplace entitlement. */
export function outsideAnnualCatalog(providerProfileId: string) {
  return {
    providerProfileId,
    NOT: {
      planVersion: { billingInterval: 'ANNUAL', planKey: { in: Object.values(billingKeys) } },
    },
  } satisfies Prisma.ProviderSubscriptionWhereInput;
}

export function currentPaidPeriod(providerProfileId: string, now: Date, planVersionId?: string) {
  return {
    startsAt: { lte: now },
    endsAt: { gt: now },
    paymentConfirmation: {
      paymentIntent: {
        status: 'SUCCEEDED',
        providerProfileId,
        ...(planVersionId === undefined ? {} : { planVersionId }),
      },
      ledgerTransaction: { status: 'POSTED', kind: 'STANDARD' },
      refunds: { none: { status: 'SUCCEEDED' } },
    },
  } satisfies Prisma.SubscriptionPeriodWhereInput;
}

/** One existence check for the entire page. The period insert guard binds
 * each confirmation to the subscription's exact owner and plan version. */
export async function hasPaidMembership(
  db: PrismaTx,
  providerProfileId: string,
  now: Date,
): Promise<boolean> {
  const { paymentConfirmation, ...dates } = currentPaidPeriod(providerProfileId, now);
  const membership = await db.providerSubscription.findFirst({
    where: {
      ...outsideAnnualCatalog(providerProfileId),
      status: 'ACTIVE',
      planVersion: { priceMinor: { gt: 0n } },
      periods: {
        some: {
          ...dates,
          paymentConfirmation: {
            ...paymentConfirmation,
            amountMinor: { gt: 0n },
            paymentIntent: {
              ...paymentConfirmation.paymentIntent,
              binding: { mode: annualLedgerMode() },
            },
            ledgerTransaction: { ...paymentConfirmation.ledgerTransaction, reversedBy: null },
          },
        },
      },
    },
    select: { id: true },
  });
  return membership !== null;
}
