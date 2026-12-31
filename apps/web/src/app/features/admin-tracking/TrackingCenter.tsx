import { lazy, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useIsFetching, useMutation, useQueryClient } from '@tanstack/react-query';
import * as Tabs from '@radix-ui/react-tabs';
import {
  CalendarDays,
  Newspaper,
  ChartNoAxesColumn,
  Download,
  Link2,
  ListFilter,
  Pause,
  Radio,
  RefreshCw,
  Search,
  SlidersHorizontal,
  UsersRound,
} from 'lucide-react';
import { useAuth } from '../../../lib/auth-provider';
import { useLang } from '../../i18n/LanguageContext';
import { AsyncBoundary } from '../../AsyncBoundary';
import { AdminSectionNav } from '../../components/admin/AdminSectionNav';
import { accessDenied, exportEvents, trackingKey, useReport } from './tracking-api';
import { tabs, useFilters } from './tracking-filters';
import { useReportText } from './tracking-copy';
import { Choice, Drawer, Failure, Result, TextFilter } from './elements';
import { Funnels, Metrics } from './Metrics';
import { Recovery } from './Recovery';
import { Events } from './Events';
import { Links } from './Links';
import { Rules } from './Rules';
import './tracking.css';

const EditorialDesk = lazy(() => import('../editorial/EditorialDesk'));
const OrganicPlanner = lazy(() => import('./OrganicPlanner'));
const SearchConsole = lazy(() => import('./SearchConsole'));

export default function TrackingCenter() {
  const [params] = useSearchParams();
  const { user } = useAuth();
  const { t } = useReportText();
  if (!user?.roles.includes('admin'))
    return <p role="alert">{t('Administrator access required.', 'يلزم دور المدير.')}</p>;
  const report = params.get('report');
  const current =
    report === 'editorial' || report === 'campaigns' || report === 'seo' ? report : 'visits';
  const visitParams = new URLSearchParams(params);
  visitParams.delete('report');
  const searchParams = new URLSearchParams(visitParams);
  searchParams.set('report', 'seo');
  return (
    <section
      className="admin-review tr-report tr-stack"
      data-testid="tracking-center"
      key={user.id}
    >
      <AdminSectionNav
        label={t('Analytics source', 'مصدر التحليلات')}
        activeId={current}
        items={[
          {
            id: 'visits',
            icon: ChartNoAxesColumn,
            label: t('Site and app visits', 'زيارات الموقع والتطبيق'),
            to: '/admin/tracking' + (visitParams.size ? '?' + visitParams : ''),
          },
          {
            id: 'seo',
            icon: Search,
            label: t('Google Search (SEO)', 'بحث Google (SEO)'),
            to: '/admin/tracking?' + searchParams,
          },
          {
            id: 'editorial',
            icon: Newspaper,
            label: t('Guide editor', 'إدارة المقالات'),
            to: '/admin/tracking?report=editorial',
          },
          {
            id: 'campaigns',
            icon: CalendarDays,
            label: t('Organic campaigns', 'الحملات المجانية'),
            to: '/admin/tracking?report=campaigns',
          },
        ]}
      />
      {current === 'editorial' ? (
        <AsyncBoundary>
          <EditorialDesk />
        </AsyncBoundary>
      ) : current === 'campaigns' ? (
        <AsyncBoundary>
          <OrganicPlanner />
        </AsyncBoundary>
      ) : current === 'seo' ? (
        <AsyncBoundary>
          <SearchConsole />
        </AsyncBoundary>
      ) : (
        <>
          <Filters />
          <Reports />
        </>
      )}
    </section>
  );
}

function Filters() {
  const { t } = useReportText();
  const { preset, common, today, valid, change, clear } = useFilters();
  return (
    <div className="tr-card tr-stack">
      <div className="tr-row tr-between">
        <div>
          <h2 className="ar-heading">{t('Visits and registrations', 'الزيارات والتسجيلات')}</h2>
          <p className="ar-muted">
            {t(
              'Consented journeys only. All dates in UTC.',
              'الرحلات التي وافق أصحابها على تتبّعها فقط. جميع التواريخ بالتوقيت العالمي.',
            )}
          </p>
        </div>
        <button className="ar-button" onClick={clear}>
          <ListFilter aria-hidden size={16} />
          {t('Reset filters', 'إعادة ضبط الفلاتر')}
        </button>
      </div>
      <div className="tr-fields">
        <label>
          {t('Date range', 'الفترة')}
          <select
            value={preset}
            onChange={(event) =>
              change({ range: event.target.value, from: undefined, to: undefined })
            }
          >
            <option value="1">{t('Today', 'اليوم')}</option>
            <option value="7">{t('Last 7 days', 'آخر ٧ أيام')}</option>
            <option value="30">{t('Last 30 days', 'آخر ٣٠ يوماً')}</option>
            <option value="custom">{t('Custom', 'فترة مخصصة')}</option>
          </select>
        </label>
        {preset === 'custom' && (
          <>
            <label>
              {t('From', 'من')}
              <input
                type="date"
                value={common.from}
                max={today}
                onChange={(e) => change({ from: e.target.value })}
              />
            </label>
            <label>
              {t('To', 'إلى')}
              <input
                type="date"
                value={common.to}
                max={today}
                onChange={(e) => change({ to: e.target.value })}
              />
            </label>
          </>
        )}
        <Choice
          title={t('Role', 'الدور')}
          options={['customer', 'provider', 'visitor']}
          value={common.role}
          onChange={(role) => change({ role })}
        />
        <Choice
          title={t('Platform', 'المنصة')}
          options={['web', 'ios', 'android']}
          value={common.platform}
          onChange={(platform) => change({ platform })}
        />
        <TextFilter
          title={t('Source', 'المصدر')}
          value={common.source}
          commit={(source) => change({ source }, true)}
        />
        <TextFilter
          title={t('Campaign', 'الحملة')}
          value={common.campaign}
          commit={(campaign) => change({ campaign }, true)}
        />
        <TextFilter
          title={t('Link ID', 'معرّف الرابط')}
          value={common.linkId}
          commit={(linkId) => change({ linkId }, true)}
        />
      </div>
      <div className="tr-row tr-between">
        <label className="tr-check">
          <input
            type="checkbox"
            checked={common.compare === 'true'}
            onChange={(e) => change({ compare: String(e.target.checked) })}
          />
          {t('Compare with previous period', 'مقارنة بالفترة السابقة')}
        </label>
        <span className="ar-muted" dir="ltr">
          {common.from} – {common.to}
        </span>
      </div>
      {!valid && (
        <p role="alert" className="tr-danger">
          {t('Select a valid period of up to 366 days.', 'اختر فترة صحيحة لا تتجاوز ٣٦٦ يوماً.')}
        </p>
      )}
    </div>
  );
}

function Reports() {
  const { valid } = useFilters();
  return valid ? <ReportWorkspace /> : null;
}

function ReportWorkspace() {
  const { dir } = useLang();
  const { t, stamp } = useReportText();
  const { tab, common, events, change, live } = useFilters();
  const query = useReport('overview', common, live);
  const client = useQueryClient();
  const busy = useIsFetching({ queryKey: [trackingKey] }) > 0;
  const download = useMutation({ mutationFn: exportEvents });
  const [settings, setSettings] = useState(false);
  const manage = !!query.data?.canManage && !query.isError;
  const views = {
    funnels: { name: t('Funnels', 'مراحل التسجيل'), icon: ChartNoAxesColumn, panel: <Funnels /> },
    recovery: {
      name: t('Recovery', 'المتابعة والتعثر'),
      icon: UsersRound,
      panel: <Recovery manage={manage} />,
    },
    events: { name: t('Events', 'سجل الأحداث'), icon: Radio, panel: <Events /> },
    links: { name: t('Links', 'الروابط والحملات'), icon: Link2, panel: <Links manage={manage} /> },
    rules: {
      name: t('Rules', 'قواعد التتبّع'),
      icon: SlidersHorizontal,
      panel: <Rules manage={manage} />,
    },
  };
  if (accessDenied(query.error))
    return <Failure error={query.error} retry={() => void query.refetch()} />;
  return (
    <>
      <div className="tr-row tr-between">
        <div className="tr-row">
          <button
            className="ar-button"
            onClick={() => change({ live: live ? undefined : '1' })}
            aria-pressed={live}
          >
            {live ? <Pause size={16} aria-hidden /> : <Radio size={16} aria-hidden />}
            {live ? t('Pause live data', 'إيقاف التحديث المباشر') : t('Go live', 'التحديث المباشر')}
          </button>
          <span className="ar-muted">
            {query.dataUpdatedAt ? t('Updated ', 'آخر تحديث ') + stamp(query.dataUpdatedAt) : ''}
          </span>
        </div>
        <div className="tr-row">
          <button
            className="ar-button"
            disabled={busy}
            onClick={() => void client.invalidateQueries({ queryKey: [trackingKey] })}
          >
            <RefreshCw size={16} aria-hidden />
            {t('Refresh', 'تحديث')}
          </button>
          {tab !== 'rules' && (
            <button className="ar-button" onClick={() => setSettings(true)}>
              <SlidersHorizontal size={16} aria-hidden />
              {t('Settings', 'الإعدادات')}
            </button>
          )}
          <button
            className="ar-button ar-button-primary"
            disabled={download.isPending || !query.isSuccess}
            onClick={() => download.mutate(tab === 'events' ? events : common)}
          >
            <Download size={16} aria-hidden />
            {t('Events CSV', 'تصدير الأحداث CSV')}
          </button>
        </div>
      </div>
      {download.isError && <Failure error={download.error} />}
      <AsyncBoundary>
        <Result query={query} cards>
          {(data) => <Metrics data={data} />}
        </Result>
      </AsyncBoundary>
      <Tabs.Root
        value={tab}
        onValueChange={(tab) => change({ tab })}
        dir={dir}
        className="tr-stack"
      >
        <Tabs.List className="tr-tabs" aria-label={t('Reports', 'التقارير')}>
          {tabs.map((key) => {
            const { icon: Icon, name } = views[key];
            return (
              <Tabs.Trigger key={key} value={key}>
                <Icon aria-hidden size={17} />
                {name}
              </Tabs.Trigger>
            );
          })}
        </Tabs.List>
        <Tabs.Content key={tab} value={tab} className="tr-stack">
          <AsyncBoundary>{views[tab].panel}</AsyncBoundary>
        </Tabs.Content>
      </Tabs.Root>
      {settings && (
        <Drawer title={t('Tracking settings', 'إعدادات التتبّع')} close={() => setSettings(false)}>
          <Rules manage={manage} />
        </Drawer>
      )}
    </>
  );
}
