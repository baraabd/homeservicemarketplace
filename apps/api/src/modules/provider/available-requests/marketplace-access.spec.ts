import type { AnnualPlanCode } from '@homeservicemarketplace/contracts';
import type { PrismaTx } from '@homeservicemarketplace/database';
import { canInquireBeforeBid, type MarketplaceAccess } from './marketplace-access';

const sy = { id: 'provider', serviceAreaCountryCode: 'SY' };
const now = new Date('2027-01-01T00:00:00Z');

function resolved(code: AnnualPlanCode, providerId = sy.id): MarketplaceAccess {
  return {
    plan: { code, annualPriceUsd: code === 'basic' ? 0 : 80, directBookingEnabled: false },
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
    inconsistent.plan.annualPriceUsd = 100;
    expect(await canInquireBeforeBid(db, sy, inconsistent, now)).toBe(false);
    expect(await canInquireBeforeBid(db, sy, undefined, now)).toBe(false);
    expect(await canInquireBeforeBid(db, sy, resolved('pro', 'other'), now)).toBe(false);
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
