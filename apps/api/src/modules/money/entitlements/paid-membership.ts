import type { Prisma, PrismaTx } from '@homeservicemarketplace/database';
import { annualLedgerMode } from '../../annual-plans/annual-payment-mode';
import { billingKeys } from '../../annual-plans/annual-plan-policy';

type ProfileFilter = string | { in: string[] };

/** Annual catalogue purchase snapshots are invoices. Only the annual resolver
 * can turn one into a current marketplace entitlement. */
export function outsideAnnualCatalog(providerProfileId: ProfileFilter) {
  return {
    providerProfileId,
    NOT: {
      planVersion: { billingInterval: 'ANNUAL', planKey: { in: Object.values(billingKeys) } },
    },
  } satisfies Prisma.ProviderSubscriptionWhereInput;
}

export function currentPaidPeriod(
  providerProfileId: ProfileFilter,
  now: Date,
  planVersionId?: string,
) {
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

/** The period insert guard binds each confirmation to the subscription's
 * exact owner and plan version, including when resolving multiple owners. */
function paidMembershipWhere(providerProfileId: ProfileFilter, now: Date) {
  const { paymentConfirmation, ...dates } = currentPaidPeriod(providerProfileId, now);
  return {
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
  } satisfies Prisma.ProviderSubscriptionWhereInput;
}

export async function hasPaidMembership(
  db: PrismaTx,
  providerProfileId: string,
  now: Date,
): Promise<boolean> {
  const membership = await db.providerSubscription.findFirst({
    where: paidMembershipWhere(providerProfileId, now),
    select: { id: true },
  });
  return membership !== null;
}

export async function paidMembershipHolders(
  db: PrismaTx,
  providerProfileIds: string[],
  now: Date,
): Promise<Set<string>> {
  if (!providerProfileIds.length) return new Set();
  const rows = await db.providerSubscription.findMany({
    where: paidMembershipWhere({ in: providerProfileIds }, now),
    select: { providerProfileId: true },
  });
  return new Set(rows.map((row) => row.providerProfileId));
}
