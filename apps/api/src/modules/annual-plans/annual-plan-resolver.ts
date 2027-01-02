import { isAnnualMarket } from '@homeservicemarketplace/contracts';
import type { AnnualPlan, AnnualPlanCode, ShamCashConfig } from '@homeservicemarketplace/contracts';
import { Prisma, type PrismaTx } from '@homeservicemarketplace/database';
import { jobCountsJoin, type JobCounts } from '../bookings/job-counts';
import { annualLedgerMode, annualSandboxEnabled } from './annual-payment-mode';
import { annualAdapters, annualRails } from './shamcash.policy';
import { AppError } from '../../shared/errors/app-error';
import {
  annualPlanSchema,
  billingKeys,
  storedGatewaySchema,
  paymentDraft,
  planCodes,
} from './annual-plan-policy';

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
  // Version 1 is the factory catalog. Every admin edit increments the revision,
  // so even an explicit one-slot override takes precedence over these defaults.
  const plan = result.data;
  if (
    plan.version === 1 &&
    (plan.code === 'pro' || plan.code === 'pro_plus') &&
    plan.maxConcurrentActiveJobs === 1
  )
    return { ...plan, maxConcurrentActiveJobs: 3 };
  return plan;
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
  const result = storedGatewaySchema.safeParse(paymentDraft(row?.value));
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
  members: ({
    id: string;
    planKey: string | null;
    storeCode: string | null;
    rewardCode?: string | null;
    simulatedCode?: string;
    simulatedUntil?: string;
    serviceAreaCountryCode?: string | null;
    serviceAreaCountry?: string | null;
  } & Partial<JobCounts>)[];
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
  const simulations = new Map<string, { endsAt: string }>();
  if (!ids.length) return { plans, counts, simulations };
  const sandbox = annualSandboxEnabled();
  const at = now.toISOString();
  const [snapshot] = await tx.$queryRaw<AnnualSnapshot[]>`
    SELECT
      (SELECT jsonb_agg(plan) FROM (SELECT code, version, value FROM "AnnualPlan") plan) AS catalog,
      (SELECT jsonb_agg(member) FROM (
        SELECT provider.id, paid."planKey", store."planCode" AS "storeCode", reward."planCode" AS "rewardCode"
          ${
            sandbox
              ? Prisma.sql`, simulated."planCode" AS "simulatedCode",
            simulated."endsAt" AS "simulatedUntil",
            simulated."serviceAreaCountryCode", simulated."serviceAreaCountry"`
              : Prisma.empty
          }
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
            AND intent.status = 'SUCCEEDED' AND intent.method::text = ANY(${[...annualRails]}::text[])
            AND binding."adapterId" = ANY(${annualAdapters}::text[])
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
        LEFT JOIN "StoreMembership" store
          ON store."providerProfileId" = provider.id AND store.mode = ${annualLedgerMode()}::"MoneyAdapterMode"
          AND store."startsAt" <= ${at}::timestamp AND store."expiresAt" > ${at}::timestamp
        LEFT JOIN LATERAL (
          SELECT r."planCode"
          FROM "ProgramReward" r
          JOIN "ProviderProfile" p ON p.id = r."providerProfileId" AND p."deletedAt" IS NULL
          WHERE r."providerProfileId" = provider.id AND r.status = 'GRANTED'
            AND p.status = 'ACTIVE' AND p."serviceAreaCountryCode" = 'SY'
            AND r."startsAt" <= ${at}::timestamp AND r."endsAt" > ${at}::timestamp
          ORDER BY r."startsAt" DESC, r.id DESC LIMIT 1
        ) reward ON paid."planKey" IS NULL AND store."planCode" IS NULL
        ${
          sandbox
            ? Prisma.sql`
          LEFT JOIN LATERAL (
            SELECT s."planCode", s."endsAt", s."startsAt", s.action,
              p."serviceAreaCountryCode", p."serviceAreaCountry"
            FROM "AnnualPlanSimulation" s
            JOIN "ProviderProfile" p ON p.id = s."providerProfileId" AND p."deletedAt" IS NULL
            WHERE s."providerProfileId" = provider.id
            ORDER BY s.version DESC LIMIT 1
          ) simulated ON paid."planKey" IS NULL AND simulated.action = 'GRANT'
            AND simulated."startsAt" <= ${at}::timestamp AND simulated."endsAt" > ${at}::timestamp
        `
            : Prisma.empty
        }
        ${includeJobs ? jobCountsJoin : Prisma.empty}
      ) member) AS members
  `;
  if (!snapshot?.catalog || snapshot.members?.length !== ids.length) return invalidCatalog();
  const catalog = decodeCatalog(snapshot.catalog);
  const byKey = new Map(catalog.map((plan) => [billingKeys[plan.code], plan]));
  // Only test the newest decision. Removing a short grant must never resume an older grant.
  for (const member of snapshot.members) {
    const { id, planKey, active, queued, simulatedCode, simulatedUntil } = member;
    // A draft can move to another country before submission. Never carry a
    // simulated Syrian plan across markets, even in a batched map read.
    if (!planKey && member.storeCode) {
      plans.set(id, catalog.find((p) => p.code === member.storeCode) ?? invalidCatalog());
    } else if (!planKey && member.rewardCode) {
      // Promotional access is independent of payment and verification history.
      plans.set(id, catalog.find((p) => p.code === member.rewardCode) ?? invalidCatalog());
    } else if (sandbox && !planKey && simulatedCode && simulatedUntil && isAnnualMarket(member)) {
      plans.set(id, catalog.find((p) => p.code === simulatedCode) ?? invalidCatalog());
      // PostgreSQL JSON returns timestamps without a timezone. Prisma stores UTC.
      simulations.set(id, { endsAt: new Date(simulatedUntil + 'Z').toISOString() });
    } else {
      plans.set(id, planKey === null ? catalog[0] : (byKey.get(planKey) ?? invalidCatalog()));
    }
    if (active !== undefined && queued !== undefined) counts.set(id, { active, queued });
  }
  return { plans, counts, simulations };
}

export async function resolveAnnualMarketplace(
  tx: PrismaTx,
  providerProfileIds: readonly string[],
  now = new Date(),
) {
  const { plans, counts } = await readAnnualSnapshot(tx, providerProfileIds, now, true);
  return { plans, counts };
}

export async function resolveAnnualPlans(
  tx: PrismaTx,
  providerProfileIds: readonly string[],
  now = new Date(),
): Promise<Map<string, AnnualPlan>> {
  return (await readAnnualSnapshot(tx, providerProfileIds, now, false)).plans;
}

export async function resolveAnnualMembership(
  tx: PrismaTx,
  providerProfileId: string,
  now = new Date(),
) {
  const { plans, simulations } = await readAnnualSnapshot(tx, [providerProfileId], now, false);
  return {
    current: plans.get(providerProfileId) ?? invalidCatalog(),
    simulation: simulations.get(providerProfileId) ?? null,
  };
}

export async function resolveAnnualPlan(
  tx: PrismaTx,
  providerProfileId: string,
  now = new Date(),
): Promise<AnnualPlan> {
  return (await resolveAnnualMembership(tx, providerProfileId, now)).current;
}
