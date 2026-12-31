import { annualLedgerMode } from '../../src/modules/annual-plans/annual-payment-mode';
import { resolveAnnualPlan } from '../../src/modules/annual-plans/annual-plan-resolver';
import { deferOverlappingRewards } from '../../src/modules/programs/paid-overlap';
import { rewardTerm } from '../../src/modules/programs/reward-term';
import { founderBadge } from '../../src/infrastructure/persistence/provider/founder-badge';
import { createIsolatedDatabase, type IsolatedDatabase } from '../support/isolated-database';

const gated = process.env.RUN_DB_INTEGRATION === '1' ? describe : describe.skip;
gated('Promotion entitlement and paid plan coexistence', () => {
  let db: IsolatedDatabase;
  beforeAll(async () => {
    db = await createIsolatedDatabase('reward_term');
  }, 120_000);
  afterAll(async () => {
    await db?.dispose();
  }, 30_000);

  it('serializes competing grants, preserves unused time, and removes only revoked benefits', async () => {
    const { prisma } = db;
    const { id } = await prisma.providerProfile.create({
      data: {
        displayName: 'Professional',
        initials: 'QA',
        status: 'ACTIVE',
        serviceAreaCountryCode: 'SY',
      },
    });
    const start = new Date('2027-01-01T10:00:00Z');
    const grant = (key: string) =>
      prisma.$transaction(async (tx) => {
        const term = await rewardTerm(tx, id, 'pro', 15, start);
        await tx.programReward.create({
          data: {
            providerProfileId: id,
            kind: key,
            awardKey: key + ':' + id,
            status: 'GRANTED',
            grantedAt: start,
            ...term,
          },
        });
      });
    await Promise.all([grant('FOUNDER'), grant('AMBASSADOR')]);
    const read = () =>
      prisma.programReward.findMany({
        where: { providerProfileId: id },
        orderBy: { startsAt: 'asc' },
      });
    const plan = async (when: Date) => (await resolveAnnualPlan(prisma, id, when)).code;
    const badge = async () =>
      (
        await prisma.providerProfile.findUniqueOrThrow({
          where: { id },
          select: { programRewards: founderBadge },
        })
      ).programRewards.length;
    const initial = await read();
    expect(initial).toHaveLength(2);
    expect(initial[0].endsAt).toEqual(initial[1].startsAt);
    expect(await plan(new Date(start.getTime() - 1))).toBe('basic');
    expect(await plan(start)).toBe('pro');
    expect(await plan(initial[1].endsAt!)).toBe('basic');
    expect(await badge()).toBe(1);

    const paidStart = new Date('2027-01-04T10:00:00Z');
    const paidEnd = new Date('2028-01-04T10:00:00Z');
    await prisma.storeMembership.create({
      data: {
        providerProfileId: id,
        mode: annualLedgerMode(),
        checkedAt: paidStart,
        planCode: 'business',
        productId: 'business-test',
        platform: 'mobile-android',
        startsAt: paidStart,
        expiresAt: paidEnd,
      },
    });
    expect(await plan(paidStart)).toBe('business');
    for (let i = 0; i < 2; i++)
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL TIME ZONE 'Asia/Damascus'`;
        await deferOverlappingRewards(tx, id, paidStart, paidEnd);
      });
    const shifted = await read();
    expect(await plan(paidEnd)).toBe('pro');
    expect(shifted[0].startsAt).toEqual(paidEnd);
    expect(shifted[0].endsAt).toEqual(shifted[1].startsAt);
    expect(shifted[1].endsAt).toEqual(new Date('2028-01-31T10:00:00Z'));

    const founder = shifted.find((g) => g.kind === 'FOUNDER')!;
    const ambassador = shifted.find((g) => g.kind === 'AMBASSADOR')!;
    await prisma.programReward.update({
      where: { id: founder.id },
      data: { status: 'REVOKED', revokedAt: paidEnd, reason: 'Test revoke' },
    });
    expect(await badge()).toBe(0);
    expect(await plan(founder.startsAt!)).toBe('basic');
    expect(await plan(ambassador.startsAt!)).toBe('pro');
    await prisma.providerProfile.update({ where: { id }, data: { serviceAreaCountryCode: 'SA' } });
    expect(await plan(ambassador.startsAt!)).toBe('basic');
    expect(await prisma.providerSubscription.count()).toBe(0);
    expect(await prisma.ledgerTransaction.count()).toBe(0);
  });
});
