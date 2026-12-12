import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { AppError } from '../../../shared/errors/app-error';
import { StripeSdk } from '../adapters/stripe/stripe-sdk';
import { StripeSandboxConfiguration } from '../adapters/stripe/stripe-sandbox.config';

export const RECONCILIATION_PAGE_SIZE = 25;
export const RECONCILIATION_MAX_PAGES = 100;
export const RECONCILIATION_VERSION = 'hsm.reconciliation.v2' as const;
export interface StatementScope {
  adapterId: string;
  mode: string;
  accountReference: string;
  currency: string;
  startsAt: Date;
  endsAt: Date;
}
export interface StatementObservation {
  sourceEventId: string;
  sourceId: string | null;
  kind: 'COLLECTION' | 'REFUND' | 'OTHER';
  externalOperationId: string | null;
  paymentIntentReference: string | null;
  amountMinor: string;
  sourceAmountMinor: string | null;
  currency: string;
  sourceCurrency: string | null;
  feeMinor: string;
  netMinor: string;
  observedAt: string;
  available: boolean;
  outcome: 'SUCCEEDED' | 'PENDING' | 'FAILED' | 'UNSUPPORTED';
  factDigest: string;
}
export interface StatementPage {
  observations: StatementObservation[];
  nextCursor: string | null;
  sourceComplete: boolean;
  evidenceDigest: string;
}
export function reconciliationError(reason: string, status = 409): AppError {
  return new AppError(
    status === 503
      ? 'DEPENDENCY_UNAVAILABLE'
      : status === 400
        ? 'VALIDATION_ERROR'
        : status === 403
          ? 'FORBIDDEN'
          : status === 404
            ? 'NOT_FOUND'
            : 'CONFLICT',
    'Reconciliation operation could not be verified.',
    status,
    { reason },
  );
}
export function reconciliationDigest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

const providerId = z.string().regex(/^[a-z][a-z0-9_]{1,20}_[A-Za-z0-9]{1,180}$/u);
const currency = z.string().regex(/^[a-z]{3}$/u);
const integer = z.number().int().safe();
const chargeSchema = z.object({
  id: z.string().regex(/^ch_[A-Za-z0-9]{1,180}$/u),
  object: z.literal('charge'),
  livemode: z.literal(false),
  payment_intent: z
    .string()
    .regex(/^pi_[A-Za-z0-9]{1,180}$/u)
    .nullable(),
  amount: integer.positive(),
  amount_captured: integer.nonnegative(),
  currency,
  paid: z.boolean(),
  captured: z.boolean(),
  status: z.enum(['succeeded', 'pending', 'failed']),
});
const refundSchema = z.object({
  id: z.string().regex(/^re_[A-Za-z0-9]{1,180}$/u),
  object: z.literal('refund'),
  payment_intent: z
    .string()
    .regex(/^pi_[A-Za-z0-9]{1,180}$/u)
    .nullable(),
  amount: integer.positive(),
  currency,
  status: z.enum(['succeeded', 'pending', 'requires_action', 'failed', 'canceled']),
});
const rowSchema = z.object({
  id: z.string().regex(/^txn_[A-Za-z0-9]{1,180}$/u),
  object: z.literal('balance_transaction'),
  amount: integer,
  fee: integer,
  net: integer,
  currency,
  created: integer.positive(),
  status: z.enum(['available', 'pending']),
  type: z.string().min(1).max(64),
  source: z.unknown(),
});
const pageSchema = z.object({
  object: z.literal('list'),
  has_more: z.boolean(),
  data: z.array(rowSchema).max(RECONCILIATION_PAGE_SIZE),
});

/** Official SDK/account authority supplies input. No HTTP body can import a
 * statement or claim authentication. Raw provider/customer data is discarded. */
@Injectable()
export class StatementImportService {
  constructor(
    private readonly sdk: StripeSdk,
    private readonly configuration: StripeSandboxConfiguration,
  ) {}

  scope(
    currencyCode: string,
  ): Pick<StatementScope, 'adapterId' | 'mode' | 'accountReference' | 'currency'> {
    const settings = this.configuration.requireEnabled();
    if (!settings.bindings.some((binding) => binding.currency === currencyCode))
      throw reconciliationError('RECONCILIATION_CURRENCY_UNAPPROVED', 503);
    return {
      adapterId: 'hsm.stripe.v1',
      mode: 'SANDBOX',
      accountReference: settings.accountReference,
      currency: currencyCode,
    };
  }
  available(): boolean {
    return this.configuration.isEnabled();
  }
  authority(): { id: string; accountReference: string; currencies: string[] } {
    const settings = this.configuration.requireEnabled();
    return {
      id: reconciliationDigest({
        adapterId: 'hsm.stripe.v1',
        mode: 'SANDBOX',
        accountReference: settings.accountReference,
      }),
      accountReference: settings.accountReference,
      currencies: [...new Set(settings.bindings.map((binding) => binding.currency))],
    };
  }
  assertScope(scope: StatementScope): void {
    const expected = this.scope(scope.currency);
    if (
      scope.adapterId !== expected.adapterId ||
      scope.mode !== 'SANDBOX' ||
      scope.accountReference !== expected.accountReference
    )
      throw reconciliationError('RECONCILIATION_SOURCE_SCOPE_INVALID', 503);
  }
  async page(scope: StatementScope, cursor: string | null): Promise<StatementPage> {
    this.assertScope(scope);
    const raw = await this.sdk.statementPage({
      accountReference: scope.accountReference,
      mode: 'SANDBOX',
      currency: scope.currency,
      startsAt: scope.startsAt.getTime() / 1000,
      endsAt: scope.endsAt.getTime() / 1000,
      cursor,
    });
    this.assertScope(scope); // Credential expiration while the provider was responding.
    return normalizeStatementPage(raw, scope, cursor);
  }
}

export function normalizeStatementPage(
  raw: unknown,
  scope: StatementScope,
  cursor: string | null,
): StatementPage {
  let bytes: number;
  try {
    bytes = Buffer.byteLength(JSON.stringify(raw), 'utf8');
  } catch {
    throw reconciliationError('RECONCILIATION_STATEMENT_INVALID');
  }
  if (bytes > 524_288) throw reconciliationError('RECONCILIATION_STATEMENT_TOO_LARGE');
  const parsed = pageSchema.safeParse(raw);
  if (!parsed.success || (parsed.data.has_more && parsed.data.data.length === 0))
    throw reconciliationError('RECONCILIATION_STATEMENT_INVALID');
  const page = parsed.data;
  if (new Set(page.data.map((row) => row.id)).size !== page.data.length)
    throw reconciliationError('RECONCILIATION_DUPLICATE_PAGE_ENTRY');
  const observations = page.data.map((row): StatementObservation => {
    if (
      row.currency.toUpperCase() !== scope.currency ||
      row.created * 1000 < scope.startsAt.getTime() ||
      row.created * 1000 >= scope.endsAt.getTime() ||
      BigInt(row.amount) - BigInt(row.fee) !== BigInt(row.net)
    )
      throw reconciliationError('RECONCILIATION_STATEMENT_SCOPE_MISMATCH');
    let kind: StatementObservation['kind'] = 'OTHER';
    let sourceId: string | null = null;
    let externalOperationId: string | null = null;
    let paymentIntentReference: string | null = null;
    let sourceAmountMinor: string | null = null;
    let sourceCurrency: string | null = null;
    let outcome: StatementObservation['outcome'] = 'UNSUPPORTED';
    if (['charge', 'payment'].includes(row.type)) {
      const charge = chargeSchema.safeParse(row.source);
      if (!charge.success) throw reconciliationError('RECONCILIATION_CHARGE_SOURCE_INVALID');
      sourceId = charge.data.id;
      externalOperationId = paymentIntentReference = charge.data.payment_intent;
      kind = externalOperationId ? 'COLLECTION' : 'OTHER';
      sourceAmountMinor = String(charge.data.amount);
      sourceCurrency = charge.data.currency.toUpperCase();
      outcome =
        charge.data.status === 'failed'
          ? 'FAILED'
          : charge.data.status === 'succeeded' &&
              charge.data.paid &&
              charge.data.captured &&
              charge.data.amount_captured === charge.data.amount
            ? 'SUCCEEDED'
            : 'PENDING';
    } else if (['refund', 'payment_refund'].includes(row.type)) {
      const refund = refundSchema.safeParse(row.source);
      if (!refund.success) throw reconciliationError('RECONCILIATION_REFUND_SOURCE_INVALID');
      sourceId = externalOperationId = refund.data.id;
      paymentIntentReference = refund.data.payment_intent;
      kind = paymentIntentReference ? 'REFUND' : 'OTHER';
      sourceAmountMinor = String(refund.data.amount);
      sourceCurrency = refund.data.currency.toUpperCase();
      outcome =
        refund.data.status === 'succeeded'
          ? 'SUCCEEDED'
          : ['failed', 'canceled'].includes(refund.data.status)
            ? 'FAILED'
            : 'PENDING';
    } else if (row.source !== null && row.source !== undefined) {
      const id = typeof row.source === 'string' ? row.source : (row.source as { id?: unknown }).id;
      const parsedId = providerId.safeParse(id);
      if (!parsedId.success) throw reconciliationError('RECONCILIATION_SOURCE_ID_INVALID');
      sourceId = parsedId.data;
    }
    const fact = {
      sourceEventId: row.id,
      sourceId,
      kind,
      externalOperationId,
      paymentIntentReference,
      amountMinor: String(row.amount),
      sourceAmountMinor,
      currency: scope.currency,
      sourceCurrency,
      feeMinor: String(row.fee),
      netMinor: String(row.net),
      observedAt: new Date(row.created * 1000).toISOString(),
    };
    // Availability and source outcome can legitimately change. Immutable facts
    // dedupe across windows; each run separately preserves its observed outcome.
    return {
      ...fact,
      available: row.status === 'available',
      outcome,
      factDigest: reconciliationDigest(fact),
    };
  });
  const nextCursor = page.has_more ? observations.at(-1)!.sourceEventId : null;
  if (nextCursor !== null && nextCursor === cursor)
    throw reconciliationError('RECONCILIATION_CURSOR_NOT_ADVANCED');
  return {
    observations,
    nextCursor,
    sourceComplete: !page.has_more,
    evidenceDigest: reconciliationDigest(observations),
  };
}
