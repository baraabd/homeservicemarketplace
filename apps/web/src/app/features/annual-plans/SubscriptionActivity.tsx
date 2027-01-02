import { formatSyp } from './pricing';
import { useEffect, useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { ChevronDown, ReceiptText } from 'lucide-react';
import type { AnnualPlan } from '@homeservicemarketplace/contracts';
import { useLang } from '../../i18n/LanguageContext';
import { annualKeys, getMyPaymentHistory, getMyReceipt, type Proof } from './annual-plans.api';
import { codeLabel, dateLabel } from './display';
import { TransferDetails, TransferStatus } from './PlanCard';
import { ReceiptPreview } from './ReceiptPreview';
import './payment-review.css';

const DAY_MS = 86_400_000;

export function SubscriptionPeriod({
  startsAt,
  expiresAt,
}: {
  startsAt?: string;
  expiresAt: string;
}) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(interval);
  }, []);

  const end = Date.parse(expiresAt);
  const duration = startsAt ? end - Date.parse(startsAt) : 0;
  // Coverage is a half-open interval. Any unused fraction of a day still counts.
  const remaining = Math.max(0, end - now);
  return (
    <div className="ap-term">
      <dl>
        <div>
          <dt>{ar ? 'الأيام المتبقية' : 'Days remaining'}</dt>
          <dd>{Math.ceil(remaining / DAY_MS)}</dd>
        </div>
        {startsAt && (
          <div>
            <dt>{ar ? 'بداية الفترة الحالية' : 'Current period starts'}</dt>
            <dd>
              <time dateTime={startsAt}>{dateLabel(startsAt, lang)}</time>
            </dd>
          </div>
        )}
        <div>
          <dt>{ar ? 'تاريخ الانتهاء' : 'Expiry date'}</dt>
          <dd>
            <time dateTime={expiresAt}>{dateLabel(expiresAt, lang)}</time>
          </dd>
        </div>
      </dl>
      {duration > 0 && (
        <progress
          aria-label={ar ? 'المدة المتبقية من الاشتراك' : 'Subscription time remaining'}
          max={duration}
          value={Math.min(remaining, duration)}
        />
      )}
    </div>
  );
}

function historyCursor(page: Proof[]) {
  return page.length === 50 ? page.at(-1)?.id : undefined;
}

export function SubscriptionHistory({
  userId,
  proofs,
  plans,
}: {
  userId: string;
  proofs: Proof[];
  plans: AnnualPlan[];
}) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const [selected, setSelected] = useState<string>();
  const cursor = historyCursor(proofs);
  const history = useInfiniteQuery({
    queryKey: [...annualKeys.mine(userId), 'history', cursor],
    initialPageParam: cursor,
    queryFn: ({ signal, pageParam }) =>
      pageParam ? getMyPaymentHistory(signal, pageParam) : Promise.resolve([]),
    getNextPageParam: historyCursor,
    enabled: false,
    retry: false,
    gcTime: 0,
  });
  // The refreshed account always owns the most recent status of each receipt.
  const entries = new Map(proofs.map((proof) => [proof.id, proof]));
  for (const proof of history.data?.pages.flat() ?? []) {
    if (!entries.has(proof.id)) entries.set(proof.id, proof);
  }
  return (
    <section className="ap-stack ap-history">
      <h2 tabIndex={-1} id="ap-payment-history">
        {ar ? 'سجل دفعات الاشتراك' : 'Subscription payment history'}
      </h2>
      {!proofs.length && (
        <p className="ap-card ap-hint">
          {ar
            ? 'لم تُرسل أي إيصال بعد. ستجد هنا حالة كل دفعة وتفاصيلها.'
            : 'No receipts yet. Track each payment here after submitting a receipt.'}
        </p>
      )}
      {Array.from(entries.values(), (proof) => {
        const open = selected === proof.id;
        const label = open
          ? ar
            ? 'إغلاق الإيصال'
            : 'Close receipt'
          : ar
            ? 'عرض الإيصال'
            : 'View receipt';
        const at = proof.paidAt ?? proof.createdAt;
        return (
          <article className="ap-card ap-stack ap-purchase" key={proof.id}>
            <button
              type="button"
              className="ap-purchase-toggle"
              aria-expanded={open}
              aria-label={label}
              aria-describedby={`payment-${proof.id}`}
              onClick={() => setSelected(open ? undefined : proof.id)}
            >
              <span className="ap-name">
                <ReceiptText size={22} aria-hidden />
                <span id={`payment-${proof.id}`}>
                  <strong>
                    {codeLabel(proof.planCode, plans, lang)} ·{' '}
                    <bdi>{formatSyp(proof.amountSyp, lang)}</bdi>
                  </strong>
                  <span className="ap-hint">
                    <bdi dir="ltr">{proof.transactionRef}</bdi> ·{' '}
                    <time dateTime={at}>{dateLabel(at, lang)}</time>
                  </span>
                </span>
              </span>
              <TransferStatus proof={proof} />
              <span className="ap-purchase-label">
                {label}
                <ChevronDown size={18} aria-hidden />
              </span>
            </button>
            {open && (
              <div className="ap-grid ap-order-details">
                <TransferDetails proof={proof} />
                <ReceiptPreview proof={proof} fetchImage={getMyReceipt} />
              </div>
            )}
          </article>
        );
      })}
      {history.isError && (
        <p role="alert" className="ap-notice ap-bad">
          {ar
            ? 'تعذّر تحميل الدفعات السابقة. حاول مجددًا.'
            : 'Unable to load previous payments. Try again.'}
        </p>
      )}
      {cursor && (!history.data || history.hasNextPage) && (
        <button
          type="button"
          className="ap-button"
          disabled={history.isFetching}
          onClick={() => void history.fetchNextPage({ cancelRefetch: false })}
        >
          {ar ? 'تحميل دفعات أقدم' : 'Load older payments'}
        </button>
      )}
    </section>
  );
}
