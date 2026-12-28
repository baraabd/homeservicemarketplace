import { timingSafeEqual } from 'node:crypto';
import type { PaidPlan, StorePlatform } from '@homeservicemarketplace/contracts';
import { z } from 'zod';
import { annualLedgerMode } from './annual-payment-mode';
import { AppError } from '../../shared/errors/app-error';

export const storePlatform = z.enum(['mobile-ios', 'mobile-android']);
const product = z.strictObject({
  code: z.enum(['pro', 'pro_plus', 'business']),
  // Play SDK identifiers may include a base plan suffix. The REST subscription
  // dictionary can instead be keyed by the store product alone.
  productId: z.string().regex(/^[A-Za-z0-9._:-]{1,180}$/u),
  receiptId: z
    .string()
    .regex(/^[A-Za-z0-9._:-]{1,180}$/u)
    .optional(),
});
const channel = (prefix: RegExp) =>
  z.strictObject({
    publicKey: z.string().regex(prefix),
    countries: z.record(z.string().regex(/^[A-Z]{2}$/u), z.string().regex(/^[A-Z]{3}$/u)),
    products: z
      .array(product)
      .min(1)
      .refine(
        (items) =>
          new Set(items.map((item) => item.receiptId ?? item.productId)).size === items.length &&
          new Set(items.map((item) => item.productId)).size === items.length,
      ),
  });
const schema = z.strictObject({
  mode: z.enum(['SANDBOX', 'LIVE']),
  sales: z.boolean(),
  'mobile-ios': channel(/^appl_[a-zA-Z0-9]+$/u).optional(),
  'mobile-android': channel(/^goog_[a-zA-Z0-9]+$/u).optional(),
});

export type StoreConfig = z.infer<typeof schema>;

export function storeConfig(env = process.env): StoreConfig | null {
  if (
    !env.STORE_CATALOG ||
    !env.STORE_REST_KEY?.startsWith('sk_') ||
    (env.STORE_WEBHOOK_TOKEN?.length ?? 0) < 32
  )
    return null;
  try {
    const parsed = schema.safeParse(JSON.parse(env.STORE_CATALOG));
    return parsed.success && parsed.data.mode === annualLedgerMode() ? parsed.data : null;
  } catch {
    return null;
  }
}

export function acceptsStoreHook(
  header: string | undefined,
  token = process.env.STORE_WEBHOOK_TOKEN,
) {
  if (!header || !token || token.length < 32) return false;
  const actual = Buffer.from(header);
  const expected = Buffer.from('Bearer ' + token);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

const subscription = z.object({
  store: z.string(),
  is_sandbox: z.boolean(),
  ownership_type: z.string().nullable().optional(),
  purchase_date: z.iso.datetime({ offset: true }),
  expires_date: z.iso.datetime({ offset: true }).nullable(),
  refunded_at: z.string().nullable().optional(),
  unsubscribe_detected_at: z.string().nullable().optional(),
  billing_issues_detected_at: z.string().nullable().optional(),
});
const subscriberResponse = z.object({
  request_date_ms: z.number().int().positive(),
  subscriber: z.object({
    original_app_user_id: z.string(),
    subscriptions: z.record(z.string(), subscription),
  }),
});
type Term = {
  platform: StorePlatform;
  productId: string;
  planCode: PaidPlan;
  startsAt: Date;
  expiresAt: Date;
  autoRenew: boolean;
};

export function storeUnavailable() {
  return new AppError('DEPENDENCY_UNAVAILABLE', 'Store verification unavailable.', 503);
}

/** A cancelled renewal remains usable until expiry. A refund revokes it now.
 * No webhook fields, app-supplied prices or local SDK entitlements grant access. */
export function verifiedTerm(body: unknown, id: string, config: StoreConfig, now = Date.now()) {
  const result = subscriberResponse.safeParse(body);
  if (
    !result.success ||
    result.data.subscriber.original_app_user_id !== id ||
    Math.abs(result.data.request_date_ms - now) > 5 * 60_000
  )
    throw storeUnavailable();
  const checkedAt = new Date(result.data.request_date_ms);
  let term: Term | null = null;
  for (const [sku, receipt] of Object.entries(result.data.subscriber.subscriptions)) {
    if (
      receipt.is_sandbox !== (config.mode === 'SANDBOX') ||
      receipt.refunded_at ||
      receipt.ownership_type === 'FAMILY_SHARED' ||
      !receipt.expires_date
    )
      continue;
    const platform =
      receipt.store === 'app_store'
        ? 'mobile-ios'
        : receipt.store === 'play_store'
          ? 'mobile-android'
          : null;
    const item =
      platform && config[platform]?.products.find((p) => (p.receiptId ?? p.productId) === sku);
    if (!platform || !item) continue;
    const startsAt = new Date(receipt.purchase_date);
    const expiresAt = new Date(receipt.expires_date);
    if (startsAt > checkedAt || expiresAt <= checkedAt || (term && term.startsAt >= startsAt))
      continue;
    term = {
      platform,
      productId: item.productId,
      planCode: item.code,
      startsAt,
      expiresAt,
      autoRenew: !receipt.unsubscribe_detected_at && !receipt.billing_issues_detected_at,
    };
  }
  return { checkedAt, term };
}

export async function fetchTerm(id: string, config: StoreConfig) {
  try {
    const response = await fetch(
      'https://api.revenuecat.com/v1/subscribers/' + encodeURIComponent(id),
      {
        redirect: 'error',
        signal: AbortSignal.timeout(6000),
        headers: {
          Authorization: 'Bearer ' + process.env.STORE_REST_KEY,
          Accept: 'application/json',
          ...(config.mode === 'SANDBOX' ? { 'X-Is-Sandbox': 'true' } : {}),
        },
      },
    );
    if (!response.ok) throw storeUnavailable();
    return verifiedTerm(await response.json(), id, config);
  } catch {
    // Never log provider responses or authorization headers.
    throw storeUnavailable();
  }
}
