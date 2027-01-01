export type CurrencyCode = string;
export type Money = Readonly<{ amountMinor: bigint; currency: CurrencyCode }>;

export const BILLING_INTERVALS = ['MONTHLY', 'ANNUAL'] as const;
export type BillingInterval = (typeof BILLING_INTERVALS)[number];

/** The generic purchase endpoint accepts only these configured rails. */
export const PAYMENT_METHODS = ['STRIPE', 'SHAM_CASH', 'SYRIATEL_CASH', 'CASH_OFFICE'] as const;
export type PurchasePaymentMethod = (typeof PAYMENT_METHODS)[number];
/** Only the annual review flow can create external manual intents. */
export type PaymentMethod = PurchasePaymentMethod | 'MANUAL_EXTERNAL';

export const PAYMENT_INTENT_STATUSES = [
  'CREATED',
  'AWAITING_PAYMENT',
  'PROCESSING',
  'SUCCEEDED',
  'FAILED',
  'CANCELLED',
  'EXPIRED',
] as const;
export type PaymentIntentStatus = (typeof PAYMENT_INTENT_STATUSES)[number];

export const SUBSCRIPTION_STATUSES = [
  'PENDING_PAYMENT',
  'ACTIVE',
  'EXPIRED',
  'SUSPENDED',
  'CANCELLED',
] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

export type EntitlementValue =
  | Readonly<{ kind: 'BOOLEAN'; enabled: boolean }>
  | Readonly<{ kind: 'LIMIT'; limit: number | null }>;

export interface PlanEntitlementContract {
  key: string;
  value: EntitlementValue;
}

export interface PublishedPlanVersionContract {
  id: string;
  planId: string;
  version: number;
  billingInterval: BillingInterval;
  priceMinor: bigint;
  currency: CurrencyCode;
  entitlements: readonly PlanEntitlementContract[];
  publishedAt: string;
}

export interface QuoteRequestContract {
  planVersionId: string;
  couponCode?: string;
  paymentMethod: PaymentMethod;
}

export interface QuoteContract {
  planVersionId: string;
  currency: CurrencyCode;
  subtotalMinor: bigint;
  discountMinor: bigint;
  totalMinor: bigint;
  couponId?: string;
  expiresAt: string;
}

export interface PaymentIntentContract extends QuoteContract {
  id: string;
  providerProfileId: string;
  method: PaymentMethod;
  status: PaymentIntentStatus;
}

export interface SubscriptionContract {
  publicCode?: string;
  id: string;
  providerProfileId: string;
  planVersionId: string;
  status: SubscriptionStatus;
  startsAt: string | null;
  endsAt: string | null;
}

export type EntitlementDecision = Readonly<{
  allowed: boolean;
  key: string;
  limit: number | null;
  used: number;
  remaining: number | null;
  reason?: 'NO_ACTIVE_SUBSCRIPTION' | 'NOT_INCLUDED' | 'LIMIT_REACHED';
}>;

export type LedgerSide = 'DEBIT' | 'CREDIT';
export interface LedgerEntryContract {
  accountId: string;
  side: LedgerSide;
  amountMinor: bigint;
  currency: CurrencyCode;
}

// R19 — hsm.money.v1 wire helpers and frozen financial contracts.
// wire.ts holds runtime functions (bigint parsing, canonical JSON). The web
// app must not import runtime values from contracts (CJS/Rollup boundary);
// it may import the types.
export * from './wire';
export * from './amount-unit';
export * from './financial-contracts';
export * from './api-contracts';
export * from './manual-payment-contracts';
export * from './financial-operations';
export * from './subscription-contracts';
export * from './access';
