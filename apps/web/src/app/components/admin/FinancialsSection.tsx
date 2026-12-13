import {
  useAdminFinancialsBookings,
  useAdminFinancialsProviderEarnings,
  useAdminFinancialsSummary,
} from '../../hooks/admin/useAdminFinancials';
import { formatAmount } from '../../../lib/money/format-amount';

// Sprint 6.4 — extracted, real, API-driven Financials section.
// Replaces the prior $14,820/$11,100/$3,720 hardcoded values + the
// WALLET_TRANSACTIONS mock list. Three calls share the panel:
//
//   • /admin/financials/summary — KPI tiles (revenue / fees /
//     provider earnings / pending)
//   • /admin/financials/bookings — recent completed bookings table
//   • /admin/financials/provider-earnings — top providers rollup
//
// Cancelled bookings are excluded server-side.
//
// R18 — these are booking values, not money the platform holds. No platform
// fee is approved (R16, R17-D decision 4) and no refund is executed, so the
// panel shows neither a fee deduction, a "net" provider figure nor a measured
// "Refunds: $0" (the server field is a constant). It matches the dashboard's
// own wording.

export function FinancialsSection({ lang }: { lang: string }) {
  const isAr = lang === 'ar';
  const summaryQuery = useAdminFinancialsSummary();
  const bookingsQuery = useAdminFinancialsBookings({ limit: 25 });
  const providerEarningsQuery = useAdminFinancialsProviderEarnings({ limit: 10 });

  // QueryClient preserves a prior success after a failed refetch. Match the
  // tables' failure behavior instead of showing figures after access is denied.
  const summary = summaryQuery.isError ? undefined : summaryQuery.data;

  // K02 — every amount in its own currency and unit; never "/ 100", never
  // one total across currencies.
  const fmt = (amount: number, currency: string, amountScale: number | null) =>
    formatAmount(amount, currency, amountScale, isAr ? 'ar' : 'en');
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

  const L = {
    title: isAr ? 'التقارير المالية' : 'Financial Reports',
    revenue: isAr ? 'قيمة الحجوزات المنجزة' : 'Completed booking value',
    pending: isAr ? 'محجوز ولم يُنجز' : 'Booked, not completed',
    refunds: isAr
      ? 'الاستردادات: غير مُتتبَّعة، ولا يُنفَّذ أي استرداد'
      : 'Refunds: not tracked; no refund is executed',
    valueNote: isAr
      ? 'يعرض التقرير قيم الحجوزات. يدفع العميل في سوريا أجر الخدمة للمهني نقدًا، وعمولة الخدمات 0 ليرة سورية. تظهر دفعات الاشتراك في سجل منفصل.'
      : 'Booking values, not payments. No platform fee is approved on these bookings. In Syria customers pay providers in cash with 0 SYP service commission. Subscription payments appear separately.',
    completedBookings: isAr ? 'الحجوزات المنجزة' : 'Completed bookings',
    noValue: isAr ? 'لا توجد حجوزات بسعر ثابت بعد.' : 'No fixed-price bookings yet.',
    excludedLegacy: (n: number) =>
      isAr
        ? `${n} حجز بمبلغ قديم غير مؤكد الوحدة مستبعد من القيم وينتظر المطابقة.`
        : `${n} booking(s) with an unverified legacy amount are excluded and await reconciliation.`,
    excludedHourly: (n: number) =>
      isAr
        ? `${n} حجز بسعر بالساعة مستبعد: سعر الساعة ليس مبلغاً إجمالياً.`
        : `${n} hourly-rate booking(s) are excluded: an hourly rate is not a total.`,
    bookingsTitle: isAr ? 'الحجوزات الأخيرة' : 'Recent bookings',
    bookingsEmpty: isAr ? 'لا توجد حجوزات منجزة بعد.' : 'No completed bookings yet.',
    providersTitle: isAr ? 'أعلى المزودين دخلاً' : 'Top earners',
    providersEmpty: isAr ? 'لا توجد بيانات بعد.' : 'No data yet.',
    loading: isAr ? 'جارٍ التحميل…' : 'Loading…',
    failed: isAr ? 'تعذّر تحميل البيانات.' : 'Could not load financials.',
    cols: {
      booking: isAr ? 'الحجز' : 'Booking',
      provider: isAr ? 'المزود' : 'Provider',
      amount: isAr ? 'المبلغ' : 'Amount',
      when: isAr ? 'متى' : 'When',
      providerCol: isAr ? 'المزود' : 'Provider',
      bookings: isAr ? 'حجوزات' : 'Bookings',
      gross: isAr ? 'إجمالي' : 'Gross',
    },
  };

  return (
    <div className="flex flex-col gap-4">
      <h2 className="text-slate-900 dark:text-white" style={{ fontSize: '22px', fontWeight: 800 }}>
        {L.title}
      </h2>

      {summaryQuery.isError ? (
        <p
          className="text-rose-600 px-4 py-2 rounded-2xl bg-rose-50 dark:bg-rose-900/30"
          role="status"
          style={{ fontSize: '12px' }}
        >
          {L.failed}
        </p>
      ) : null}

      {!summary ? (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <SummaryTile label={L.revenue} value={summaryQuery.isError ? '—' : '…'} tone="green" />
          <SummaryTile label={L.pending} value={summaryQuery.isError ? '—' : '…'} tone="blue" />
        </div>
      ) : summary.byCurrency.length === 0 ? (
        <p className="text-slate-500" style={{ fontSize: '13px' }} role="status">
          {L.noValue}
        </p>
      ) : (
        summary.byCurrency.map((value) => (
          <div
            key={`${value.currency}:${value.amountScale}`}
            className="grid grid-cols-2 lg:grid-cols-4 gap-3"
            data-testid={`admin-financials-currency-${value.currency}`}
          >
            <SummaryTile
              label={L.revenue}
              value={fmt(value.completedValue, value.currency, value.amountScale)}
              tone="green"
            />
            <SummaryTile
              label={L.pending}
              value={fmt(value.inFlightValue, value.currency, value.amountScale)}
              tone="blue"
            />
          </div>
        ))
      )}
      {legacyCount > 0 ? (
        <p className="text-amber-700 dark:text-amber-300" style={{ fontSize: '12px' }} role="note">
          {L.excludedLegacy(legacyCount)}
        </p>
      ) : null}
      {hourlyCount > 0 ? (
        <p className="text-slate-600 dark:text-slate-300" style={{ fontSize: '12px' }} role="note">
          {L.excludedHourly(hourlyCount)}
        </p>
      ) : null}
      <div className="grid grid-cols-2 gap-3 text-slate-500" style={{ fontSize: '11px' }}>
        <div>
          {L.completedBookings}: <strong>{summary ? summary.completedBookingsCount : '—'}</strong>
        </div>
        <div data-testid="admin-financials-refunds">{L.refunds}</div>
      </div>
      <p
        className="text-slate-500"
        style={{ fontSize: '11px' }}
        data-testid="admin-financials-note"
      >
        {L.valueNote}
      </p>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <BookingsTable
          isPending={bookingsQuery.isPending}
          isError={bookingsQuery.isError}
          rows={bookingsQuery.data?.items ?? []}
          fmt={fmt}
          isAr={isAr}
          labels={L}
        />
        <ProviderEarningsTable
          isPending={providerEarningsQuery.isPending}
          isError={providerEarningsQuery.isError}
          rows={providerEarningsQuery.data?.items ?? []}
          fmt={fmt}
          labels={L}
        />
      </div>
    </div>
  );
}

const TONE: Record<string, string> = {
  green: 'bg-green-50 dark:bg-green-900/20 text-green-700 dark:text-green-300',
  amber: 'bg-amber-50 dark:bg-amber-900/20 text-amber-700 dark:text-amber-300',
  indigo: 'bg-indigo-50 dark:bg-indigo-900/20 text-indigo-700 dark:text-indigo-300',
  blue: 'bg-blue-50 dark:bg-blue-900/20 text-blue-700 dark:text-blue-300',
};

function SummaryTile({
  label,
  value,
  tone,
  footnote,
}: {
  label: string;
  value: string;
  tone: keyof typeof TONE;
  footnote?: string;
}) {
  return (
    <div
      className={`rounded-3xl border border-slate-100 dark:border-slate-700 shadow-sm p-4 ${TONE[tone]}`}
    >
      <p style={{ fontSize: '11px', fontWeight: 700 }}>{label}</p>
      <p style={{ fontSize: '22px', fontWeight: 800, letterSpacing: '-0.01em' }}>{value}</p>
      {footnote ? (
        <p className="opacity-70 mt-0.5" style={{ fontSize: '10px' }}>
          {footnote}
        </p>
      ) : null}
    </div>
  );
}

interface FinancialsBookingRowLite {
  id: string;
  amount: number;
  currency: string;
  amountScale: number | null;
  occurredAt: string;
  service: {
    categoryLabelEn: string | null;
    categoryLabelAr: string | null;
    customServiceText: string | null;
  };
  provider: { displayName: string };
}

function BookingsTable({
  isPending,
  isError,
  rows,
  fmt,
  isAr,
  labels,
}: {
  isPending: boolean;
  isError: boolean;
  rows: FinancialsBookingRowLite[];
  fmt: (amount: number, currency: string, amountScale: number | null) => string;
  isAr: boolean;
  labels: {
    bookingsTitle: string;
    bookingsEmpty: string;
    loading: string;
    failed: string;
    cols: { booking: string; provider: string; amount: string; when: string };
  };
}) {
  return (
    <div className="bg-white dark:bg-slate-800 rounded-3xl border border-slate-100 dark:border-slate-700 shadow-sm overflow-hidden">
      <p
        className="px-4 py-3 text-slate-900 dark:text-white border-b border-slate-100 dark:border-slate-700"
        style={{ fontSize: '14px', fontWeight: 700 }}
      >
        {labels.bookingsTitle}
      </p>
      {isPending ? (
        <p className="py-10 text-center text-slate-400" role="status" style={{ fontSize: '12px' }}>
          {labels.loading}
        </p>
      ) : isError ? (
        <p className="py-10 text-center text-rose-600" role="status" style={{ fontSize: '12px' }}>
          {labels.failed}
        </p>
      ) : rows.length === 0 ? (
        <p className="py-10 text-center text-slate-400" role="status" style={{ fontSize: '12px' }}>
          {labels.bookingsEmpty}
        </p>
      ) : (
        <table className="w-full">
          <thead>
            <tr className="border-b border-slate-100 dark:border-slate-700">
              {[
                labels.cols.booking,
                labels.cols.provider,
                labels.cols.amount,
                labels.cols.when,
              ].map((h) => (
                <th
                  key={h}
                  className="px-3 py-2 text-slate-500 text-start"
                  style={{ fontSize: '10px', fontWeight: 700 }}
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const label =
                (isAr ? r.service.categoryLabelAr : r.service.categoryLabelEn) ??
                r.service.customServiceText ??
                r.id;
              return (
                <tr key={r.id} className="border-b border-slate-50 dark:border-slate-700">
                  <td className="px-3 py-2" style={{ fontSize: '12px', fontWeight: 600 }}>
                    {label}
                  </td>
                  <td className="px-3 py-2 text-slate-500" style={{ fontSize: '12px' }}>
                    {r.provider.displayName}
                  </td>
                  <td className="px-3 py-2" style={{ fontSize: '12px', fontWeight: 700 }}>
                    {fmt(r.amount, r.currency, r.amountScale)}
                  </td>
                  <td className="px-3 py-2 text-slate-400" style={{ fontSize: '11px' }}>
                    {new Date(r.occurredAt).toLocaleDateString(isAr ? 'ar' : 'en')}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}

interface ProviderEarningsRowLite {
  providerId: string;
  displayName: string;
  completedBookings: number;
  grossEarnings: number;
  currency: string;
  amountScale: number;
}

function ProviderEarningsTable({
  isPending,
  isError,
  rows,
  fmt,
  labels,
}: {
  isPending: boolean;
  isError: boolean;
  rows: ProviderEarningsRowLite[];
  fmt: (amount: number, currency: string, amountScale: number | null) => string;
  labels: {
    providersTitle: string;
    providersEmpty: string;
    loading: string;
    failed: string;
    cols: { providerCol: string; bookings: string; gross: string };
  };
}) {
  return (
    <div className="bg-white dark:bg-slate-800 rounded-3xl border border-slate-100 dark:border-slate-700 shadow-sm overflow-hidden">
      <p
        className="px-4 py-3 text-slate-900 dark:text-white border-b border-slate-100 dark:border-slate-700"
        style={{ fontSize: '14px', fontWeight: 700 }}
      >
        {labels.providersTitle}
      </p>
      {isPending ? (
        <p className="py-10 text-center text-slate-400" role="status" style={{ fontSize: '12px' }}>
          {labels.loading}
        </p>
      ) : isError ? (
        <p className="py-10 text-center text-rose-600" role="status" style={{ fontSize: '12px' }}>
          {labels.failed}
        </p>
      ) : rows.length === 0 ? (
        <p className="py-10 text-center text-slate-400" role="status" style={{ fontSize: '12px' }}>
          {labels.providersEmpty}
        </p>
      ) : (
        <table className="w-full">
          <thead>
            <tr className="border-b border-slate-100 dark:border-slate-700">
              {[labels.cols.providerCol, labels.cols.bookings, labels.cols.gross].map((h) => (
                <th
                  key={h}
                  className="px-3 py-2 text-slate-500 text-start"
                  style={{ fontSize: '10px', fontWeight: 700 }}
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr
                key={`${r.providerId}:${r.currency}`}
                className="border-b border-slate-50 dark:border-slate-700"
              >
                <td className="px-3 py-2" style={{ fontSize: '12px', fontWeight: 600 }}>
                  {r.displayName}
                </td>
                <td className="px-3 py-2 text-slate-500" style={{ fontSize: '12px' }}>
                  {r.completedBookings}
                </td>
                <td className="px-3 py-2" style={{ fontSize: '12px', fontWeight: 700 }}>
                  {fmt(r.grossEarnings, r.currency, r.amountScale)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
