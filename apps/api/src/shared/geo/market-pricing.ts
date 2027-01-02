import { isISO31661Alpha2 } from 'class-validator';
import { APPROVED_CURRENCY_SCALES, type ApprovedCurrency } from '@homeservicemarketplace/contracts';

const CURRENCY_BY_COUNTRY: Readonly<Record<string, ApprovedCurrency>> = {
  SA: 'SAR',
  SY: 'SYP',
  SE: 'SEK',
  CA: 'CAD',
};
const names = new Intl.DisplayNames(['en'], { type: 'region' });
const arabicNames = new Intl.DisplayNames(['ar'], { type: 'region' });
const COUNTRY_CODES = Array.from({ length: 26 * 26 }, (_, index) =>
  String.fromCharCode(65 + Math.floor(index / 26), 65 + (index % 26)),
).filter((code) => isISO31661Alpha2(code));

export function countryLabels(code: string): string[] {
  return [
    ...new Set(
      [
        code,
        names.of(code),
        arabicNames.of(code),
        ...(code === 'SY' ? ['Syrian Arab Republic', 'سورية', 'الجمهورية العربية السورية'] : []),
      ].filter((label): label is string => !!label),
    ),
  ];
}
const COUNTRY_BY_LABEL = new Map<string, string | null>();
for (const country of COUNTRY_CODES) {
  for (const label of countryLabels(country)) {
    const key = label.toLocaleLowerCase('en');
    const existing = COUNTRY_BY_LABEL.get(key);
    COUNTRY_BY_LABEL.set(key, existing !== undefined && existing !== country ? null : country);
  }
}

export function canonicalCountryCode(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const code = value.trim().toUpperCase();
  return isISO31661Alpha2(code) ? code : null;
}

export function canonicalCountryName(code: string | null | undefined): string | null {
  const country = canonicalCountryCode(code);
  return country ? (names.of(country) ?? country) : null;
}

/** Exact country labels only. Never infer a country from a city or coordinates. */
export function explicitAddressCountry(value: unknown): string | null {
  const code = canonicalCountryCode(value);
  if (code) return code;
  if (typeof value !== 'string') return null;
  const label = value.trim().toLocaleLowerCase('en');
  return COUNTRY_BY_LABEL.get(label) ?? null;
}

/** Compatibility for an explicitly recorded country name; never a city guess. */
export function providerCountry(profile: {
  serviceAreaCountryCode?: string | null;
  serviceAreaCountry?: string | null;
}): string | null {
  return profile.serviceAreaCountryCode
    ? canonicalCountryCode(profile.serviceAreaCountryCode)
    : explicitAddressCountry(profile.serviceAreaCountry);
}

export function requestCountry(request: {
  countryCode?: string | null;
  addressSnapshot: unknown;
}): string | null {
  if (request.countryCode) return canonicalCountryCode(request.countryCode);
  const snapshot = request.addressSnapshot;
  return snapshot && typeof snapshot === 'object' && 'country' in snapshot
    ? explicitAddressCountry(snapshot.country)
    : null;
}

export function marketPrice(countryCode: string | null | undefined) {
  const country = canonicalCountryCode(countryCode);
  const currency = country ? CURRENCY_BY_COUNTRY[country] : undefined;
  return currency
    ? { countryCode: country!, currency, amountScale: APPROVED_CURRENCY_SCALES[currency] }
    : null;
}

/** Null identifies a pre-market request, whose original quote policy was SAR. */
export function requestCurrency(currency: string | null | undefined): ApprovedCurrency {
  if (currency === null || currency === undefined) return 'SAR';
  if (Object.hasOwn(APPROVED_CURRENCY_SCALES, currency)) return currency as ApprovedCurrency;
  throw new Error('Stored request currency is not approved.');
}
