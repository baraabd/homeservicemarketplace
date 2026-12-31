import { useState } from 'react';
import {
  BadgeCheck,
  ClipboardList,
  FilePenLine,
  FileClock,
  Scale,
  UsersRound,
  type LucideIcon,
} from 'lucide-react';
import type {
  ActivitySummary,
  ActivityQuery,
  ActivitySection,
} from '@homeservicemarketplace/contracts';
import { DirectoryError } from '../admin-directory/components/DirectoryPrimitives';
import { ReviewBanner } from '../admin-provider-review/components/ReviewPrimitives';
import { Pending } from './detail/DetailPrimitives';
import { useDetail } from './detail/detail-data';
import { filterError, withoutEmptyFilters } from './activity-filters';
import { useActivitySummary, type SummaryFilters } from './activity-api';
import { PeriodAndPlace } from './ActivityFilters';

export type DrillDown = (section: ActivitySection, filters: ActivityQuery) => void;
type Metric = {
  title: string;
  icon: LucideIcon;
  tone: string;
  total: number;
  section: ActivitySection;
  filters?: ActivityQuery;
};

export function Metrics({
  data,
  drillDown,
  range,
}: {
  data: ActivitySummary;
  drillDown: DrillDown;
  range?: SummaryFilters;
}) {
  const { lang, ar } = useDetail();
  const users: Metric = {
    title: ar ? 'إجمالي المستخدمين' : 'Total users',
    icon: UsersRound,
    tone: 'blue',
    total: data.users,
    section: 'users',
  };
  const requests: Metric = {
    title: ar ? 'الطلبات المنشورة' : 'Published requests',
    icon: ClipboardList,
    tone: 'violet',
    total: data.requests,
    section: 'requests',
  };
  const accepted: Metric = {
    title: ar ? 'طلبات بعرض مقبول' : 'Requests with accepted bids',
    icon: BadgeCheck,
    tone: 'green',
    total: data.accepted,
    section: 'requests',
    filters: { activity: 'accepted' },
  };
  const drafts: Metric = {
    title: ar ? 'طلبات غير منشورة' : 'Unpublished requests',
    icon: FilePenLine,
    tone: 'amber',
    total: data.drafts,
    section: 'drafts',
  };
  const missing: Metric = {
    title: ar ? 'طلبات بلا عروض' : 'Without bids',
    icon: FileClock,
    tone: 'amber',
    total: data.withoutBids,
    section: 'requests',
    filters: { activity: 'none' },
  };
  const cases: Metric | null =
    data.openCases == null
      ? null
      : {
          title: ar ? 'النزاعات المفتوحة' : 'Open disputes',
          icon: Scale,
          tone: 'coral',
          total: data.openCases,
          section: 'cases',
          filters: { activity: 'open' },
        };
  const metrics = range
    ? [requests, missing, accepted, drafts]
    : [users, requests, accepted, cases ?? drafts];
  return (
    <div className="activity-metrics">
      {metrics.map(({ title, icon: Icon, tone, total, section, filters }) => (
        <button
          key={title}
          type="button"
          className={'activity-metric metric-' + tone}
          onClick={() => drillDown(section, { ...range, ...filters })}
        >
          <span>
            <Icon size={22} aria-hidden />
          </span>
          <div>{title}</div>
          <strong>{total.toLocaleString(lang)}</strong>
        </button>
      ))}
    </div>
  );
}

function Breakdown({
  data,
  by,
  range,
  drillDown,
}: {
  data: ActivitySummary;
  by: 'city' | 'service';
  range: SummaryFilters;
  drillDown: DrillDown;
}) {
  const { lang, ar } = useDetail();
  const rows = by === 'city' ? data.cities : data.services;
  return (
    <section className="ar-card ar-stack">
      <h3 className="ar-heading">
        {by === 'city'
          ? ar
            ? 'الطلبات المنشورة حسب المدينة'
            : 'Published requests by city'
          : ar
            ? 'الطلبات المنشورة حسب الخدمة'
            : 'Published requests by service'}
      </h3>
      {rows.length === 0 ? (
        <p className="ar-muted">{ar ? 'لا توجد بيانات مطابقة.' : 'No matching data.'}</p>
      ) : (
        <ul className="activity-bars">
          {rows.map((row) => (
            <li key={row.label}>
              <button
                type="button"
                onClick={() => drillDown('requests', { ...range, [by]: row.label })}
              >
                <bdi>{row.label}</bdi>
                <span aria-hidden>
                  <i
                    style={{
                      width: Math.min(100, (row.count * 100) / Math.max(data.requests, 1)) + '%',
                    }}
                  />
                </span>
                <strong>{row.count.toLocaleString(lang)}</strong>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function ActivityInsights({
  filters,
  apply,
  drillDown,
}: {
  filters: SummaryFilters;
  apply: (value: SummaryFilters) => void;
  drillDown: DrillDown;
}) {
  const { ar, lang, summary } = useDetail();
  const [values, setValues] = useState(filters);
  const error = filterError(values, lang);
  const source = useActivitySummary(filters);
  const data = source.data;
  return (
    <>
      <form
        className="ar-card ar-stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (!error) apply(withoutEmptyFilters(values));
        }}
      >
        <div className="activity-advanced">
          <PeriodAndPlace
            lang={lang}
            summary={summary}
            value={values}
            patch={(patch) => setValues({ ...values, ...patch })}
          />
        </div>
        {error && (
          <ReviewBanner tone="danger" role="alert">
            {error}
          </ReviewBanner>
        )}
        <div className="activity-form-actions">
          <p className="ar-muted">
            {ar
              ? 'الفترة حسب تاريخ إنشاء السجل بتوقيت دمشق. اختر أي رقم لعرض الطلبات التي يتكوّن منها.'
              : 'Creation dates use Damascus time. Select a count to view the underlying records.'}
          </p>
          <button
            className="ar-button"
            type="button"
            onClick={() => {
              setValues({});
              apply({});
            }}
          >
            {ar ? 'مسح الفلاتر' : 'Clear filters'}
          </button>
          <button type="submit" className="ar-button ar-button-primary">
            {ar ? 'تطبيق' : 'Apply'}
          </button>
        </div>
      </form>
      {source.isError ? (
        <DirectoryError isAr={ar} error={source.error} onRetry={() => void source.refetch()} />
      ) : !data ? (
        <Pending />
      ) : (
        <>
          <Metrics data={data} range={filters} drillDown={drillDown} />
          <div className="activity-breakdown">
            <Breakdown data={data} by="city" range={filters} drillDown={drillDown} />
            <Breakdown data={data} by="service" range={filters} drillDown={drillDown} />
          </div>
          {data.requests > 0 && (
            <ReviewBanner tone="neutral">
              {ar
                ? 'نسبة الطلبات المنشورة التي قُبل فيها عرض'
                : 'Published requests with an accepted bid'}{' '}
              ·{' '}
              {new Intl.NumberFormat(lang, { style: 'percent', maximumFractionDigits: 1 }).format(
                data.accepted / data.requests,
              )}
            </ReviewBanner>
          )}
        </>
      )}
    </>
  );
}
