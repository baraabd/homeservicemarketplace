import { beforeEach, expect, it, vi } from 'vitest';
import { connectStore } from './store-billing';

const sdk = vi.hoisted(() => ({
  isConfigured: vi.fn(),
  configure: vi.fn(),
  logIn: vi.fn(),
  getAppUserID: vi.fn(),
  getStorefront: vi.fn(),
  getOfferings: vi.fn(),
  canMakePayments: vi.fn(),
  purchasePackage: vi.fn(),
  restorePurchases: vi.fn(),
}));
vi.mock('./environment', () => ({ runtimeEnvironment: 'mobile-ios' }));
vi.mock('@revenuecat/purchases-capacitor', () => ({ Purchases: sdk }));
const config = {
  appUserId: 'opaque',
  publicKey: 'appl_demo',
  storefront: 'SAU',
  products: [
    {
      productId: 'pro.year',
      code: 'pro' as const,
      nameAr: 'احترافية',
      nameEn: 'Pro',
      maxConcurrentActiveJobs: 3,
      maxSpecialties: null,
      maxRadiusKm: 30,
    },
  ],
};
const item = {
  product: {
    identifier: 'pro.year',
    subscriptionPeriod: 'P1Y',
    price: 420,
    priceString: 'SAR 420',
  },
};
beforeEach(() => {
  vi.resetAllMocks();
  sdk.isConfigured.mockResolvedValue({ isConfigured: false });
  sdk.getAppUserID.mockResolvedValue({ appUserID: 'opaque' });
  sdk.getStorefront.mockResolvedValue({ countryCode: 'SAU' });
  sdk.canMakePayments.mockResolvedValue({ canMakePayments: true });
  sdk.getOfferings.mockResolvedValue({ current: { availablePackages: [item] } });
});
it('only sells matched annual products at the localized store price', async () => {
  const { offers, restore } = await connectStore(config, 'SA');
  expect(sdk.configure).toHaveBeenCalledWith({ apiKey: 'appl_demo', appUserID: 'opaque' });
  expect(offers.map((p) => p.price)).toEqual(['SAR 420']);
  await offers[0].purchase();
  expect(sdk.purchasePackage).toHaveBeenCalledWith({ aPackage: item });
  await restore();
  expect(sdk.restorePurchases).toHaveBeenCalledOnce();
});
it('hides new sales on a mismatched storefront or an unsupported billing region', async () => {
  sdk.getStorefront.mockResolvedValue({ countryCode: 'SYR' });
  expect((await connectStore(config, 'SA')).offers).toEqual([]);
  sdk.getStorefront.mockResolvedValue({ countryCode: 'SAU' });
  expect((await connectStore(config, 'SY')).offers).toEqual([]);
  expect(sdk.getOfferings).not.toHaveBeenCalled();
});
it.each([
  { subscriptionPeriod: 'P1M' },
  { priceString: '' },
  { price: 0 },
  { identifier: 'other' },
  { introPrice: { price: 1 } },
])('drops unusable or mismatched offers %j', async (patch) => {
  sdk.getOfferings.mockResolvedValue({
    current: { availablePackages: [{ product: { ...item.product, ...patch } }] },
  });
  expect((await connectStore(config, 'SA')).offers).toEqual([]);
});
it('rechecks the identity and storefront before opening a payment sheet', async () => {
  const { offers, restore } = await connectStore(config, 'SA');
  sdk.getStorefront.mockResolvedValue({ countryCode: 'DEU' });
  await expect(offers[0].purchase()).rejects.toThrow();
  sdk.getAppUserID.mockResolvedValue({ appUserID: 'other' });
  await expect(restore()).rejects.toThrow();
  expect(sdk.purchasePackage).not.toHaveBeenCalled();
  expect(sdk.restorePurchases).not.toHaveBeenCalled();
});

it('retains restore access if storefront lookup fails', async () => {
  sdk.getStorefront.mockRejectedValue(new Error('Unavailable'));
  const session = await connectStore(config, 'SA');
  expect(session.offers).toEqual([]);
  await session.restore();
  expect(sdk.restorePurchases).toHaveBeenCalledOnce();
});
