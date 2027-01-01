/** Public references are searchable labels, never authorization or relational keys. */
export const ENTITY_CODE_PREFIX = {
  user: 'U',
  serviceRequest: 'R',
  providerProfile: 'P',
  requestIntakeDraft: 'D',
  bid: 'B',
  booking: 'K',
  conversation: 'C',
  dispute: 'N',
  supportTicket: 'S',
  technicalIncident: 'E',
  moneyPaymentIntent: 'T',
  shamCashPaymentSubmission: 'A',
  moneyPaymentAttempt: 'M',
  moneyPaymentConfirmation: 'Z',
  moneyManualSettlement: 'W',
  moneyRefund: 'F',
  moneyRefundRequest: 'Q',
  providerSubscription: 'H',
  ledgerTransaction: 'X',
  providerOnboardingSubmission: 'V',
  moneyReconciliationCase: 'J',
  registrationLead: 'G',
  programCode: 'Y',
} as const;

export type EntityCodeKind = keyof typeof ENTITY_CODE_PREFIX;
export const ENTITY_CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const ENTITY_CODE_TIME_ZONE = 'UTC';
export const ENTITY_CODE_ATTEMPTS = 8;
const SUFFIX_LENGTH = 6;
const pattern = new RegExp(
  '^[' +
    Object.values(ENTITY_CODE_PREFIX).join('') +
    '][0-9]{2}[' +
    ENTITY_CODE_ALPHABET +
    ']{' +
    SUFFIX_LENGTH +
    '}$',
);

/** Normalize search input only. Stored values and API output must pass strict validation. */
export function normalizeEntityCode(input: string): string {
  return input.replace(/[\s-]/gu, '').toUpperCase();
}

export function isValidEntityCode(input: unknown, expectedKind?: EntityCodeKind): input is string {
  return (
    typeof input === 'string' &&
    input.length === 3 + SUFFIX_LENGTH &&
    pattern.test(input) &&
    (expectedKind === undefined || input[0] === ENTITY_CODE_PREFIX[expectedKind])
  );
}

export function extractTwoDigitYear(date: Date, timeZone = ENTITY_CODE_TIME_ZONE): string {
  return new Intl.DateTimeFormat('en-US', { year: '2-digit', timeZone }).format(date);
}

/** Reject the last incomplete group of 31 instead of introducing modulo bias. */
export function generateEntityCode(kind: EntityCodeKind, createdAt = new Date()): string {
  const size = ENTITY_CODE_ALPHABET.length;
  const limit = 256 - (256 % size);
  const bytes = new Uint8Array(SUFFIX_LENGTH);
  let suffix = '';
  while (suffix.length < SUFFIX_LENGTH) {
    globalThis.crypto.getRandomValues(bytes);
    for (const byte of bytes) {
      if (byte < limit) suffix += ENTITY_CODE_ALPHABET[byte % size];
      if (suffix.length === SUFFIX_LENGTH) break;
    }
  }
  return ENTITY_CODE_PREFIX[kind] + extractTwoDigitYear(createdAt) + suffix;
}
