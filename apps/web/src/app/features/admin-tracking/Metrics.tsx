import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  BadgeCheck,
  BriefcaseBusiness,
  Clock3,
  Layers3,
  Link2,
  Smartphone,
  Users,
} from 'lucide-react';
import {
  TRACKING_KPIS,
  type TrackingFunnelStep,
  type TrackingOverview,
} from '@homeservicemarketplace/contracts';
import { useReportText } from './tracking-copy';
import { useFilters } from './tracking-filters';
import { useReport } from './tracking-api';
import { Empty, Result } from './elements';

function Trend({ series }: { series: number[] }) {
  const peak = Math.max(1, ...series);
  const points =
    series.length === 1
      ? `0,${32 - (series[0] * 29) / peak} 100,${32 - (series[0] * 29) / peak}`
      : series
          .map(
            (value, i) =>
              `${(i * 100) / Math.max(1, series.length - 1)},${32 - (value * 29) / peak}`,
          )
          .join(' ');
  return (
    <svg className="tr-trend" viewBox="0 0 100 36" aria-hidden="true">
      <polygon points={`0,35 ${points} 100,35`} fill="currentColor" opacity=".1" />
      <polyline
        points={points}
        fill="none"
        stroke="currentColor"
        strokeLinejoin="round"
        strokeWidth="2.5"
      />
      {series.length === 1 && (
        <circle cx="50" cy={32 - (series[0] * 29) / peak} r={3} fill="currentColor" />
      )}
    </svg>
  );
}

export function Metrics({ data }: { data: TrackingOverview }) {
  const { t, n, pct } = useReportText();
  const { common, change } = useFilters();
  const split = (customers: number, providers: number) =>
    t(
      `${n(customers)} customers · ${n(providers)} providers`,
      `${n(customers)} عملاء · ${n(providers)} مهنيون`,
    );
  const explore = (eventName?: string, role?: string) =>
    change({
      tab: 'events',
      eventName,
      role: role ?? common.role,
      category: undefined,
      search: undefined,
    });
  const followUp = (status: string, role?: string) =>
    change({
      tab: 'recovery',
      status,
      role: role ?? common.role,
      step: undefined,
      reason: undefined,
    });
  const cards = {
    visits: {
      title: t('Visits', 'الزيارات'),
      icon: Users,
      caption: t(
        `${n(data.uniqueVisitors)} unique visitors`,
        `${n(data.uniqueVisitors)} زائر فريد`,
      ),
      open: () => explore('page_view'),
    },
    linkOpens: {
      title: t('Link opens', 'فتح الروابط'),
      icon: Link2,
      caption: t('Custom links', 'الروابط المخصصة'),
      open: () => change({ tab: 'links' }),
    },
    fullSiteBrowsers: {
      title: t('Full site browsed', 'تصفّح كامل'),
      icon: Layers3,
      caption: t(
        `${pct(data.fullSitePercent)} of visits`,
        `${pct(data.fullSitePercent)} من الزيارات`,
      ),
      open: () => explore('full_site_browsed'),
    },
    installs: {
      title: t('App installs', 'تثبيت التطبيق'),
      icon: Smartphone,
      caption: split(data.customerInstalls, data.providerInstalls),
      open: () => explore('app_installed'),
    },
    customerSignups: {
      title: t('Customer signups', 'تسجيل العملاء'),
      icon: BadgeCheck,
      caption: t('Verified accounts', 'حسابات مؤكّدة'),
      open: () => explore('sign_up_completed', 'customer'),
    },
    providerSignups: {
      title: t('Provider signups', 'تسجيل المهنيين'),
      icon: BriefcaseBusiness,
      caption: t('Verified accounts', 'حسابات مؤكّدة'),
      open: () => explore('sign_up_completed', 'provider'),
    },
    abandoned: {
      title: t('Abandoned', 'تسجيل غير مكتمل'),
      icon: Clock3,
      caption: split(data.customerAbandoned, data.providerAbandoned),
      open: () => followUp('abandoned'),
    },
    stalledProviders: {
      title: t('Stalled providers', 'مهنيون متعثّرون'),
      icon: AlertTriangle,
      caption: t('Needs follow-up', 'بحاجة للمتابعة'),
      open: () => followUp('stalled', 'provider'),
    },
  };
  return (
    <div className="tr-kpis">
      {TRACKING_KPIS.map((key) => {
        const { title, icon: Icon, caption, open } = cards[key];
        const { value, previous, deltaPercent, series } = data.metrics[key];
        const problem = key === 'abandoned' || key === 'stalledProviders';
        const Direction = (deltaPercent ?? 0) > 0 ? ArrowUpRight : ArrowDownRight;
        return (
          <button
            key={key}
            className="tr-card tr-metric"
            data-testid={`metric-${key}`}
            data-tone={
              problem && value > 0 ? 'alert' : key === 'providerSignups' ? 'provider' : 'normal'
            }
            onClick={open}
          >
            <span className="tr-row tr-between">
              <span>{title}</span>
              <Icon size={18} aria-hidden />
            </span>
            <span className="tr-row tr-between">
              <strong>{n(value)}</strong>
              <Trend series={series} />
            </span>
            <span className="tr-caption">{caption}</span>
            {common.compare === 'true' && (
              <span className="tr-comparison">
                <span
                  dir="ltr"
                  className={
                    deltaPercent ? (deltaPercent > 0 === problem ? 'tr-danger' : 'tr-positive') : ''
                  }
                >
                  {!!deltaPercent && <Direction size={15} aria-hidden />}
                  {deltaPercent == null && previous === 0 && value > 0
                    ? t('New', 'جديد')
                    : pct(deltaPercent)}
                </span>
                {previous != null && (
                  <span>
                    {t('vs', 'مقابل')} {n(previous)}
                  </span>
                )}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function Funnels() {
  const { common, live } = useFilters();
  const query = useReport('funnels', common, live);
  return (
    <Result query={query}>
      {(data) =>
        ![...data.customer, ...data.provider].some((step) => step.count) ? (
          <Empty />
        ) : (
          <div className="tr-funnels">
            {(['customer', 'provider'] as const).map((role) =>
              !common.role || common.role === role ? (
                <Funnel key={role} role={role} steps={data[role]} />
              ) : null,
            )}
          </div>
        )
      }
    </Result>
  );
}

function Funnel({ role, steps }: { role: 'customer' | 'provider'; steps: TrackingFunnelStep[] }) {
  const { t, n, pct, label, elapsed } = useReportText();
  const { change } = useFilters();
  const maximum = Math.max(1, ...steps.map((step) => step.count));
  const drop = Math.max(0, ...steps.map((step) => step.dropOffPercent ?? 0));
  return (
    <section className="tr-card tr-stack" data-tone={role}>
      <div>
        <h3 className="ar-heading">
          {role === 'customer' ? t('Customers', 'العملاء') : t('Providers', 'المهنيون')}
        </h3>
        <p className="ar-muted">
          {t(
            'Conversion, drop-off and time to the next step. Select a step to inspect events.',
            'التحويل والتسرّب والوقت حتى الخطوة التالية. اختر خطوة لمراجعة أحداثها.',
          )}
        </p>
      </div>
      <ol className="tr-stack">
        {steps.map(
          (
            { step, count, conversionPercent, dropOffPercent, medianSeconds, averageSeconds },
            index,
          ) => (
            <li key={step}>
              <button
                className="tr-step"
                onClick={() =>
                  change({
                    tab: 'events',
                    eventName: step === 'signup_completed' ? 'sign_up_completed' : step,
                    role,
                    category: 'registration',
                    search: undefined,
                  })
                }
              >
                <span className="tr-row tr-between">
                  <span>
                    {n(index + 1)} · {label(step)}
                  </span>
                  <strong>{n(count)}</strong>
                </span>
                <span className="tr-track">
                  <span style={{ width: `${(count * 100) / maximum}%` }} />
                </span>
                {index < steps.length - 1 && (
                  <span className="tr-row tr-caption">
                    <span>
                      {t('Converted', 'التحويل')} {pct(conversionPercent)}
                    </span>
                    <span className={drop && drop === dropOffPercent ? 'tr-danger' : ''}>
                      {t('Lost', 'التسرّب')} {pct(dropOffPercent)}
                    </span>
                    <span>
                      {t('Median', 'الوسيط')} {elapsed(medianSeconds)}
                    </span>
                    <span>
                      {t('Mean', 'المتوسط')} {elapsed(averageSeconds)}
                    </span>
                  </span>
                )}
              </button>
            </li>
          ),
        )}
      </ol>
    </section>
  );
}
