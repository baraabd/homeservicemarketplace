import type { RewardPlan } from '@homeservicemarketplace/contracts';
import type { PrismaTx } from '@homeservicemarketplace/database';
import { AppError } from '../../shared/errors/app-error';
import { annualLedgerMode } from '../annual-plans/annual-payment-mode';
import { lockAnnualProvider, readAnnualPlan } from '../annual-plans/annual-plan-resolver';
import { paymentPeriods } from '../annual-plans/shamcash.repository';

const DAY_MS = 86_400_000;

function addMonths(start: Date, months: number): Date {
  const end = new Date(start);
  // Jan 31 + one month ends on Feb 28/29, never in March.
  end.setUTCMonth(end.getUTCMonth() + months + 1, 0);
  end.setUTCDate(Math.min(start.getUTCDate(), end.getUTCDate()));
  return end;
}

/** Must run in the same transaction as the grant. Use the same row lock as
 * paid activation, so parallel referrals cannot spend the same calendar days. */
export async function rewardTerm(
  tx: PrismaTx,
  providerProfileId: string,
  planCode: string,
  days: number,
  now: Date,
  months?: number,
) {
  const duration = months ?? days;
  if (
    !Number.isSafeInteger(duration) ||
    duration <= 0 ||
    (planCode !== 'pro' && planCode !== 'pro_plus' && planCode !== 'business')
  )
    throw new AppError('VALIDATION_ERROR', 'Invalid program benefit.', 400);
  const code: RewardPlan = planCode;
  await lockAnnualProvider(tx, providerProfileId);
  await tx.$queryRaw`SELECT code FROM "AnnualPlan" WHERE code = ${code} FOR SHARE`;
  const plan = await readAnnualPlan(tx, code);
  if (!plan.isActive) throw new AppError('CONFLICT', 'The reward plan is unavailable.', 409);

  const periods = await paymentPeriods(tx, providerProfileId, now);
  const store = await tx.storeMembership.findUnique({
    where: { providerProfileId_mode: { providerProfileId, mode: annualLedgerMode() } },
    select: { expiresAt: true },
  });
  const queued = await tx.programReward.findFirst({
    where: { providerProfileId, status: 'GRANTED', endsAt: { gt: now } },
    orderBy: { endsAt: 'desc' },
    select: { endsAt: true },
  });
  const startsAt = new Date(
    Math.max(
      now.getTime(),
      periods.current?.expiresAt.getTime() ?? 0,
      periods.next?.expiresAt.getTime() ?? 0,
      store?.expiresAt?.getTime() ?? 0,
      queued?.endsAt?.getTime() ?? 0,
    ),
  );
  const endsAt =
    months === undefined
      ? new Date(startsAt.getTime() + days * DAY_MS)
      : addMonths(startsAt, months);
  if (!Number.isFinite(endsAt.getTime()))
    throw new AppError('VALIDATION_ERROR', 'Invalid reward duration.', 400);
  return {
    planCode: code,
    startsAt,
    endsAt,
    days: (endsAt.getTime() - startsAt.getTime()) / DAY_MS,
  };
}
