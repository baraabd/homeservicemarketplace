import type { AuthenticatedUser } from '../iam/authentication/types/authenticated-user';
import { authorizeAction } from '../staff-work/work-policy';
import { isAnnualReceiptReadable, isManualAnnualReceipt } from './annual-image';
import { annualSandboxEnabled } from './annual-payment-mode';
import { lockDestination } from './annual-methods';
import { hasPaidMembership } from '../money/entitlements/paid-membership';
import { activeAnnualProvider } from './annual-provider';
import { createHash } from 'node:crypto';
import { annualPaymentCountry, type AnnualPlan } from '@homeservicemarketplace/contracts';
import { Prisma, type PrismaTx } from '@homeservicemarketplace/database';
import { hasCurrentAdminMembership } from '../iam/authorization/current-admin';
import {
  lockAnnualProvider,
  resolveAnnualMembership,
  readAnnualPlan,
} from './annual-plan-resolver';
import {
  ANNUAL_KEYS,
  annualRails,
  annualBindingScope,
  annualCode,
  conflict,
  forbidden,
  isUpgrade,
  missingProof,
} from './shamcash.policy';

export const STATEMENT_SOURCE = 'SHAMCASH_STATEMENT_MATCH';

// Prisma 6 exposes the trigger's PostgreSQL check violation as an unknown
// request error. Never classify unrelated constraints or connectivity failures.
export function isAnnualProofMismatch(error: unknown) {
  return (
    error instanceof Prisma.PrismaClientUnknownRequestError &&
    /\b23514\b/u.test(error.message) &&
    error.message.includes('Annual proof lacks matching receipt, payment or decision')
  );
}

export function digest(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

export async function annualProfile(tx: PrismaTx, userId: string, lock = false) {
  const read = () =>
    tx.providerProfile.findFirst({
      where: { ...activeAnnualProvider, userId },
      select: { id: true, serviceAreaCountry: true, serviceAreaCountryCode: true },
    });
  const owner = await read();
  if (!owner) throw forbidden();
  let profile = owner;
  if (lock) {
    await lockAnnualProvider(tx, owner.id);
    const current = await read();
    if (!current || current.id !== owner.id) throw forbidden();
    profile = current;
  }
  return { id: profile.id, countryCode: annualPaymentCountry(profile) ?? '' };
}

export async function annualOwner(tx: PrismaTx, userId: string, lock = false) {
  const profile = await annualProfile(tx, userId, lock);
  const { countryCode } = profile;
  if (!countryCode) throw forbidden();
  return { id: profile.id, countryCode };
}

export async function paymentPeriods(tx: PrismaTx, providerProfileId: string, now: Date) {
  const rows = await tx.subscriptionPeriod.findMany({
    where: {
      subscription: {
        providerProfileId,
        status: 'ACTIVE',
        planVersion: {
          billingInterval: 'ANNUAL',
          planKey: { in: Object.values(ANNUAL_KEYS).filter((k) => k !== ANNUAL_KEYS.basic) },
        },
      },
      endsAt: { gt: now },
      paymentConfirmation: {
        paymentIntent: {
          status: 'SUCCEEDED',
          method: { in: [...annualRails] },
          binding: annualBindingScope(),
          shamCashSubmission: { status: 'approved' },
        },
        ledgerTransaction: { status: 'POSTED', kind: 'STANDARD', reversedBy: { is: null } },
        refunds: { none: { status: 'SUCCEEDED' } },
      },
    },
    select: {
      subscriptionId: true,
      startsAt: true,
      endsAt: true,
      subscription: { select: { planVersion: { select: { planKey: true } } } },
    },
    orderBy: { startsAt: 'asc' },
    take: 3,
  });
  const periods = rows.map((row) => ({
    subscriptionId: row.subscriptionId,
    planCode: annualCode(row.subscription.planVersion.planKey),
    startsAt: row.startsAt,
    expiresAt: row.endsAt,
  }));
  return {
    current: periods.find((p) => p.startsAt <= now) ?? null,
    next: periods.find((p) => p.startsAt > now) ?? null,
  };
}

// One pending proof per profile is enforced globally. Let support resolve a
// restored pending submission on its original deployment without disclosing
// its identity, reference, amount or receipt on this one.
export async function pendingReviewProblem(tx: PrismaTx, providerProfileId: string) {
  const pending = await tx.shamCashPaymentSubmission.findFirst({
    where: { providerProfileId, status: 'pending_review' },
    select: { paymentIntent: { select: { binding: { select: { mode: true, adapterId: true } } } } },
  });
  if (!pending) return null;
  const { mode, adapterId } = annualBindingScope();
  const binding = pending.paymentIntent.binding;
  return binding?.mode === mode && adapterId.in.includes(binding.adapterId)
    ? 'PENDING_REVIEW'
    : 'PENDING_OTHER_ENVIRONMENT';
}

/** Read the effective grant, never a duration supplied by the browser. The
 * provider lock serializes the final check with grants, reversions and approval. */
export async function simulationTerm(tx: PrismaTx, providerProfileId: string, now: Date) {
  if (!annualSandboxEnabled()) return null;
  const { current, simulation } = await resolveAnnualMembership(tx, providerProfileId, now);
  return simulation ? { planCode: current.code, expiresAt: new Date(simulation.endsAt) } : null;
}

export async function hasStoreCommitment(tx: PrismaTx, providerProfileId: string, now: Date) {
  return Boolean(
    await tx.storeMembership.findFirst({
      where: {
        providerProfileId,
        mode: annualBindingScope().mode,
        OR: [{ expiresAt: { gt: now } }, { checkoutUntil: { gt: now } }],
      },
      select: { id: true },
    }),
  );
}

export async function canChange(
  tx: PrismaTx,
  providerProfileId: string,
  request?: { planCode: AnnualPlan['code']; simulationEndsAt?: string },
  allowTrialUpgrade = false,
) {
  const now = new Date();
  if (await hasStoreCommitment(tx, providerProfileId, now))
    throw conflict('STORE_MEMBERSHIP_ACTIVE');
  const trial = await simulationTerm(tx, providerProfileId, now);
  if (request?.simulationEndsAt) {
    if (
      !trial ||
      (trial.planCode !== request.planCode &&
        !(allowTrialUpgrade && isUpgrade(trial.planCode, request.planCode))) ||
      trial.expiresAt.toISOString() !== request.simulationEndsAt
    )
      throw conflict('STALE_TERMS');
  } else if (trial) throw conflict('SIMULATION_ACTIVE');
  const pending = await pendingReviewProblem(tx, providerProfileId);
  if (pending) throw conflict(pending);
  const periods = await paymentPeriods(tx, providerProfileId, now);
  if (periods.next) throw conflict('ALREADY_SCHEDULED');
  return periods.current;
}

export async function legacyMembershipActive(
  tx: PrismaTx,
  owner: { id: string; countryCode: string },
) {
  return owner.countryCode !== 'SY' && hasPaidMembership(tx, owner.id, new Date());
}

/** Never accept annual amounts, exchange rates or account identity from the client. */
export async function terms(
  tx: PrismaTx,
  owner: { id: string; countryCode: string },
  input: {
    methodId: string;
    planCode: AnnualPlan['code'];
    planVersion: number;
    gatewayVersion: number;
  },
) {
  await tx.$queryRaw`SELECT "code" FROM "AnnualPlan" WHERE "code"=${input.planCode} FOR SHARE`;
  if (await legacyMembershipActive(tx, owner)) throw conflict('LEGACY_MEMBERSHIP_ACTIVE');
  const plan = await readAnnualPlan(tx, input.planCode);
  const gateway = await lockDestination(tx, input.methodId, owner.countryCode);
  if (
    !gateway.enabled ||
    !gateway.recipientLabel.trim() ||
    gateway.version !== input.gatewayVersion ||
    !plan.isActive ||
    plan.version !== input.planVersion ||
    plan.annualPriceUsd <= 0 ||
    plan.code === 'basic'
  )
    throw conflict('STALE_TERMS');
  const amountMinor = BigInt(Math.round(plan.annualPriceUsd * 100));
  const indicative =
    gateway.sypPerUsd === null ? null : Math.round(plan.annualPriceUsd * gateway.sypPerUsd);
  if (indicative !== null && !Number.isSafeInteger(indicative)) throw conflict('STALE_TERMS');
  return {
    plan,
    gateway,
    amountMinor,
    indicativeSypShown: indicative === null ? null : BigInt(indicative),
  };
}

export async function priceSnapshot(tx: PrismaTx, plan: AnnualPlan, priceMinor: bigint) {
  const planKey = ANNUAL_KEYS[plan.code];
  const version = plan.version;
  const id = planKey + '-' + version;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${id}, 0))`;
  const row = await tx.subscriptionPlanVersion.upsert({
    where: { id },
    update: {},
    create: {
      id,
      planKey,
      version,
      priceMinor,
      currency: 'USD',
      billingInterval: 'ANNUAL',
      publishedAt: new Date(),
      // Sales are only via the reviewed annual channel; keep this immutable
      // snapshot out of the independent, operator-controlled Stripe catalog.
      retiredAt: new Date(),
      entitlements: [
        {
          key: 'annual.active-jobs',
          value: { kind: 'LIMIT', limit: plan.maxConcurrentActiveJobs },
        },
        { key: 'annual.specialties', value: { kind: 'LIMIT', limit: plan.maxSpecialties } },
        {
          key: 'annual.direct-booking',
          value: { kind: 'BOOLEAN', enabled: plan.directBookingEnabled },
        },
      ],
    },
  });
  if (
    row.planKey !== planKey ||
    row.version !== version ||
    row.currency !== 'USD' ||
    row.billingInterval !== 'ANNUAL' ||
    row.priceMinor !== priceMinor
  )
    throw conflict('STALE_TERMS');
  return row.id;
}

export async function proofList(
  tx: PrismaTx,
  where: Prisma.ShamCashPaymentSubmissionWhereInput,
  reviewerUserId?: string,
  oldestFirst = false,
  after?: string,
) {
  const order = oldestFirst ? 'asc' : 'desc';
  const rows = await tx.shamCashPaymentSubmission.findMany({
    where: { AND: [where, { paymentIntent: { binding: annualBindingScope() } }] },
    orderBy: [{ createdAt: order }, { id: order }],
    take: 50,
    ...(after ? { cursor: { id: after }, skip: 1 } : {}),
    include: {
      paymentIntent: {
        select: {
          totalMinor: true,
          publicCode: true,
          planVersion: { select: { planKey: true, version: true } },
          confirmation: { select: { period: { select: { startsAt: true, endsAt: true } } } },
          manualReceipts: {
            where: { revision: 1 },
            select: {
              mediaAsset: {
                select: {
                  id: true,
                  storageKey: true,
                  declaredMimeType: true,
                  detectedMimeType: true,
                  sizeBytes: true,
                  scanState: true,
                  scannedAt: true,
                  scanSignature: true,
                },
              },
            },
          },
          providerProfile: {
            select: {
              displayName: true,
              userId: true,
              ...(reviewerUserId
                ? ({
                    serviceAreaCity: true,
                    headline: true,
                    verified: true,
                    completedJobs: true,
                    ratingAvg: true,
                    phoneNumber: true,
                    user: { select: { email: true, phoneNumber: true } },
                  } as const)
                : {}),
            },
          },
          manualDecisions: {
            select: { createdAt: true, providerMessage: true },
            orderBy: { createdAt: 'desc' },
            take: 1,
          },
        },
      },
      settlement: { select: { recordedByUserId: true, occurredAt: true, evidenceSource: true } },
    },
  });
  return rows.map(({ paymentIntent: intent, settlement, ...row }) => {
    const decision = intent.manualDecisions[0];
    const manualReview =
      !!intent.manualReceipts[0] && isManualAnnualReceipt(intent.manualReceipts[0].mediaAsset);
    return {
      id: row.id,
      publicCode: row.publicCode,
      paymentCode: intent.publicCode,
      status: row.status,
      createdAt: row.createdAt,
      planCode: annualCode(intent.planVersion.planKey),
      planVersion: intent.planVersion.version,
      recipient: row.recipient,
      transactionRef: row.transactionRef,
      providerName: intent.providerProfile.displayName,
      countryCode: row.countryCode,
      methodId: row.methodId,
      methodNameAr: row.methodNameAr,
      methodNameEn: row.methodNameEn,
      gatewayVersion: row.gatewayVersion,
      manualReview,
      // Earlier operators recorded review time, not the timestamp on the statement.
      paidAt: settlement?.evidenceSource === STATEMENT_SOURCE ? settlement.occurredAt : null,
      startsAt: intent.confirmation?.period?.startsAt ?? null,
      expiresAt: intent.confirmation?.period?.endsAt ?? null,
      ...(reviewerUserId
        ? {
            manualApproval:
              row.methodId === 'shamcash' &&
              row.status === 'pending_review' &&
              !settlement &&
              manualReview,
            providerProfileId: row.providerProfileId,
            providerPhone:
              intent.providerProfile.user?.phoneNumber ?? intent.providerProfile.phoneNumber,
            providerEmail: intent.providerProfile.user?.email ?? null,
            providerCity: intent.providerProfile.serviceAreaCity,
            providerHeadline: intent.providerProfile.headline,
            providerVerified: intent.providerProfile.verified,
            providerCompletedJobs: intent.providerProfile.completedJobs,
            providerRating: intent.providerProfile.ratingAvg,
          }
        : {}),
      amountUsd: Number(intent.totalMinor) / 100,
      indicativeSypShown: row.indicativeSypShown === null ? null : Number(row.indicativeSypShown),
      reviewedAt: decision?.createdAt ?? null,
      adminNote: decision?.providerMessage ?? null,
      settlementRecorded: Boolean(settlement),
      canApprove: Boolean(
        reviewerUserId &&
        row.status === 'pending_review' &&
        settlement &&
        settlement.recordedByUserId !== reviewerUserId &&
        (row.methodId !== 'shamcash' ||
          !manualReview ||
          settlement.evidenceSource === STATEMENT_SOURCE) &&
        intent.providerProfile.userId !== reviewerUserId,
      ),
    };
  });
}

export async function pendingProof(
  tx: PrismaTx,
  userId: string,
  id: string,
  staff?: { worker: AuthenticatedUser; action: 'settle' | 'approve'; reason: string },
) {
  await tx.$queryRaw`SELECT "id" FROM "ShamCashPaymentSubmission" WHERE "id"=${id} FOR UPDATE`;
  if (staff) {
    if (staff.worker.id !== userId) throw forbidden();
    await authorizeAction(tx, staff.worker, staff.action, id, staff.reason);
  } else if (!(await hasCurrentAdminMembership(tx, userId))) throw forbidden();
  const proof = await tx.shamCashPaymentSubmission.findUnique({
    where: { id, paymentIntent: { binding: annualBindingScope() } },
    include: {
      paymentIntent: {
        include: {
          planVersion: true,
          binding: true,
          providerProfile: { select: { userId: true } },
          manualReceipts: { where: { revision: 1 }, include: { mediaAsset: true } },
        },
      },
      settlement: true,
    },
  });
  if (!proof) throw missingProof();
  const intent = proof.paymentIntent;
  if (proof.status !== 'pending_review' || intent.status !== 'PROCESSING')
    throw conflict('ALREADY_REVIEWED');
  const ownerUserId = intent.providerProfile.userId;
  if (!ownerUserId || ownerUserId === userId) throw forbidden('SELF_REVIEW_DENIED');
  const receipt = intent.manualReceipts[0];
  const asset = receipt?.mediaAsset;
  if (
    !intent.binding ||
    !receipt?.submittedAt ||
    !asset ||
    asset.deletedAt ||
    asset.erasureStartedAt ||
    asset.ownerUserId !== ownerUserId ||
    !isAnnualReceiptReadable(asset, proof.methodId) ||
    asset.sha256 !== proof.receiptDigest ||
    asset.visibility !== 'RESTRICTED' ||
    asset.purpose !== 'FINANCIAL_RECEIPT'
  )
    throw missingProof();
  return {
    proof,
    intent,
    ownerUserId,
    receipt,
    binding: intent.binding,
    manual: proof.methodId === 'shamcash' && isManualAnnualReceipt(asset),
  };
}

/** Only the actor who viewed this exact receipt can rely on the inspection. */
export async function receiptInspection(
  tx: PrismaTx,
  reviewerUserId: string,
  { receipt, proof }: Awaited<ReturnType<typeof pendingProof>>,
) {
  const inspection = await tx.moneyManualReceiptInspection.findFirst({
    where: { receiptId: receipt.id, reviewerUserId, sha256: proof.receiptDigest },
    orderBy: { createdAt: 'desc' },
    select: { id: true },
  });
  if (!inspection) throw conflict('INSPECTION_REQUIRED');
  return inspection;
}
