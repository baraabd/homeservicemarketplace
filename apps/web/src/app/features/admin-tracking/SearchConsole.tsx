import * as Tabs from '@radix-ui/react-tabs';
import { ExternalLink, RefreshCw, Sparkles } from 'lucide-react';
import type { SearchConsoleReport, SearchConsoleRow } from '@homeservicemarketplace/contracts';
import { useLang } from '../../i18n/LanguageContext';
import { DataTable, Result } from './elements';
import { useReport } from './tracking-api';
import { useReportText } from './tracking-copy';
import { useSearchMetrics, displayMetric } from './search-metrics';
import { Comparison, SearchInsights } from './SearchInsights';
import './search-console.css';

type Ready = Extract<SearchConsoleReport, { status: 'ready' }>;
type Issue = Exclude<SearchConsoleReport['status'], 'ready'>;

export default function SearchConsole() {
  const { t } = useReportText();
  const query = useReport('search-console');
  return (
    <>
      <header className="tr-card tr-row tr-between">
        <div className="tr-grow">
          <h2 className="ar-heading">
            {t('Google Search performance', 'أداء الموقع في بحث Google')}
          </h2>
          <p className="ar-muted">
            {t(
              '28 days of web results, ending three days ago in Pacific time.',
              'نتائج بحث الويب خلال ٢٨ يوماً تنتهي قبل ثلاثة أيام بتوقيت المحيط الهادئ.',
            )}
          </p>
        </div>
        <div className="tr-row">
          {!query.isError && (
            <button
              type="button"
              className="ar-button"
              disabled={query.isFetching}
              onClick={() => void query.refetch()}
            >
              <RefreshCw size={16} aria-hidden />
              {t('Refresh', 'تحديث')}
            </button>
          )}
          <a
            className="ar-button ar-button-primary"
            href="https://search.google.com/search-console/"
            target="_blank"
            rel="noopener noreferrer"
          >
            Search Console <ExternalLink size={16} aria-hidden />
          </a>
        </div>
      </header>
      <Result query={query}>
        {(report) =>
          report.status === 'ready' ? (
            <Performance report={report} />
          ) : (
            <ConnectionIssue status={report.status} />
          )
        }
      </Result>
      {!query.isError && <IndexingGuide />}
    </>
  );
}

function IndexingGuide() {
  const { t } = useReportText();
  return (
    <details className="tr-card seo-guide">
      <summary>
        {t(
          'How to check indexing and AI visibility',
          'كيف أتحقّق من الفهرسة وظهور المنصة في إجابات Google؟',
        )}
      </summary>
      <ol className="seo-steps">
        <li>
          {t(
            'In Search Console, submit the sitemap and check that Google could read it.',
            'أرسِل خريطة الموقع في Search Console وتحقّق من أنّ Google استطاعت قراءتها.',
          )}{' '}
          <a
            dir="ltr"
            href="https://bamrak.com/sitemap.xml"
            target="_blank"
            rel="noopener noreferrer"
          >
            bamrak.com/sitemap.xml
          </a>
        </li>
        <li>
          <a
            href="https://support.google.com/webmasters/answer/9012289"
            target="_blank"
            rel="noopener noreferrer"
          >
            {t(
              'Inspect the home page and important service URLs',
              'افحص رابط الصفحة الرئيسية وروابط الخدمات المهمة',
            )}
          </a>
          {t(
            '. Test the live page and request indexing after making changes.',
            '. اختبر الصفحة المنشورة واطلب فهرستها بعد التعديلات.',
          )}
        </li>
        <li>
          <a
            href="https://support.google.com/webmasters/answer/16908024"
            target="_blank"
            rel="noopener noreferrer"
          >
            {t(
              'Review Search generative AI in Settings',
              'راجع خيار الذكاء الاصطناعي التوليدي للبحث ضمن الإعدادات',
            )}
          </a>
          {t(
            '. Confirm the property allows Google to include its links and content.',
            '. تأكّد من السماح بإدراج روابط الموقع ومحتواه.',
          )}
        </li>
      </ol>
    </details>
  );
}

function ConnectionIssue({ status }: { status: Issue }) {
  const { t } = useReportText();
  const messages = {
    not_configured: t('Search Console is not connected yet.', 'لم يتم ربط Search Console بعد.'),
    invalid_config: t(
      'Check the API server’s Search Console configuration.',
      'راجع إعدادات ربط Search Console على خادم المنصة.',
    ),
    access_denied: t(
      'Check the service account’s access to this property and enable the Search Console API.',
      'تحقّق من صلاحية حساب الخدمة لهذا الموقع وتفعيل واجهة Search Console API.',
    ),
    rate_limited: t(
      'Google’s request limit was reached. Try again later.',
      'بلغت حد طلبات Google. حاول لاحقاً.',
    ),
    unavailable: t(
      'Search data is temporarily unavailable. Try again later.',
      'تعذّر تحميل بيانات البحث مؤقتاً. حاول لاحقاً.',
    ),
  };
  return (
    <section className="tr-card tr-stack">
      <p
        className="ar-banner ar-banner-warning"
        role={status === 'not_configured' ? 'status' : 'alert'}
      >
        {messages[status]}
      </p>
      {status !== 'unavailable' && status !== 'rate_limited' && (
        <>
          <h3 className="ar-heading">{t('Connect for read-only access', 'الربط للقراءة فقط')}</h3>
          <ol className="seo-steps">
            <li>
              {t(
                'Verify ownership of bamrak.com in Search Console.',
                'أثبت ملكية النطاق bamrak.com في Search Console.',
              )}
            </li>
            <li>
              {t(
                'Enable the Search Console API. Add the service account as a restricted user for this property.',
                'فعّل واجهة Search Console API وأضف حساب الخدمة كمستخدم بصلاحية محدودة لهذا الموقع.',
              )}
            </li>
            <li>
              {t(
                'Have the server operator configure the property and credentials on the API server only, then refresh.',
                'اطلب من مسؤول الخادم ضبط الموقع وبيانات الاعتماد على خادم المنصة فقط، ثم اضغط على تحديث.',
              )}
            </li>
          </ol>
        </>
      )}
    </section>
  );
}

function Performance({ report }: { report: Ready }) {
  const { t, stamp } = useReportText();
  const metrics = useSearchMetrics();
  const { totals, aiTotals } = report;
  return (
    <>
      <div className="tr-row tr-between">
        <span className="ar-badge ar-badge-success" dir="ltr">
          {report.siteUrl}
        </span>
        <span dir="ltr">
          {report.startDate} – {report.endDate}
        </span>
        <span className="tr-caption">
          {t('Retrieved ', 'جُلبت البيانات ')}
          <time dateTime={report.fetchedAt}>{stamp(report.fetchedAt)} UTC</time>
        </span>
      </div>
      {report.insights && (
        <div className="tr-caption">
          {t('Compared with ', 'مقارنةً بالفترة ')}
          <bdi dir="ltr">
            {report.insights.previousStart} – {report.insights.previousEnd}
          </bdi>
        </div>
      )}
      {totals ? (
        <>
          <p className="ar-muted">
            {t(
              'Site totals cover all countries and devices. Average position reflects the highest result for your site on each impression. A lower number is better.',
              'تشمل إجماليات الموقع جميع البلدان والأجهزة. يمثّل متوسط الترتيب أعلى نتيجة لموقعك في كل ظهور، والرقم الأصغر أفضل.',
            )}
          </p>
          <dl className="tr-kpis">
            {metrics.map(({ key, name, icon: Icon, format }) => (
              <div className="tr-card seo-total" key={key}>
                <dt className="tr-row">
                  <Icon aria-hidden size={18} />
                  {name}
                </dt>
                <dd>
                  <bdi>{displayMetric(totals, key, format)}</bdi>
                  {report.insights?.site && (
                    <Comparison pair={report.insights.site} metric={key} format={format} />
                  )}
                </dd>
              </div>
            ))}
          </dl>
          {report.insights && <SearchInsights data={report.insights} />}
          <section className="tr-card tr-stack">
            <div className="tr-row">
              <Sparkles aria-hidden size={18} />
              <h3 className="ar-heading">
                {t('AI Overviews and AI Mode', 'ملخّصات Google ووضع الذكاء الاصطناعي')}
              </h3>
            </div>
            {aiTotals ? (
              <>
                <dl className="seo-ai">
                  {metrics.map(
                    ({ key, name, format }) =>
                      key !== 'position' && (
                        <div key={key}>
                          <dt className="ar-muted">{name}</dt>
                          <dd>
                            <bdi>{format(aiTotals[key])}</bdi>
                          </dd>
                        </div>
                      ),
                  )}
                </dl>
                <p className="ar-muted">
                  {t(
                    'Included in web totals. Google provides no separate average position or query list for these AI results.',
                    'تدخل هذه الأرقام ضمن إجمالي الويب. لا تعرض Google متوسط ترتيب أو قائمة عبارات منفصلة لهذه النتائج.',
                  )}
                </p>
              </>
            ) : (
              <p className="ar-muted">
                {aiTotals === null
                  ? t(
                      'Google reported no AI data for these dates.',
                      'لم تُسجّل Google بيانات للذكاء الاصطناعي خلال هذه الفترة.',
                    )
                  : t(
                      'The AI breakdown is temporarily unavailable.',
                      'تفاصيل نتائج الذكاء الاصطناعي غير متاحة مؤقتاً.',
                    )}
              </p>
            )}
          </section>
          <Breakdown report={report} />
        </>
      ) : (
        <>
          {report.insights && <SearchInsights data={report.insights} />}
          <p className="tr-card" role="status">
            {t(
              'Connected. Google returned no data for these dates. Check the home page in URL Inspection.',
              'تم الربط. لم تُرجع Google بيانات لهذه الفترة. راجع الصفحة الرئيسية في أداة فحص عنوان URL.',
            )}
          </p>
        </>
      )}
    </>
  );
}

function Breakdown({ report }: { report: Ready }) {
  const { t } = useReportText();
  const { dir } = useLang();
  const opportunity = report.brandQueries
    .filter((row) => row.impressions > 0 && row.clicks === 0)
    .sort((a, b) => b.impressions - a.impressions)[0];
  const groups = [
    ['brandQueries', t('Brand queries', 'البحث عن بأمرك')],
    ['queries', t('All queries', 'كل عبارات البحث')],
    ['pages', t('Pages', 'الصفحات')],
    ['countries', t('Countries', 'البلدان')],
  ] as const;
  return (
    <section className="tr-stack tr-card">
      <h3 className="ar-heading">{t('Top results by clicks', 'أبرز النتائج حسب النقرات')}</h3>
      <p className="ar-muted">
        {t(
          'All countries and devices, up to 10 rows per tab.',
          'جميع البلدان والأجهزة، حتى ١٠ نتائج لكل تبويب.',
        )}
      </p>
      {opportunity && (
        <p className="ar-banner">
          <span>
            {t('No clicks yet for ', 'ظهر الموقع من دون نقرات عند البحث عن ')}
            <strong>
              <bdi>{opportunity.key}</bdi>
            </strong>
            {t(
              '. Review the title and snippet Google shows for this query.',
              '. راجع العنوان والمقتطف اللذين يعرضهما Google لهذا البحث.',
            )}
          </span>
        </p>
      )}
      <Tabs.Root defaultValue="brandQueries" dir={dir} className="tr-stack">
        <Tabs.List className="tr-tabs" aria-label={t('Search breakdown', 'تفاصيل البحث')}>
          {groups.map(([key, title]) => (
            <Tabs.Trigger key={key} value={key}>
              {title}
            </Tabs.Trigger>
          ))}
        </Tabs.List>
        {groups.map(([key, title]) => (
          <Tabs.Content key={key} value={key}>
            {key === 'brandQueries' && report.brandQueriesIssue ? (
              <p role="status">
                {t(
                  'Brand queries are temporarily unavailable. Other reports remain available.',
                  'تعذّر تحميل عبارات البحث عن بأمرك مؤقتًا. بقية التقارير متاحة.',
                )}
              </p>
            ) : report[key].length ? (
              <SearchTable title={title} rows={report[key]} country={key === 'countries'} />
            ) : (
              <p role="status">
                {t('No rows reported for this group.', 'لم تُرجع Google نتائج لهذه المجموعة.')}
              </p>
            )}
          </Tabs.Content>
        ))}
      </Tabs.Root>
      <p className="ar-muted">
        {t(
          'Only the top rows are shown. Google also withholds some queries for privacy.',
          'يعرض الجدول أبرز النتائج فقط. تحجب Google بعض عبارات البحث لحماية الخصوصية.',
        )}
      </p>
    </section>
  );
}

function SearchTable({
  title,
  rows,
  country,
}: {
  title: string;
  rows: SearchConsoleRow[];
  country: boolean;
}) {
  const { t } = useReportText();
  const metrics = useSearchMetrics();
  return (
    <DataTable title={title} columns={[title, ...metrics.map(({ name }) => name)]}>
      {rows.map((row, index) => (
        <tr key={index + '-' + row.key}>
          <td>
            <bdi>{country && row.key === 'SYR' ? t('Syria (SYR)', 'سوريا (SYR)') : row.key}</bdi>
          </td>
          {metrics.map(({ key, format }) => (
            <td key={key}>
              <bdi>{displayMetric(row, key, format)}</bdi>
            </td>
          ))}
        </tr>
      ))}
    </DataTable>
  );
}
