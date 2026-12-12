export function reconciliationIdempotencyKey() {
  return `reconciliation_${crypto.randomUUID()}`;
}

/** Inputs explicitly labelled UTC must not be interpreted in the browser's
 * local timezone. Reject calendar normalization and fractional seconds. */
export function reconciliationUtc(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/u.test(value)) return null;
  const seconds = value.length === 16 ? `${value}:00` : value;
  const date = new Date(`${seconds}Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 19) === seconds
    ? date.toISOString()
    : null;
}
export function validReconciliationReason(value: string) {
  return /^[A-Z][A-Z0-9_]{2,63}$/u.test(value);
}
export function validReconciliationReference(value: string) {
  return /^[A-Za-z0-9][A-Za-z0-9_-]{1,127}$/u.test(value);
}
