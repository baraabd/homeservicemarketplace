import {
  APPROVED_CURRENCY_SCALES,
  MAX_ANNUAL_PRICE_SYP,
  isSypPaymentText,
  validAnnualPaymentMethod,
  acceptsAccountMethod,
  type AnnualPaymentMethod,
  type AnnualPlan,
  type AnnualPlanCode,
  type ShamCashConfig,
} from '@homeservicemarketplace/contracts';
import { z } from 'zod';
import { qrReference } from './annual-qr-reference';

export const planCodes = [
  'basic',
  'pro',
  'pro_plus',
  'business',
] as const satisfies readonly AnnualPlanCode[];
export const billingKeys: Record<AnnualPlanCode, string> = {
  basic: 'annual-basic',
  pro: 'annual-pro',
  pro_plus: 'annual-pro-plus',
  business: 'annual-business',
};

const version = z.int().positive().max(2147483646);
const name = z.string().trim().min(1).max(64);
const limit = z.int().min(1).max(100);

export const annualPrice = z.int().min(0).max(MAX_ANNUAL_PRICE_SYP);

// The annual catalog, statements and receipts use whole Syrian pounds.
// Only the immutable billing and ledger tables use integer minor units.
const minorPerPound = 10n ** BigInt(APPROVED_CURRENCY_SCALES.SYP);

export function annualPriceMinor(amountSyp: number): bigint {
  return BigInt(amountSyp) * minorPerPound;
}

/** Never relabel a historical payment or round an invalid amount for review. */
export function annualAmountSyp({
  currency,
  totalMinor,
}: {
  currency: string;
  totalMinor: bigint;
}): number | null {
  if (currency !== 'SYP' || totalMinor % minorPerPound !== 0n) return null;
  const amount = Number(totalMinor / minorPerPound);
  return amount > 0 && amount <= MAX_ANNUAL_PRICE_SYP ? amount : null;
}

export const annualPlanSchema: z.ZodType<AnnualPlan> = z
  .strictObject({
    code: z.enum(planCodes),
    version,
    nameAr: name,
    nameEn: name,
    isActive: z.boolean(),
    annualPriceSyp: annualPrice,
    serviceCommissionSyp: z.literal(0),
    maxSpecialties: limit.nullable(),
    specialtyApprovalMode: z.enum(['admin_low_priority', 'ai_auto']),
    aiConfidenceThreshold: z.number().min(0).max(1),
    mapDelayMinutes: z.int().min(0).max(1440),
    maxRadiusKm: z.int().positive().max(500).nullable(),
    directoryTier: z.enum([
      'none',
      'certified_craftsman',
      'certified_craftsman_plus',
      'certified_workshop',
    ]),
    directBookingEnabled: z.boolean(),
    maxConcurrentActiveJobs: limit,
    maxScheduledJobs: z.int().min(0).max(100),
    allowScheduledQueueWhenBusy: z.boolean(),
    priorityBidPlacement: z.boolean(),
    priorityAlerts: z.boolean(),
    autoCloseHours: z.int().min(1).max(720),
    maxPortfolioItems: limit,
    qrCardEnabled: z.boolean(),
  })
  .refine(
    (p) => (p.code === 'basic' ? p.isActive && p.annualPriceSyp === 0 : p.annualPriceSyp > 0),
    'The fallback plan is always free and available. Paid plans require a positive price.',
  )
  .refine(
    (p) => !p.directBookingEnabled || p.directoryTier !== 'none',
    'Direct booking requires a directory profile.',
  )
  .refine(
    (p) => !p.allowScheduledQueueWhenBusy || p.maxScheduledJobs > 0,
    'An enabled queue must have at least one slot.',
  );

export function validQrImage(value: string) {
  if (!value) return true;
  if (value.startsWith('data:')) {
    const match = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/u.exec(value);
    if (!match) return false;
    const bytes = Buffer.from(match[2], 'base64');
    return (
      bytes.length > 16 &&
      bytes.toString('base64') === match[2] &&
      (match[1] === 'png'
        ? bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'
        : bytes.subarray(0, 3).toString('hex') === 'ffd8ff')
    );
  }
  if (value.length > 2048 || !URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === 'https:' && !url.username && !url.password;
}

const instructions = z.string().trim().max(1000).refine(isSypPaymentText);
const destinationFields = {
  enabled: z.boolean(),
  qrImageUrl: z.string().trim().max(65000).refine(validQrImage),
  recipientLabel: z.string().trim().max(128).refine(isSypPaymentText),
  instructionsAr: instructions,
  instructionsEn: instructions,
};
export const gatewaySchema = z
  .strictObject({ version, ...destinationFields })
  .refine(
    (g) => !g.enabled || Boolean(g.qrImageUrl && g.recipientLabel),
    'An enabled payment destination requires a QR image and recipient.',
  ) satisfies z.ZodType<ShamCashConfig>;

const reason = z.string().trim().min(3).max(500);
export const planChange = z.strictObject({ plan: annualPlanSchema, reason });
export const gatewayChange = z.strictObject({ config: gatewaySchema, reason });

const destinationSchema = z
  .strictObject({
    ...destinationFields,
    id: z.union([z.literal(''), z.uuid()]),
    version: z.union([z.literal(0), version]),
    countryCode: z.string().regex(/^[A-Z]{2}$/u),
    nameAr: name,
    nameEn: name,
    kind: z.enum(['QR', 'TRANSFER', 'LINK', 'OFFICE']),
    instrument: z.literal('APPLE_PAY').optional(),
    rail: z.literal('SYRIATEL_CASH').optional(),
    checkoutUrl: z.string().trim().max(2048),
    officeAddress: z.string().trim().max(500),
    officePhotos: z.array(z.string().trim().max(2048)).max(6),
  })
  .refine(
    (m) =>
      (m.id === '') === (m.version === 0) &&
      (!m.rail || (m.countryCode === 'SY' && m.kind === 'QR')) &&
      validAnnualPaymentMethod(m),
  ) satisfies z.ZodType<AnnualPaymentMethod>;
export const methodSchema = destinationSchema.refine(
  (method) => !method.enabled || acceptsAccountMethod(method, method.countryCode),
);
export const methodChange = z.strictObject({ method: methodSchema, reason });

// A private reference is valid only when loading a server-owned database row.
const storedQr = destinationFields.qrImageUrl.or(
  z
    .string()
    .max(160)
    .refine((value) => qrReference(value) !== null),
);
export const storedGatewaySchema = gatewaySchema.safeExtend({ qrImageUrl: storedQr });
export const storedMethodSchema = destinationSchema.safeExtend({ qrImageUrl: storedQr });

/** Disable outdated destinations on read without mutating their records, keys
 * or versions. An admin must correct and explicitly re-enable the draft. */
export function paymentDraft(value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const draft: Record<string, unknown> = { ...value };
  for (const key of [
    'instructionsAr',
    'instructionsEn',
    'recipientLabel',
    'nameAr',
    'nameEn',
    'checkoutUrl',
    'officeAddress',
  ]) {
    const field = draft[key];
    if (typeof field !== 'string' || isSypPaymentText(field)) continue;
    draft.enabled = false;
    draft[key] = key === 'nameAr' ? 'وسيلة دفع' : key === 'nameEn' ? 'Payment method' : '';
  }
  return draft;
}
