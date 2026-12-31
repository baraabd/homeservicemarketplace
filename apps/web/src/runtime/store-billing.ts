import type { StoreCatalog, StoreProduct } from '@homeservicemarketplace/contracts';
import { authRequestScope, isLocallySignedOut } from '../lib/auth-session-boundary';
import { runtimeEnvironment } from './environment';

type Connection = NonNullable<StoreCatalog['store']>;
export type Offer = StoreProduct & { price: string; purchase: () => Promise<void> };
export type StoreSession = { offers: Offer[]; restore: () => Promise<void> };

const surface = import.meta.env.VITE_APP_SURFACE;
const nativePlatform =
  runtimeEnvironment === 'mobile-ios' || runtimeEnvironment === 'mobile-android'
    ? runtimeEnvironment
    : null;

// Unlabelled native shells may display the signed-in professional's current
// plan on legacy links. Only a declared professional-capable build can start
// a purchase or restore session. Browser and customer-only builds get neither.
export const storePlatform =
  surface === 'unified' || surface === 'provider' ? nativePlatform : null;
export const catalogPlatform =
  surface === undefined || surface === '' ? nativePlatform : storePlatform;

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
  const owner = authRequestScope();
  const assertSession = () => {
    if (owner !== authRequestScope() || isLocallySignedOut()) throw new Error('Session changed');
  };
  return serialized(async () => {
    if (!storePlatform) throw new Error('Unsupported store');
    assertSession();
    const { Purchases } = await import('@revenuecat/purchases-capacitor');
    const { appUserId, publicKey, products, storefront } = connection;
    if (!(await Purchases.isConfigured()).isConfigured) {
      assertSession();
      await Purchases.configure({ apiKey: publicKey, appUserID: appUserId });
    } else if ((await Purchases.getAppUserID()).appUserID !== appUserId) {
      assertSession();
      await Purchases.logIn({ appUserID: appUserId });
    }
    const assertOwner = async () => {
      if ((await Purchases.getAppUserID()).appUserID !== appUserId)
        throw new Error('Account changed');
      assertSession();
    };
    await assertOwner();
    const restore = () =>
      serialized(async () => {
        await assertOwner();
        await Purchases.restorePurchases();
      });
    const inMarket = async () => {
      if (!storefront || storefront === 'SYR' || countryCode === 'SY') return false;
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
                assertSession();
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
