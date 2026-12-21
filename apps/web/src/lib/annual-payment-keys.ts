import type { QueryKey } from '@tanstack/react-query';

// Keep the socket bridge independent of the lazy finance workspace.
export const paymentCountKey = ['admin', 'annual-pending-count'] as const;
export const paymentQueueKey = ['admin', 'annual-payments'] as const;

export function isPaymentReviewKey([role, collection]: QueryKey) {
  return (
    role === 'admin' && (collection === paymentCountKey[1] || collection === paymentQueueKey[1])
  );
}
