import type { UseInfiniteQueryResult } from '@tanstack/react-query';
import { useLang } from '../../i18n/LanguageContext';

interface ChatPaginationProps<T> {
  kind: 'messages' | 'conversations';
  query: UseInfiniteQueryResult<T>;
  preservePosition?: () => void;
}

/** Retry a failed page in place. A broken cursor requires refreshing from page one. */
export function ChatPagination<T extends { paginationError: boolean }>({
  kind,
  query,
  preservePosition,
}: ChatPaginationProps<T>) {
  const { lang } = useLang();
  const failed = query.isError || query.data?.paginationError;
  if (!query.hasNextPage && !failed) return null;
  const onLoad = () => {
    if (query.data?.paginationError || (query.isError && !query.isFetchNextPageError)) {
      void query.refetch();
      return;
    }
    preservePosition?.();
    void query.fetchNextPage({ cancelRefetch: false });
  };
  const ar = lang === 'ar';
  const label = !query.data
    ? ar
      ? 'إعادة المحاولة'
      : 'Retry'
    : kind === 'messages'
      ? ar
        ? 'تحميل الرسائل الأقدم'
        : 'Load older messages'
      : ar
        ? 'تحميل المزيد من المحادثات'
        : 'Load more conversations';
  return (
    <div className="flex flex-col items-center gap-2 py-3">
      {failed && query.data && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          {ar ? 'تعذّر تحميل المزيد. أعد المحاولة.' : 'Could not load more. Please retry.'}
        </p>
      )}
      <button
        type="button"
        data-testid={kind === 'messages' ? 'chat-load-older' : 'chat-load-conversations'}
        disabled={query.isFetching}
        onClick={onLoad}
        className="min-h-11 rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500"
      >
        {query.isFetching ? (ar ? 'جارٍ التحميل…' : 'Loading…') : label}
      </button>
    </div>
  );
}
