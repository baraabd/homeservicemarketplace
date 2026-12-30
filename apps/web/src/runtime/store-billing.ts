import type { StoreCatalog, StoreProduct } from '@homeservicemarketplace/contracts';
import { runtimeEnvironment } from './environment';

type Connection = NonNullable<StoreCatalog['store']>;
export type Offer = StoreProduct & { price: string; purchase: () => Promise<void> };
export type StoreSession = { offers: Offer[]; restore: () => Promise<void> };

export const storePlatform =
  import.meta.env.VITE_APP_SURFACE !== 'seeker' &&
  (runtimeEnvironment === 'mobile-ios' || runtimeEnvironment === 'mobile-android')
    ? runtimeEnvironment
    : null;

// Serialize changes of signed-in account across route remounts, restore sheets
// and purchases. Never use an anonymous billing identity.
let queue: Promise<void> = Promise.resolve();
function serialized<T>(task: () => Promise<T>) {
  const result = queue.then(task, task);
  queue = result.then(
    () => {},
    () => {},
  );
  return result;
}

export function connectStore(connection: Connection, countryCode: string): Promise<StoreSession> {
  return serialized(async () => {
    if (!storePlatform) throw new Error('Unsupported store');
    const { Purchases } = await import('@revenuecat/purchases-capacitor');
    const { appUserId, publicKey, products, storefront } = connection;
    if (!(await Purchases.isConfigured()).isConfigured) {
      await Purchases.configure({ apiKey: publicKey, appUserID: appUserId });
    } else if ((await Purchases.getAppUserID()).appUserID !== appUserId) {
      await Purchases.logIn({ appUserID: appUserId });
    }
    const assertOwner = async () => {
      if ((await Purchases.getAppUserID()).appUserID !== appUserId)
        throw new Error('Account changed');
    };
    await assertOwner();
    const restore = () =>
      serialized(async () => {
        await assertOwner();
        await Purchases.restorePurchases();
      });
    const inMarket = async () => {
      if (!storefront || countryCode === 'SY') return false;
      const region = (await Purchases.getStorefront()).countryCode;
      return region === storefront || region === countryCode;
    };
    // Restoration depends on the signed-in identity, not on whether the
    // storefront currently returns a saleable catalog.
    const offers: Offer[] = [];
    try {
      if (
        products.length &&
        (await inMarket()) &&
        (await Purchases.canMakePayments()).canMakePayments
      ) {
        const offering = (await Purchases.getOfferings()).current;
        for (const plan of products) {
          const match = offering?.availablePackages.find(
            (pkg) => pkg.product.identifier === plan.productId,
          );
          if (
            !match ||
            !match.product.priceString ||
            match.product.price <= 0 ||
            !['P1Y', 'P12M'].includes(match.product.subscriptionPeriod ?? '') ||
            match.product.introPrice ||
            match.product.defaultOption?.freePhase ||
            match.product.defaultOption?.introPhase ||
            match.product.defaultOption?.installmentsInfo
          )
            continue;
          offers.push({
            ...plan,
            price: match.product.priceString,
            purchase: () =>
              serialized(async () => {
                await assertOwner();
                if (!(await inMarket())) throw new Error('Storefront changed');
                await Purchases.purchasePackage({ aPackage: match });
              }),
          });
        }
      }
    } catch {
      return { offers: [], restore };
    }
    return { offers, restore };
  });
}
