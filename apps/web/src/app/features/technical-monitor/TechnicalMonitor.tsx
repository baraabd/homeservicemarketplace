import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Clock3,
  RefreshCw,
  Search,
  ShieldAlert,
  UserRound,
} from 'lucide-react';
import { isAxiosError } from 'axios';
import {
  TECHNICAL_INCIDENT_PRIORITIES,
  TECHNICAL_INCIDENT_STATUSES,
  TECHNICAL_RESOLUTION_CODES,
  type TechnicalIncidentDetail,
  type TechnicalIncidentListQuery,
  type TechnicalIncidentPriority,
  type TechnicalIncidentStatus,
  type TechnicalIncidentUpdateRequest,
  type TechnicalResolutionCode,
} from '@homeservicemarketplace/contracts';
import { useLang } from '../../i18n/LanguageContext';
import {
  useTechnicalAssignees,
  useTechnicalIncident,
  useTechnicalIncidents,
  useTechnicalStats,
  useUpdateTechnicalIncident,
} from '../../../lib/technical/technical-api';
import { TechnicalAccounts } from './TechnicalAccounts';
import {
  incidentTitle,
  priorityLabels,
  resolutionLabels,
  statusLabels,
  storageDiagnosticLabel,
  technicalApplicationLabel,
  technicalDate,
} from './technical-copy';
import './technical-monitor.css';

export function TechnicalMonitor({
  incidentId,
  basePath = '/admin/technical-errors',
  admin = false,
}: {
  incidentId?: string;
  basePath?: string;
  admin?: boolean;
}) {
  return (
    <div className="tm-panel tm-stack">
      {incidentId ? (
        <IncidentDetail key={incidentId} id={incidentId} basePath={basePath} />
      ) : (
        <IncidentInbox basePath={basePath} />
      )}
      {admin && !incidentId && <TechnicalAccounts />}
    </div>
  );
}

export function TechnicalPriorityBadge({ priority }: { priority: TechnicalIncidentPriority }) {
  const { lang } = useLang();
  return (
    <span className={`tm-badge tm-badge-${priority.toLowerCase()}`}>
      <ShieldAlert size={13} aria-hidden="true" />
      {priorityLabels[priority][lang]}
    </span>
  );
}

function TechnicalAccessDenied() {
  const { lang } = useLang();
  return (
    <section className="tm-card tm-stack" role="alert">
      <h2 className="tm-heading">
        {lang === 'ar' ? 'غير مصرح لك بالدخول' : 'Access not authorized'}
      </h2>
      <p>
        {lang === 'ar'
          ? 'يلزم الدور التقني لعرض الأعطال وتفاصيلها.'
          : 'A technical role is required to view incidents.'}
      </p>
    </section>
  );
}

function accessRefused(error: unknown) {
  return isAxiosError(error) && error.response?.status === 403;
}

function IncidentInbox({ basePath }: { basePath: string }) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? '';
  const priority = params.get('priority') ?? '';
  const rawPage = Number(params.get('page') ?? 1);
  const page = Number.isSafeInteger(rawPage) && rawPage > 0 && rawPage <= 1000 ? rawPage : 1;
  const search = (params.get('search') ?? '').slice(0, 100);
  const query: TechnicalIncidentListQuery = {
    page,
    pageSize: 20,
    ...(TECHNICAL_INCIDENT_STATUSES.includes(status as TechnicalIncidentStatus)
      ? { status: status as TechnicalIncidentStatus }
      : {}),
    ...(TECHNICAL_INCIDENT_PRIORITIES.includes(priority as TechnicalIncidentPriority)
      ? { priority: priority as TechnicalIncidentPriority }
      : {}),
    ...(search ? { search } : {}),
  };
  const incidents = useTechnicalIncidents(query);
  const stats = useTechnicalStats();
  function filter(key: string, value: string) {
    const next = new URLSearchParams(params);
    next.delete('page');
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next);
  }
  function goToPage(nextPage: number) {
    const next = new URLSearchParams(params);
    next.set('page', String(nextPage));
    setParams(next);
  }
  const refreshing = incidents.isFetching || stats.isFetching;
  if (accessRefused(incidents.error) || accessRefused(stats.error))
    return <TechnicalAccessDenied />;

  return (
    <section className="tm-stack" aria-labelledby="technical-monitor-heading">
      <header className="tm-row tm-between">
        <div>
          <div className="tm-row tm-muted">
            <Activity size={18} aria-hidden="true" />
            <span>{ar ? 'مركز الاستجابة التقنية' : 'Technical response centre'}</span>
          </div>
          <h2 id="technical-monitor-heading" className="tm-heading">
            {ar ? 'مراقبة الأخطاء' : 'Error monitor'}
          </h2>
          <p className="tm-muted">
            {ar
              ? 'تتبّع الأعطال، عالج سببها، وأعد الرحلات المتأثرة إلى العمل.'
              : 'Track failures, investigate their causes, and restore affected journeys.'}
          </p>
        </div>
        <button
          className="tm-button"
          type="button"
          disabled={refreshing}
          onClick={() => {
            void incidents.refetch();
            void stats.refetch();
          }}
        >
          <RefreshCw size={17} aria-hidden="true" />
          {refreshing ? (ar ? 'جارٍ التحديث…' : 'Refreshing…') : ar ? 'تحديث الآن' : 'Refresh now'}
        </button>
      </header>
      <div className="tm-stats" aria-label={ar ? 'إحصائيات الأعطال' : 'Incident statistics'}>
        <Stat
          icon={<Activity size={18} />}
          label={ar ? 'تذاكر نشطة' : 'Active tickets'}
          value={stats.data?.active}
        />
        <Stat
          icon={<ShieldAlert size={18} />}
          label={ar ? 'تحتاج تدخلاً عاجلاً' : 'Critical active'}
          value={stats.data?.critical}
          critical
        />
        <Stat
          icon={<UserRound size={18} />}
          label={ar ? 'بانتظار مسؤول' : 'Unassigned'}
          value={stats.data?.unassigned}
        />
        <Stat
          icon={<CheckCircle2 size={18} />}
          label={ar ? 'تم حلها' : 'Resolved'}
          value={stats.data?.resolved}
        />
      </div>
      {(stats.isError || incidents.isError) && (
        <div role="alert" className="tm-error">
          {ar
            ? 'تعذر تحديث بعض البيانات. القيم المعروضة من آخر قراءة ناجحة؛ أعد المحاولة.'
            : 'Some data could not refresh. Displayed values are from the last successful read; please retry.'}
        </div>
      )}
      {!!stats.data?.critical && (
        <div className="tm-warning">
          <strong>{ar ? 'أولوية قصوى:' : 'Priority response:'}</strong>{' '}
          {ar
            ? 'هناك أعطال عاجلة نشطة. تحقق من خطوات تسجيل المهنيين المؤجلة عند معالجة العطل.'
            : 'Critical incidents are active. Check deferred provider onboarding steps when resolving a failure.'}
        </div>
      )}
      <form
        className="tm-card tm-filters"
        onSubmit={(event) => {
          event.preventDefault();
          filter('search', String(new FormData(event.currentTarget).get('search') ?? '').trim());
        }}
      >
        <div className="tm-field">
          <label htmlFor="technical-incident-search">
            {ar ? 'البحث في التذاكر' : 'Search tickets'}
          </label>
          <div className="tm-row">
            <input
              id="technical-incident-search"
              key={search}
              name="search"
              defaultValue={search}
              maxLength={100}
              className="tm-input min-w-0 flex-1"
              placeholder={ar ? 'رمز الخطأ أو مسار الخدمة' : 'Error code or service route'}
            />
            <button className="tm-button" aria-label={ar ? 'بحث' : 'Search'}>
              <Search size={17} />
            </button>
          </div>
        </div>
        <label className="tm-field">
          {ar ? 'الحالة' : 'Status'}
          <select
            className="tm-input"
            value={query.status ?? ''}
            onChange={(event) => filter('status', event.target.value)}
          >
            <option value="">{ar ? 'كل الحالات' : 'All statuses'}</option>
            {TECHNICAL_INCIDENT_STATUSES.map((value) => (
              <option key={value} value={value}>
                {statusLabels[value][lang]}
              </option>
            ))}
          </select>
        </label>
        <label className="tm-field">
          {ar ? 'الأولوية' : 'Priority'}
          <select
            className="tm-input"
            value={query.priority ?? ''}
            onChange={(event) => filter('priority', event.target.value)}
          >
            <option value="">{ar ? 'كل الأولويات' : 'All priorities'}</option>
            {TECHNICAL_INCIDENT_PRIORITIES.map((value) => (
              <option key={value} value={value}>
                {priorityLabels[value][lang]}
              </option>
            ))}
          </select>
        </label>
      </form>
      <div className="tm-row tm-between tm-muted">
        <p>
          {ar
            ? 'يتحدث العرض كل 15 ثانية أثناء فتح الصفحة.'
            : 'Refreshes every 15 seconds while this page is visible.'}
        </p>
        {stats.data && (
          <p>
            {ar
              ? `${stats.data.occurrencesLast24Hours} ظهور خلال 24 ساعة`
              : `${stats.data.occurrencesLast24Hours} occurrences in 24 hours`}
          </p>
        )}
      </div>
      {incidents.isLoading && (
        <p className="tm-card tm-muted" role="status">
          {ar ? 'جارٍ تحميل التذاكر…' : 'Loading tickets…'}
        </p>
      )}
      {incidents.data?.items.length === 0 && (
        <div className="tm-card tm-stack">
          <CheckCircle2 size={28} aria-hidden="true" />
          <h3 className="font-bold">{ar ? 'لا توجد تذاكر مطابقة' : 'No matching tickets'}</h3>
          <p className="tm-muted">
            {ar
              ? 'ستظهر الأعطال المسجلة هنا. يمكنك تعديل عوامل التصفية لعرض نتائج أخرى.'
              : 'Recorded incidents appear here. Change the filters to see other results.'}
          </p>
        </div>
      )}
      {incidents.data?.items.map((incident) => (
        <article
          key={incident.id}
          className={`tm-card tm-ticket tm-ticket-${incident.priority.toLowerCase()}`}
        >
          <div className="tm-row tm-between">
            <div className="tm-row">
              <span className="tm-muted">INC-{incident.number}</span>
              <TechnicalPriorityBadge priority={incident.priority} />
              <span
                className={`tm-badge ${incident.status === 'RESOLVED' ? 'tm-badge-resolved' : ''}`}
              >
                {statusLabels[incident.status][lang]}
              </span>
            </div>
            <span className="tm-muted">
              {ar
                ? `تكرر ${incident.occurrenceCount} مرة`
                : `${incident.occurrenceCount} occurrences`}
            </span>
          </div>
          <h3>
            <Link to={`${basePath}/${encodeURIComponent(incident.id)}`}>
              {incidentTitle(incident.code, incident.route, lang)}
            </Link>
          </h3>
          <p className="tm-code" dir="ltr">
            {incident.code} · {incident.route}
          </p>
          <div className="tm-metadata">
            <span>
              {ar ? 'آخر ظهور: ' : 'Last seen: '}
              {technicalDate(incident.lastSeenAt, lang)}
            </span>
            <span>
              {ar ? 'المسؤول: ' : 'Owner: '}
              {incident.assignee?.displayName ?? (ar ? 'لم يُعيّن' : 'Unassigned')}
            </span>
          </div>
        </article>
      ))}
      {incidents.data && (
        <nav className="tm-row tm-between" aria-label={ar ? 'صفحات التذاكر' : 'Ticket pages'}>
          <p className="tm-muted">
            {ar
              ? `الصفحة ${page} · ${incidents.data.total} تذكرة`
              : `Page ${page} · ${incidents.data.total} tickets`}
          </p>
          <div className="tm-row">
            <button
              type="button"
              className="tm-button"
              disabled={page === 1 || incidents.isFetching}
              onClick={() => goToPage(page - 1)}
            >
              {ar ? 'السابق' : 'Previous'}
            </button>
            <button
              type="button"
              className="tm-button"
              disabled={
                page >= 1000 ||
                page * incidents.data.pageSize >= incidents.data.total ||
                incidents.isFetching
              }
              onClick={() => goToPage(page + 1)}
            >
              {ar ? 'التالي' : 'Next'}
            </button>
          </div>
        </nav>
      )}
    </section>
  );
}

function Stat({
  icon,
  label,
  value,
  critical = false,
}: {
  icon: ReactNode;
  label: string;
  value?: number;
  critical?: boolean;
}) {
  return (
    <div className={`tm-card ${critical ? 'border-rose-200' : ''}`}>
      <div className="tm-row tm-muted">
        <span aria-hidden="true">{icon}</span>
        <span>{label}</span>
      </div>
      <span className={`tm-stat-value ${critical ? 'text-rose-700' : ''}`}>{value ?? '—'}</span>
    </div>
  );
}

function IncidentDetail({ id, basePath }: { id: string; basePath: string }) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const query = useTechnicalIncident(id);
  const [editing, setEditing] = useState(false);
  const [accessLost, setAccessLost] = useState(false);
  const incident = query.data;
  if (accessLost || accessRefused(query.error)) return <TechnicalAccessDenied />;
  return (
    <section className="tm-stack" aria-labelledby="technical-ticket-title">
      <div className="tm-row tm-between">
        <Link className="tm-button" to={basePath}>
          {ar ? <ArrowRight size={17} /> : <ArrowLeft size={17} />}
          {ar ? 'كل التذاكر' : 'All tickets'}
        </Link>
        <button
          className="tm-button"
          type="button"
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
        >
          <RefreshCw size={17} aria-hidden="true" />
          {ar ? 'تحديث' : 'Refresh'}
        </button>
      </div>
      {query.isLoading && <p role="status">{ar ? 'جارٍ تحميل التفاصيل…' : 'Loading details…'}</p>}
      {query.isError && (
        <p role="alert" className="tm-error">
          {isAxiosError(query.error) && query.error.response?.status === 404
            ? ar
              ? 'التذكرة غير موجودة.'
              : 'Ticket not found.'
            : ar
              ? 'تعذر تحديث تفاصيل التذكرة. أعد المحاولة.'
              : 'Could not refresh ticket details. Please retry.'}
        </p>
      )}
      {incident && (
        <>
          <header className="tm-card tm-stack">
            <div className="tm-row tm-between">
              <div className="tm-row">
                <span className="tm-muted">INC-{incident.number}</span>
                <TechnicalPriorityBadge priority={incident.priority} />
                <span className="tm-badge">{statusLabels[incident.status][lang]}</span>
              </div>
              <button
                className="tm-button tm-button-primary"
                type="button"
                onClick={() => setEditing(true)}
                disabled={editing}
              >
                {ar ? 'معالجة التذكرة' : 'Manage ticket'}
              </button>
            </div>
            <h2 id="technical-ticket-title" className="tm-heading">
              {incidentTitle(incident.code, incident.route, lang)}
            </h2>
            <p className="tm-code" dir="ltr">
              {incident.code} · {incident.route}
            </p>
            <div className="tm-metadata">
              <span>
                {ar ? 'المسؤول: ' : 'Owner: '}
                {incident.assignee?.displayName ?? (ar ? 'لم يُعيّن' : 'Unassigned')}
              </span>
              <span>
                {ar ? 'أول ظهور: ' : 'First seen: '}
                {technicalDate(incident.firstSeenAt, lang)}
              </span>
              <span>
                {ar ? 'آخر ظهور: ' : 'Last seen: '}
                {technicalDate(incident.lastSeenAt, lang)}
              </span>
              <span>
                {ar
                  ? `عدد مرات الظهور: ${incident.occurrenceCount}`
                  : `${incident.occurrenceCount} occurrences`}
              </span>
            </div>
            {incident.priority === 'CRITICAL' && incident.status !== 'RESOLVED' && (
              <p className="tm-warning">
                {incident.route.includes('/provider/') ||
                incident.occurrences.some((entry) => entry.onboardingStep)
                  ? ar
                    ? 'راجع تأثير العطل على التسجيل واطلب من المهني استكمال الخطوات المؤجلة بعد استعادة الخدمة. إغلاق التذكرة لا يكمل هذه الخطوات تلقائيًا.'
                    : 'Review onboarding impact and ask providers to complete deferred steps once service is restored. Resolving this ticket does not complete their steps.'
                  : ar
                    ? 'راجع تأثير العطل على المستخدم وتحقق من نجاح العملية بعد استعادة الخدمة. إغلاق التذكرة لا يعيد تنفيذ طلب المستخدم تلقائيًا.'
                    : 'Review the impact on the user and verify the operation after service recovers. Resolving this ticket does not retry their request automatically.'}
              </p>
            )}
          </header>
          {editing && (
            <IncidentEditor
              incident={incident}
              onClose={() => setEditing(false)}
              onAccessDenied={() => setAccessLost(true)}
            />
          )}
          <div className="tm-detail-grid">
            <section className="tm-card tm-stack" aria-labelledby="incident-occurrences">
              <h3 id="incident-occurrences" className="font-bold">
                {ar ? 'تفاصيل الظهور الأخيرة' : 'Recent occurrences'}
              </h3>
              <p className="tm-muted">
                {ar
                  ? 'تُعرض رموز ومسارات تقنية آمنة؛ كلمات المرور ومحتوى الطلبات والصور لا تدخل في التذكرة.'
                  : 'Safe diagnostic codes and route templates only. Passwords, request bodies and images are excluded.'}
              </p>
              <ol className="tm-timeline">
                {incident.occurrences.map((entry) => (
                  <li key={entry.id} className="tm-stack">
                    <div className="tm-row tm-muted">
                      <Clock3 size={15} aria-hidden="true" />
                      <time dateTime={entry.createdAt}>{technicalDate(entry.createdAt, lang)}</time>
                      <span className="tm-badge">
                        {entry.source === 'SERVER'
                          ? ar
                            ? 'الخادم'
                            : 'Server'
                          : ar
                            ? 'المتصفح'
                            : 'Browser'}
                      </span>
                    </div>
                    <dl className="tm-metadata">
                      <div>
                        <dt>{ar ? 'التطبيق' : 'Application'}</dt>
                        <dd>{technicalApplicationLabel(entry.application, lang)}</dd>
                      </div>
                      {entry.statusCode && (
                        <div>
                          <dt>{ar ? 'رمز الاستجابة' : 'HTTP status'}</dt>
                          <dd>{entry.statusCode}</dd>
                        </div>
                      )}
                      {entry.diagnosticCode && (
                        <div>
                          <dt>{ar ? 'تشخيص الخدمة' : 'Service diagnosis'}</dt>
                          <dd>{storageDiagnosticLabel(entry.diagnosticCode, lang)}</dd>
                          <dd className="tm-code">{entry.diagnosticCode}</dd>
                        </div>
                      )}
                      {entry.onboardingStep && (
                        <div>
                          <dt>{ar ? 'الخطوة' : 'Step'}</dt>
                          <dd className="tm-code">{entry.onboardingStep}</dd>
                        </div>
                      )}
                      {entry.operation && (
                        <div>
                          <dt>{ar ? 'العملية' : 'Operation'}</dt>
                          <dd className="tm-code">{entry.operation}</dd>
                        </div>
                      )}
                      {entry.requestId && (
                        <div>
                          <dt>{ar ? 'مرجع الطلب' : 'Request reference'}</dt>
                          <dd className="tm-code">{entry.requestId}</dd>
                        </div>
                      )}
                      {entry.release && (
                        <div>
                          <dt>{ar ? 'الإصدار' : 'Release'}</dt>
                          <dd className="tm-code">{entry.release}</dd>
                        </div>
                      )}
                    </dl>
                  </li>
                ))}
              </ol>
              {incident.hasMoreOccurrences && (
                <p className="tm-muted">
                  {ar
                    ? 'تُعرض أحدث الحالات فقط؛ العداد يشمل جميع مرات الظهور.'
                    : 'Only recent occurrences are shown; the counter includes all occurrences.'}
                </p>
              )}
            </section>
            <section className="tm-card tm-stack" aria-labelledby="incident-timeline">
              <h3 id="incident-timeline" className="font-bold">
                {ar ? 'سجل المعالجة' : 'Response history'}
              </h3>
              <ol className="tm-timeline">
                {incident.timeline.map((event) => (
                  <li key={event.id}>
                    <p className="font-bold">
                      {event.action === 'REOPENED'
                        ? ar
                          ? 'أعيد فتحها بعد تكرار العطل'
                          : 'Reopened after recurrence'
                        : statusLabels[event.status][lang]}
                    </p>
                    <p className="tm-muted">
                      {event.actor?.displayName ?? (ar ? 'النظام' : 'System')} ·{' '}
                      {technicalDate(event.createdAt, lang)}
                    </p>
                    <p className="tm-muted">
                      {priorityLabels[event.priority][lang]} ·{' '}
                      {event.assignee?.displayName ?? (ar ? 'لم يُعيّن مسؤول' : 'Unassigned')}
                    </p>
                    {event.resolutionCode && (
                      <p className="tm-muted">
                        {resolutionLabels[event.resolutionCode as TechnicalResolutionCode]?.[
                          lang
                        ] ?? event.resolutionCode}
                      </p>
                    )}
                    {event.note && <p className="tm-muted whitespace-pre-wrap">{event.note}</p>}
                  </li>
                ))}
              </ol>
              {incident.hasMoreEvents && (
                <p className="tm-muted">
                  {ar ? 'تُعرض أحدث أحداث المعالجة.' : 'Showing the most recent response events.'}
                </p>
              )}
            </section>
          </div>
        </>
      )}
    </section>
  );
}

function IncidentEditor({
  incident,
  onClose,
  onAccessDenied,
}: {
  incident: TechnicalIncidentDetail;
  onClose: () => void;
  onAccessDenied: () => void;
}) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const [version, setVersion] = useState(incident.version);
  const [status, setStatus] = useState(incident.status);
  const [priority, setPriority] = useState(incident.priority);
  const [assignee, setAssignee] = useState(incident.assignee?.id ?? '');
  const [baseline, setBaseline] = useState({
    status: incident.status,
    priority: incident.priority,
    assignee: incident.assignee?.id ?? '',
  });
  const [resolution, setResolution] = useState<TechnicalResolutionCode | ''>('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const team = useTechnicalAssignees();
  const mutation = useUpdateTechnicalIncident(incident.id);
  const changed = version !== incident.version;
  async function submit(event: FormEvent) {
    event.preventDefault();
    setError('');
    const body: TechnicalIncidentUpdateRequest = {
      expectedVersion: version,
      ...(status !== baseline.status ? { status } : {}),
      ...(priority !== baseline.priority ? { priority } : {}),
      ...(assignee !== baseline.assignee ? { assigneeId: assignee || null } : {}),
      ...(note.trim() ? { note: note.trim() } : {}),
      ...(status === 'RESOLVED' && resolution ? { resolutionCode: resolution } : {}),
    };
    try {
      await mutation.mutateAsync(body);
      onClose();
    } catch (failure) {
      if (accessRefused(failure)) {
        onAccessDenied();
        return;
      }
      setError(
        isAxiosError(failure) && failure.response?.status === 409
          ? ar
            ? 'تغيرت التذكرة أثناء التحرير. راجع آخر التفاصيل ثم اعتمد النسخة الحالية قبل إعادة الحفظ.'
            : 'This ticket changed while you were editing. Review the latest details and use the current version before saving again.'
          : ar
            ? 'تعذر حفظ التحديث. بقيت ملاحظتك هنا؛ أعد المحاولة.'
            : 'The update could not be saved. Your note is still here; please retry.',
      );
    }
  }
  return (
    <form
      className="tm-card tm-stack"
      onSubmit={(event) => void submit(event)}
      aria-label={ar ? 'تحديث التذكرة' : 'Update ticket'}
    >
      <h3 className="font-bold">{ar ? 'خطة المعالجة' : 'Response plan'}</h3>
      {changed && (
        <div className="tm-warning">
          <p>
            {ar
              ? 'ورد تحديث جديد للتذكرة. احتُفظ بتعديلاتك حتى تراجع الحالة الحالية.'
              : 'A new ticket update arrived. Your edits are preserved while you review its current state.'}
          </p>
          <button
            className="tm-button"
            type="button"
            onClick={() => {
              if (status === baseline.status) setStatus(incident.status);
              if (priority === baseline.priority) setPriority(incident.priority);
              if (assignee === baseline.assignee) setAssignee(incident.assignee?.id ?? '');
              setBaseline({
                status: incident.status,
                priority: incident.priority,
                assignee: incident.assignee?.id ?? '',
              });
              setVersion(incident.version);
              setError('');
            }}
          >
            {ar
              ? 'راجعت التحديث؛ استخدم النسخة الحالية'
              : 'I reviewed the update; use current version'}
          </button>
        </div>
      )}
      <div className="tm-detail-grid">
        <label className="tm-field">
          {ar ? 'الحالة الجديدة' : 'New status'}
          <select
            className="tm-input"
            value={status}
            onChange={(event) => setStatus(event.target.value as TechnicalIncidentStatus)}
          >
            {TECHNICAL_INCIDENT_STATUSES.map((value) => (
              <option key={value} value={value}>
                {statusLabels[value][lang]}
              </option>
            ))}
          </select>
        </label>
        <label className="tm-field">
          {ar ? 'الأولوية الجديدة' : 'New priority'}
          <select
            className="tm-input"
            value={priority}
            onChange={(event) => setPriority(event.target.value as TechnicalIncidentPriority)}
          >
            {TECHNICAL_INCIDENT_PRIORITIES.map((value) => (
              <option key={value} value={value}>
                {priorityLabels[value][lang]}
              </option>
            ))}
          </select>
        </label>
        <label className="tm-field">
          {ar ? 'المسؤول عن المعالجة' : 'Assigned responder'}
          <select
            className="tm-input"
            value={assignee}
            onChange={(event) => setAssignee(event.target.value)}
            disabled={team.isLoading || team.isError}
          >
            <option value="">{ar ? 'لم يُعيّن' : 'Unassigned'}</option>
            {incident.assignee &&
              !team.data?.some((member) => member.id === incident.assignee?.id) && (
                <option value={incident.assignee.id}>{incident.assignee.displayName}</option>
              )}
            {team.data?.map((member) => (
              <option key={member.id} value={member.id}>
                {member.displayName}
              </option>
            ))}
          </select>
        </label>
        {status === 'RESOLVED' && status !== baseline.status && (
          <label className="tm-field">
            {ar ? 'نتيجة المعالجة' : 'Resolution'}
            <select
              className="tm-input"
              value={resolution}
              onChange={(event) => setResolution(event.target.value as TechnicalResolutionCode)}
              required
            >
              <option value="">{ar ? 'اختر النتيجة' : 'Choose a resolution'}</option>
              {TECHNICAL_RESOLUTION_CODES.map((value) => (
                <option key={value} value={value}>
                  {resolutionLabels[value][lang]}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {team.isError && (
        <p className="tm-muted">
          {ar
            ? 'تعذر تحميل قائمة المسؤولين. يمكنك تحديث الحالة أو إعادة المحاولة.'
            : 'Responder list unavailable. You can update status or retry.'}{' '}
          <button type="button" className="tm-button" onClick={() => void team.refetch()}>
            {ar ? 'إعادة المحاولة' : 'Retry'}
          </button>
        </p>
      )}
      <label className="tm-field">
        {ar
          ? 'ملاحظة المعالجة (بدون معلومات شخصية أو أسرار)'
          : 'Response note (no personal data or secrets)'}
        <textarea
          className="tm-input"
          rows={3}
          maxLength={500}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </label>
      {error && (
        <p className="tm-error" role="alert">
          {error}
        </p>
      )}
      <div className="tm-row">
        <button className="tm-button tm-button-primary" disabled={mutation.isPending || changed}>
          {mutation.isPending
            ? ar
              ? 'جارٍ الحفظ…'
              : 'Saving…'
            : ar
              ? 'حفظ المعالجة'
              : 'Save response'}
        </button>
        <button type="button" className="tm-button" disabled={mutation.isPending} onClick={onClose}>
          {ar ? 'إلغاء' : 'Cancel'}
        </button>
      </div>
    </form>
  );
}
