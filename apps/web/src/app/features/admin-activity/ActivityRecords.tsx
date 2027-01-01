import { SearchX } from 'lucide-react';
import type { ActivityQuery, ActivitySection } from '@homeservicemarketplace/contracts';
import type { Selection } from '../admin-directory/components/AccountsTable';
import { requestStatus } from '../admin-provider-review/api';
import { useActivityPage } from './activity-api';
import { useDetail } from './detail/detail-data';
import { Failed, Pending } from './detail/DetailPrimitives';
import { ActivityTable } from './ActivityTable';
import { withoutEmptyFilters } from './activity-filters';

type Props = {
  section: ActivitySection;
  filters: ActivityQuery;
  apply: (value: ActivityQuery) => void;
  onOpen: (selection: Selection) => void;
  compact?: boolean;
};
export function ActivityRecords({ section, filters, apply, onOpen, compact }: Props) {
  const { ar } = useDetail();
  const source = useActivityPage(section, {
    ...(!compact ? { limit: 8 } : {}),
    ...(section === 'requests' && !compact ? { group: 'all' } : {}),
    ...filters,
  });
  if (source.isError)
    return <Failed forbidden={requestStatus(source.error) === 403} retry={source.refetch} />;
  if (!source.isSuccess) return <Pending />;
  const { items, page, total, limit, nextCursor } = source.data;
  const pages = Math.max(1, Math.ceil(total / limit));
  const start = (page - 1) * limit;
  const first = Math.max(1, Math.min(pages - 4, page - 2));
  const change = (next: number) =>
    apply(
      withoutEmptyFilters({
        ...filters,
        page: next,
        cursor: next === page + 1 ? (nextCursor ?? undefined) : undefined,
      }),
    );
  const sortBy = (sort: NonNullable<ActivityQuery['sort']>) =>
    apply(
      withoutEmptyFilters({
        ...filters,
        sort,
        page: 1,
        cursor: undefined,
        dir: (filters.sort || 'date') === sort && filters.dir !== 'asc' ? 'asc' : 'desc',
      }),
    );
  return (
    <div aria-busy={source.isFetching}>
      {items.length ? (
        <ActivityTable
          rows={items}
          section={section}
          compact={compact}
          filters={filters}
          onSort={source.isFetching ? undefined : sortBy}
          onOpen={onOpen}
        />
      ) : (
        <div role="status" className="empty">
          <span className="stamp gray">
            <SearchX size={23} />
          </span>
          <h3>{ar ? 'لا توجد نتائج مطابقة' : 'No matching records'}</h3>
          <p>
            {compact
              ? ar
                ? 'لا توجد سجلات لهذا الحساب في هذا القسم.'
                : 'No records in this section for this account.'
              : ar
                ? 'جرّب تغيير الاسم أو توسيع نطاق التصفية.'
                : 'Try a different name or broader filters.'}
          </p>
          <button
            type="button"
            className="btn"
            disabled={source.isFetching}
            onClick={() => source.refetch()}
          >
            {ar ? 'إعادة التحميل' : 'Reload'}
          </button>
        </div>
      )}
      {(!compact || pages > 1) && !!(total || page > 1) && (
        <nav className="paginator" aria-label={ar ? 'صفحات النتائج' : 'Result pages'}>
          <span role="status">
            {ar ? 'عرض ' : 'Showing '}
            {items.length ? start + 1 : 0}–{items.length ? start + items.length : 0}
            {ar ? ' من ' : ' of '}
            {total}
          </span>
          <div className="flex">
            <button
              className="btn small"
              type="button"
              disabled={source.isFetching || page <= 1}
              onClick={() => change(Math.min(page - 1, pages))}
            >
              {ar ? 'السابق' : 'Previous'}
            </button>
            {Array.from({ length: Math.min(pages, 5) }, (_, i) => i + first).map((n) => (
              <button
                type="button"
                className={'btn small ' + (n === page ? 'chosen' : '')}
                aria-current={n === page ? 'page' : undefined}
                disabled={source.isFetching || n === page}
                key={n}
                onClick={() => change(n)}
              >
                {n}
              </button>
            ))}
            <button
              className="btn small"
              type="button"
              disabled={source.isFetching || page >= pages}
              onClick={() => change(page + 1)}
            >
              {ar ? 'التالي' : 'Next'}
            </button>
          </div>
        </nav>
      )}
    </div>
  );
}
