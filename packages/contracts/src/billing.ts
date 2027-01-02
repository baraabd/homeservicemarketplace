import type { AnnualPaymentMethod, AnnualPlan, AnnualPlanCode } from './annual-plans';

export type BillingPlatform = 'web' | 'mobile-ios' | 'mobile-android' | 'native';
export type StorePlatform = Exclude<BillingPlatform, 'web' | 'native'>;
export type PaidPlan = Exclude<AnnualPlanCode, 'basic'>;

/** Classify the benefit delivered, independently of its price or its name. */
export const benefit = {
  booking: 'field-service',
  inspection: 'field-service',
  repair: 'field-service',
  serviceBundle: 'field-bundle',
  basic: 'free',
  pro: 'digital-subscription',
  pro_plus: 'digital-subscription',
  business: 'digital-subscription',
} as const satisfies Record<
  AnnualPlanCode | 'booking' | 'inspection' | 'repair' | 'serviceBundle',
  string
>;
type Benefit = (typeof benefit)[keyof typeof benefit] | 'digital-consumable';

export function paymentChannel(
  kind: Benefit,
  country: string,
  platform: BillingPlatform,
  storefrontEnabled = false,
) {
  if (kind === 'free' || !/^[A-Z]{2}$/u.test(country)) return 'none';
  if (kind === 'field-service' || kind === 'field-bundle') return 'field';
  if (platform === 'web') return 'account';
  if (!storefrontEnabled || country === 'SY') return 'none';
  if (platform === 'mobile-ios') return 'app-store';
  if (platform === 'mobile-android') return 'play';
  return 'none';
}

// Old destinations have no instrument tag. Recognize localized names even
// after editing, and keep the tag on renamed Apple Pay templates.
export function isApplePay(method: AnnualPaymentMethod) {
  if (method.instrument === 'APPLE_PAY') return true;
  const text = [
    method.id,
    method.nameEn,
    method.nameAr,
    method.checkoutUrl,
    method.recipientLabel,
    method.officeAddress,
    method.instructionsEn,
    method.instructionsAr,
  ]
    .join(' ')
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z\u0621-\u063a\u0641-\u064a\u067e]/gu, '');
  return (
    /applepay|ابل(?:باي|بي|پاي)|اپل(?:باي|بي|پاي)/u.test(text) ||
    /\s*pay/iu.test(method.nameEn + method.nameAr)
  );
}

export function acceptsAccountMethod(method: AnnualPaymentMethod, country: string) {
  return (
    method.enabled &&
    country === method.countryCode &&
    paymentChannel(benefit.pro, country, 'web') === 'account' &&
    (!isApplePay(method) || (country === 'SA' && method.kind === 'LINK'))
  );
}

export type StoreProduct = Pick<
  AnnualPlan,
  | 'nameAr'
  | 'nameEn'
  | 'annualPriceSyp'
  | 'maxConcurrentActiveJobs'
  | 'maxSpecialties'
  | 'maxRadiusKm'
> & {
  code: PaidPlan;
  productId: string;
};

export interface StoreCatalog {
  countryCode: string;
  current: Pick<AnnualPlan, 'code' | 'nameAr' | 'nameEn'>;
  membership: { platform: StorePlatform; expiresAt: string; autoRenew: boolean } | null;
  blocked: boolean;
  store: null | {
    appUserId: string;
    publicKey: string;
    storefront: string;
    products: StoreProduct[];
  };
}
