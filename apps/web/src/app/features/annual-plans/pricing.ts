import { MAX_ANNUAL_PRICE_SYP, type AnnualPlan } from '@homeservicemarketplace/contracts';
import type { Lang } from './display';

// Amounts here are whole Syrian pounds. A missing historical amount must
// never be inferred from today's plan or rendered as a free subscription.
const grouped = new Intl.NumberFormat('en-US');

export function formatSyp(amount: number | bigint | null, lang: Lang) {
  if (amount == null || (typeof amount !== 'bigint' && !Number.isSafeInteger(amount)) || amount < 0)
    return '—';
  return `${grouped.format(amount)} ${lang === 'ar' ? 'ليرة سورية' : 'SYP'}`;
}

export function validPaymentAmount(amount: number | null): amount is number {
  return (
    amount != null && Number.isSafeInteger(amount) && amount > 0 && amount <= MAX_ANNUAL_PRICE_SYP
  );
}

export function hasAnnualPrice(plan: Pick<AnnualPlan, 'code' | 'annualPriceSyp'>) {
  return plan.code === 'basic'
    ? plan.annualPriceSyp === 0
    : validPaymentAmount(plan.annualPriceSyp);
}
