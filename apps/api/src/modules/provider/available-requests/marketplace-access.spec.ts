import type { AnnualPlanCode } from '@homeservicemarketplace/contracts';
import type { PrismaTx } from '@homeservicemarketplace/database';
import * as annual from '../../annual-plans/annual-plan-resolver';
import {
  canInquireBeforeBid,
  canMessageOnPlan,
  messagingPlanHolders,
  type MarketplaceAccess,
} from './marketplace-access';

const sy = { id: 'provider', serviceAreaCountryCode: 'SY' };
const now = new Date('2027-01-01T00:00:00Z');

function resolved(code: AnnualPlanCode, providerId = sy.id): MarketplaceAccess {
  return {
    plan: { code, annualPriceSyp: code === 'basic' ? 0 : 1_000_000, directBookingEnabled: false },
    window: { providerId },
  } as MarketplaceAccess;
}

describe('pre-bid inquiry entitlement', () => {
  const findFirst = jest.fn();
  const db = { providerSubscription: { findFirst } } as unknown as PrismaTx;

  beforeEach(() => {
    findFirst.mockReset().mockResolvedValue({ id: 'membership' });
  });

  it.each(['basic', 'pro', 'pro_plus', 'business'] as const)(
    'uses the effective %s term independently of direct booking',
    async (code) => {
      expect(await canInquireBeforeBid(db, sy, resolved(code), now)).toBe(code !== 'basic');
      expect(findFirst).not.toHaveBeenCalled();
    },
  );

  it('never substitutes an unrelated subscription for missing or foreign annual access', async () => {
    const inconsistent = resolved('basic');
    inconsistent.plan.annualPriceSyp = 1_000_000;
    expect(await canInquireBeforeBid(db, sy, inconsistent, now)).toBe(false);
    expect(await canInquireBeforeBid(db, sy, undefined, now)).toBe(false);
    expect(await canInquireBeforeBid(db, sy, resolved('pro', 'other'), now)).toBe(false);
    expect(findFirst).not.toHaveBeenCalled();
  });

  it('uses the annual term for enrolled Saudi providers even after expiry', async () => {
    const profile = { id: 'sa-enrolled', serviceAreaCountryCode: 'SA', annualEnrolled: true };
    expect(await canInquireBeforeBid(db, profile, resolved('pro', profile.id), now)).toBe(true);
    expect(await canInquireBeforeBid(db, profile, resolved('basic', profile.id), now)).toBe(false);
    expect(await canInquireBeforeBid(db, profile, undefined, now)).toBe(false);
    expect(findFirst).not.toHaveBeenCalled();
  });

  it('requires a current paid, unreversed and unrefunded term outside the annual catalogue', async () => {
    const profile = { ...sy, serviceAreaCountryCode: 'SA' };
    findFirst.mockResolvedValue(null);
    expect(await canInquireBeforeBid(db, profile, undefined, now)).toBe(false);
    expect(findFirst).toHaveBeenCalledWith({
      where: {
        providerProfileId: profile.id,
        status: 'ACTIVE',
        NOT: {
          planVersion: {
            billingInterval: 'ANNUAL',
            planKey: { in: expect.arrayContaining(['annual-pro']) },
          },
        },
        planVersion: { priceMinor: { gt: 0n } },
        periods: {
          some: {
            startsAt: { lte: now },
            endsAt: { gt: now },
            paymentConfirmation: {
              amountMinor: { gt: 0n },
              paymentIntent: {
                providerProfileId: profile.id,
                status: 'SUCCEEDED',
                binding: { mode: 'SANDBOX' },
              },
              ledgerTransaction: { status: 'POSTED', kind: 'STANDARD', reversedBy: null },
              refunds: { none: { status: 'SUCCEEDED' } },
            },
          },
        },
      },
      select: { id: true },
    });
  });
});

describe('paid chat for existing bids and bookings', () => {
  afterEach(() => jest.restoreAllMocks());

  it('resolves mixed-market bids in two batches and never looks up annual profiles in other subscriptions', async () => {
    const planBatch = jest.spyOn(annual, 'resolveAnnualPlans').mockResolvedValue(
      new Map([
        [sy.id, resolved('pro').plan],
        ['sy-free', resolved('basic').plan],
        ['sa-enrolled', resolved('pro_plus').plan],
        ['sa-expired', resolved('basic').plan],
      ]),
    );
    const findMany = jest.fn().mockResolvedValue([{ providerProfileId: 'sa-paid' }]);
    const db = { providerSubscription: { findMany } } as unknown as PrismaTx;
    const holders = await messagingPlanHolders(
      db,
      [
        sy,
        { ...sy, id: 'sy-free' },
        { id: 'sa-enrolled', serviceAreaCountryCode: 'SA', annualEnrolled: true },
        { id: 'sa-expired', serviceAreaCountryCode: 'SA', annualEnrolled: true },
        { id: 'sa-paid', serviceAreaCountryCode: 'SA' },
        sy,
        { id: 'sa-free' },
      ],
      now,
    );
    expect(holders).toEqual(new Set([sy.id, 'sa-paid', 'sa-enrolled']));
    expect(planBatch).toHaveBeenCalledTimes(1);
    expect(planBatch).toHaveBeenCalledWith(
      db,
      [sy.id, 'sy-free', 'sa-enrolled', 'sa-expired'],
      now,
    );
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ providerProfileId: { in: ['sa-paid', 'sa-free'] } }),
      select: { providerProfileId: true },
    });
  });

  it('checks a single plan on every open and refuses an expired annual term', async () => {
    jest
      .spyOn(annual, 'resolveAnnualPlans')
      .mockResolvedValueOnce(new Map([[sy.id, resolved('pro').plan]]))
      .mockResolvedValueOnce(new Map([[sy.id, resolved('basic').plan]]));
    const db = {} as PrismaTx;
    expect(await canMessageOnPlan(db, sy, now)).toBe(true);
    expect(await canMessageOnPlan(db, sy, now)).toBe(false);
  });
});
