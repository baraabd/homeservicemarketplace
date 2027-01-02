import { PrismaClient } from '@homeservicemarketplace/database';
import {
  getShamCashConfig,
  readAnnualPlans,
  resolveAnnualPlan,
} from '../../src/modules/annual-plans/annual-plan-resolver';

(process.env.RUN_DB_INTEGRATION === '1' ? describe : describe.skip)(
  'annual catalogue migration',
  () => {
    const db = new PrismaClient();
    afterAll(() => db.$disconnect());
    it('publishes all four annual tiers including workshops', async () => {
      const plans = await readAnnualPlans(db);
      expect(
        plans.map((p) => [
          p.code,
          p.annualPriceSyp,
          p.isActive,
          p.maxConcurrentActiveJobs,
          p.maxScheduledJobs,
          p.maxRadiusKm,
          p.mapDelayMinutes,
          p.directBookingEnabled,
          p.maxSpecialties,
          p.serviceCommissionSyp,
        ]),
      ).toEqual([
        ['basic', 0, true, 1, 0, 3, 15, false, 1, 0],
        ['pro', 1_000_000, true, 3, 1, 10, 0, false, 3, 0],
        ['pro_plus', 1_500_000, true, 3, 1, 15, 0, true, 3, 0],
        ['business', 1_800_000, true, 3, 1, null, 0, true, null, 0],
      ]);
      expect(plans.map((p) => p.specialtyApprovalMode)).toEqual([
        'admin_low_priority',
        'ai_auto',
        'ai_auto',
        'ai_auto',
      ]);
      expect(await resolveAnnualPlan(db, 'annual-catalog-no-entitlement')).toEqual(plans[0]);
      expect(await getShamCashConfig(db)).toMatchObject({
        enabled: false,
        recipientLabel: '',
        qrImageUrl: '',
      });
    });
    it('does not accept fractional, missing or foreign prices even on direct writes', async () => {
      for (const patch of [
        { annualPriceSyp: 1.5 },
        { annualPriceSyp: null },
        { annualPriceSyp: 0 },
        { annualPriceSyp: 1_000_000_001 },
        { annualPriceUsd: 80 },
      ]) {
        await expect(
          db.$transaction(async (tx) => {
            await tx.$executeRaw`UPDATE "AnnualPlan" SET "value"="value" || ${JSON.stringify(patch)}::jsonb WHERE code='pro'`;
            throw new Error('invariant not enforced');
          }),
        ).rejects.toThrow('AnnualPlan_invariants');
      }
    });
    it('rejects corrupt settings even on direct database updates', async () => {
      await expect(
        db.$transaction(async (tx) => {
          await tx.$executeRaw`UPDATE "AnnualPlan" SET "value"=jsonb_set("value",'{serviceCommissionSyp}','50') WHERE code='basic'`;
          throw new Error('invariant not enforced');
        }),
      ).rejects.toThrow('AnnualPlan_invariants');
    });
  },
);
