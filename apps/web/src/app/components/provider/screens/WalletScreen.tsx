import { canQuote } from '../../../../lib/money/bid-price';
import { acceptsServiceCountry } from '../../../../runtime/commercial-market';
import { nativeRuntime } from '../../../../runtime/environment';
// Extracted from ProviderApp.tsx (Mode B, workspace routing IA).
//
// Earnings summary, chart and transactions. Owns the recharts import.
//
// ProviderApp.tsx was 3,251 lines holding every workspace screen plus the
// shell, and the shell chose between them with `useState('jobs')`. That made
// the screens unreachable by URL and unsplittable by the bundler. Each screen
// is now its own module behind its own route; behaviour is unchanged by this
// move.

import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useLang } from '../../../i18n/LanguageContext';
import { useMoneyAccess } from '../../../hooks/provider/useMoneyAccess';
import { useProviderProfile } from '../../../hooks/provider/useProviderProfile';
import {
  useProviderEarningsChart,
  useProviderEarningsSummary,
  flattenEarningsPages,
  useProviderEarningsTransactionPages,
} from '../../../hooks/provider/useProviderEarnings';
import {
  minorToDecimal,
  annualPaymentCountry,
  type CurrencyBookedValue,
  type EarningsChartRange,
} from '@homeservicemarketplace/contracts';
import { formatAmount as formatMoney } from '../../../../lib/money/format-amount';
import { formatRelativeTime } from '../../../../lib/provider/available-jobs-adapter';
import { Wallet, TrendingUp } from 'lucide-react';
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
} from 'recharts';

const WEEKDAY_LABELS_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WEEKDAY_LABELS_AR = ['أحد', 'إثن', 'ثلا', 'أرب', 'خمي', 'جمع', 'سبت'];

export function WalletScreen() {
  const { lang } = useLang();
  const moneyAccess = useMoneyAccess();
  const profileQuery = useProviderProfile();
  const profile = profileQuery.data?.profile;
  const annualCountry = profile?.status === 'ACTIVE' && annualPaymentCountry(profile);
  const pricing = profile?.pricing;
  const approvedPricing =
    pricing?.status === 'AVAILABLE' &&
    acceptsServiceCountry(pricing.countryCode) &&
    canQuote(pricing)
      ? pricing
      : null;

  // Sprint 5.6 (refined): canonical /v1/provider/earnings/* read model.
  // Withdrawals are intentionally out of scope; the CTA stays disabled
  // until the payouts module ships.
  const summaryQuery = useProviderEarningsSummary();
  const txQuery = useProviderEarningsTransactionPages();
  const historyError = txQuery.isError || txQuery.paginationError;
  const [chartRange, setChartRange] = useState<EarningsChartRange>('30d');
  const [chosenCurrency, setChosenCurrency] = useState<string | null>(null);
  const currencies = [
    ...new Set([
      ...(approvedPricing ? [approvedPricing.currency] : []),
      ...(summaryQuery.data?.byCurrency.map((row) => row.currency) ?? []),
    ]),
  ];
  const selectedChartCurrency =
    chosenCurrency && currencies.includes(chosenCurrency)
      ? chosenCurrency
      : (approvedPricing?.currency ?? currencies[0]);
  const chartQuery = useProviderEarningsChart(
    chartRange,
    selectedChartCurrency,
    Boolean(selectedChartCurrency),
  );

  const summary = summaryQuery.data;
  const transactions = useMemo(() => flattenEarningsPages(txQuery.data?.pages), [txQuery.data]);
  const firstNewIndex = useRef<number | null>(null);
  const rowRefs = useRef(new Map<string, HTMLDivElement>());
  useEffect(() => {
    const index = firstNewIndex.current;
    if (index === null || txQuery.isFetchingNextPage) return;
    firstNewIndex.current = null;
    const next = transactions[index];
    if (next) rowRefs.current.get(next.id)?.focus();
  }, [transactions, txQuery.isFetchingNextPage]);

  const loadMore = () => {
    if (!txQuery.hasNextPage || txQuery.isFetching) return;
    firstNewIndex.current = transactions.length;
    void txQuery.fetchNextPage({ cancelRefetch: false });
  };
  const moneyLang = lang === 'ar' ? 'ar' : 'en';

  // K02 — one figure per currency, never a sum across currencies. The
  // approved market leads when present in history; other currencies keep their
  // recorded units. Only an empty history uses the approved market's zero.
  const primary: CurrencyBookedValue | null = summary
    ? (summary.byCurrency.find((c) => c.currency === approvedPricing?.currency) ??
      summary.byCurrency[0] ??
      (approvedPricing
        ? {
            currency: approvedPricing.currency,
            amountScale: approvedPricing.amountScale,
            completedValue: 0,
            completedCount: 0,
            currentMonthValue: 0,
            inFlightValue: 0,
            inFlightCount: 0,
          }
        : null))
    : null;
  const others = summary ? summary.byCurrency.filter((c) => c !== primary) : [];
  const legacyCount = summary
    ? summary.excluded
        .filter((e) => e.reason === 'LEGACY_UNVERIFIED')
        .reduce((n, e) => n + e.completedCount + e.inFlightCount, 0)
    : 0;
  const hourlyCount = summary
    ? summary.excluded
        .filter((e) => e.reason === 'HOURLY_RATE')
        .reduce((n, e) => n + e.completedCount + e.inFlightCount, 0)
    : 0;
  // A chart without a scale (older API) is NOT assumed to be halalas:
  // assuming 2 would re-introduce the "/ 100" defect K02 removed.
  const chartScale: number | null = chartQuery.data?.amountScale ?? null;
  const chartCurrency = chartQuery.data?.currency ?? selectedChartCurrency ?? '';

  // Build the AreaChart data from the canonical /chart buckets. Every
  // bucket has a stable ISO date and a gross amount; no client-side
  // bucketing math is needed beyond mapping ISO → weekday/short-date.
  const chartData = useMemo(() => {
    const buckets = chartQuery.data?.buckets ?? [];
    return buckets.map((b) => {
      const d = new Date(`${b.date}T00:00:00Z`);
      const wkLabels = lang === 'ar' ? WEEKDAY_LABELS_AR : WEEKDAY_LABELS_EN;
      // For 7d ranges show weekday labels; for longer windows show
      // 'MM-DD' so the axis stays legible at 30/90 ticks.
      const tick =
        chartRange === '7d' ? (wkLabels[d.getUTCDay()] ?? b.date.slice(5)) : b.date.slice(5);
      // The axis needs a number; the exact figure is formatted from the
      // stored minor units in the tooltip.
      return {
        tick,
        gross:
          chartScale === null
            ? b.grossEarnings
            : Number(minorToDecimal(b.grossEarnings, chartScale)),
        grossMinor: b.grossEarnings,
      };
    });
  }, [chartQuery.data, chartRange, chartScale, lang]);

  const L = {
    title: lang === 'ar' ? 'المحفظة والأرباح' : 'Wallet & Earnings',
    available: lang === 'ar' ? 'قيمة الحجوزات المنجزة' : 'Completed booking value',
    gross: lang === 'ar' ? 'إجمالي' : 'Gross',
    fees: lang === 'ar' ? 'العمولة' : 'Platform Fees',
    pending: lang === 'ar' ? 'محجوز ولم يُنجز' : 'Booked, not completed',
    completed: lang === 'ar' ? 'مهام منجزة' : 'Jobs Done',
    payoutCta: lang === 'ar' ? 'السحب غير متاح' : 'Withdrawals are not available',
    history: lang === 'ar' ? 'سجل المعاملات' : 'Transaction History',
    historyEmpty:
      lang === 'ar'
        ? 'لا توجد معاملات بعد. أكمل أول حجز لتظهر هنا.'
        : 'No transactions yet. Complete your first booking to see them here.',
    loadMore: lang === 'ar' ? 'عرض المزيد' : 'Load more',
    loadingMore: lang === 'ar' ? 'جارٍ تحميل المزيد من المعاملات…' : 'Loading more transactions…',
    moreFailed:
      lang === 'ar' ? 'تعذّر تحميل المزيد من المعاملات.' : 'Could not load more transactions.',
    retry: lang === 'ar' ? 'إعادة المحاولة' : 'Try again',
    allShown: lang === 'ar' ? 'تم عرض كل المعاملات' : 'All transactions shown',
    showing: (n: number) =>
      lang === 'ar' ? `عدد المعاملات المعروضة: ${n}` : `Showing ${n} transactions`,
    rangeTitle: lang === 'ar' ? 'الأرباح اليومية' : 'Daily earnings',
    currency: lang === 'ar' ? 'عملة الرسم البياني' : 'Chart currency',
    pricingUnavailable:
      lang === 'ar'
        ? 'عملة منطقة العمل المعتمدة غير متاحة. راجع منطقة العمل؛ تظل المبالغ السابقة بعملاتها الأصلية.'
        : 'The approved work-area currency is unavailable. Review your work area; past amounts keep their original currencies.',
    range7d: lang === 'ar' ? '٧ أيام' : '7d',
    range30d: lang === 'ar' ? '٣٠ يوم' : '30d',
    range90d: lang === 'ar' ? '٩٠ يوم' : '90d',
    loading: lang === 'ar' ? 'جارٍ التحميل…' : 'Loading…',
    failed:
      lang === 'ar'
        ? 'تعذّر تحميل الأرباح. حاول مرة أخرى لاحقاً.'
        : 'Could not load earnings. Try again later.',
    // R18 — booking values, not a balance: no platform fee is approved, and
    // the platform neither holds nor pays out money (R16).
    valueNote:
      lang === 'ar'
        ? 'قيم الحجوزات بسعر ثابت وليست رصيداً. لا توجد عمولة منصة معتمدة، ولا تحتفظ المنصة بأي أموال ولا تدفعها.'
        : 'Fixed-price booking values, not a balance. No platform fee is approved; the platform holds and pays out nothing.',
    otherCurrencies: lang === 'ar' ? 'بعملات أخرى' : 'In other currencies',
    excludedLegacy: (n: number) =>
      lang === 'ar'
        ? `${n} حجز بمبلغ قديم غير مؤكد الوحدة غير محتسب في هذه القيم.`
        : `${n} booking(s) with an unverified legacy amount are not included in these values.`,
    excludedHourly: (n: number) =>
      lang === 'ar'
        ? `${n} حجز بسعر بالساعة غير محتسب: سعر الساعة ليس مبلغاً إجمالياً.`
        : `${n} hourly-rate booking(s) are not included: an hourly rate is not a total.`,
    perHour: lang === 'ar' ? '/ساعة' : '/hr',
  };

  // Honour reduced motion: the chart must not animate its values in.
  const reduceMotion =
    typeof window !== 'undefined' &&
    !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  // K02 — exact, in the value's own currency and unit; never "/ 100".
  const formatValue = (value: CurrencyBookedValue, amount: number) =>
    formatMoney(amount, value.currency, value.amountScale, moneyLang);

  const summaryError = summaryQuery.isError;

  return (
    <div
      className="absolute inset-0 flex flex-col bg-slate-50 dark:bg-slate-900 overflow-y-auto"
      style={{ scrollbarWidth: 'none' }}
    >
      {(annualCountry || (nativeRuntime && profile?.status === 'ACTIVE')) && (
        <Link
          to="/provider/annual-plans"
          className="mx-4 mt-4 inline-flex min-h-11 shrink-0 items-center justify-between gap-3 rounded-xl bg-slate-950 px-4 py-2 text-sm font-bold text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:bg-slate-800"
        >
          {lang === 'ar' ? 'باقات الاشتراك السنوي' : 'Annual subscription plans'}
          <span className="text-amber-300">{lang === 'ar' ? 'إدارة الباقة' : 'Manage plan'}</span>
        </Link>
      )}
      {moneyAccess.canReadSelf && (
        <Link
          to="/provider/financial-history"
          className="mx-4 mt-4 shrink-0 inline-flex min-h-11 items-center justify-center rounded-xl border border-slate-300 px-4 py-2 text-sm font-medium text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-slate-600 dark:text-slate-100"
        >
          {lang === 'ar' ? 'سجل مدفوعات الاشتراكات' : 'Subscription payment history'}
        </Link>
      )}
      {/* Header card — the value of completed bookings is the headline. It is
         not a balance: nothing is held, deducted or paid out. */}
      {/* K02 — shrink-0: in this scrolling column an overflow-hidden card may
          otherwise shrink below its content and clip the headline. */}
      <div
        data-testid="wallet-headline-card"
        className="shrink-0 bg-gradient-to-br from-blue-600 via-indigo-600 to-purple-700 mx-4 mt-4 rounded-3xl p-6 relative overflow-hidden"
      >
        <div className="absolute -top-8 -end-8 w-36 h-36 rounded-full bg-white/10" />
        <div className="absolute -bottom-6 start-0 w-24 h-24 rounded-full bg-purple-500/20" />
        <div className="relative">
          <p className="text-white/70 mb-1" style={{ fontSize: '12px' }}>
            {L.available}
          </p>
          <p
            className="text-white"
            style={{ fontSize: '38px', fontWeight: 900, letterSpacing: '-0.02em' }}
          >
            <bdi>
              {primary
                ? formatValue(primary, primary.completedValue)
                : summary || summaryError
                  ? '—'
                  : '…'}
            </bdi>
          </p>
          {summary && !approvedPricing && (
            <p role="status" className="mt-2 text-sm text-white">
              {L.pricingUnavailable}{' '}
              <Link className="underline" to="/provider/profile/work-area">
                {lang === 'ar' ? 'مراجعة المنطقة' : 'Review area'}
              </Link>
            </p>
          )}
          {summary ? (
            <p className="text-white/80 mt-1" style={{ fontSize: '12px' }}>
              {annualCountry === 'SY'
                ? lang === 'ar'
                  ? 'قيمة الحجوزات بسعر ثابت. يدفع العميل لك نقدًا، وعمولة الخدمات 0 ليرة سورية.'
                  : 'Fixed-price booking values. Customers pay you directly in cash. Service commission is 0 SYP.'
                : L.valueNote}
            </p>
          ) : null}
          {others.length > 0 ? (
            <div className="mt-2" data-testid="wallet-other-currencies">
              <p className="text-white/80" style={{ fontSize: '12px' }}>
                {L.otherCurrencies}
              </p>
              <ul>
                {others.map((value) => (
                  <li
                    key={`${value.currency}:${value.amountScale}`}
                    className="text-white"
                    style={{ fontSize: '14px', fontWeight: 700 }}
                  >
                    <bdi>{formatValue(value, value.completedValue)}</bdi>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {legacyCount > 0 ? (
            <p className="text-white/90 mt-2" style={{ fontSize: '12px' }} role="note">
              {L.excludedLegacy(legacyCount)}
            </p>
          ) : null}
          {hourlyCount > 0 ? (
            <p className="text-white/90 mt-1" style={{ fontSize: '12px' }} role="note">
              {L.excludedHourly(hourlyCount)}
            </p>
          ) : null}
          <div className="flex gap-3 mt-4 flex-wrap">
            <div className="bg-white/15 rounded-2xl px-3 py-2 flex-1 min-w-[80px]">
              <p className="text-white/60" style={{ fontSize: '10px' }}>
                {L.pending}
              </p>
              <p className="text-white" style={{ fontSize: '14px', fontWeight: 700 }}>
                <bdi>
                  {primary ? formatValue(primary, primary.inFlightValue) : summary ? '—' : '…'}
                </bdi>
              </p>
            </div>
            <div className="bg-white/15 rounded-2xl px-3 py-2 flex-1 min-w-[80px]">
              <p className="text-white/60" style={{ fontSize: '10px' }}>
                {L.completed}
              </p>
              <p className="text-white" style={{ fontSize: '14px', fontWeight: 700 }}>
                {summary ? summary.completedBookingsCount : '…'}
              </p>
            </div>
          </div>
        </div>
      </div>

      {summaryError ? (
        <div className="shrink-0 mx-4 mt-3 text-rose-600 text-center" style={{ fontSize: '12px' }}>
          {L.failed}
        </div>
      ) : null}

      {/* Withdrawals do not exist (R16_POLICY_BLOCKED). The control stays
         disabled and promises no date. */}
      <div className="shrink-0 px-4 mt-3">
        <button
          disabled
          className="w-full py-4 rounded-2xl flex items-center justify-center gap-2.5 bg-slate-200 dark:bg-slate-700 text-slate-500 cursor-not-allowed"
          style={{ fontSize: '15px', fontWeight: 800 }}
          aria-disabled="true"
        >
          <TrendingUp size={18} />
          {L.payoutCta}
        </button>
      </div>

      {/* Daily-earnings chart — server-side buckets from /v1/provider/
         earnings/chart. Range toggle: 7d / 30d / 90d. */}
      <div className="shrink-0 mx-4 mt-4 bg-white dark:bg-slate-800 rounded-3xl border border-slate-100 dark:border-slate-700 shadow-sm p-4">
        <div className="flex items-center justify-between mb-3">
          <p
            className="text-slate-900 dark:text-white"
            style={{ fontSize: '14px', fontWeight: 700 }}
          >
            {L.rangeTitle}
          </p>
          <div className="flex bg-slate-100 dark:bg-slate-700 rounded-full p-0.5">
            {(['7d', '30d', '90d'] as const).map((r) => {
              const active = chartRange === r;
              const label = r === '7d' ? L.range7d : r === '30d' ? L.range30d : L.range90d;
              return (
                <button
                  key={r}
                  type="button"
                  onClick={() => setChartRange(r)}
                  className={`px-3 py-1 rounded-full transition-colors ${
                    active ? 'bg-white dark:bg-slate-900 text-blue-600 shadow-sm' : 'text-slate-500'
                  }`}
                  style={{ fontSize: '11px', fontWeight: 700 }}
                  aria-pressed={active}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>
        {currencies.length > 0 && (
          <label className="mb-3 grid gap-2 text-sm text-slate-700 dark:text-slate-200">
            {L.currency}
            <select
              className="min-h-11 rounded-xl border bg-white px-3 dark:bg-slate-800"
              value={selectedChartCurrency}
              onChange={(event) => setChosenCurrency(event.target.value)}
            >
              {currencies.map((currency) => (
                <option key={currency} value={currency}>
                  {currency}
                </option>
              ))}
            </select>
          </label>
        )}
        {!selectedChartCurrency ? (
          <p role="status" className="py-4 text-sm text-slate-600 dark:text-slate-300">
            {L.pricingUnavailable}
          </p>
        ) : chartQuery.isPending ? (
          <p className="text-slate-400 py-8 text-center" style={{ fontSize: '12px' }}>
            {L.loading}
          </p>
        ) : chartQuery.isError ? (
          <p className="text-rose-600 py-8 text-center" style={{ fontSize: '12px' }}>
            {L.failed}
          </p>
        ) : (
          <ResponsiveContainer width="100%" height={130}>
            <AreaChart data={chartData} margin={{ top: 5, right: 5, bottom: 0, left: -25 }}>
              <defs>
                <linearGradient id="blueGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#3b82f6" stopOpacity={0.4} />
                  <stop offset="100%" stopColor="#3b82f6" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid stroke="#f1f5f9" strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="tick"
                tick={{ fontSize: 10, fill: '#94a3b8' }}
                axisLine={false}
                tickLine={false}
                interval="preserveStartEnd"
                minTickGap={chartRange === '7d' ? 0 : 24}
              />
              <YAxis tick={{ fontSize: 10, fill: '#94a3b8' }} axisLine={false} tickLine={false} />
              <Tooltip
                contentStyle={{
                  borderRadius: '12px',
                  border: 'none',
                  boxShadow: '0 4px 20px rgba(0,0,0,0.1)',
                  fontSize: '12px',
                }}
                formatter={(
                  _v: number,
                  _name: string,
                  item: { payload?: { grossMinor?: number } },
                ) => [
                  formatMoney(item.payload?.grossMinor ?? 0, chartCurrency, chartScale, moneyLang),
                  L.gross,
                ]}
              />
              <Area
                type="monotone"
                dataKey="gross"
                isAnimationActive={!reduceMotion}
                stroke="#3b82f6"
                strokeWidth={2.5}
                fill="url(#blueGrad)"
                dot={chartRange === '7d' ? { fill: '#3b82f6', r: 3 } : false}
              />
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>

      {/* Transaction history — COMPLETED-only canonical rows. */}
      <div className="shrink-0 mx-4 mt-4 mb-4">
        <p
          className="text-slate-900 dark:text-white mb-3"
          style={{ fontSize: '15px', fontWeight: 700 }}
        >
          {L.history}
        </p>
        <div className="bg-white dark:bg-slate-800 rounded-3xl border border-slate-100 dark:border-slate-700 shadow-sm overflow-hidden">
          {transactions.length === 0 ? (
            <div
              className="flex flex-col items-center justify-center py-10 px-4 gap-3 text-center"
              role={historyError ? 'alert' : 'status'}
            >
              <div className="w-14 h-14 rounded-2xl bg-slate-100 dark:bg-slate-700 flex items-center justify-center">
                <Wallet size={24} className="text-slate-300" />
              </div>
              <p className="text-slate-400" style={{ fontSize: '13px' }}>
                {historyError ? L.failed : txQuery.isPending ? L.loading : L.historyEmpty}
              </p>
            </div>
          ) : (
            transactions.map((tx, i) => {
              const label =
                (lang === 'ar' ? tx.service.categoryLabelAr : tx.service.categoryLabelEn) ??
                tx.service.customServiceText ??
                tx.bookingId;
              return (
                <div
                  key={tx.id}
                  ref={(node) => {
                    if (node) rowRefs.current.set(tx.id, node);
                    else rowRefs.current.delete(tx.id);
                  }}
                  tabIndex={-1}
                  data-testid={`provider-earnings-row-${tx.id}`}
                  className={`flex items-center gap-3 px-4 py-3.5 ${i > 0 ? 'border-t border-slate-50 dark:border-slate-700' : ''}`}
                >
                  <div className="w-9 h-9 rounded-2xl flex items-center justify-center flex-shrink-0 bg-green-100 dark:bg-green-900/30">
                    <TrendingUp size={14} className="text-green-600" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p
                      className="text-slate-800 dark:text-slate-100"
                      style={{ fontSize: '13px', fontWeight: 600 }}
                    >
                      {label}
                    </p>
                    <p className="text-slate-400" style={{ fontSize: '11px' }}>
                      {tx.city ? `${tx.city} · ` : ''}
                      {formatRelativeTime(tx.occurredAt, lang)}
                    </p>
                  </div>
                  <div className="text-end">
                    <p style={{ fontSize: '14px', fontWeight: 700, color: '#16a34a' }}>
                      <bdi>{formatMoney(tx.amount, tx.currency, tx.amountScale, moneyLang)}</bdi>
                      {tx.pricingType === 'HOURLY' ? L.perHour : ''}
                    </p>
                  </div>
                </div>
              );
            })
          )}
        </div>
        {historyError && transactions.length > 0 && (
          <p role="alert" className="mt-3 text-sm text-rose-700 dark:text-rose-300">
            {txQuery.isFetchNextPageError ? L.moreFailed : L.failed}
          </p>
        )}
        {txQuery.hasNextPage || historyError ? (
          <button
            type="button"
            onClick={() => {
              if (txQuery.paginationError || (txQuery.isError && !txQuery.isFetchNextPageError))
                void txQuery.refetch();
              else if (txQuery.hasNextPage) loadMore();
              else void txQuery.refetch();
            }}
            disabled={txQuery.isFetching}
            aria-busy={txQuery.isFetching}
            data-testid="provider-earnings-load-more"
            className="mt-3 min-h-11 w-full rounded-xl border border-slate-400 bg-white px-4 py-3 text-sm font-semibold text-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-60 dark:border-slate-500 dark:bg-slate-800 dark:text-slate-100"
          >
            {txQuery.isFetchingNextPage ? L.loadingMore : historyError ? L.retry : L.loadMore}
          </button>
        ) : transactions.length > 0 ? (
          <p
            className="mt-3 text-center text-sm text-slate-600 dark:text-slate-300"
            data-testid="provider-earnings-end"
          >
            {L.allShown}
          </p>
        ) : null}
        <p className="sr-only" aria-live="polite" data-testid="provider-earnings-count">
          {L.showing(transactions.length)}
        </p>
      </div>
    </div>
  );
}
