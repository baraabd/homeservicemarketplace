import type { AnnualPlan, AnnualPlanCode, ShamCashConfig } from '@homeservicemarketplace/contracts';
import type { PrismaTx } from '@homeservicemarketplace/database';
import { annualLedgerMode } from './annual-payment-mode';
import { SHAMCASH_ADAPTER } from './shamcash.policy';
import { AppError } from '../../shared/errors/app-error';
import { annualPlanSchema, billingKeys, gatewaySchema, planCodes } from './annual-plan-policy';

export { isAnnualMarket } from '@homeservicemarketplace/contracts';

function invalidCatalog(): never {
  throw new AppError('DEPENDENCY_UNAVAILABLE', 'Annual plan configuration unavailable.', 503);
}

function decodePlan(row: { code: string; version: number; value: unknown } | null): AnnualPlan {
  if (!row) return invalidCatalog();
  const result = annualPlanSchema.safeParse(row.value);
  if (!result.success || row.version !== result.data.version || row.code !== result.data.code)
    return invalidCatalog();
  return result.data;
}

export async function readAnnualPlan(tx: PrismaTx, code: AnnualPlanCode): Promise<AnnualPlan> {
  return decodePlan(await tx.annualPlan.findUnique({ where: { code } }));
}

export async function readAnnualPlans(tx: PrismaTx): Promise<AnnualPlan[]> {
  const rows = await tx.annualPlan.findMany();
  return planCodes.map((code) => decodePlan(rows.find((row) => row.code === code) ?? null));
}

export async function getShamCashConfig(tx: PrismaTx): Promise<ShamCashConfig> {
  const row = await tx.shamCashGatewayConfig.findUnique({ where: { id: 'shamcash' } });
  const result = gatewaySchema.safeParse(row?.value);
  if (!result.success || result.data.version !== row?.version) return invalidCatalog();
  return result.data;
}

/** One lock order for changes to subscriptions, approved skills and job capacity. */
export async function lockAnnualProvider(tx: PrismaTx, providerProfileId: string): Promise<void> {
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "ProviderProfile"
    WHERE id = ${providerProfileId} AND "deletedAt" IS NULL FOR UPDATE`;
  if (!rows.length) throw new AppError('NOT_FOUND', 'Provider unavailable.', 404);
}

/** Price is bound to the immutable invoiced version. Rule changes apply to all
 * members. Closing sales does not revoke a period that was already purchased.
 * Periods are half-open in UTC, so a scheduled downgrade takes effect exactly
 * when the old period ends, even when the lifecycle worker is offline. */
export async function resolveAnnualPlans(
  tx: PrismaTx,
  providerProfileIds: readonly string[],
  now = new Date(),
): Promise<Map<string, AnnualPlan>> {
  const ids = [...new Set(providerProfileIds)];
  if (!ids.length) return new Map();
  const [plans, periods] = await Promise.all([
    readAnnualPlans(tx),
    tx.subscriptionPeriod.findMany({
      where: {
        startsAt: { lte: now },
        endsAt: { gt: now },
        subscription: {
          providerProfileId: { in: ids },
          status: 'ACTIVE',
          planVersion: { billingInterval: 'ANNUAL', planKey: { in: Object.values(billingKeys) } },
        },
        paymentConfirmation: {
          paymentIntent: {
            status: 'SUCCEEDED',
            method: 'SHAM_CASH',
            binding: { adapterId: SHAMCASH_ADAPTER, mode: annualLedgerMode() },
            shamCashSubmission: { status: 'approved' },
          },
          ledgerTransaction: { status: 'POSTED', kind: 'STANDARD', reversedBy: { is: null } },
          refunds: { none: { status: 'SUCCEEDED' } },
        },
      },
      select: {
        subscription: {
          select: { providerProfileId: true, planVersion: { select: { planKey: true } } },
        },
      },
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
    }),
  ]);
  const byKey = new Map(plans.map((plan) => [billingKeys[plan.code], plan]));
  const result = new Map(ids.map((id) => [id, plans[0]]));
  for (const { subscription } of periods) {
    const plan = byKey.get(subscription.planVersion.planKey);
    if (plan) result.set(subscription.providerProfileId, plan);
  }
  return result;
}

export async function resolveAnnualPlan(
  tx: PrismaTx,
  providerProfileId: string,
  now = new Date(),
): Promise<AnnualPlan> {
  return (
    (await resolveAnnualPlans(tx, [providerProfileId], now)).get(providerProfileId) ??
    invalidCatalog()
  );
}
