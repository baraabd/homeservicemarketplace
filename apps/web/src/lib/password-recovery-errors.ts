import { extractAuthError } from './auth-errors';

// Reset-password copy (new-password submit). The backend collapses every
// "bad link" reason into a 400 AUTH_INVALID_CREDENTIALS (anti-probe), so we
// only differentiate "bad link / expired" from "other failure".
export function resetPasswordErrorMessage(err: unknown): string {
  const { status, code } = extractAuthError(err);
  if (status === 400 || code === 'AUTH_INVALID_CREDENTIALS') {
    return 'This reset link is invalid or expired. Request a new one.';
  }
  return 'Something went wrong. Please try again.';
}

export function recoveryRequestErrorMessage(err: unknown): string {
  const { status } = extractAuthError(err);
  if (status === 429) return 'Too many requests. Please wait before trying again.';
  return 'Could not request a reset link. Please try again.';
}
