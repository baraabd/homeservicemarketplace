import type { AnnualPlanCode } from '@homeservicemarketplace/contracts';
import { Prisma } from '@homeservicemarketplace/database';
import { z } from 'zod';
import { annualLedgerMode } from './annual-payment-mode';
import { billingKeys as ANNUAL_KEYS, planCodes } from './annual-plan-policy';
import { AppError } from '../../shared/errors/app-error';

export const SHAMCASH_ADAPTER = 'hsm.shamcash.annual';
export const COUNTRY_ADAPTER = 'hsm.manual.annual';
export const annualAdapters = [SHAMCASH_ADAPTER, COUNTRY_ADAPTER];
export const annualRails = [
  'SHAM_CASH',
  'SYRIATEL_CASH',
  'CASH_OFFICE',
  'MANUAL_EXTERNAL',
] as const;
/** Reads and rejections must stay in the local ledger, even while sales are paused. */
export function annualBindingScope() {
  return { mode: annualLedgerMode(), adapterId: { in: annualAdapters } };
}
export const MAX_RECEIPT_BYTES = 5 * 1024 * 1024;
export { ANNUAL_KEYS };
export function annualCode(key: string): AnnualPlanCode {
  const match = planCodes.find((code) => ANNUAL_KEYS[code] === key);
  if (!match || match === 'basic') throw conflict('INVALID_PAID_PLAN');
  return match;
}

export function isUpgrade(from: AnnualPlanCode, to: AnnualPlanCode) {
  return planCodes.indexOf(to) > planCodes.indexOf(from);
}

export function changeSchedule(
  current: { planCode: AnnualPlanCode; expiresAt: Date } | null,
  planCode: AnnualPlanCode,
  now: Date,
) {
  const active = current && current.expiresAt > now ? current : null;
  const upgrade = active !== null && isUpgrade(active.planCode, planCode);
  return { replaceCurrent: upgrade, startsAt: active && !upgrade ? active.expiresAt : now };
}

const version = z
  .string()
  .regex(/^[1-9][0-9]{0,9}$/u)
  .transform(Number);
const reference = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_./-]{3,100}$/u)
  .transform((ref) => ref.toUpperCase());
const adminNote = z.string().trim().max(500);

export const queueCursor = z.uuid().optional();
export const proofInput = z
  .object({
    planCode: z.enum(['pro', 'pro_plus', 'business']),
    planVersion: version,
    gatewayVersion: version,
    simulationEndsAt: z.iso.datetime().optional(),
    methodId: z.union([z.literal('shamcash'), z.uuid()]).default('shamcash'),
    transactionRef: reference,
  })
  .strict();
export const settlementInput = z
  .object({
    transactionRef: reference,
    amountUsd: z.number().positive().max(100000).multipleOf(0.01),
  })
  .strict();
export const statementInput = z.strictObject({
  ...settlementInput.shape,
  decision: z.literal('approve'),
  companyAccountVerified: z.literal(true),
  paidAt: z.iso.datetime(),
  adminNote: adminNote.default(''),
});
export const decisionInput = z.union([
  statementInput,
  z.strictObject({
    decision: z.literal('approve'),
    adminNote: adminNote.default(''),
    expiresAt: z.iso
      .datetime()
      .regex(/T00:00:00(?:\.000)?Z$/u)
      .optional(),
  }),
  z.object({ decision: z.literal('reject'), adminNote: adminNote.min(1) }).strict(),
]);
export function selectedExpiry(startsAt: Date, expiresAt?: string) {
  if (!expiresAt) return undefined;
  const end = new Date(expiresAt);
  const ceiling = new Date(startsAt);
  ceiling.setUTCFullYear(startsAt.getUTCFullYear() + 2);
  if (!Number.isFinite(end.getTime()) || end <= startsAt || end > ceiling)
    throw conflict('INVALID_EXPIRY');
  return end;
}
export const returnToBasicInput = z
  .object({ subscriptionId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/u) })
  .strict();

export function parseInput<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success)
    throw new AppError('VALIDATION_ERROR', 'Invalid annual payment details.', 400);
  return result.data;
}

export function conflict(reason: string) {
  return new AppError('CONFLICT', 'Annual payment state changed or does not match.', 409, {
    reason,
  });
}
export function reviewUnavailable() {
  return new AppError('DEPENDENCY_UNAVAILABLE', 'Manual receipt review is unavailable.', 503, {
    reason: 'SHAMCASH_REVIEW_UNAVAILABLE',
  });
}

// Prisma 6 exposes the trigger's PostgreSQL check violation as an unknown
// request error. Never classify unrelated constraints or connectivity failures.
export function isAnnualProofMismatch(error: unknown) {
  return (
    error instanceof Prisma.PrismaClientUnknownRequestError &&
    /\b23514\b/u.test(error.message) &&
    error.message.includes('Annual proof lacks matching receipt, payment or decision')
  );
}

export function forbidden(reason = 'PAYMENT_ACCESS_DENIED') {
  return new AppError('FORBIDDEN', 'Annual payment access denied.', 403, { reason });
}
export function missingProof() {
  return new AppError('NOT_FOUND', 'Payment proof not found.', 404);
}
