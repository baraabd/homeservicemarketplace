import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { ProgramSettings, RewardKind } from '@homeservicemarketplace/contracts';
import type { PrismaTx } from '@homeservicemarketplace/database';
import { AppConfigService } from '../../config/app-config.service';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import {
  audit,
  eligible,
  lockedSettings,
  completedBooking,
  unavailable,
  sharedContact,
} from './program-rules';
import { rewardTerm } from './reward-term';
import { readAnnualPlan } from '../annual-plans/annual-plan-resolver';

export function earnedRewards(settings: ProgramSettings, total: number, ambassador: boolean) {
  const rewards: { kind: RewardKind; days: number; threshold?: number }[] = [
    { kind: 'REFERRAL', days: settings.referralDays },
  ];
  if (ambassador && settings.ambassadorsEnabled && settings.ambassadorDays)
    rewards.push({ kind: 'AMBASSADOR', days: settings.ambassadorDays });
  if (settings.milestoneDays && total > 0 && total % settings.milestoneCount === 0)
    rewards.push({ kind: 'MILESTONE', days: settings.milestoneDays, threshold: total });
  return rewards;
}

export async function founderBatch(tx: PrismaTx, settings: ProgramSettings, now: Date) {
  if (!settings.foundersEnabled || !(await readAnnualPlan(tx, settings.planCode)).isActive) return;
  const remaining =
    settings.founderLimit - (await tx.programReward.count({ where: { kind: 'FOUNDER' } }));
  if (remaining <= 0) return;
  const candidates = await tx.providerProfile.findMany({
    where: { ...eligible(now), programRewards: { none: { kind: 'FOUNDER' } } },
    orderBy: [{ reviewedAt: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }, { id: 'asc' }],
    take: Math.min(remaining, 10),
    select: { id: true },
  });
  for (const { id } of candidates) {
    const term = await rewardTerm(tx, id, settings.planCode, 0, now, settings.founderMonths);
    if (
      !(await tx.providerProfile.findFirst({
        where: { ...eligible(now), id },
        select: { id: true },
      }))
    )
      continue;
    const reward = await tx.programReward.create({
      data: {
        ...term,
        providerProfileId: id,
        kind: 'FOUNDER',
        awardKey: 'FOUNDER:' + id,
        status: 'GRANTED',
        grantedAt: now,
      },
    });
    await audit(tx, null, 'founder.granted', {
      rewardId: reward.id,
      providerProfileId: id,
      days: term.days,
      version: settings.version,
    });
  }
}

const contactDetails = {
  providerProfile: {
    select: {
      userId: true,
      programAmbassador: true,
      phoneNumber: true,
      user: { select: { phoneNumber: true } },
    },
  },
  invitedUser: {
    select: { phoneNumber: true, providerProfile: { select: { phoneNumber: true } } },
  },
} as const;

export async function qualify(tx: PrismaTx, settings: ProgramSettings, id: string, now: Date) {
  if (!settings.referralsEnabled) return;
  const row = await tx.programReferral.findFirst({
    where: {
      id,
      status: 'PENDING',
      providerProfile: eligible(now),
      invitedUser: { providerProfile: eligible(now) },
    },
    include: contactDetails,
  });
  const referrer = row?.providerProfile.userId;
  if (
    !row ||
    !referrer ||
    referrer === row.invitedUserId ||
    sharedContact(row.providerProfile, row.invitedUser)
  )
    return;
  const booking = await tx.booking.findFirst({
    where: {
      ...completedBooking([referrer, row.invitedUserId]),
      provider: { userId: row.invitedUserId },
      createdAt: { gte: row.createdAt },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true },
  });
  if (!booking) return;
  const { providerProfileId } = row;
  await tx.programReferral.update({
    where: { id },
    data: { status: 'QUALIFIED', qualifiedAt: now, bookingId: booking.id },
  });
  const count = await tx.programReferral.count({
    where: { providerProfileId, status: 'QUALIFIED' },
  });
  const member = row.providerProfile.programAmbassador;
  const fromAmbassador = Boolean(
    member?.status === 'ACTIVE' && member.activatedAt && member.activatedAt <= row.createdAt,
  );
  const benefits = earnedRewards(settings, count, fromAmbassador);
  await tx.programReward.createMany({
    data: benefits.map((b) => ({
      ...b,
      providerProfileId,
      referralId: id,
      awardKey: b.kind + ':' + id,
      planCode: settings.planCode,
    })),
  });
  await audit(tx, null, 'referral.qualified', {
    referralId: id,
    bookingId: booking.id,
    version: settings.version,
    benefits,
  });
}

// All program mutations first lock the singleton, then the provider (paid terms).
// A replica can retry a tick after a crash without minting a second award.
@Injectable()
export class ProgramEngine implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ProgramEngine.name);
  private timer?: NodeJS.Timeout;
  private busy = false;
  private afterId?: string;
  constructor(
    private readonly db: PrismaService,
    private readonly config: AppConfigService,
  ) {}
  onModuleInit() {
    if (!this.config.isTest && this.config.get('PROGRAMS_WORKER_ENABLED')) {
      this.timer = setInterval(() => void this.tick(), 60_000);
      this.timer.unref();
    }
  }
  onModuleDestroy() {
    clearInterval(this.timer);
  }
  async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      await this.run();
    } catch {
      this.logger.error({ code: 'PROGRAM_RECONCILIATION_FAILED' });
    } finally {
      this.busy = false;
    }
  }
  async run() {
    const rules = await this.db.client.programSettings.findUniqueOrThrow({ where: { id: 1 } });
    if (rules.foundersEnabled)
      await this.db.client.$transaction(
        async (tx) => {
          await founderBatch(tx, await lockedSettings(tx), new Date());
        },
        { timeout: 15000 },
      );
    if (!rules.referralsEnabled) return;
    // Seek past permanently ineligible rows, wrapping at the end of each scan.
    const candidates = await this.db.client.programReferral.findMany({
      where: {
        status: 'PENDING',
        ...(this.afterId ? { id: { gt: this.afterId } } : {}),
        invitedUser: {
          providerProfile: { bookings: { some: { status: 'COMPLETED', deletedAt: null } } },
        },
      },
      orderBy: { id: 'asc' },
      take: 25,
      select: { id: true },
    });
    for (const row of candidates) {
      this.afterId = row.id;
      await this.db.client.$transaction(async (tx) =>
        qualify(tx, await lockedSettings(tx), row.id, new Date()),
      );
    }
    if (candidates.length < 25) this.afterId = undefined;
  }
}

// Re-read the evidence at approval: a suspension, deletion, or dispute can
// invalidate a referral while it is awaiting the administrator's decision.
export async function verifyEvidence(
  tx: PrismaTx,
  reward: {
    referralId: string | null;
    providerProfileId: string;
    kind: string;
    threshold: number | null;
  },
  now: Date,
) {
  const { providerProfileId, referralId, threshold, kind } = reward;
  const milestone = kind === 'MILESTONE';
  if (milestone ? !threshold : !referralId) throw unavailable();
  // A milestone belongs to the qualifying group. A replacement referral may
  // satisfy the threshold even if the original last referral was rejected.
  const rows = await tx.programReferral.findMany({
    where: {
      ...(!milestone && referralId ? { id: referralId } : {}),
      providerProfileId,
      status: 'QUALIFIED',
      providerProfile: eligible(now),
      invitedUser: { providerProfile: eligible(now) },
    },
    include: contactDetails,
  });
  const owner = rows[0]?.providerProfile.userId;
  if (!owner) throw unavailable();
  const valid = rows.filter(
    (row) => row.invitedUserId !== owner && !sharedContact(row.providerProfile, row.invitedUser),
  );
  const evidence = await tx.booking.findMany({
    where: {
      ...completedBooking([owner]),
      id: { in: valid.flatMap((row) => (row.bookingId ? [row.bookingId] : [])) },
    },
    select: {
      id: true,
      createdAt: true,
      seekerUserId: true,
      provider: { select: { userId: true } },
    },
  });
  const byBooking = new Map(evidence.map((b) => [b.id, b]));
  const covered = valid.filter((row) => {
    const booking = row.bookingId && byBooking.get(row.bookingId);
    return (
      booking &&
      booking.createdAt >= row.createdAt &&
      booking.provider.userId === row.invitedUserId &&
      booking.seekerUserId !== row.invitedUserId
    );
  });
  if (covered.length < (milestone ? (threshold ?? 1) : 1)) throw unavailable();
}
