import { Link, useSearchParams } from 'react-router';
import { History, RefreshCw, Search } from 'lucide-react';
import {
  ADMIN_AUDIT_CATEGORIES,
  adminAuditCategory,
  type AdminAuditLog,
} from '@homeservicemarketplace/contracts';
import { useAdminAuditLogs } from '../../hooks/admin/useAdminAuditLogs';
import { formatReviewDate } from '../../features/admin-provider-review/format-review-date';
import {
  auditActions,
  auditDay,
  auditLabel,
  auditLinks,
  categoryLabels,
  currentRoles,
  staffRequestLabel,
} from './audit-display';
import '../../features/admin-provider-review/admin-review.css';
import './audit-log.css';

function AuditRow({ row, ar }: { row: AdminAuditLog; ar: boolean }) {
  const request = row.action === 'STAFF_REQUEST';
  const { route, method, httpStatus } = row.metadata;
  const label = request
    ? staffRequestLabel(route, method, ar, row.metadata.intent)
    : auditLabel(row.action, ar);
  const links = auditLinks(row, ar);
  const status = request && typeof httpStatus === 'number' ? httpStatus : null;
  const [copy, tone] =
    status !== null
      ? [`HTTP ${status}`, status >= 400 ? 'danger' : status >= 300 ? 'warning' : 'success']
      : request
        ? [ar ? 'طلب' : 'Request', 'warning']
        : [ar ? 'حدث مسجّل' : 'Recorded event', 'info'];
  return (
    <li className="audit-entry">
      <div className="audit-timing">
        <time dateTime={row.createdAt}>
          {formatReviewDate(row.createdAt, ar ? 'ar' : 'en', '—')}
        </time>
        <span className={`ar-badge ar-badge-${tone}`} dir="auto">
          {copy}
        </span>
      </div>
      <div className="audit-description">
        {row.category && (
          <span className="ar-muted text-xs">{categoryLabels[row.category]?.[ar ? 1 : 0]}</span>
        )}
        {label && <strong>{label}</strong>}
        <code dir="ltr" className="ar-muted text-xs">
          {request ? `${String(method)} ${String(route)}` : row.action}
        </code>
        <div className="audit-links">
          {links.map(({ to, label }) => (
            <Link key={to} to={to}>
              {label}
            </Link>
          ))}
        </div>
      </div>
      <div className="audit-account">
        {row.actorName && <strong dir="auto">{row.actorName}</strong>}
        {Boolean(row.actorRoles?.length) && (
          <span className="ar-muted text-xs">
            {ar ? 'الأدوار الحالية' : 'Current roles'} · {currentRoles(row.actorRoles ?? [], ar)}
          </span>
        )}
        {row.actor ? (
          <Link dir="ltr" to={`/admin/audit?actor=${encodeURIComponent(row.actor)}`}>
            {row.actor}
          </Link>
        ) : (
          <span className="ar-muted">{ar ? 'بدون حساب مرتبط' : 'No linked account'}</span>
        )}
      </div>
      <details>
        <summary>{ar ? 'التفاصيل' : 'Details'}</summary>
        {row.requestId && (
          <Link dir="ltr" to={`/admin/audit?requestId=${encodeURIComponent(row.requestId)}`}>
            {ar ? 'معرّف الطلب' : 'Request ID'} · <bdi>{row.requestId}</bdi>
          </Link>
        )}
        <code dir="ltr">{JSON.stringify(row.metadata, null, 2)}</code>
      </details>
    </li>
  );
}

export function AuditLogsSection({ lang }: { lang: string }) {
  const ar = lang === 'ar';
  const [params, setParams] = useSearchParams();
  const day = auditDay(params.get('day'));
  const end = auditDay(params.get('end'));
  const actor = params.get('actor')?.trim() || '';
  const requestId = params.get('requestId')?.trim() || '';
  const category = ADMIN_AUDIT_CATEGORIES.find((code) => code === params.get('category'));
  const actions = category
    ? auditActions.filter((code) => adminAuditCategory(code) === category)
    : auditActions;
  const action = actions.find((code) => code === params.get('action')) ?? '';
  const query = useAdminAuditLogs({
    actor: actor || undefined,
    requestId: requestId || undefined,
    action: action || undefined,
    category,
    from: day?.from,
    until: day && end && end.day >= day.day ? end.until : day?.until,
    limit: 50,
  });
  const status = (query.error as { response?: { status?: number } } | null)?.response?.status;
  const unavailable =
    query.isError && (!query.isFetchNextPageError || status === 401 || status === 403);
  const items = unavailable ? [] : (query.data?.pages.flatMap((page) => page.items) ?? []);
  const actorLabel = ar ? 'تصفية حسب معرّف المستخدم' : 'Filter by actor user id';

  function update(changes: Record<string, string>) {
    const next = new URLSearchParams(params);
    for (const [field, value] of Object.entries(changes)) {
      if (value) next.set(field, value);
      else next.delete(field);
    }
    setParams(next, { replace: true });
  }
  return (
    <div className="admin-review ar-stack audit-log">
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
        <div className="audit-categories" role="group" aria-label={ar ? 'التصنيف' : 'Category'}>
          {(['', ...ADMIN_AUDIT_CATEGORIES] as const).map((code) => (
            <button
              type="button"
              className="ar-button"
              key={code}
              aria-pressed={(category ?? '') === code}
              onClick={() => update({ category: code, action: '' })}
            >
              {code ? categoryLabels[code][ar ? 1 : 0] : ar ? 'الكل' : 'All'}
            </button>
          ))}
        </div>
        <form
          className="audit-filters"
          onSubmit={(event) => {
            event.preventDefault();
            const fields = new FormData(event.currentTarget);
            update({
              actor: String(fields.get('actor') ?? '').trim(),
              requestId: String(fields.get('requestId') ?? '').trim(),
            });
          }}
        >
          <label className="ar-label">
            {actorLabel}
            <input
              key={'actor-' + actor}
              type="search"
              dir="ltr"
              name="actor"
              className="ar-input"
              maxLength={64}
              defaultValue={actor}
            />
          </label>
          <label className="ar-label">
            {ar ? 'معرّف الطلب' : 'Request ID'}
            <input
              key={'request-' + requestId}
              type="search"
              dir="ltr"
              name="requestId"
              className="ar-input"
              pattern="[A-Za-z0-9._\-]+"
              maxLength={128}
              defaultValue={requestId}
            />
          </label>
          <label className="ar-label">
            {ar ? 'الإجراء' : 'Action'}
            <select
              className="ar-input"
              value={action}
              onChange={(e) => update({ action: e.target.value })}
            >
              <option value="">{ar ? 'جميع الإجراءات' : 'All actions'}</option>
              {actions.map((code) => (
                <option key={code} value={code}>
                  {auditLabel(code, ar) || code}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className="ar-button ar-button-primary">
            <Search aria-hidden size={16} />
            {ar ? 'بحث' : 'Filter'}
          </button>
          <label className="ar-label">
            {ar ? 'التاريخ المحلي من' : 'Local date from'}
            <input
              type="date"
              className="ar-input"
              value={day?.day ?? ''}
              onChange={(e) => {
                const value = e.target.value;
                update({ day: value, end: value && end && value <= end.day ? end.day : '' });
              }}
            />
          </label>
          <label className="ar-label">
            {ar ? 'حتى نهاية يوم' : 'Through end of'}
            <input
              type="date"
              className="ar-input"
              min={day?.day}
              disabled={!day}
              value={day && end && end.day >= day.day ? end.day : ''}
              onChange={(e) => update({ end: e.target.value })}
            />
          </label>
          <button
            type="button"
            className="ar-button"
            onClick={() => update({ day: 'today', end: '' })}
          >
            {ar ? 'اليوم' : 'Today'}
          </button>
          {params.size > 0 && (
            <button
              type="button"
              className="ar-button"
              onClick={() => setParams({}, { replace: true })}
            >
              {ar ? 'مسح الفلاتر' : 'Clear filters'}
            </button>
          )}
        </form>
        <p className="ar-muted text-xs">
          {ar
            ? 'الطلب يوثّق المحاولة. رمز HTTP يبيّن نتيجة الاستجابة عند توفرها. تُجمع القراءات الدورية المتطابقة خلال خمس دقائق.'
            : 'A request records an attempt. HTTP status shows the response when available. Identical polling reads are grouped for five minutes.'}
          {' · '}
          <bdi>{Intl.DateTimeFormat().resolvedOptions().timeZone}</bdi>
        </p>
      </section>
      <section className="ar-card" aria-busy={query.isFetching}>
        {query.isPending ? (
          <p role="status">{ar ? 'جارٍ التحميل…' : 'Loading…'}</p>
        ) : unavailable ? (
          <p role="alert">
            {status === 403
              ? ar
                ? 'تحتاج إلى صلاحية قراءة سجل التدقيق.'
                : 'Audit read access is required.'
              : ar
                ? 'تعذّر تحميل السجل.'
                : 'Could not load audit log.'}
          </p>
        ) : !items.length ? (
          <p role="status">
            {ar ? 'لا توجد سجلات مطابقة.' : 'No audit events match the current filter.'}
          </p>
        ) : (
          <ol className="audit-feed">
            {items.map((row) => (
              <AuditRow row={row} key={row.id} ar={ar} />
            ))}
          </ol>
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
