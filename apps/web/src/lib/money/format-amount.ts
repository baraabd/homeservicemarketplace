import { minorToDecimal } from '@homeservicemarketplace/contracts';

// K02 (hsm.amount-unit.v1) — the one web formatter for bid and booking
// amounts, used by every role's screen.
//
// • amountScale non-null: the integer is minor units. It is turned into an
//   exact decimal STRING (10025 at scale 2 → "100.25") and handed to Intl as
//   a string, so no binary float ever stands between the stored integer and
//   the text. Each amount is formatted in its OWN currency.
// • amountScale null: a pre-K02 amount whose unit nobody can prove. It is
//   printed as stored, with an explicit "unverified" label — never divided,
//   multiplied or given a currency symbol it may not deserve.
//
// Locales carry an explicit region: a bare "ar" resolves differently in
// Node and in Chromium (see env_icu_ar_locale_split).

export type MoneyLang = 'en' | 'ar';

export const MONEY_LOCALE: Record<MoneyLang, string> = { en: 'en-SA', ar: 'ar-SA' };

const LEGACY_LABEL: Record<MoneyLang, string> = {
  en: 'unverified legacy amount',
  ar: 'مبلغ قديم بوحدة غير مؤكدة',
};

export function formatAmount(
  amount: number,
  currency: string,
  amountScale: number | null | undefined,
  lang: MoneyLang,
  display: 'standard' | 'review' = 'standard',
): string {
  const locale = MONEY_LOCALE[lang];
  // A missing scale (an older API payload) is treated exactly like null:
  // the unit is unproven, so nothing is divided and the label says so.
  if (amountScale === null || amountScale === undefined) {
    const raw = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(amount);
    return `${raw} ${currency} · ${LEGACY_LABEL[lang]}`;
  }
  const decimal = minorToDecimal(amount, amountScale);
  // The Arabic review desk uses Latin digits and ل.س for verified SYP.
  // Hide only the zero fraction of a whole amount. Keep the full scale
  // whenever a fraction is present, including its trailing zeroes.
  const shortSyp = display === 'review' && lang === 'ar' && currency === 'SYP';
  const format = new Intl.NumberFormat(shortSyp ? 'en-US' : locale, {
    style: shortSyp ? 'decimal' : 'currency',
    currency,
    currencyDisplay: 'code',
    minimumFractionDigits: shortSyp && /\.0+$/.test(decimal) ? 0 : amountScale,
    maximumFractionDigits: amountScale,
  }).format as unknown as (value: string) => string;
  const formatted = format(decimal);
  return shortSyp ? `${formatted} ل.س` : formatted;
}

export function isLegacyAmount(amountScale: number | null | undefined): boolean {
  return amountScale === null || amountScale === undefined;
}
