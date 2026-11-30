interface Props {
  lang: string;
  count: number;
  hasMore?: boolean;
  loading?: boolean;
  failed?: boolean;
  onLoadMore: () => void;
}

export function NotificationPagination({
  lang,
  count,
  hasMore,
  loading,
  failed,
  onLoadMore,
}: Props) {
  const isAr = lang === 'ar';
  if (!hasMore && !failed) return null;
  return (
    <div className="px-4 py-3 flex flex-col gap-2">
      <p className="text-xs text-slate-600 dark:text-slate-300" aria-live="polite">
        {isAr ? `عدد الإشعارات المحمّلة: ${count}` : `Showing ${count} loaded notifications`}
      </p>
      {failed ? (
        <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">
          {isAr
            ? 'تعذّر تحميل الإشعارات. يمكنك إعادة المحاولة.'
            : 'Could not load notifications. Try again.'}
        </p>
      ) : null}
      <button
        type="button"
        onClick={onLoadMore}
        disabled={loading}
        aria-busy={loading}
        className="min-h-11 rounded-xl border border-slate-400 px-4 py-2 text-sm font-semibold text-slate-800 dark:text-slate-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-60"
      >
        {loading
          ? isAr
            ? 'جارٍ التحميل…'
            : 'Loading…'
          : failed
            ? isAr
              ? 'إعادة المحاولة'
              : 'Try again'
            : isAr
              ? 'عرض المزيد من الإشعارات'
              : 'Load more notifications'}
      </button>
    </div>
  );
}
