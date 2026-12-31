// Only inspect the Mailpit text part. Envelope IDs and notification bodies
// may contain unrelated six-digit numbers, even for the intended recipient.
export function otpFromText(text) {
  return /(?:code is|رمزك هو) (\d{6})(?!\d)/u.exec(text ?? '')?.[1];
}
