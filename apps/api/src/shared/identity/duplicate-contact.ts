/** Only authentication contacts have a recoverable conflict. Never expose a
 * database constraint, or translate unrelated uniqueness failures. */
export function duplicateContact(error: unknown): 'email' | 'phoneNumber' | null {
  if (!error || typeof error !== 'object' || !('code' in error)) return null;
  let target: unknown;
  if (error.code === '23505' && 'constraint' in error) {
    target = error.constraint;
  } else if (
    error.code === 'P2002' &&
    'meta' in error &&
    error.meta &&
    typeof error.meta === 'object' &&
    'target' in error.meta
  ) {
    target = error.meta.target;
    if (Array.isArray(target) && target.length === 1) {
      return target[0] === 'email' || target[0] === 'phoneNumber' ? target[0] : null;
    }
  }
  if (target === 'User_email_key' || target === 'user_email_lower_uniq') return 'email';
  if (target === 'User_phoneNumber_key') return 'phoneNumber';
  return null;
}
