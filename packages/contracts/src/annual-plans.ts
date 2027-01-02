/** Annual prices are whole Syrian pounds. Conversion to minor units belongs at the ledger boundary. */
export const MAX_ANNUAL_PRICE_SYP = 1_000_000_000;

export type AnnualPlanCode = 'basic' | 'pro' | 'pro_plus' | 'business';
export interface AnnualPlan {
  code: AnnualPlanCode;
  version: number;
  nameAr: string;
  nameEn: string;
  isActive: boolean;
  annualPriceSyp: number;
  serviceCommissionSyp: 0;
  maxSpecialties: number | null;
  specialtyApprovalMode: 'admin_low_priority' | 'ai_auto';
  aiConfidenceThreshold: number; // 0..1
  mapDelayMinutes: number;
  maxRadiusKm: number | null;
  directoryTier: 'none' | 'certified_craftsman' | 'certified_craftsman_plus' | 'certified_workshop';
  directBookingEnabled: boolean;
  maxConcurrentActiveJobs: number;
  maxScheduledJobs: number;
  allowScheduledQueueWhenBusy: boolean;
  priorityBidPlacement: boolean;
  autoCloseHours: number;
  priorityAlerts: boolean;
  maxPortfolioItems: number;
  qrCardEnabled: boolean;
}

/** Read-only price comparison. No payment, moderation or entitlement configuration. */
export type PublicAnnualPlan = Pick<
  AnnualPlan,
  | 'code'
  | 'nameAr'
  | 'nameEn'
  | 'annualPriceSyp'
  | 'maxSpecialties'
  | 'maxRadiusKm'
  | 'mapDelayMinutes'
  | 'maxConcurrentActiveJobs'
  | 'maxScheduledJobs'
  | 'allowScheduledQueueWhenBusy'
  | 'directBookingEnabled'
>;

/** Describes the catalog benefit. The server verifies the active term and job separately. */
export function includesPreBidChat(plan: Pick<AnnualPlan, 'code' | 'annualPriceSyp'>): boolean {
  return plan.code !== 'basic' && plan.annualPriceSyp > 0;
}

export interface ShamCashConfig {
  version: number;
  enabled: boolean;
  qrImageUrl: string;
  recipientLabel: string;
  instructionsAr: string;
  instructionsEn: string;
}
/** Public checkout instructions only. Gateway secrets never belong in the catalogue. */
export interface AnnualPaymentMethod extends ShamCashConfig {
  rail?: 'SYRIATEL_CASH';
  instrument?: 'APPLE_PAY';
  id: string;
  countryCode: string;
  nameAr: string;
  nameEn: string;
  kind: 'QR' | 'TRANSFER' | 'LINK' | 'OFFICE';
  checkoutUrl: string;
  officeAddress: string;
  officePhotos: string[];
}
export interface AnnualPlanAudit {
  id: string;
  changedByAdminId: string;
  key: string;
  version: number;
  previous: AnnualPlan | ShamCashConfig | AnnualPaymentMethod | null;
  next: AnnualPlan | ShamCashConfig | AnnualPaymentMethod;
  reason: string;
  createdAt: string;
}
export interface AnnualCatalog {
  methods?: AnnualPaymentMethod[];
  scannerReady?: boolean;
  manualReviewEnabled?: boolean;
  manualReviewBlocked?: boolean;
  /** A restricted re-rendered receipt can be reviewed for country-specific methods. */
  manualFallbackAvailable?: boolean;
  sandboxEnabled?: boolean;
  paymentMode?: 'SANDBOX' | 'LIVE' | 'DISABLED';
  plans: AnnualPlan[];
  shamCash: ShamCashConfig;
  history: AnnualPlanAudit[];
}

/** The machine-readable country, when present, takes precedence over legacy display text. */
interface ProviderMarket {
  annualEnrolled?: boolean;
  serviceAreaCountryCode?: string | null;
  serviceAreaCountry?: string | null;
}

export function annualPaymentCountry(provider: ProviderMarket): string | null {
  const code = provider.serviceAreaCountryCode?.trim().toUpperCase();
  if (code) return /^[A-Z]{2}$/u.test(code) ? code : null;
  const country = provider.serviceAreaCountry?.trim().toLowerCase();
  if (country && /^[a-z]{2}$/u.test(country)) return country.toUpperCase();
  if (
    ['saudi arabia', 'saudi', 'ksa', 'المملكة العربية السعودية', 'السعودية'].includes(country ?? '')
  )
    return 'SA';
  return country === 'sy' ||
    country === 'syria' ||
    country === 'syrian arab republic' ||
    country === 'الجمهورية العربية السورية' ||
    country === 'سوريا' ||
    country === 'سورية'
    ? 'SY'
    : null;
}

/** Preserve existing marketplace rules until an annual purchase enrolls the provider. */
export function isAnnualMarket(provider: ProviderMarket): boolean {
  return provider.annualEnrolled === true || annualPaymentCountry(provider) === 'SY';
}

export interface AnnualSandboxProvider {
  publicCode?: string;
  id: string;
  displayName: string;
  city: string | null;
}

export type AnnualSandboxChange = {
  expectedVersion: number;
  reason: string;
} & (
  | { action: 'GRANT'; planCode: AnnualPlanCode; durationDays: number; planVersion: number }
  | { action: 'EXPIRE' | 'REVERT' }
);

export interface AnnualSandboxEvent {
  version: number;
  action: AnnualSandboxChange['action'];
  planCode: AnnualPlanCode | null;
  startsAt: string;
  endsAt: string | null;
  changedByAdminId: string;
  reason: string;
}

export interface AnnualSandboxView {
  provider: AnnualSandboxProvider;
  version: number;
  current: AnnualPlan;
  simulation: { endsAt: string } | null;
  blocked: boolean;
  history: AnnualSandboxEvent[];
}

// Some ISO codes are also ordinary words (TRY, ALL). Match those next to
// amounts only, unless a payment link explicitly declares a currency.
const currencyCodes = new Set(
  typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('currency') : [],
);

/** A free-text safeguard for payment copy. Amounts and currency are always
 * bound separately by the server, never inferred from instructions or a URL. */
export function isSypPaymentText(value: string) {
  let text = value;
  // Check encoded and nested checkout parameters as well as visible copy.
  for (let pass = 0; pass < 3 && /%[\da-f]{2}/iu.test(text); pass++) {
    try {
      text = decodeURIComponent(text.replace(/%(?![\da-f]{2})/giu, '%25'));
    } catch {
      return false;
    }
  }
  text = text.normalize('NFKC').replace(/[\p{Cf}\p{M}ـ]/gu, '');
  if (/%[\da-f]{2}/iu.test(text)) return false;
  if (
    /(?:دولار|ريال|درهم|دينار|جنيه|يورو|لير(?:ة|ات) (?:ال)?تركي[ةه]|لير(?:ة|ات) (?:ال)?لبناني[ةه]|ر\. ?س(?!\p{L})|﷼|⃁|\p{Sc})/iu.test(
      text,
    )
  )
    return false;
  if (
    /(?:^|[^a-z])(?:USD|SAR|SEK|CAD|EUR|AED|EGP|GBP|JOD|KWD|QAR|OMR|BHD|LBP|IQD|USDT|BTC|dollars?|riyals?|euros?|dirhams?|dinars?)(?![a-z])/iu.test(
      text,
    )
  )
    return false;
  for (const match of text.matchAll(/(?:^|[^a-z])([a-z]{3})(?![a-z])/giu)) {
    const code = match[1].toUpperCase();
    if (code === 'SYP' || !currencyCodes.has(code)) continue;
    const start = match.index! + match[0].length - 3;
    if (
      /\p{N}$/u.test(text.slice(0, start).trimEnd()) ||
      /^\p{N}/u.test(text.slice(start + 3).trimStart())
    )
      return false;
  }
  for (const match of text.matchAll(
    /(?:^|[?&#;/\s])(?:currency(?:[_-]?code)?|ccy)=([^&#;\s]*)/giu,
  )) {
    if (match[1].toUpperCase() !== 'SYP') return false;
  }
  return true;
}

/** Only render destinations on HTTPS. Template values must stay out of the authority. */
export function securePaymentUrl(value: string) {
  if (
    typeof value !== 'string' ||
    value.length > 2048 ||
    !/^https:\/\/[^@/?#{}]+(?:[/?#]|$)/i.test(value) ||
    /[\s\\]/u.test(value) ||
    /[{}]/u.test(value.replace(/\{(?:amountSyp|plan)\}/gu, ''))
  )
    return false;
  try {
    const url = new URL(value);
    return !url.username && !url.password && url.protocol === 'https:';
  } catch {
    return false;
  }
}

export function isReservedAnnualGateway(method: AnnualPaymentMethod): boolean {
  if (/stripe|سترايب/iu.test(method.nameEn + ' ' + method.nameAr)) return true;
  return (
    securePaymentUrl(method.checkoutUrl) &&
    /(^|\.)stripe\.(com|network)\.?$/iu.test(new URL(method.checkoutUrl).hostname)
  );
}

/** Shared after field parsing. The server verifies QR bytes, the editor also waits for image decoding. */
export function validAnnualPaymentMethod(method: AnnualPaymentMethod, qrValid = true): boolean {
  if (!method.nameAr.trim() || !method.nameEn.trim() || isReservedAnnualGateway(method))
    return false;
  if (method.kind !== 'OFFICE' && (method.officeAddress || method.officePhotos.length))
    return false;
  if (method.kind !== 'LINK' && method.checkoutUrl) return false;
  if (method.kind !== 'QR' && method.qrImageUrl) return false;
  if (
    ![
      method.nameAr,
      method.nameEn,
      method.recipientLabel,
      method.instructionsAr,
      method.instructionsEn,
      method.checkoutUrl,
      method.officeAddress,
    ].every(isSypPaymentText)
  )
    return false;
  if (method.checkoutUrl && !securePaymentUrl(method.checkoutUrl)) return false;
  if (method.officePhotos.some((url) => !securePaymentUrl(url) || url.includes('{'))) return false;
  if (!method.enabled) return true;
  if (!method.recipientLabel.trim()) return false;
  switch (method.kind) {
    case 'QR':
      return Boolean(method.qrImageUrl && qrValid);
    case 'TRANSFER':
      return Boolean(method.instructionsAr.trim() || method.instructionsEn.trim());
    case 'LINK':
      return Boolean(method.checkoutUrl);
    case 'OFFICE':
      return Boolean(method.officeAddress.trim() && method.officePhotos.length);
    default:
      return false;
  }
}
