import { normalizeDigits } from './money/amount-unit';

// Shared with professional-title validation, which distinguishes links from other contact details.
const URL_PATTERN = /(https?:\/\/|www\.|\.(com|net|org|io|co|me|sy|ae|sa)\b)/i;
const EMAIL_PATTERN = /[\w.+-]@[\w-]+\.[\w.]/;

export function contactLinkIssue(value: string): 'CONTAINS_URL' | 'CONTAINS_CONTACT' | null {
  if (URL_PATTERN.test(value)) return 'CONTAINS_URL';
  if (EMAIL_PATTERN.test(value)) return 'CONTAINS_CONTACT';
  return null;
}

const CONTACT_CHANNEL =
  /\b(?:tel|sms|callto|facetime|mailto|whatsapp|tg)\s*:|wa\s*\.\s*(?:me|link)\b|whats?[\s-]*app|و[اأ]?تس(?:\s*[اأآإ]?ب)?(?!\p{L})/iu;
const PHONE_CANDIDATE = /\+?\p{Nd}(?:[\s\p{Pd}().,،٬/_]*\p{Nd}){6,}/gu;
const WORK_DATE =
  /^(?:(?:19|20)\d{2}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.](?:19|20)\d{2})$/;
const QUOTE = /^(?:[1-9]\d{0,6}|[1-9]\d{0,2}(?:[,٬. ]\d{3}){1,2})(?:[.,]\d{1,2})?$/;
const CURRENCY = /^(?:SAR|SYP|SEK|CAD|USD|ليرة|ل\.س|ريال|ر\.س|kr|\$)(?!\p{L})/iu;

function isQuotedPrice(match: RegExpExecArray): boolean {
  const amounts = match[0].split(/\p{Pd}/u);
  if (amounts.length > 2 || !amounts.every((amount) => QUOTE.test(amount.trim()))) return false;
  const end = match.index + match[0].length;
  // Only inspect the adjacent token, even in a long list of prices.
  const windowSize = 16;
  const suffix = match.input.slice(end, end + windowSize).trimStart();
  const prefix =
    match.input
      .slice(Math.max(0, match.index - windowSize), match.index)
      .trimEnd()
      .split(/\s/u)
      .pop() ?? '';
  return CURRENCY.test(suffix) || CURRENCY.test(prefix);
}

/** The API enforces this on both sides. A composer can use it for immediate feedback.
 * Normalize only the comparison string; never rewrite the user's draft or message. */
export function containsExternalContact(raw: string): boolean {
  const value = normalizeDigits(raw.normalize('NFKC')).replace(/[\p{Cf}\p{M}ـ]/gu, '');
  if (contactLinkIssue(value) || CONTACT_CHANNEL.test(value)) return true;

  // Count digits, not separators. A date or a price in a work discussion can
  // legitimately have seven digits. Don't exempt a national or +prefix number.
  const withoutTimes = value.replace(/\b(?:[01]?\d|2[0-3]):[0-5]\d\b/gu, '#');
  for (const match of withoutTimes.matchAll(PHONE_CANDIDATE)) {
    if (!WORK_DATE.test(match[0]) && !isQuotedPrice(match)) return true;
  }
  return false;
}
