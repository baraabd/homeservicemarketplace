import { useEffect, useRef } from 'react';

export interface JobListPaginationProps {
  kind: 'requests' | 'bookings';
  lang: string;
  hasMore: boolean;
  loading: boolean;
  failed: boolean;
  onLoad: () => void;
  itemCount: number;
  itemSelector: string;
}

export function JobListPagination({
  kind,
  lang,
  hasMore,
  loading,
  failed,
  onLoad,
  itemCount,
  itemSelector,
}: JobListPaginationProps) {
  const container = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef<{ parent: HTMLElement; count: number } | null>(null);
  useEffect(() => {
    if (loading || !pendingFocus.current) return;
    const pending = pendingFocus.current;
    pendingFocus.current = null;
    if (failed) return;
    const rows = pending.parent.querySelectorAll<HTMLElement>(itemSelector);
    rows[Math.min(pending.count, rows.length - 1)]?.focus({ preventScroll: true });
  }, [itemCount, itemSelector, loading, failed]);
  if (!hasMore && !failed) return null;
  const ar = lang === 'ar';
  const more =
    kind === 'requests'
      ? ar
        ? 'تحميل المزيد من الطلبات'
        : 'Load more requests'
      : ar
        ? 'تحميل المزيد من الحجوزات'
        : 'Load more bookings';
  return (
    <div ref={container} className="flex flex-col items-center gap-2 py-3">
      {failed && (
        <p role="alert" className="text-sm text-red-700">
          {ar ? 'تعذّر تحميل المزيد. أعد المحاولة.' : 'Could not load more. Please retry.'}
        </p>
      )}
      <button
        type="button"
        disabled={loading}
        onClick={() => {
          const parent = container.current?.parentElement;
          if (parent) pendingFocus.current = { parent, count: itemCount };
          onLoad();
        }}
        data-testid={`load-more-${kind}`}
        className="min-h-11 rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-500"
      >
        {loading
          ? ar
            ? 'جارٍ التحميل…'
            : 'Loading…'
          : failed
            ? ar
              ? 'إعادة المحاولة'
              : 'Retry'
            : more}
      </button>
    </div>
  );
}
