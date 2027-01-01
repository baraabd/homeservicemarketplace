/** Retry only the generated label index, and only from outside the transaction.
 * Failures on contacts, booking uniqueness and idempotency keys must propagate. */
export function isPublicCodeCollision(error: unknown, model: 'User' | 'ServiceRequest'): boolean {
  if (!error || typeof error !== 'object' || !('code' in error)) return false;
  const index = model + '_publicCode_key';
  if (error.code === '23505') return 'constraint' in error && error.constraint === index;
  if (error.code !== 'P2002' || !('meta' in error)) return false;
  const meta = error.meta;
  if (!meta || typeof meta !== 'object' || !('target' in meta)) return false;
  if ('modelName' in meta && meta.modelName !== model) return false;
  return (
    meta.target === index ||
    (Array.isArray(meta.target) && meta.target.length === 1 && meta.target[0] === 'publicCode')
  );
}

export async function retryPublicCodeCollision<T>(
  transaction: () => Promise<T>,
  model: 'User' | 'ServiceRequest',
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await transaction();
    } catch (error) {
      if (attempt >= 3 || !isPublicCodeCollision(error, model)) throw error;
    }
  }
}
