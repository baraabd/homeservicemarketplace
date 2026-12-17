import { Cable, Radio, RefreshCw, Unplug, Waypoints } from 'lucide-react';
import { TECHNICAL_APPLICATIONS, type RealtimeMetrics } from '@homeservicemarketplace/contracts';
import { useLang } from '../../i18n/LanguageContext';
import { technicalApplicationLabel } from './technical-copy';

const metricsList = [
  { field: 'httpRequests', icon: Waypoints, ar: 'طلبات HTTP', en: 'HTTP requests' },
  { field: 'active', icon: Cable, ar: 'اتصالات نشطة', en: 'Active connections' },
  { field: 'disconnects', icon: Unplug, ar: 'انقطاعات', en: 'Disconnects' },
  {
    field: 'reconnectAttempts',
    icon: RefreshCw,
    ar: 'محاولات إعادة الاتصال',
    en: 'Reconnect attempts',
  },
] as const;
const statuses = {
  ready: { ar: 'جاهز', en: 'Ready' },
  disabled: { ar: 'معطّل', en: 'Disabled' },
  unavailable: { ar: 'غير متاح', en: 'Unavailable' },
};

export function RealtimeMetricsPanel({ metrics }: { metrics: RealtimeMetrics }) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const { applications, status, instances, scope, windowSeconds } = metrics;
  const numbers = new Intl.NumberFormat(lang);
  const totals = metricsList.map((metric) => ({
    ...metric,
    sum: TECHNICAL_APPLICATIONS.reduce((total, app) => total + applications[app][metric.field], 0),
  }));
  const requests = totals[0].sum;
  return (
    <section
      className="tm-card rt-traffic"
      aria-label={ar ? 'مؤشرات الاتصال' : 'Connection metrics'}
    >
      <div className="rt-summary">
        <div className="rt-socket">
          <span className="tm-row">
            <Radio aria-hidden="true" size={20} />
            Socket.IO
          </span>
          <strong data-status={status}>{statuses[status][lang]}</strong>
        </div>
        {totals.map(({ field, icon: Icon, sum, ...label }) => (
          <div className="rt-total" key={field}>
            <span>
              <Icon size={16} aria-hidden="true" />
              {label[lang]}
            </span>
            <strong>{numbers.format(sum)}</strong>
          </div>
        ))}
      </div>
      <div className="rt-breakdown">
        <header className="tm-row tm-between">
          <h3>{ar ? 'الاستخدام حسب التطبيق' : 'Traffic by application'}</h3>
          <span className="tm-badge">
            {scope === 'cluster'
              ? ar
                ? `الخوادم المشاركة · ${instances}`
                : `Reporting instances · ${instances}`
              : ar
                ? 'هذا الخادم فقط'
                : 'This instance only'}
          </span>
        </header>
        <p className="tm-muted">
          {ar
            ? `الاتصالات النشطة لحظة القياس، وبقية الأعداد خلال آخر ${windowSeconds} ثانية. يوضح الشريط حصة التطبيق من طلبات HTTP. تُحتسب محاولات إعادة الاتصال التي تصل إلى الخادم فقط.`
            : `Active connections are current. Other counts cover the past ${windowSeconds}s. Bars show each application's share of HTTP requests. Only reconnect attempts reaching the server count.`}
        </p>
        <div className="rt-app rt-head" aria-hidden="true">
          <span>{ar ? 'التطبيق' : 'Application'}</span>
          {metricsList.map((label) => (
            <span key={label.field}>{label[lang]}</span>
          ))}
        </div>
        {TECHNICAL_APPLICATIONS.map((app) => (
          <dl key={app} className="rt-app">
            <dt>{technicalApplicationLabel(app, lang)}</dt>
            {metricsList.map(({ field, ...label }) => (
              <dd key={field}>
                <span className="rt-key">{label[lang]}</span>
                {field === 'httpRequests' && (
                  <meter
                    aria-hidden="true"
                    min={0}
                    max={requests || 1}
                    value={applications[app].httpRequests}
                  />
                )}
                <bdi>{numbers.format(applications[app][field])}</bdi>
              </dd>
            ))}
          </dl>
        ))}
      </div>
    </section>
  );
}
