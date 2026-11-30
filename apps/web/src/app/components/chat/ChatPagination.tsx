interface ChatPaginationProps {
  kind: 'messages' | 'conversations';
  hasMore: boolean;
  loading: boolean;
  failed: boolean;
  onLoad: () => void;
  lang: string;
}

/** Explicit bounded paging works for keyboard, touch and screen readers. */
export function ChatPagination({
  kind,
  hasMore,
  loading,
  failed,
  onLoad,
  lang,
}: ChatPaginationProps) {
  if (!hasMore && !failed) return null;
  const ar = lang === 'ar';
  const label =
    kind === 'messages'
      ? ar
        ? 'تحميل الرسائل الأقدم'
        : 'Load older messages'
      : ar
        ? 'تحميل المزيد من المحادثات'
        : 'Load more conversations';
  return (
    <div className="flex flex-col items-center gap-2 py-3">
      {failed && (
        <p role="alert" className="text-sm text-red-700">
          {ar ? 'تعذّر تحميل المزيد. أعد المحاولة.' : 'Could not load more. Please retry.'}
        </p>
      )}
      <button
        type="button"
        data-testid={kind === 'messages' ? 'chat-load-older' : 'chat-load-conversations'}
        disabled={loading}
        onClick={onLoad}
        className="min-h-11 rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500"
      >
        {loading ? (ar ? 'جارٍ التحميل…' : 'Loading…') : label}
      </button>
    </div>
  );
}
