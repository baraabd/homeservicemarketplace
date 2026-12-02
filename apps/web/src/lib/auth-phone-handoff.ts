// A one-navigation, memory-only handoff from WhatsApp login to signup.
// Neither router history.state nor sessionStorage is suitable for a private
// contact: both can survive a reload and become readable by other scripts.
let pendingSignupPhone: string | null = null;

export function prepareSignupPhone(phone: string | undefined): void {
  pendingSignupPhone =
    typeof phone === 'string' && /^\+[1-9][0-9]{6,14}$/.test(phone) ? phone : null;
}

export function peekSignupPhone(): string | undefined {
  return pendingSignupPhone ?? undefined;
}

export function clearSignupPhone(): void {
  pendingSignupPhone = null;
}
