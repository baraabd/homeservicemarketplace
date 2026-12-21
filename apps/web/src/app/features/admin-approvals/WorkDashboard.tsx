import { lazy } from 'react';
import { Link } from 'react-router';
import { ArrowUpRight, ClipboardCheck, Headset, RefreshCw, Wallet, UserCheck } from 'lucide-react';
import { AsyncBoundary } from '../../AsyncBoundary';
import { useLang } from '../../i18n/LanguageContext';
import { useProviderCounts } from '../../hooks/admin/useAdminProviders';
import './dashboard.css';

const DashboardOverview = lazy(() =>
  import('../../components/admin/DashboardOverview').then(({ DashboardOverview }) => ({
    default: DashboardOverview,
  })),
);

export type DeskContext = {
  pendingPayments?: number;
  support?: number;
};

/** Read aggregate results only. Keep the directory, ticket bodies and payment queue off Home. */
export function WorkDashboard({ desk = {} }: { desk?: DeskContext }) {
  const { lang, dir } = useLang();
  const ar = lang === 'ar';
  const query = useProviderCounts();
  const providers = query.isSuccess ? query.data : undefined;
  const cards = [
    {
      id: 'pendingReview',
      value: providers?.pendingReview,
      icon: ClipboardCheck,
      title: ar ? 'طلبات الانضمام المعلّقة' : 'Pending applications',
      action: ar ? 'مراجعة طلبات التسجيل' : 'Review applications',
      to: '/admin/reviews',
    },
    {
      id: 'active',
      value: providers?.active,
      icon: UserCheck,
      title: ar ? 'ملفات المهنيين النشطة' : 'Active provider profiles',
      to: '/admin/providers?status=ACTIVE',
    },
    {
      id: 'payments',
      value: desk.pendingPayments,
      icon: Wallet,
      title: ar ? 'دفعات بانتظار المراجعة' : 'Payments awaiting review',
      to: '/admin/financials',
    },
    {
      id: 'support',
      value: desk.support,
      icon: Headset,
      title: ar ? 'تذاكر الدعم غير المغلقة' : 'Unclosed support tickets',
      to: '/admin/support',
    },
  ];
  return (
    <div className="admin-review ar-stack admin-stats" lang={lang} dir={dir}>
      <section aria-labelledby="admin-snapshot-title" data-testid="admin-approval-center" dir={dir}>
        <header className="stats-header">
          <div>
            <h2 className="ar-title" id="admin-snapshot-title">
              {ar ? 'مؤشرات التشغيل' : 'Operations at a glance'}
            </h2>
            <p className="ar-muted">
              {new Intl.DateTimeFormat(lang, { dateStyle: 'full' }).format(new Date())}
            </p>
          </div>
          <button
            type="button"
            className="ar-button stats-refresh"
            data-testid="approval-refresh"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            <RefreshCw aria-hidden size={16} />
            {ar ? 'تحديث إحصاءات المهنيين' : 'Refresh provider statistics'}
          </button>
        </header>
        {query.isError && (
          <p role="status" className="ar-muted">
            {ar ? 'تعذّر تحميل إحصاءات المهنيين.' : 'Provider statistics unavailable.'}
          </p>
        )}
        <div className="stats-grid">
          {cards.map(({ id, value, title, action, to, icon: Icon }) => (
            <Link
              key={id}
              to={to}
              className="stats-link"
              aria-label={action ? title + ' · ' + action : undefined}
              aria-describedby={action ? 'pending-total' : undefined}
            >
              <span className="stats-icon">
                <Icon size={20} aria-hidden />
              </span>
              <ArrowUpRight size={18} aria-hidden className="stats-arrow" />
              <span>{title}</span>
              <strong
                id={action ? 'pending-total' : undefined}
                data-testid={`approval-count-${id}`}
              >
                {value?.toLocaleString(lang) ?? '—'}
              </strong>
            </Link>
          ))}
        </div>
      </section>
      <AsyncBoundary>
        <DashboardOverview lang={lang} />
      </AsyncBoundary>
    </div>
  );
}
