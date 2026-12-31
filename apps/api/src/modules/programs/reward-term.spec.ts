import type { AnnualPlan } from '@homeservicemarketplace/contracts';
import type { PrismaTx } from '@homeservicemarketplace/database';
import * as annual from '../annual-plans/annual-plan-resolver';
import * as payments from '../annual-plans/shamcash.repository';
import { rewardTerm } from './reward-term';

const now = new Date('2027-01-31T12:15:00Z');

function fixture() {
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([{ id: 'one' }]),
    storeMembership: { findUnique: jest.fn().mockResolvedValue(null) },
    programReward: { findFirst: jest.fn().mockResolvedValue(null) },
  };
  const lookup = jest
    .spyOn(annual, 'readAnnualPlan')
    .mockResolvedValue({ isActive: true } as AnnualPlan);
  const periods = jest
    .spyOn(payments, 'paymentPeriods')
    .mockResolvedValue({ current: null, next: null });
  return { ...tx, db: tx as unknown as PrismaTx, lookup, periods };
}

describe('program membership credits', () => {
  afterEach(() => jest.restoreAllMocks());

  it('starts on the free tier immediately and clamps calendar months to the target month', async () => {
    const { db } = fixture();
    const first = await rewardTerm(db, 'one', 'pro', 0, now, 3);
    expect(first).toEqual({
      planCode: 'pro',
      startsAt: now,
      endsAt: new Date('2027-04-30T12:15:00Z'),
      days: 89,
    });
    const leap = await rewardTerm(db, 'one', 'pro', 0, new Date('2028-01-31T12:15:00Z'), 1);
    expect(leap.endsAt.toISOString()).toBe('2028-02-29T12:15:00.000Z');
  });

  it('queues whole days after the latest paid, store or grant expiry', async () => {
    const { db, periods, storeMembership, programReward } = fixture();
    const next = {
      planCode: 'business' as const,
      subscriptionId: 'other',
      startsAt: new Date('2027-02-01Z'),
      expiresAt: new Date('2028-02-01Z'),
    };
    periods.mockResolvedValue({ current: null, next });
    expect((await rewardTerm(db, 'one', 'pro', 15, now)).startsAt).toEqual(next.expiresAt);
    storeMembership.findUnique.mockResolvedValue({ expiresAt: new Date('2028-04-01Z') });
    expect((await rewardTerm(db, 'one', 'pro', 15, now)).startsAt).toEqual(new Date('2028-04-01Z'));
    programReward.findFirst.mockResolvedValue({ endsAt: new Date('2028-05-01Z') });
    expect(await rewardTerm(db, 'one', 'pro', 15, now)).toEqual({
      startsAt: new Date('2028-05-01Z'),
      endsAt: new Date('2028-05-16Z'),
      days: 15,
      planCode: 'pro',
    });
    expect(programReward.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { providerProfileId: 'one', status: 'GRANTED', endsAt: { gt: now } },
      }),
    );
  });

  it('refuses invalid credits, free entitlements and disabled plans', async () => {
    const { db, lookup } = fixture();
    await expect(rewardTerm(db, 'one', 'pro', -1, now)).rejects.toMatchObject({ status: 400 });
    await expect(rewardTerm(db, 'one', 'basic', 1, now)).rejects.toMatchObject({ status: 400 });
    lookup.mockResolvedValue({ isActive: false } as AnnualPlan);
    await expect(rewardTerm(db, 'one', 'business', 1, now)).rejects.toMatchObject({ status: 409 });
  });
});
