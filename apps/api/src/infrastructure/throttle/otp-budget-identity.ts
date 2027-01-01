import { createHash } from 'node:crypto';

// Redis key names may appear in client diagnostics. Hash the normalized
// identity before passing it to the shared rate-limit store.
export function otpBudgetIdentity(normalized: string): string {
  return createHash('sha256').update('bamrak:otp-budget:v1:').update(normalized).digest('hex');
}
