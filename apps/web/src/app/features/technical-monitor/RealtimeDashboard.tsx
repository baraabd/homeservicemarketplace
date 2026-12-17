import { History, RefreshCw } from 'lucide-react';
import type { RealtimeMonitorSnapshot } from '@homeservicemarketplace/contracts';
import { useAuth } from '../../../lib/auth-provider';
import {
  monitorRefreshSeconds,
  useRealtimeMonitor,
} from '../../../lib/technical/realtime-monitor-api';
import { useLang } from '../../i18n/LanguageContext';
import { technicalDate } from './technical-copy';
import { RealtimeMetricsPanel } from './RealtimeMetricsPanel';
import { RealtimePolicyEditor } from './RealtimePolicyEditor';
import './technical-monitor.css';
import './realtime-dashboard.css';

export default function RealtimeDashboard() {
  const { user } = useAuth();
  if (!user?.roles.includes('technical')) return <AccessDenied />;
  return <Workspace key={user.id} userId={user.id} />;
}

function AccessDenied() {
  const { lang } = useLang();
  return (
    <p className="tm-error" role="alert">
      {lang === 'ar'
        ? 'يتطلب عرض لوحة المراقبة دورًا تقنيًا نشطًا.'
        : 'An active technical role is required to view monitoring.'}
    </p>
  );
}

function Workspace({ userId }: { userId: string }) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const { snapshot, update, accessDenied } = useRealtimeMonitor(userId);
  if (accessDenied) return <AccessDenied />;
  const { data } = snapshot;
  return (
    <section className="tm-panel tm-stack rt-dashboard" aria-labelledby="rt-title">
      <header className="tm-row tm-between">
        <div>
          <h2 className="tm-heading" id="rt-title">
            {ar ? 'حركة الاتصال بين التطبيقات والخادم' : 'Application traffic'}
          </h2>
          {data && (
            <p className="tm-muted">
              {ar ? 'آخر عينة' : 'Last sample'}{' '}
              <bdi>{technicalDate(data.metrics.sampledAt, lang, 'medium')}</bdi>
              {' · '}
              {ar
                ? `تحديث كل ${monitorRefreshSeconds} ثانية`
                : `Refreshes every ${monitorRefreshSeconds}s`}
            </p>
          )}
        </div>
        <button
          className="tm-button"
          type="button"
          disabled={snapshot.isFetching}
          onClick={() => void snapshot.refetch()}
        >
          <RefreshCw size={17} aria-hidden="true" />
          {ar ? 'تحديث المؤشرات' : 'Refresh metrics'}
        </button>
      </header>
      {snapshot.isError && (
        <p role="alert" className="tm-warning">
          {data
            ? ar
              ? 'توقّف التحديث. المؤشرات المعروضة من آخر عينة ناجحة. حدّث المؤشرات قبل الحفظ.'
              : 'Refresh failed. Showing the last successful sample. Refresh metrics before saving.'
            : ar
              ? 'تعذّر تحميل لوحة المراقبة. تحقّق من الاتصال ثم أعد المحاولة.'
              : 'Unable to load monitoring. Check your connection and try again.'}
        </p>
      )}
      {snapshot.isPending && (
        <p role="status" className="tm-card tm-muted">
          {ar ? 'جارٍ تحميل المؤشرات…' : 'Loading metrics…'}
        </p>
      )}
      {data && (
        <>
          <RealtimeMetricsPanel metrics={data.metrics} />
          <RealtimePolicyEditor policy={data.policy} update={update} stale={snapshot.isError} />
          <ChangeHistory history={data.history} />
        </>
      )}
    </section>
  );
}

function ChangeHistory({ history }: Pick<RealtimeMonitorSnapshot, 'history'>) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  return (
    <details className="tm-card rt-history">
      <summary>
        <History aria-hidden="true" size={19} />
        {ar ? 'سجل آخر التعديلات' : 'Recent policy changes'}
        <span className="tm-badge">{history.length}</span>
      </summary>
      {!history.length && (
        <p className="tm-muted">
          {ar ? 'لم تُعدّل إعدادات الاتصال بعد.' : 'No policy changes yet.'}
        </p>
      )}
      <ol className="tm-timeline">
        {history.map((entry) => (
          <li key={entry.version}>
            <div className="tm-row">
              <strong>
                {ar ? 'الإصدار' : 'Version'} {entry.version}
              </strong>
              <time className="tm-muted" dateTime={entry.changedAt}>
                {technicalDate(entry.changedAt, lang, 'medium')}
              </time>
            </div>
            <p dir="auto">{entry.reason || '—'}</p>
            <p className="tm-muted">
              {ar ? 'معرّف المسؤول' : 'Operator ID'} · <bdi>{entry.changedBy ?? '—'}</bdi>
            </p>
          </li>
        ))}
      </ol>
    </details>
  );
}
