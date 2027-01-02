// Some ISO codes are also ordinary words (TRY, ALL). Match those next to
// amounts only, unless a payment link explicitly declares a currency.
let currencyCodes: Set<string> | undefined;
function knownCurrency(code: string): boolean {
  currencyCodes ??= new Set(
    typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('currency') : [],
  );
  return currencyCodes.has(code);
}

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
    if (code === 'SYP' || !knownCurrency(code)) continue;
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
