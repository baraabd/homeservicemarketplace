import { randomBytes } from 'node:crypto';
import type {
  MyPrograms,
  ProgramAmbassador,
  ProgramOffer,
  ProgramReport,
  ProgramRow,
} from '@homeservicemarketplace/contracts';
import type {
  Prisma,
  PrismaTx,
  ProgramAmbassador as AmbassadorRow,
} from '@homeservicemarketplace/database';
import { z } from 'zod';
import { asSettings, benefit, eligible, parse, reportQuery, WEEK } from './program-rules';

const pageSize = 20;
const providerFields = { displayName: true, serviceAreaCity: true } as const;
const qualifiedLastWeek = (now: Date) => ({
  where: { status: 'QUALIFIED', qualifiedAt: { gte: new Date(now.valueOf() - WEEK) } },
});
function ambassador(row: AmbassadorRow, count: number): ProgramAmbassador {
  return {
    status: z.enum(['PENDING', 'ACTIVE', 'SUSPENDED', 'REJECTED']).parse(row.status),
    governorate: row.governorate,
    area: row.area,
    weeklyQualified: count,
  };
}

export async function offer(db: PrismaTx): Promise<ProgramOffer> {
  const [rules, founderCount] = await Promise.all([
    db.programSettings.findUniqueOrThrow({ where: { id: 1 } }),
    db.programReward.count({ where: { kind: 'FOUNDER' } }),
  ]);
  return { settings: asSettings(rules), founderCount };
}

export async function myPrograms(db: PrismaTx, userId: string, now: Date): Promise<MyPrograms> {
  const [policy, provider, invitation, allowed] = await Promise.all([
    offer(db),
    db.providerProfile.findFirst({
      where: { userId, deletedAt: null },
      select: {
        id: true,
        programAmbassador: true,
        programCode: true,
        _count: { select: { programReferrals: qualifiedLastWeek(now) } },
        programRewards: { take: 100, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] },
      },
    }),
    db.programReferral.findUnique({ where: { invitedUserId: userId }, select: { id: true } }),
    db.providerProfile.findFirst({ where: { userId, ...eligible(now) }, select: { id: true } }),
  ]);
  let code: null | string = null;
  if (provider && allowed && policy.settings.referralsEnabled) {
    code = provider.programCode?.publicCode ?? null;
    if (!code) {
      // Two devices can open the same screen before the first code exists.
      await db.programCode.createMany({
        // Preserve the non-null legacy redemption alias during rolling upgrades
        // and API rollbacks. Only the database-issued publicCode is displayed.
        data: [
          { providerProfileId: provider.id, code: randomBytes(6).toString('hex').toUpperCase() },
        ],
        skipDuplicates: true,
      });
      code =
        (await db.programCode.findUnique({ where: { providerProfileId: provider.id } }))
          ?.publicCode ?? null;
    }
  }
  const [counts, founder] = provider
    ? await Promise.all([
        db.programReferral.groupBy({
          by: ['status'],
          where: { providerProfileId: provider.id },
          _count: true,
        }),
        db.programReward.findFirst({
          where: { providerProfileId: provider.id, kind: 'FOUNDER', status: 'GRANTED' },
          select: { id: true },
        }),
      ])
    : ([[], null] as const);
  const count = (state: string) => counts.find((c) => c.status === state)?._count ?? 0;
  return {
    ...policy,
    code,
    eligible: Boolean(allowed),
    referred: Boolean(invitation),
    founder: Boolean(founder),
    ambassador: provider?.programAmbassador
      ? ambassador(provider.programAmbassador, provider._count.programReferrals)
      : null,
    referrals: {
      pending: count('PENDING'),
      qualified: count('QUALIFIED'),
      rejected: count('REJECTED'),
    },
    rewards: provider?.programRewards.map(benefit) ?? [],
  };
}

function summary(row: {
  id: string;
  providerProfileId: string;
  providerProfile: { displayName: string; serviceAreaCity: string | null };
  createdAt: Date;
  reason: string | null;
}) {
  return {
    id: row.id,
    providerProfileId: row.providerProfileId,
    name: row.providerProfile.displayName,
    city: row.providerProfile.serviceAreaCity,
    createdAt: row.createdAt.toISOString(),
    reason: row.reason,
  };
}

export async function report(
  db: PrismaTx,
  input: unknown,
  canManage: boolean,
  now: Date,
): Promise<ProgramReport> {
  const { tab, q, page, status } = parse(reportQuery, input);
  const search = { contains: q, mode: 'insensitive' } as const;
  const scope = {
    status: status || undefined,
    providerProfile: q ? { OR: [{ displayName: search }, { serviceAreaCity: search }] } : undefined,
  };
  const paging = {
    take: pageSize,
    skip: (page - 1) * pageSize,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  } as const;
  const orderBy: Prisma.ProgramRewardOrderByWithRelationInput[] = [...paging.orderBy];
  const [policy, activeAmbassadors, pendingAmbassadors, qualifiedReferrals, pendingRewards] =
    await Promise.all([
      offer(db),
      db.programAmbassador.count({ where: { status: 'ACTIVE' } }),
      db.programAmbassador.count({ where: { status: 'PENDING' } }),
      db.programReferral.count({ where: { status: 'QUALIFIED' } }),
      db.programReward.count({ where: { status: 'PENDING' } }),
    ]);
  const info = {
    ...policy,
    canManage,
    page,
    pageSize,
    counts: { activeAmbassadors, pendingAmbassadors, qualifiedReferrals, pendingRewards },
  };
  if (tab === 'ambassadors') {
    const [results, total] = await Promise.all([
      db.programAmbassador.findMany({
        where: scope,
        ...paging,
        orderBy,
        include: {
          providerProfile: {
            select: {
              ...providerFields,
              _count: { select: { programReferrals: qualifiedLastWeek(now) } },
            },
          },
        },
      }),
      db.programAmbassador.count({ where: scope }),
    ]);
    return {
      ...info,
      total,
      rows: results.map((row) => {
        const details = ambassador(row, row.providerProfile._count.programReferrals);
        return { ...summary(row), status: details.status, ambassador: details };
      }),
    };
  }
  if (tab === 'referrals') {
    const [results, total] = await Promise.all([
      db.programReferral.findMany({
        where: scope,
        ...paging,
        orderBy,
        include: {
          invitedUser: { select: { providerProfile: { select: { displayName: true } } } },
          providerProfile: { select: providerFields },
        },
      }),
      db.programReferral.count({ where: scope }),
    ]);
    return {
      ...info,
      total,
      rows: results.map(
        (row): ProgramRow => ({
          ...summary(row),
          status: z.enum(['PENDING', 'QUALIFIED', 'REJECTED']).parse(row.status),
          bookingId: row.bookingId ?? undefined,
          referredName: row.invitedUser.providerProfile?.displayName,
        }),
      ),
    };
  }
  const where = { ...scope, kind: tab === 'founders' ? 'FOUNDER' : undefined };
  const [results, total] = await Promise.all([
    db.programReward.findMany({
      where,
      ...paging,
      orderBy,
      include: {
        providerProfile: { select: providerFields },
        referral: {
          select: {
            bookingId: true,
            invitedUser: { select: { providerProfile: { select: { displayName: true } } } },
          },
        },
      },
    }),
    db.programReward.count({ where }),
  ]);
  return {
    ...info,
    total,
    rows: results.map((row) => {
      const reward = benefit(row);
      return {
        ...summary(row),
        status: reward.status,
        reward,
        bookingId: row.referral?.bookingId ?? undefined,
        referredName: row.referral?.invitedUser.providerProfile?.displayName,
      };
    }),
  };
}
