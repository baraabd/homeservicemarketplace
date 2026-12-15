import { useSearchParams } from 'react-router';
import { History, RefreshCw, Search } from 'lucide-react';
import type { AdminAuditLog } from '@homeservicemarketplace/contracts';
import { useAdminAuditLogs } from '../../hooks/admin/useAdminAuditLogs';
import { formatReviewDate } from '../../features/admin-provider-review/format-review-date';
import { auditActions, auditDay, auditLabel, staffRequestLabel } from './audit-display';
import '../../features/admin-provider-review/admin-review.css';

function AuditRow({ row, ar }: { row: AdminAuditLog; ar: boolean }) {
  const request = row.action === 'STAFF_REQUEST';
  const { route, method, targets } = row.metadata;
  const label = request
    ? staffRequestLabel(route, method, ar, row.metadata.intent)
    : auditLabel(row.action, ar);
  const related = Array.isArray(targets) ? targets.filter((id) => typeof id === 'string') : [];
  return (
    <tr className="grid gap-2 border-b border-slate-200 py-4 last:border-none dark:border-slate-700 lg:table-row">
      <td className="ar-muted lg:p-3">
        <time dateTime={row.createdAt}>
          {formatReviewDate(row.createdAt, ar ? 'ar' : 'en', '—')}
        </time>
      </td>
      <td className="lg:p-3">
        <span className="ar-muted lg:hidden">{ar ? 'الحساب · ' : 'Account · '}</span>
        <bdi dir="ltr" className="text-xs">
          {row.actor ?? '—'}
        </bdi>
      </td>
      <td className="lg:p-3">
        {label && <strong className="block">{label}</strong>}
        {request ? (
          <code dir="ltr" className="ar-muted text-xs">
            {String(method)} {String(route)}
          </code>
        ) : (
          <bdi dir="ltr" className="ar-muted text-xs">
            {row.action}
          </bdi>
        )}
      </td>
      <td className="lg:p-3">
        {request ? (
          related.length ? (
            <bdi dir="ltr" className="text-xs">
              {related.join(' · ')}
            </bdi>
          ) : (
            '—'
          )
        ) : (
          <details>
            <summary className="cursor-pointer rounded-lg py-3 font-semibold focus-visible:outline-2">
              {ar ? 'التفاصيل' : 'Details'}
            </summary>
            <code dir="ltr" className="ar-muted block whitespace-pre-wrap text-start text-xs">
              {JSON.stringify(row.metadata, null, 2)}
            </code>
          </details>
        )}
      </td>
    </tr>
  );
}

export function AuditLogsSection({ lang }: { lang: string }) {
  const ar = lang === 'ar';
  const [params, setParams] = useSearchParams();
  const day = auditDay(params.get('day'));
  const actor = params.get('actor')?.trim() || '';
  const action = auditActions.find((code) => code === params.get('action')) ?? '';
  const query = useAdminAuditLogs({
    actor: actor || undefined,
    action: action || undefined,
    from: day?.from,
    until: day?.until,
    limit: 50,
  });
  const status = (query.error as { response?: { status?: number } } | null)?.response?.status;
  const unavailable =
    query.isError && (!query.isFetchNextPageError || status === 401 || status === 403);
  const items = unavailable ? [] : (query.data?.pages.flatMap((page) => page.items) ?? []);
  const actorLabel = ar ? 'تصفية حسب معرّف المستخدم' : 'Filter by actor user id';
  const columns = ar
    ? ['الوقت', 'الحساب', 'الإجراء', 'البيانات']
    : ['Time', 'Account', 'Action', 'Data'];

  function update(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  }

  return (
    <div className="admin-review ar-stack">
      <section className="ar-card ar-stack">
        <div className="ar-subheader">
          <h2 className="ar-heading flex items-center gap-2">
            <History size={20} aria-hidden />
            {ar ? 'نشاط الحسابات' : 'Account activity'}
          </h2>
          <button
            type="button"
            className="ar-button"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            <RefreshCw size={16} aria-hidden />
            {ar ? 'تحديث' : 'Refresh'}
          </button>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <form
            className="flex min-w-0 flex-auto items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              update('actor', String(new FormData(event.currentTarget).get('actor') ?? '').trim());
            }}
          >
            <label className="ar-label min-w-0 flex-1">
              {ar ? 'معرّف الحساب' : 'Account ID'}
              <input
                key={actor}
                type="search"
                dir="auto"
                name="actor"
                className="ar-input"
                aria-label={actorLabel}
                maxLength={64}
                defaultValue={actor}
                placeholder={actorLabel}
              />
            </label>
            <button type="submit" className="ar-button ar-button-primary">
              <Search aria-hidden size={16} />
              {ar ? 'بحث' : 'Filter'}
            </button>
          </form>
          <label className="ar-label min-w-0 flex-auto">
            {ar ? 'التاريخ المحلي' : 'Local date'}
            <input
              type="date"
              className="ar-input"
              value={day?.day ?? ''}
              onChange={(e) => update('day', e.target.value)}
            />
          </label>
          <button type="button" className="ar-button" onClick={() => update('day', 'today')}>
            {ar ? 'اليوم' : 'Today'}
          </button>
          <label className="ar-label min-w-0 flex-auto">
            {ar ? 'الإجراء' : 'Action'}
            <select
              className="ar-input"
              value={action}
              onChange={(e) => update('action', e.target.value)}
            >
              <option value="">{ar ? 'جميع الإجراءات' : 'All actions'}</option>
              {auditActions.map((code) => (
                <option key={code} value={code}>
                  {auditLabel(code, ar)}
                </option>
              ))}
            </select>
          </label>
          {(day || actor || action) && (
            <button
              type="button"
              className="ar-button"
              onClick={() => setParams({}, { replace: true })}
            >
              {ar ? 'مسح الفلاتر' : 'Clear filters'}
            </button>
          )}
        </div>
        <p className="ar-muted text-xs">
          {ar
            ? 'يشمل السجل طلبات الموظفين والقرارات المسجّلة. ظهور الطلب لا يعني نجاحه. تُجمع القراءات الدورية المتطابقة خلال خمس دقائق.'
            : 'Requests and decisions appear separately. A request can fail. Repeated polling reads are grouped for five minutes.'}
          {' · '}
          <bdi>{Intl.DateTimeFormat().resolvedOptions().timeZone}</bdi>
        </p>
      </section>
      <section className="ar-card" aria-busy={query.isFetching}>
        {query.isPending ? (
          <p role="status">{ar ? 'جارٍ التحميل…' : 'Loading…'}</p>
        ) : unavailable ? (
          <p role="alert">{ar ? 'تعذّر تحميل السجل.' : 'Could not load audit log.'}</p>
        ) : !items.length ? (
          <p role="status">
            {ar ? 'لا توجد سجلات مطابقة.' : 'No audit events match the current filter.'}
          </p>
        ) : (
          <table className="block w-full table-fixed text-start text-sm [overflow-wrap:anywhere] lg:table">
            <thead className="sr-only lg:not-sr-only">
              <tr className="ar-muted border-b border-slate-200 dark:border-slate-700">
                {columns.map((column) => (
                  <th key={column} scope="col" className="p-3 text-start">
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="block lg:table-row-group">
              {items.map((row) => (
                <AuditRow row={row} key={row.id} ar={ar} />
              ))}
            </tbody>
          </table>
        )}
      </section>
      {items.length > 0 && (
        <div className="flex flex-col items-center gap-2">
          {query.isFetchNextPageError && (
            <p role="alert">
              {ar ? 'تعذّر تحميل الصفحة التالية.' : 'Could not load the next page.'}
            </p>
          )}
          {query.hasNextPage ? (
            <button
              type="button"
              className="ar-button"
              onClick={() => void query.fetchNextPage()}
              disabled={query.isFetching}
            >
              {query.isFetchingNextPage
                ? ar
                  ? 'جارٍ تحميل المزيد…'
                  : 'Loading more…'
                : ar
                  ? 'تحميل المزيد'
                  : 'Load more'}
            </button>
          ) : (
            <p className="ar-muted" role="status">
              {ar ? 'نهاية السجل.' : 'End of the log.'}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
