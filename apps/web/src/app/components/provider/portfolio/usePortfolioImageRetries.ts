import { useCallback, useState } from 'react';
import type { ProviderPortfolioItem } from '@homeservicemarketplace/contracts';

/** A gallery retry should leave healthy previews mounted. Index attempts by
 * item ID, so no image bytes or signed URLs enter shared state. */
export function usePortfolioImageRetries(items: ProviderPortfolioItem[]) {
  const [failures, setFailures] = useState<ReadonlySet<string>>(new Set());
  const [attempts, setAttempts] = useState<ReadonlyMap<string, number>>(new Map());
  const reportFailure = useCallback((id: string) => {
    setFailures((ids) => (ids.has(id) ? ids : new Set(ids).add(id)));
  }, []);

  const reportSuccess = useCallback((id: string) => {
    setFailures((ids) => {
      if (!ids.has(id)) return ids;
      const next = new Set(ids);
      next.delete(id);
      return next;
    });
  }, []);

  function retry() {
    const next = new Map<string, number>();
    for (const { id } of items) {
      next.set(id, (attempts.get(id) ?? 0) + (failures.has(id) ? 1 : 0));
    }
    setAttempts(next);
    setFailures(new Set());
  }

  return {
    failed: items.some(({ id }) => failures.has(id)),
    retry,
    reportFailure,
    reportSuccess,
    missing: failures,
    attempts,
  };
}
