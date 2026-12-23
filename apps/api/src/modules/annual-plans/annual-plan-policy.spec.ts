import { isAnnualMarket, type AnnualPlan } from '@homeservicemarketplace/contracts';
import type { AppConfigService } from '../../config/app-config.service';
import type { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { AnnualCatalogService } from './annual-catalog.service';
import { annualPlanSchema, gatewaySchema, planCodes } from './annual-plan-policy';

const plan: AnnualPlan = {
  code: 'pro',
  version: 7,
  nameAr: 'الفضية',
  nameEn: 'Silver',
  isActive: true,
  annualPriceUsd: 80,
  serviceCommissionSyp: 0,
  maxSpecialties: 3,
  specialtyApprovalMode: 'ai_auto',
  aiConfidenceThreshold: 0.9,
  mapDelayMinutes: 0,
  maxRadiusKm: 10,
  directoryTier: 'certified_craftsman',
  directBookingEnabled: false,
  maxConcurrentActiveJobs: 1,
  maxScheduledJobs: 1,
  allowScheduledQueueWhenBusy: true,
  priorityBidPlacement: true,
  priorityAlerts: false,
  autoCloseHours: 48,
  maxPortfolioItems: 10,
  qrCardEnabled: false,
};
const gateway = {
  version: 1,
  enabled: true,
  recipientLabel: 'Marketplace',
  qrImageUrl: 'https://example.org/qr.png',
  instructionsAr: '',
  instructionsEn: '',
  sypPerUsd: 12000,
};
const reason = 'Annual price review';

function harness() {
  const tx = {
    userRole: { findFirst: jest.fn().mockResolvedValue({ roleId: 'admin' }) },
    annualPlan: {
      findMany: jest.fn(),
      findUnique: jest
        .fn()
        .mockResolvedValue({ code: plan.code, version: plan.version, value: plan }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    shamCashGatewayConfig: {
      findUnique: jest.fn().mockResolvedValue({ version: 1, value: gateway }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    annualPlanAudit: { create: jest.fn().mockResolvedValue({}) },
  };
  const db = {
    client: {
      annualPlan: tx.annualPlan,
      $transaction: (fn: (client: typeof tx) => unknown) => fn(tx),
    },
  } as unknown as PrismaService;
  return {
    tx,
    catalog: new AnnualCatalogService(db, { get: () => undefined } as unknown as AppConfigService),
  };
}

describe('annual price and entitlement controls', () => {
  it('limits public previews to active plan comparisons without payment or internal fields', async () => {
    const { catalog, tx } = harness();
    tx.annualPlan.findMany.mockResolvedValue(
      planCodes.map((code) => ({
        code,
        version: plan.version,
        value: {
          ...plan,
          code,
          isActive: code !== 'business',
          annualPriceUsd: code === 'basic' ? 0 : plan.annualPriceUsd,
        },
      })),
    );
    const visible = await catalog.publicPlans();
    expect(visible.map((row) => row.code)).toEqual(['basic', 'pro', 'pro_plus']);
    expect(visible[1]).toEqual({
      code: 'pro',
      nameAr: plan.nameAr,
      nameEn: plan.nameEn,
      annualPriceUsd: 80,
      maxSpecialties: 3,
      maxRadiusKm: 10,
      mapDelayMinutes: 0,
      maxConcurrentActiveJobs: 1,
      maxScheduledJobs: 1,
      allowScheduledQueueWhenBusy: true,
      directBookingEnabled: false,
    });
    expect(tx.shamCashGatewayConfig.findUnique).not.toHaveBeenCalled();
    expect(tx.userRole.findFirst).not.toHaveBeenCalled();
  });

  it('respects explicit market codes over old labels', () => {
    expect(isAnnualMarket({ serviceAreaCountry: ' سوريا ' })).toBe(true);
    expect(isAnnualMarket({ serviceAreaCountry: 'Syria', serviceAreaCountryCode: 'SA' })).toBe(
      false,
    );
    expect(isAnnualMarket({ serviceAreaCountryCode: 'sy' })).toBe(true);
    expect(isAnnualMarket({})).toBe(false);
  });
  it.each([
    { annualPriceUsd: 9.999 },
    { annualPriceUsd: -1 },
    { maxConcurrentActiveJobs: 0 },
    { maxScheduledJobs: 0 },
    { code: 'basic' },
    { serviceCommissionSyp: 1 },
    { mapDelayMinutes: -1 },
    { maxRadiusKm: 0 },
    { aiConfidenceThreshold: 1.02 },
    { directoryTier: 'none', directBookingEnabled: true },
    { version: 0 },
    { untrusted: true },
  ])('rejects invalid capabilities %j', (patch) => {
    expect(annualPlanSchema.safeParse({ ...plan, ...patch }).success).toBe(false);
  });
  it.each([
    '',
    'http://example.org/qr',
    'https://user:pass@example.org/qr',
    'data:image/svg+xml;base64,YQ==',
    'data:image/png;base64,AAAA',
  ])('refuses invalid payment destinations %s', (qrImageUrl) => {
    expect(gatewaySchema.safeParse({ ...gateway, qrImageUrl }).success).toBe(false);
  });
  it('versions price changes and keeps both snapshots and the real actor', async () => {
    const { catalog, tx } = harness();
    const next = await catalog.updatePlan('alice', 'pro', {
      plan: { ...plan, annualPriceUsd: 10.99 },
      reason,
    });
    expect(next).toMatchObject({ version: 8, annualPriceUsd: 10.99 });
    expect(tx.annualPlanAudit.create).toHaveBeenCalledWith({
      data: { key: 'pro', previous: plan, next, version: 8, changedByAdminId: 'alice', reason },
    });
  });
  it('does not overwrite a concurrent change or record a phantom revision', async () => {
    const { catalog, tx } = harness();
    tx.annualPlan.updateMany.mockResolvedValue({ count: 0 });
    await expect(catalog.updatePlan('alice', 'pro', { plan, reason })).rejects.toMatchObject({
      status: 409,
    });
    expect(tx.annualPlanAudit.create).not.toHaveBeenCalled();
  });
  it('requires live admin membership to change payment destinations', async () => {
    const { catalog, tx } = harness();
    tx.userRole.findFirst.mockResolvedValue(null);
    await expect(
      catalog.updateGateway('revoked', { config: gateway, reason }),
    ).rejects.toMatchObject({ status: 403 });
    expect(tx.shamCashGatewayConfig.updateMany).not.toHaveBeenCalled();
  });
  it('writes a revision for payment details too', async () => {
    const { catalog, tx } = harness();
    const next = await catalog.updateGateway('alice', {
      config: { ...gateway, sypPerUsd: null },
      reason,
    });
    expect(tx.annualPlanAudit.create).toHaveBeenCalledWith({
      data: {
        key: 'shamcash',
        previous: gateway,
        next,
        version: 2,
        changedByAdminId: 'alice',
        reason,
      },
    });
  });
});
