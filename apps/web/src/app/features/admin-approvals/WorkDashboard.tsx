import { lazy } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ClipboardCheck, Headset, History, Inbox, UserCheck } from 'lucide-react';
import type { AdminSupportSummaryResponse } from '@homeservicemarketplace/contracts';
import { AsyncBoundary } from '../../AsyncBoundary';
import { useLang } from '../../i18n/LanguageContext';
import { useAdminProviders } from '../../hooks/admin/useAdminProviders';
import { useSupportTickets } from '../../../lib/support/support-api';
import { DirectoryError } from '../admin-directory/components/DirectoryPrimitives';
import { formatSupportTime, supportStatusLabel } from '../support/support-format';
import { ApprovalCenter } from './ApprovalCenter';
import './approval-center.css';

// Charts must never delay queue navigation or load in the support view.
const DashboardOverview = lazy(() =>
  import('../../components/admin/DashboardOverview').then((module) => ({
    default: module.DashboardOverview,
  })),
);

export type DeskContext = {
  userId?: string;
  name?: string | null;
  support?: AdminSupportSummaryResponse;
};

function MyReviews({ userId }: { userId: string }) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const query = useAdminProviders({
    assignment: 'MINE',
    status: 'PENDING_REVIEW',
    sort: 'SUBMITTED_OLDEST',
    limit: 1,
  });
  return (
    <aside className="ar-card ac-personal">
      <h3 className="ar-heading">{ar ? 'مهامي' : 'My work'}</h3>
      <Link to="/admin/reviews?assignment=MINE">
        <UserCheck size={18} aria-hidden />
        <span>
          {ar ? 'طلبات تنتظر مراجعتي للهوية' : 'Applications assigned to me for identity review'}
        </span>
        <strong>{query.isError ? '—' : (query.data?.total?.toLocaleString(lang) ?? '—')}</strong>
      </Link>
      <Link to={`/admin/audit?actor=${encodeURIComponent(userId)}&day=today`}>
        <History size={18} aria-hidden />
        {ar ? 'سجل نشاطي اليوم' : 'My activity today'}
      </Link>
    </aside>
  );
}

const statuses = [
  ['OPEN', 'open'],
  ['IN_PROGRESS', 'inProgress'],
  ['PENDING', 'pending'],
  ['CLOSED', 'resolved'],
] as const;

function SupportOverview({ userId, support }: DeskContext) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const queue = useSupportTickets({ admin: true, status: 'OPEN', enabled: Boolean(support) });
  if (!support) {
    return (
      <p role="status">
        {ar ? 'إحصاءات الدعم غير متاحة حاليًا.' : 'Support statistics are currently unavailable.'}
      </p>
    );
  }
  const mine = support.byAssignee?.find((row) => row.user?.id === userId);
  const current = support.myAvailability?.activeTicketId;
  const items = queue.isError ? [] : (queue.data?.pages[0]?.items?.slice(0, 3) ?? []);
  return (
    <>
      <div className="ac-metrics" aria-label={ar ? 'تذاكر الفريق' : 'Team tickets'}>
        {statuses.map(([status, key]) => (
          <Link key={key} className="ac-metric" to={`/admin/support?status=${status}`}>
            <span>{supportStatusLabel(status, ar)}</span>
            <strong>{support.counts[key].toLocaleString(lang)}</strong>
          </Link>
        ))}
      </div>
      <div className="ac-content">
        <section className="ar-card ac-queue">
          <h2 className="ac-section-heading ar-heading">
            {ar ? 'التذاكر التالية في الانتظار' : 'Next in the support queue'}
          </h2>
          {queue.isError ? (
            <DirectoryError error={queue.error} onRetry={() => void queue.refetch()} isAr={ar} />
          ) : queue.isPending ? (
            <p role="status" className="ac-empty">
              {ar ? 'جارٍ تحميل التذاكر…' : 'Loading tickets…'}
            </p>
          ) : !items.length ? (
            <p role="status" className="ac-empty">
              <Inbox aria-hidden />
              {ar ? 'لا توجد تذاكر في الانتظار.' : 'No tickets waiting.'}
            </p>
          ) : (
            <ol className="ac-requests">
              {items.map((ticket) => (
                <li key={ticket.id}>
                  <Link
                    className="ac-ticket"
                    to={`/admin/support?status=OPEN&ticket=${encodeURIComponent(ticket.id)}`}
                  >
                    <bdi>#{ticket.ticketNumber}</bdi>
                    <bdi>{ticket.subject}</bdi>
                    <time className="ar-muted" dateTime={ticket.createdAt}>
                      {formatSupportTime(ticket.createdAt, lang)}
                    </time>
                  </Link>
                </li>
              ))}
            </ol>
          )}
        </section>
        <aside className="ar-card ac-personal">
          <h2 className="ar-heading">{ar ? 'متابعتي' : 'My workload'}</h2>
          {support.canRespond ? (
            <>
              <p className="ar-muted">
                {support.myAvailability?.effectiveAvailable
                  ? ar
                    ? 'متاح لاستلام التذاكر'
                    : 'Available for tickets'
                  : ar
                    ? 'غير متاح حاليًا'
                    : 'Currently unavailable'}
              </p>
              {current && (
                <Link
                  className="ar-button ar-button-primary"
                  to={`/admin/support?ticket=${encodeURIComponent(current)}`}
                >
                  {ar ? 'متابعة تذكرتي الحالية' : 'Resume my ticket'}
                </Link>
              )}
              <dl>
                <div>
                  <dt>{ar ? 'قيد المعالجة' : 'In progress'}</dt>
                  <dd>{(mine?.inProgress ?? 0).toLocaleString(lang)}</dd>
                </div>
                <div>
                  <dt>{ar ? 'معلّقة' : 'Pending'}</dt>
                  <dd>{(mine?.pending ?? 0).toLocaleString(lang)}</dd>
                </div>
                <div>
                  <dt>{ar ? 'إجمالي قرارات الإغلاق' : 'Total closure decisions'}</dt>
                  <dd>{(mine?.resolved ?? 0).toLocaleString(lang)}</dd>
                </div>
              </dl>
            </>
          ) : (
            <p>{ar ? 'صلاحية عرض فقط' : 'Read-only access'}</p>
          )}
          <Link to="/admin/support">
            <Headset size={18} aria-hidden />
            {ar ? 'فتح مكتب الدعم' : 'Open support desk'}
          </Link>
        </aside>
      </div>
    </>
  );
}

export function WorkDashboard({ desk = {} }: { desk?: DeskContext }) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const [params] = useSearchParams();
  const supportView = params.get('focus') === 'support';
  return (
    <div className="ar-stack admin-review ac-center">
      <header className="ac-switch">
        <div>
          <p className="ar-eyebrow">
            {new Intl.DateTimeFormat(lang, { dateStyle: 'full' }).format(new Date())}
          </p>
          <h2 className="ar-title">
            {ar ? 'مساحة العمل' : 'Workspace'}
            {desk.name && (
              <>
                {' '}
                · <bdi>{desk.name}</bdi>
              </>
            )}
          </h2>
        </div>
        {(desk.support || supportView) && (
          <nav aria-label={ar ? 'اختيار مساحة العمل' : 'Choose workspace'}>
            <Link aria-current={!supportView ? 'page' : undefined} to="/admin">
              <ClipboardCheck size={17} aria-hidden />
              {ar ? 'الإدارة' : 'Administration'}
            </Link>
            <Link aria-current={supportView ? 'page' : undefined} to="/admin?focus=support">
              <Headset size={17} aria-hidden />
              {ar ? 'الدعم' : 'Support'} {desk.support?.counts.unclosed.toLocaleString(lang)}
            </Link>
          </nav>
        )}
      </header>
      {supportView ? (
        <SupportOverview {...desk} />
      ) : (
        <>
          <ApprovalCenter>{desk.userId && <MyReviews userId={desk.userId} />}</ApprovalCenter>
          <AsyncBoundary>
            <DashboardOverview lang={lang} />
          </AsyncBoundary>
        </>
      )}
    </div>
  );
}
