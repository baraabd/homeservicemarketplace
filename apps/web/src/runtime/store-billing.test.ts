import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { invalidateAuthRequests } from '../lib/auth-session-boundary';
import { connectStore, storePlatform } from './store-billing';

vi.hoisted(() => vi.stubEnv('VITE_APP_SURFACE', 'unified'));
afterEach(() => vi.unstubAllEnvs());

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
      annualPriceSyp: 1_000_000,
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
    price: 1_000_000,
    currencyCode: 'SYP',
    priceString: 'SYP 1,000,000',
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
  expect(storePlatform).toBe('mobile-ios');
  const { offers, restore } = await connectStore(config, 'SA');
  expect(sdk.configure).toHaveBeenCalledWith({ apiKey: 'appl_demo', appUserID: 'opaque' });
  expect(offers.map((p) => p.price)).toEqual(['SYP 1,000,000']);
  await offers[0].purchase();
  expect(sdk.purchasePackage).toHaveBeenCalledWith({ aPackage: item });
  await restore();
  expect(sdk.restorePurchases).toHaveBeenCalledOnce();
});
it('preserves restoration but does not sell through a foreign storefront on a hosted API', async () => {
  vi.stubEnv('VITE_API_URL', 'https://api.bamrak.com');
  const session = await connectStore(config, 'SA');
  expect(session.offers).toEqual([]);
  expect(sdk.getOfferings).not.toHaveBeenCalled();
  await session.restore();
  expect(sdk.restorePurchases).toHaveBeenCalledOnce();
});

it('hides new sales on a mismatched storefront or an unsupported billing region', async () => {
  sdk.getStorefront.mockResolvedValue({ countryCode: 'SYR' });
  expect((await connectStore(config, 'SA')).offers).toEqual([]);
  expect((await connectStore({ ...config, storefront: 'SYR' }, 'SA')).offers).toEqual([]);
  sdk.getStorefront.mockResolvedValue({ countryCode: 'SAU' });
  expect((await connectStore(config, 'SY')).offers).toEqual([]);
  expect(sdk.getOfferings).not.toHaveBeenCalled();
});
it.each([
  { subscriptionPeriod: 'P1M' },
  { priceString: '' },
  { price: 0 },
  { price: 80 },
  { price: 1_500_000 },
  { currencyCode: undefined },
  { currencyCode: 'USD', priceString: '$80' },
  { identifier: 'other' },
  { introPrice: { price: 1 } },
])('drops unusable or mismatched offers %j', async (patch) => {
  sdk.getOfferings.mockResolvedValue({
    current: { availablePackages: [{ product: { ...item.product, ...patch } }] },
  });
  expect((await connectStore(config, 'SA')).offers).toEqual([]);
});
it('refuses a currency change before purchase and preserves restoration', async () => {
  const { offers, restore } = await connectStore(config, 'SA');
  sdk.getOfferings.mockResolvedValue({
    current: { availablePackages: [{ product: { ...item.product, currencyCode: 'USD' } }] },
  });
  await expect(offers[0].purchase()).rejects.toThrow('Store price changed');
  expect(sdk.purchasePackage).not.toHaveBeenCalled();
  await restore();
  expect(sdk.restorePurchases).toHaveBeenCalledOnce();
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

it('drops pending purchases and restores when the signed-in user changes', async () => {
  const { offers, restore } = await connectStore(config, 'SA');
  sdk.getStorefront.mockImplementationOnce(async () => {
    invalidateAuthRequests();
    return { countryCode: 'SAU' };
  });
  await expect(offers[0].purchase()).rejects.toThrow('Session changed');
  await expect(restore()).rejects.toThrow('Session changed');
  expect(sdk.purchasePackage).not.toHaveBeenCalled();
  expect(sdk.restorePurchases).not.toHaveBeenCalled();
});

it.each(['seeker', 'admin', undefined])(
  'disables billing on an unqualified surface %s',
  async (surface) => {
    vi.resetModules();
    vi.stubEnv('VITE_APP_SURFACE', surface);
    const store = await import('./store-billing');
    expect(store.storePlatform).toBeNull();
    expect(store.catalogPlatform).toBe(surface === undefined ? 'mobile-ios' : null);
    await expect(store.connectStore(config, 'SA')).rejects.toThrow('Unsupported store');
    expect(sdk.configure).not.toHaveBeenCalled();
  },
);
