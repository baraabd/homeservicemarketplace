import type {
  SearchComparison,
  SearchConsoleInsights,
  SearchConsoleMetrics,
} from '@homeservicemarketplace/contracts';
import { AlertTriangle, CheckCircle, Minus, TrendingDown, TrendingUp } from 'lucide-react';
import { useSearchMetrics, hasPosition, displayMetric } from './search-metrics';
import { useReportText } from './tracking-copy';
import { DataTable } from './elements';

type Metric = keyof SearchConsoleMetrics;

export function Comparison({
  metric,
  pair,
  format,
}: {
  metric: Metric;
  pair: SearchComparison;
  format: (value: number) => string;
}) {
  const { t, n } = useReportText();
  const { current, previous } = pair;
  if (
    metric === 'position' &&
    (!current || !previous || !hasPosition(current) || !hasPosition(previous))
  ) {
    return (
      <span className="seo-change ar-muted">
        {t('No comparison available', 'لا توجد مقارنة متاحة')}
      </span>
    );
  }
  if (!previous || !current) {
    return (
      <span className="seo-change ar-muted">
        {previous
          ? t('Previous ', 'سابقًا ') + format(previous[metric])
          : t('No comparison available', 'لا توجد مقارنة متاحة')}
      </span>
    );
  }
  // Absolute changes don't require dividing by zero. A lower position is better.
  const scale = metric === 'ctr' ? 100 : 1;
  const delta = Math.round((current[metric] - previous[metric]) * scale * 10) / 10;
  const improves = metric === 'position' ? delta < 0 : delta > 0;
  const Icon = !delta ? Minus : improves ? TrendingUp : TrendingDown;
  return (
    <span className="seo-change">
      <span className="ar-muted">
        {t('Previous ', 'سابقًا ')}
        <bdi>{format(previous[metric])}</bdi>
      </span>
      <span className={'seo-move ' + (delta === 0 ? '' : improves ? 'seo-up' : 'seo-down')}>
        <Icon size={16} aria-hidden />
        <span>
          {!delta
            ? t('Stable', 'مستقر')
            : improves
              ? t('Improved', 'تحسّن')
              : t('Declined', 'تراجع')}
        </span>
        {!!delta && (
          <span>
            {n(Math.abs(delta))}
            {metric === 'ctr' && t(' pp', ' نقطة مئوية')}
          </span>
        )}
      </span>
    </span>
  );
}

function useTrafficAlerts(data: SearchConsoleInsights) {
  const { t } = useReportText();
  const alerts: string[] = [];
  const scopes = [
    [t('Overall', 'الموقع'), data.site],
    [t('Mobile in Syria', 'الهواتف في سوريا'), data.syriaMobile],
    [t('Brand searches in Syria', 'البحث عن بأمرك في سوريا'), data.syriaBrand],
  ] as const;
  for (const [label, pair] of scopes) {
    if (!pair?.previous || !pair.current) continue;
    const { previous, current } = pair;
    if (previous.impressions >= 100 && current.impressions <= previous.impressions * 0.7) {
      alerts.push(
        label +
          t(
            ' lost at least 30% of impressions. Review indexing and compare pages in Search Console.',
            ' فقد ٣٠٪ على الأقل من مرات الظهور. راجع الفهرسة وقارن الصفحات في Search Console.',
          ),
      );
    } else if (previous.clicks >= 20 && current.clicks <= previous.clicks * 0.75) {
      alerts.push(
        label +
          t(
            ' lost at least 25% of clicks. Compare titles and snippets on the pages with fewer clicks.',
            ' فقد ٢٥٪ على الأقل من النقرات. قارن عناوين الصفحات المتراجعة ومقتطفاتها.',
          ),
      );
    }
  }
  return alerts;
}

function SearchHealth({ data }: { data: SearchConsoleInsights }) {
  const { t, n, stamp } = useReportText();
  const { sitemap, home } = data;
  const status = {
    processed: t('Processed', 'تمت المعالجة'),
    pending: t('Processing', 'قيد المعالجة'),
    errors: t('Check sitemap errors', 'راجع أخطاء الخريطة'),
    not_listed: t('No submission found in this property', 'لم يُعثر على خريطة مُرسلة لهذا الموقع'),
    unknown: t('Processing status unknown', 'حالة المعالجة غير معروفة'),
  };
  const verdict = {
    PASS: t('Valid', 'صالحة'),
    NEUTRAL: t('Excluded', 'مستبعدة'),
    FAIL: t('Indexing error', 'خطأ في الفهرسة'),
    UNKNOWN: t('No verdict', 'النتيجة غير معروفة'),
  };
  const Checked =
    home?.verdict === 'PASS' && home.canonicalMatches !== false ? CheckCircle : AlertTriangle;
  const Mapped = sitemap?.state === 'processed' && !sitemap.warnings ? CheckCircle : AlertTriangle;
  return (
    <section className="tr-card tr-stack">
      <div>
        <h3 className="ar-heading">{t('Index coverage', 'حالة الفهرسة')}</h3>
        <p className="ar-muted">
          {t('Google’s last records for ', 'آخر بيانات Google المحفوظة عن ')}
          <bdi>{data.homeUrl}</bdi>
          {t(
            '. Use URL Inspection to test the live page.',
            '. لفحص الصفحة الآن استخدم أداة فحص عنوان URL.',
          )}
        </p>
      </div>
      <div className="seo-health">
        {sitemap && (
          <div>
            <strong className="tr-row">
              <Mapped aria-hidden size={17} />
              {t('Sitemap', 'خريطة الموقع')}
            </strong>
            <span>{status[sitemap.state]}</span>
            {sitemap.errors !== undefined && (
              <span className="ar-muted">
                {t('Errors ', 'الأخطاء ')}
                {n(sitemap.errors)}
              </span>
            )}
            {sitemap.warnings !== undefined && (
              <span className="ar-muted">
                {t('Warnings ', 'التحذيرات ')}
                {n(sitemap.warnings)}
              </span>
            )}
            {sitemap.lastDownloaded && (
              <span className="tr-caption">
                {t('Last read ', 'آخر قراءة ')}
                <time dateTime={sitemap.lastDownloaded}>{stamp(sitemap.lastDownloaded)} UTC</time>
              </span>
            )}
          </div>
        )}
        {home && (
          <div>
            <strong className="tr-row">
              <Checked aria-hidden size={17} />
              {t('Home page', 'الصفحة الرئيسية')}
            </strong>
            <span>{verdict[home.verdict]}</span>
            {home.canonicalMatches === false && (
              <span className="seo-down">
                {t(
                  'Google selected a different canonical URL. Review the home page in URL Inspection.',
                  'اختارت Google عنوانًا أساسيًا مختلفًا. راجع الصفحة الرئيسية في أداة فحص عنوان URL.',
                )}
              </span>
            )}
            {home.lastCrawlTime && (
              <span className="tr-caption">
                {t('Last crawled ', 'آخر زحف ')}
                <time dateTime={home.lastCrawlTime}>{stamp(home.lastCrawlTime)} UTC</time>
              </span>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

function PartialFailures({ data }: { data: SearchConsoleInsights }) {
  const { t } = useReportText();
  const names = {
    site: t('Site comparison', 'مقارنة الموقع'),
    syriaMobile: t('Mobile in Syria', 'الهواتف في سوريا'),
    syriaBrand: t('Brand searches in Syria', 'البحث عن بأمرك في سوريا'),
    syriaQueries: t('Tracked queries', 'العبارات المتابَعة'),
    sitemap: t('Sitemap', 'خريطة الموقع'),
    home: t('Home page inspection', 'فحص الصفحة الرئيسية'),
  };
  const parts = (Object.keys(names) as Array<keyof typeof names>).filter((p) => data.failures[p]);
  if (!parts.length) return null;
  return (
    <div role="status" className="ar-banner ar-banner-warning">
      <ul className="seo-unavailable">
        {parts.map((p) => (
          <li key={p}>
            {names[p]}
            {data.failures[p] === 'access_denied'
              ? t(
                  ' requires permission. Check property access.',
                  ' بحاجة إلى صلاحية. راجع أذونات الموقع.',
                )
              : data.failures[p] === 'rate_limited'
                ? t(' reached the Google quota. Try later.', ' بلغ حد طلبات Google. حاول لاحقًا.')
                : t(' is temporarily unavailable.', ' غير متاح مؤقتًا.')}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Watchlist({ rows }: { rows: NonNullable<SearchConsoleInsights['syriaQueries']> }) {
  const { t, n } = useReportText();
  const rank = (v: SearchConsoleMetrics | null) => (v ? displayMetric(v, 'position', n) : '—');
  const title = t('Tracked queries in Syria', 'عبارات البحث المتابَعة في سوريا');
  return (
    <details className="tr-card seo-guide">
      <summary>
        {title} · {n(rows.length)}
      </summary>
      <p className="ar-muted">
        {t(
          'Exact searches on all devices. Lower average positions are better. A dash means Google provided no usable value. Review drops of at least three places with 50+ impressions in both periods.',
          'عبارات مطابقة على كل الأجهزة. الرقم الأصغر لمتوسط الترتيب أفضل. تعني الشرطة أن البيانات غير متاحة. راجع تراجع ثلاث مراتب أو أكثر عند تسجيل ٥٠ ظهورًا على الأقل في كل فترة.',
        )}
      </p>
      <DataTable
        title={title}
        columns={[
          t('Query', 'العبارة'),
          t('Previous avg. position', 'متوسط الترتيب السابق'),
          t('Current avg. position', 'متوسط الترتيب الحالي'),
          t('Impressions', 'مرات الظهور'),
          t('Clicks', 'النقرات'),
        ]}
      >
        {rows.map(({ query, current, previous }) => (
          <tr key={query}>
            <td>
              <bdi>{query}</bdi>
            </td>
            <td>{rank(previous)}</td>
            <td>{rank(current)}</td>
            <td>{current ? n(current.impressions) : '—'}</td>
            <td>{current ? n(current.clicks) : '—'}</td>
          </tr>
        ))}
      </DataTable>
    </details>
  );
}

function SearchSegment({
  title,
  pair,
  empty,
  note,
}: {
  title: string;
  pair: SearchComparison;
  empty: string;
  note?: string;
}) {
  const metrics = useSearchMetrics();
  const { current } = pair;
  return (
    <section className="tr-card tr-stack" aria-label={title}>
      <h3 className="ar-heading">{title}</h3>
      {note && <p className="ar-muted">{note}</p>}
      {current ? (
        <dl className="seo-ai">
          {metrics.map(({ key, name, format }) => (
            <div key={key}>
              <dt className="ar-muted">{name}</dt>
              <dd>
                <bdi>{displayMetric(current, key, format)}</bdi>
                <Comparison pair={pair} metric={key} format={format} />
              </dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="ar-muted">{empty}</p>
      )}
    </section>
  );
}

export function SearchInsights({ data }: { data: SearchConsoleInsights }) {
  const { t } = useReportText();
  const alerts = useTrafficAlerts(data);
  const declines = data.syriaQueries
    ?.filter(
      ({ previous, current }) =>
        previous &&
        current &&
        hasPosition(previous) &&
        hasPosition(current) &&
        previous.impressions >= 50 &&
        current.impressions >= 50 &&
        current.position - previous.position >= 3,
    )
    .map((row) => row.query);
  return (
    <>
      <PartialFailures data={data} />
      {(alerts.length > 0 || !!declines?.length) && (
        <section className="tr-card tr-stack seo-signal" role="status">
          <h3 className="ar-heading">{t('Changes to review', 'تغيّرات تستحق المراجعة')}</h3>
          {alerts.map((alert) => (
            <p key={alert}>{alert}</p>
          ))}
          {!!declines?.length && (
            <p>
              {t(
                'Average position fell by at least three places for ',
                'تراجع متوسط الترتيب ثلاث مراتب على الأقل لعبارات ',
              )}
              <bdi>{declines.join(t(', ', '، '))}</bdi>
            </p>
          )}
        </section>
      )}
      {(data.sitemap || data.home) && <SearchHealth data={data} />}
      {data.syriaBrand && (
        <SearchSegment
          title={t('Brand searches in Syria', 'البحث عن بأمرك في سوريا')}
          pair={data.syriaBrand}
          note={t(
            'Includes Arabic and Latin spellings across all devices. Some searches may refer to a different business with a similar name.',
            'تشمل النتائج صيغ اسم بأمرك بالعربية والإنجليزية على جميع الأجهزة. قد يقصد بعض الباحثين جهة أخرى تحمل اسمًا مشابهًا.',
          )}
          empty={t(
            'Google disclosed no matching queries for this period.',
            'لم تعرض Google بيانات لعبارات مطابقة في هذه الفترة.',
          )}
        />
      )}
      {data.syriaMobile && (
        <SearchSegment
          title={t('Mobile in Syria', 'البحث من هواتف داخل سوريا')}
          pair={data.syriaMobile}
          empty={t(
            'No mobile data reported for Syria.',
            'لا تتوفر بيانات للهواتف في سوريا خلال هذه الفترة.',
          )}
        />
      )}
      {data.syriaQueries && <Watchlist rows={data.syriaQueries} />}
    </>
  );
}
