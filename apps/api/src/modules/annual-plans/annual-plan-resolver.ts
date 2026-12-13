import type { AnnualPlan, AnnualPlanCode, ShamCashConfig } from '@homeservicemarketplace/contracts';
import { Prisma, type PrismaTx } from '@homeservicemarketplace/database';
import { jobCountsJoin, type JobCounts } from '../bookings/job-counts';
import { annualLedgerMode } from './annual-payment-mode';
import { SHAMCASH_ADAPTER } from './shamcash.policy';
import { AppError } from '../../shared/errors/app-error';
import { annualPlanSchema, billingKeys, gatewaySchema, planCodes } from './annual-plan-policy';

export { isAnnualMarket } from '@homeservicemarketplace/contracts';

function invalidCatalog(): never {
  throw new AppError('DEPENDENCY_UNAVAILABLE', 'Annual plan configuration unavailable.', 503);
}

type PlanRow = { code: string; version: number; value: unknown };

function decodePlan(row: PlanRow | null): AnnualPlan {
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
  return decodeCatalog(await tx.annualPlan.findMany());
}

function decodeCatalog(rows: PlanRow[]): AnnualPlan[] {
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

interface AnnualSnapshot {
  catalog: PlanRow[] | null;
  members: ({ id: string; planKey: string | null } & Partial<JobCounts>)[];
}

/** A page's current plan, ledger eligibility and optional job slots share a
 * single PostgreSQL snapshot. Return the small catalog only once per batch.
 * Closing sales does not revoke a purchased term. The half-open UTC period
 * also handles scheduled downgrades while the lifecycle worker is offline. */
async function readAnnualSnapshot(
  tx: PrismaTx,
  providerProfileIds: readonly string[],
  now: Date,
  includeJobs: boolean,
) {
  const ids = [...new Set(providerProfileIds)];
  const plans = new Map<string, AnnualPlan>();
  const counts = new Map<string, JobCounts>();
  if (!ids.length) return { plans, counts };
  const at = now.toISOString();
  const [snapshot] = await tx.$queryRaw<AnnualSnapshot[]>`
    SELECT
      (SELECT jsonb_agg(plan) FROM (SELECT code, version, value FROM "AnnualPlan") plan) AS catalog,
      (SELECT jsonb_agg(member) FROM (
        SELECT provider.id, paid."planKey"
          ${includeJobs ? Prisma.sql`, jobs.active, jobs.queued` : Prisma.empty}
        FROM unnest(${ids}::text[]) AS provider(id)
        LEFT JOIN LATERAL (
          SELECT version."planKey"
          FROM "ProviderSubscription" subscription
          JOIN "SubscriptionPlanVersion" version ON version.id = subscription."planVersionId"
          JOIN "SubscriptionPeriod" term ON term."subscriptionId" = subscription.id
          JOIN "MoneyPaymentConfirmation" payment ON payment.id = term."paymentConfirmationId"
          JOIN "MoneyPaymentIntent" intent ON intent.id = payment."paymentIntentId"
          JOIN "MoneyIntentBinding" binding ON binding."paymentIntentId" = intent.id
          JOIN "ShamCashPaymentSubmission" proof ON proof.id = intent.id
          JOIN "LedgerTransaction" ledger ON ledger.id = payment."ledgerTransactionId"
          WHERE subscription."providerProfileId" = provider.id AND subscription.status = 'ACTIVE'
            AND version."billingInterval" = 'ANNUAL'
            AND version."planKey" = ANY(${Object.values(billingKeys)}::text[])
            AND term."startsAt" <= ${at}::timestamp AND term."endsAt" > ${at}::timestamp
            AND intent.status = 'SUCCEEDED' AND intent.method = 'SHAM_CASH'
            AND binding."adapterId" = ${SHAMCASH_ADAPTER}
            AND binding.mode = ${annualLedgerMode()}::"MoneyAdapterMode"
            AND proof.status = 'approved'
            AND ledger.status = 'POSTED' AND ledger.kind = 'STANDARD'
            AND NOT EXISTS (
              SELECT 1 FROM "LedgerTransaction" reversal
              WHERE reversal."reversesTransactionId" = ledger.id
            )
            AND NOT EXISTS (
              SELECT 1 FROM "MoneyRefund" refund
              WHERE refund."paymentConfirmationId" = payment.id AND refund.status = 'SUCCEEDED'
            )
          ORDER BY term."startsAt" DESC, term.id DESC
          LIMIT 1
        ) paid ON TRUE
        ${includeJobs ? jobCountsJoin : Prisma.empty}
      ) member) AS members
  `;
  if (!snapshot?.catalog || snapshot.members?.length !== ids.length) return invalidCatalog();
  const catalog = decodeCatalog(snapshot.catalog);
  const byKey = new Map(catalog.map((plan) => [billingKeys[plan.code], plan]));
  for (const { id, planKey, active, queued } of snapshot.members) {
    plans.set(id, planKey === null ? catalog[0] : (byKey.get(planKey) ?? invalidCatalog()));
    if (active !== undefined && queued !== undefined) counts.set(id, { active, queued });
  }
  return { plans, counts };
}

export function resolveAnnualMarketplace(
  tx: PrismaTx,
  providerProfileIds: readonly string[],
  now = new Date(),
) {
  return readAnnualSnapshot(tx, providerProfileIds, now, true);
}

export async function resolveAnnualPlans(
  tx: PrismaTx,
  providerProfileIds: readonly string[],
  now = new Date(),
): Promise<Map<string, AnnualPlan>> {
  return (await readAnnualSnapshot(tx, providerProfileIds, now, false)).plans;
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
