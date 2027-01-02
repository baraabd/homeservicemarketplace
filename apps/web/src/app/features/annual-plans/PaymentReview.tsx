import { formatSyp } from './pricing';
import { useState } from 'react';
import { Link } from 'react-router';
import { ChevronDown, ExternalLink, ReceiptText } from 'lucide-react';
import type { AnnualPlan } from '@homeservicemarketplace/contracts';
import { useLang } from '../../i18n/LanguageContext';
import type { Proof } from './annual-plans.api';
import { codeLabel, dateLabel } from './display';
import { PlanMedal, TransferDetails, TransferStatus } from './PlanCard';
import { ReceiptInspection } from './ReceiptInspection';
import './payment-review.css';

// The review form disappears on success. Keep the result in view on small screens.
function focusResult(element: HTMLParagraphElement | null) {
  element?.focus({ preventScroll: true });
  element?.scrollIntoView?.({ block: 'center' });
}

function PurchaseDetails({ proof }: { proof: Proof }) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  return (
    <div className="ap-grid ap-order-details">
      <section>
        <div className="ap-row">
          <h4>{ar ? 'بيانات المهني' : 'Provider details'}</h4>
          {proof.providerProfileId && (
            <Link
              className="ap-profile-link"
              to={`/admin/providers/${encodeURIComponent(proof.providerProfileId)}?returnTo=%2Fadmin%2Ffinancials`}
            >
              {ar ? 'الملف الكامل' : 'Full profile'} <ExternalLink size={15} aria-hidden />
            </Link>
          )}
        </div>
        <dl className="ap-list">
          <div>
            <dt>{ar ? 'الاسم' : 'Name'}</dt>
            <dd>
              <bdi>{proof.providerName}</bdi>
            </dd>
          </div>
          {proof.providerHeadline && (
            <div>
              <dt>{ar ? 'المهنة' : 'Profession'}</dt>
              <dd>
                <bdi>{proof.providerHeadline}</bdi>
              </dd>
            </div>
          )}
          {proof.providerCity && (
            <div>
              <dt>{ar ? 'المدينة' : 'City'}</dt>
              <dd>
                <bdi>{proof.providerCity}</bdi>
              </dd>
            </div>
          )}
          {proof.providerPhone && (
            <div>
              <dt>{ar ? 'الهاتف' : 'Phone'}</dt>
              <dd>
                <bdi dir="ltr">{proof.providerPhone}</bdi>
              </dd>
            </div>
          )}
          {proof.providerEmail && (
            <div>
              <dt>{ar ? 'البريد الإلكتروني' : 'Email'}</dt>
              <dd>
                <bdi dir="ltr">{proof.providerEmail}</bdi>
              </dd>
            </div>
          )}
          {proof.providerVerified != null && (
            <div>
              <dt>{ar ? 'حالة التوثيق' : 'Verification'}</dt>
              <dd>
                {proof.providerVerified
                  ? ar
                    ? 'موثّق'
                    : 'Verified'
                  : ar
                    ? 'غير موثّق'
                    : 'Unverified'}
              </dd>
            </div>
          )}
          {proof.providerCompletedJobs != null && (
            <div>
              <dt>{ar ? 'الأعمال المنجزة' : 'Completed jobs'}</dt>
              <dd>{proof.providerCompletedJobs}</dd>
            </div>
          )}
          {!!proof.providerRating && (
            <div>
              <dt>{ar ? 'التقييم' : 'Rating'}</dt>
              <dd>
                <bdi dir="ltr">{proof.providerRating.toFixed(1)} / 5</bdi>
              </dd>
            </div>
          )}
        </dl>
      </section>
      <section>
        <h4>{ar ? 'بيانات الشراء' : 'Purchase details'}</h4>
        <dl className="ap-list">
          <div>
            <dt>{ar ? 'رقم الطلب' : 'Request ID'}</dt>
            <dd>
              <bdi dir="ltr">{proof.paymentCode ?? proof.publicCode ?? proof.id}</bdi>
            </dd>
          </div>
          <div>
            <dt>{ar ? 'إصدار الباقة' : 'Plan version'}</dt>
            <dd>{proof.planVersion}</dd>
          </div>
          <div>
            <dt>{ar ? 'المبلغ المطلوب' : 'Amount due'}</dt>
            <dd>
              <bdi>{formatSyp(proof.amountSyp, lang)}</bdi>
            </dd>
          </div>
        </dl>
        <TransferDetails proof={proof} />
      </section>
    </div>
  );
}

export function PaymentReview({
  userId,
  proofs,
  plans,
  pendingTotal,
  loadMore,
  fetching,
}: {
  userId: string;
  proofs: Proof[];
  plans: AnnualPlan[];
  pendingTotal?: number;
  loadMore?: () => void;
  fetching?: boolean;
}) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const [selected, setSelected] = useState<string>();
  const [saved, setSaved] = useState<'approved' | 'settled' | 'recorded'>();
  const pending = proofs.filter((p) => p.status === 'pending_review');
  // One pending submission per provider. The backend total spans every page.
  const waiting = pendingTotal ?? new Set(pending.map((p) => p.providerProfileId ?? p.id)).size;
  const resolved = proofs.filter((p) => p.status !== 'pending_review');
  const renderItem = (proof: Proof) => {
    const active = selected === proof.id;
    const plan = plans.find((item) => item.code === proof.planCode);
    const method = ar
      ? proof.methodNameAr || proof.methodNameEn
      : proof.methodNameEn || proof.methodNameAr;
    const label = active
      ? ar
        ? 'إغلاق المراجعة'
        : 'Close review'
      : proof.status === 'pending_review'
        ? ar
          ? 'عرض الإيصال ومراجعته'
          : 'Inspect receipt'
        : ar
          ? 'عرض الإيصال'
          : 'View receipt';
    return (
      <article className="ap-card ap-stack ap-purchase" key={proof.id}>
        <button
          type="button"
          className="ap-purchase-toggle"
          aria-label={label}
          aria-describedby={`purchase-${proof.id}`}
          aria-expanded={active}
          onClick={() => {
            setSaved(undefined);
            setSelected(active ? undefined : proof.id);
          }}
        >
          <span className="ap-name">
            {plan ? <PlanMedal plan={plan} /> : <ReceiptText aria-hidden />}
            <span id={`purchase-${proof.id}`}>
              <strong>
                <bdi>{proof.providerName}</bdi> · {codeLabel(proof.planCode, plans, lang)} ·{' '}
                <bdi>{formatSyp(proof.amountSyp, lang)}</bdi>
              </strong>
              <span className="ap-hint">
                {method && (
                  <>
                    <bdi>{method}</bdi> ·{' '}
                  </>
                )}
                {!active && (
                  <>
                    <bdi dir="ltr">{proof.transactionRef}</bdi> ·{' '}
                  </>
                )}
                <time dateTime={proof.createdAt}>{dateLabel(proof.createdAt, lang)}</time>
              </span>
            </span>
          </span>
          <TransferStatus proof={proof} />
          <span className="ap-purchase-label">
            {label}
            <ChevronDown size={18} aria-hidden />
          </span>
        </button>
        {active && (
          <>
            <PurchaseDetails proof={proof} />
            <ReceiptInspection
              key={`${userId}-${proof.status}-${proof.settlementRecorded}-${proof.manualApproval}`}
              proof={proof}
              userId={userId}
              onSaved={(action) => {
                setSelected(undefined);
                setSaved(proof.manualApproval && action !== 'rejected' ? action : 'recorded');
              }}
            />
          </>
        )}
      </article>
    );
  };
  return (
    <section className="ap-stack">
      <header className="ap-row ap-queue-summary">
        <h3>{ar ? 'طلبات شراء الباقات' : 'Plan purchase requests'}</h3>
        <p aria-live="polite" aria-atomic="true">
          <strong>{waiting}</strong>
          {ar ? 'المهنيون بانتظار التفعيل' : 'Providers awaiting activation'}
        </p>
      </header>
      {pendingTotal != null && pendingTotal > pending.length && pending.length > 0 && (
        <p className="ap-hint">
          {ar
            ? `تظهر أقدم ${pending.length} من أصل ${pendingTotal} طلبًا.`
            : `Showing the oldest ${pending.length} of ${pendingTotal} requests.`}
        </p>
      )}
      {saved && (
        <p role="status" ref={focusResult} tabIndex={-1} className="ap-notice ap-good">
          {saved === 'approved'
            ? ar
              ? 'تم تأكيد استلام الدفعة واعتماد الاشتراك. يمكنك مراجعة الفترة في القرارات الأخيرة.'
              : 'Transfer verified and subscription approved. See recent decisions for the coverage period.'
            : saved === 'settled'
              ? ar
                ? 'تم تسجيل الدفعة. ينتظر تفعيل الاشتراك مراجعة مسؤول آخر.'
                : 'Transfer recorded. Activation requires a second reviewer.'
              : ar
                ? 'تم تسجيل الإجراء.'
                : 'Review action recorded.'}
        </p>
      )}
      {pending.length === 0 && (
        <p className="ap-notice">
          {ar ? 'لا توجد إيصالات بانتظار المراجعة.' : 'No receipts awaiting review.'}
        </p>
      )}
      {pending.map(renderItem)}
      {loadMore &&
        (pendingTotal == null ? pending.length >= 50 : pendingTotal > pending.length) && (
          <button type="button" className="ap-button" disabled={fetching} onClick={loadMore}>
            {fetching
              ? ar
                ? 'جارٍ التحديث…'
                : 'Refreshing…'
              : ar
                ? 'عرض المزيد من الطلبات'
                : 'Load more requests'}
          </button>
        )}
      {resolved.length > 0 && (
        <details
          onToggle={(event) => {
            if (!event.currentTarget.open && resolved.some((item) => item.id === selected))
              setSelected(undefined);
          }}
        >
          <summary>{ar ? 'القرارات الأخيرة' : 'Recent decisions'}</summary>
          <div className="ap-stack">{resolved.map(renderItem)}</div>
        </details>
      )}
    </section>
  );
}
