import { useId, useState } from 'react';
import {
  BadgeCheck,
  ClipboardList,
  FilePenLine,
  FileClock,
  HandCoins,
  Info,
  RotateCcw,
  Scale,
  UsersRound,
  type LucideIcon,
} from 'lucide-react';
import type {
  ActivitySummary,
  ActivityQuery,
  ActivitySection,
} from '@homeservicemarketplace/contracts';
import { Failed, Pending } from './detail/DetailPrimitives';
import { useDetail } from './detail/detail-data';
import { filterError, withoutEmptyFilters } from './activity-filters';
import { useActivitySummary, type SummaryFilters } from './activity-api';
import { PeriodAndPlace } from './ActivityFilters';

export type DrillDown = (section: ActivitySection, filters: ActivityQuery) => void;
type Metric = [ActivitySection, ActivityQuery, string, LucideIcon, string, number, number[]?];
function Spark({ series }: { series: number[] }) {
  const gradient = useId();
  const max = Math.max(...series, 1);
  const ys = series.map((n) => 30 - (25 * n) / max);
  const width = 100 / (ys.length - 1);
  const path = ys.reduce(
    (line, y, i) =>
      i
        ? line +
          ' C' +
          width * (i - 0.5) +
          ' ' +
          ys[i - 1] +
          ',' +
          width * (i - 0.5) +
          ' ' +
          y +
          ',' +
          width * i +
          ' ' +
          y
        : 'M0 ' + y,
    '',
  );
  return (
    <svg className="spark" viewBox="0 0 101 36" aria-hidden>
      <defs>
        <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
          <stop stopColor="currentColor" stopOpacity=".24" />
          <stop offset="1" stopColor="currentColor" stopOpacity=".015" />
        </linearGradient>
      </defs>
      <path d={path + ' L100 36H0Z'} fill={'url(#' + gradient + ')'} />
      <path d={path} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  );
}
export function Metrics({
  data,
  drillDown,
  range,
}: {
  data: ActivitySummary;
  drillDown: DrillDown;
  range?: SummaryFilters;
}) {
  const { ar } = useDetail();
  const published = { group: 'published' as const, ...range };
  const cards: Metric[] = range
    ? [
        ['requests', published, ar ? 'منشورة' : 'Published', ClipboardList, 'blue', data.requests],
        [
          'requests',
          { ...published, activity: 'none' },
          ar ? 'دون عروض' : 'No bids',
          FileClock,
          'amber',
          data.withoutBids,
        ],
        [
          'requests',
          { ...published, activity: 'accepted' },
          ar ? 'بعرض مقبول' : 'Accepted bid',
          BadgeCheck,
          'green',
          data.accepted,
        ],
        [
          'requests',
          { ...range, group: 'draft' },
          ar ? 'غير منشورة' : 'Unpublished',
          FilePenLine,
          'violet',
          data.drafts,
        ],
      ]
    : [
        [
          'users',
          {},
          ar ? 'إجمالي المستخدمين' : 'Total users',
          UsersRound,
          'blue',
          data.users,
          data.trends?.users,
        ],
        [
          'requests',
          published,
          ar ? 'الطلبات المنشورة' : 'Published requests',
          ClipboardList,
          'violet',
          data.requests,
          data.trends?.requests,
        ],
        [
          'bids',
          { activity: 'accepted' },
          ar ? 'العروض المقبولة' : 'Accepted bids',
          HandCoins,
          'green',
          data.accepted,
          data.trends?.accepted,
        ],
      ];
  if (!range && data.canReadCases && data.openCases !== null)
    cards.push([
      'cases',
      { activity: 'open' },
      ar ? 'النزاعات المفتوحة' : 'Open disputes',
      Scale,
      'coral',
      data.openCases,
      data.trends?.cases ?? undefined,
    ]);
  return (
    <div className="stats">
      {cards.map(([area, filters, title, Icon, tone, count, trend]) => (
        <button
          type="button"
          className={'stat panel ' + (range ? '' : tone)}
          key={title}
          onClick={() => drillDown(area, filters)}
        >
          <span className={'stamp ' + tone}>
            <Icon size={22} />
          </span>
          <span className="statname">{title}</span>
          <strong>{count}</strong>
          {trend && trend.length > 1 && <Spark series={trend} />}
        </button>
      ))}
    </div>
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
  const { lang, ar, summary } = useDetail();
  const [draft, setDraft] = useState(filters);
  const source = useActivitySummary(filters);
  const error = filterError(draft, lang);
  const reset = () => {
    setDraft({});
    apply({});
    if (!Object.keys(filters).length) void source.refetch();
  };
  const resetLabel = ar ? 'إعادة ضبط' : 'Reset';
  function chart(data: ActivitySummary, key: 'city' | 'service') {
    const city = key === 'city';
    const rows = city ? data.cities : data.services;
    return (
      <section className="panel">
        <div className="paneltop">
          <h2>
            {city
              ? ar
                ? 'الطلبات المنشورة حسب المدينة'
                : 'Published by city'
              : ar
                ? 'الطلبات المنشورة حسب الخدمة'
                : 'Published by service'}
          </h2>
        </div>
        <div className="bars">
          {rows.length ? (
            rows.map(({ label, count }) => (
              <button
                key={label}
                type="button"
                className={'bar ' + (city ? 'blue' : 'violet')}
                onClick={() =>
                  drillDown('requests', { ...filters, group: 'published', [key]: label })
                }
              >
                <span>{label}</span>
                <span className="track">
                  <i style={{ width: (100 * count) / Math.max(data.requests, 1) + '%' }} />
                </span>
                <b>{count}</b>
              </button>
            ))
          ) : (
            <div className="empty">
              <b>{ar ? 'لا توجد طلبات منشورة ضمن النطاق' : 'No published requests in range'}</b>
              <button type="button" className="btn" onClick={reset}>
                {resetLabel}
              </button>
            </div>
          )}
        </div>
      </section>
    );
  }
  return (
    <>
      <div className="titlebar">
        <div>
          <h1>{ar ? 'تحليل النشاط' : 'Analytics'}</h1>
          <p>
            {ar
              ? 'اضغط على أي رقم أو شريط لفتح الطلبات التي تكوّنه.'
              : 'Select a count or bar to open matching requests.'}
          </p>
        </div>
      </div>
      <section className="panel">
        <form
          className="analysisFilters"
          onSubmit={(e) => {
            e.preventDefault();
            if (!error) apply(withoutEmptyFilters(draft));
          }}
        >
          <PeriodAndPlace
            summary={summary}
            lang={lang}
            value={draft}
            patch={(patch) => setDraft({ ...draft, ...patch })}
          />
          <button className="btn primary" type="submit" disabled={!!error || source.isFetching}>
            {ar ? 'تطبيق' : 'Apply'}
          </button>
          <button
            className="btn only"
            type="button"
            aria-label={resetLabel}
            onClick={reset}
            disabled={source.isFetching}
          >
            <RotateCcw size={18} />
          </button>
        </form>
        {error && (
          <p role="alert" className="banner">
            {error}
          </p>
        )}
      </section>
      {source.isError ? (
        <Failed retry={source.refetch} />
      ) : !source.isSuccess ? (
        <Pending />
      ) : (
        <>
          <Metrics data={source.data} range={filters} drillDown={drillDown} />
          <div className="split">
            {chart(source.data, 'city')}
            {chart(source.data, 'service')}
          </div>
          {source.data.requests > 0 && (
            <div className="banner">
              <Info size={19} />
              <span>
                {ar ? 'نسبة الطلبات ذات العرض المقبول ' : 'Requests with an accepted bid '}
                {Math.round((100 * source.data.accepted) / source.data.requests)}%
                {ar ? ' من ' : ' of '}
                {source.data.requests}
                {ar
                  ? ' طلبًا منشورًا ضمن النطاق. يشمل الإجمالي الطلبات الملغاة.'
                  : ' published requests, including cancellations.'}
              </span>
            </div>
          )}
        </>
      )}
    </>
  );
}
