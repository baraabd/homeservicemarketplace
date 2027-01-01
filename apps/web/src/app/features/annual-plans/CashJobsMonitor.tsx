import { useQuery } from '@tanstack/react-query';
import { api } from '../../../lib/api';
import { useAuth } from '../../../lib/auth-provider';
import { useLang } from '../../i18n/LanguageContext';
import { dateLabel, describeError } from './display';

interface Monitor {
  queued: number;
  awaiting: number;
  held: number;
  autoClosed: number;
  deadlines: {
    bookingCode?: string;
    bookingId: string;
    autoCloseAt: string | null;
    held: boolean;
  }[];
}

export function CashJobsMonitor() {
  const { lang } = useLang();
  const { user } = useAuth();
  const ar = lang === 'ar';
  const query = useQuery({
    queryKey: ['admin', 'cash-jobs', user?.id],
    enabled: !!user?.roles?.includes('admin'),
    queryFn: async ({ signal }) =>
      (await api.get<Monitor>('/v1/admin/financials/cash-jobs', { signal })).data,
    retry: false,
    refetchInterval: (query) => (query.state.error ? false : 30_000),
    gcTime: 0,
  });
  const data = query.data;
  if (query.isError)
    return (
      <div className="ap-notice ap-bad" role="alert">
        {describeError(query.error, lang)}
        <button type="button" className="ap-button" onClick={() => void query.refetch()}>
          {ar ? 'إعادة المحاولة' : 'Try again'}
        </button>
      </div>
    );
  if (!data) return <p role="status">{ar ? 'جارٍ تحديث الأعمال…' : 'Loading jobs…'}</p>;
  return (
    <section className="ap-stack">
      <h3>{ar ? 'متابعة الأعمال المدفوعة نقداً' : 'Cash job activity'}</h3>
      <dl className="ap-card ap-list">
        <div>
          <dt>{ar ? 'حجوزات في الانتظار' : 'In queue'}</dt>
          <dd>{data.queued}</dd>
        </div>
        <div>
          <dt>{ar ? 'بانتظار تأكيد العميل' : 'Awaiting customer confirmation'}</dt>
          <dd>{data.awaiting}</dd>
        </div>
        <div>
          <dt>{ar ? 'منها معلّقة بسبب نزاع' : 'Of those, on hold for a dispute'}</dt>
          <dd>{data.held}</dd>
        </div>
        <div>
          <dt>{ar ? 'أُغلقت تلقائياً منذ البداية' : 'Automatically closed, all time'}</dt>
          <dd>{data.autoClosed}</dd>
        </div>
      </dl>
      <p className="ap-hint">
        {ar
          ? 'أقرب ٢٠ موعد إغلاق. يتوقف الإغلاق التلقائي أثناء النزاع، ولا يثبت الإغلاق حصول الدفع.'
          : 'Next 20 deadlines. Open disputes pause automatic closure. Closing a job does not verify cash payment.'}
      </p>
      {!data.deadlines.length ? (
        <p>{ar ? 'لا توجد حجوزات بانتظار التأكيد.' : 'No jobs waiting for confirmation.'}</p>
      ) : (
        <dl className="ap-list">
          {data.deadlines.map((row) => (
            <div key={row.bookingId}>
              <dt>
                <bdi>{row.bookingCode ?? row.bookingId}</bdi>
              </dt>
              <dd>
                {row.held ? (
                  <strong>{ar ? 'نزاع قيد المراجعة' : 'Disputed'}</strong>
                ) : (
                  row.autoCloseAt && (
                    <time dateTime={row.autoCloseAt}>{dateLabel(row.autoCloseAt, lang)}</time>
                  )
                )}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}
