import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { AnnualPlan } from '@homeservicemarketplace/contracts';
import { useLang } from '../../i18n/LanguageContext';
import { annualKeys, getReceipt, reviewProof, type Proof } from './annual-plans.api';
import { codeLabel, describeError, usd } from './display';
import { TransferDetails, TransferStatus } from './PlanCard';

function InspectPayment({
  proof,
  userId,
  onSaved,
}: {
  proof: Proof;
  userId: string;
  onSaved: () => void;
}) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const client = useQueryClient();
  const [url, setUrl] = useState<string>();
  const [failed, setFailed] = useState(false);
  const [inspected, setInspected] = useState(false);
  const [reject, setReject] = useState(false);
  const [note, setNote] = useState('');
  const [reference, setReference] = useState('');
  const [amount, setAmount] = useState('');
  const [checked, setChecked] = useState(false);

  // The restricted image never enters query storage, local storage or a public URL.
  useEffect(() => {
    const request = new AbortController();
    let preview: string | undefined;
    getReceipt(proof.id, request.signal)
      .then((blob) => {
        if (request.signal.aborted) return;
        preview = URL.createObjectURL(blob);
        setUrl(preview);
      })
      .catch(() => {
        if (!request.signal.aborted) setFailed(true);
      });
    return () => {
      request.abort();
      if (preview) URL.revokeObjectURL(preview);
    };
  }, [proof.id]);

  const review = useMutation({
    mutationFn: () =>
      reviewProof(
        proof.id,
        reject
          ? { decision: 'reject', adminNote: note.trim() }
          : proof.settlementRecorded
            ? { decision: 'approve', adminNote: note.trim() }
            : { transactionRef: reference.trim(), amountUsd: Number(amount) },
      ),
    retry: false,
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: annualKeys.queue(userId) });
      onSaved();
    },
  });
  const canApprove = !proof.settlementRecorded || proof.canApprove;
  const valid = reject
    ? Boolean(note.trim())
    : canApprove &&
      checked &&
      (proof.settlementRecorded || (!!reference.trim() && Number(amount) > 0));
  return (
    <section className="ap-split">
      <div>
        {failed ? (
          <p role="alert" className="ap-notice ap-bad">
            {ar
              ? 'تعذّر فتح الإيصال. أغلق المراجعة وافتحها مجددًا.'
              : 'Could not load receipt. Close and reopen the review.'}
          </p>
        ) : url ? (
          <img
            className="ap-receipt"
            src={url}
            alt={ar ? 'إيصال تحويل شام كاش' : 'ShamCash transfer receipt'}
            onLoad={() => setInspected(true)}
            onError={() => setFailed(true)}
          />
        ) : (
          <p role="status">{ar ? 'جارٍ تحميل الإيصال…' : 'Loading receipt…'}</p>
        )}
      </div>
      <form
        className="ap-stack"
        onSubmit={(event) => {
          event.preventDefault();
          if (inspected && !failed && valid && !review.isPending) review.mutate();
        }}
      >
        <fieldset disabled={review.isPending || !inspected || failed} className="ap-stack">
          <legend>{ar ? 'مراجعة الحوالة' : 'Transfer review'}</legend>
          <label className="ap-check">
            <input
              type="checkbox"
              checked={reject}
              onChange={(e) => {
                setReject(e.target.checked);
                setChecked(false);
                setNote('');
                review.reset();
              }}
            />
            {ar ? 'رفض الإيصال مع ذكر السبب' : 'Reject this receipt with a reason'}
          </label>
          {!reject &&
            (!canApprove ? (
              <p className="ap-notice ap-wait">
                {ar
                  ? 'سجّلتَ التحويل. يجب أن يعتمده مسؤول آخر.'
                  : 'You recorded this transfer. A second administrator must approve it.'}
              </p>
            ) : (
              <>
                {!proof.settlementRecorded && (
                  <>
                    <p className="ap-hint">
                      {ar
                        ? 'أدخل البيانات من حساب شام كاش المستلم. سيعتمد الدفعة مسؤول آخر.'
                        : 'Enter the details from the recipient’s ShamCash account. Another administrator will approve payment.'}
                    </p>
                    <label>
                      {ar ? 'مرجع التحويل الوارد' : 'Incoming transfer reference'}
                      <input
                        dir="ltr"
                        autoComplete="off"
                        required
                        maxLength={100}
                        value={reference}
                        onChange={(e) => setReference(e.target.value)}
                      />
                    </label>
                    <label>
                      {ar ? 'المبلغ المستلم بالدولار' : 'Amount received in USD'}
                      <input
                        dir="ltr"
                        type="number"
                        step="0.01"
                        min="0.01"
                        required
                        value={amount}
                        onChange={(e) => setAmount(e.target.value)}
                      />
                    </label>
                  </>
                )}
                <label className="ap-check">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) => setChecked(e.target.checked)}
                    required
                  />
                  {ar
                    ? 'تحقّقت من الإيصال ووصول التحويل إلى الحساب الصحيح.'
                    : 'I checked the receipt and verified the transfer in the recipient account.'}
                </label>
              </>
            ))}
          {(reject || (proof.settlementRecorded && canApprove)) && (
            <label>
              {reject
                ? ar
                  ? 'سبب الرفض الظاهر للمهني'
                  : 'Reason shown to the provider'
                : ar
                  ? 'ملاحظة للمهني (اختياري)'
                  : 'Note to provider (optional)'}
              <textarea
                required={reject}
                maxLength={500}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </label>
          )}
          {(reject || canApprove) && (
            <button
              className={reject ? 'ap-button ap-danger' : 'ap-button ap-primary'}
              disabled={!valid}
              type="submit"
            >
              {review.isPending
                ? ar
                  ? 'جارٍ الحفظ…'
                  : 'Saving…'
                : reject
                  ? ar
                    ? 'تأكيد رفض الإيصال'
                    : 'Confirm rejection'
                  : proof.settlementRecorded
                    ? ar
                      ? 'اعتماد الدفعة وتفعيل الفترة'
                      : 'Approve payment and grant period'
                    : ar
                      ? 'تسجيل التحويل المستلم'
                      : 'Record received transfer'}
            </button>
          )}
        </fieldset>
        {review.isError && (
          <p className="ap-notice ap-bad" role="alert">
            {describeError(review.error, lang)}
          </p>
        )}
      </form>
    </section>
  );
}

export function PaymentReview({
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
  const [saved, setSaved] = useState(false);
  const pending = proofs.filter((p) => p.status === 'pending_review');
  const resolved = proofs.filter((p) => p.status !== 'pending_review');
  const renderItem = (proof: Proof) => {
    const active = selected === proof.id;
    return (
      <article className="ap-card ap-stack" key={proof.id}>
        <div className="ap-row">
          <h4>
            <bdi>{proof.providerName}</bdi> · {codeLabel(proof.planCode, plans, lang)} ·{' '}
            <bdi dir="ltr">{usd(proof.amountUsd)}</bdi>
          </h4>
          <TransferStatus proof={proof} />
        </div>
        <TransferDetails proof={proof} />
        {proof.status === 'pending_review' && (
          <>
            <button
              type="button"
              className="ap-button"
              aria-expanded={active}
              onClick={() => {
                setSaved(false);
                setSelected(active ? undefined : proof.id);
              }}
            >
              {active
                ? ar
                  ? 'إغلاق المراجعة'
                  : 'Close review'
                : ar
                  ? 'عرض الإيصال ومراجعته'
                  : 'Inspect receipt'}
            </button>
            {active && (
              <InspectPayment
                key={String(proof.settlementRecorded)}
                proof={proof}
                userId={userId}
                onSaved={() => {
                  setSelected(undefined);
                  setSaved(true);
                }}
              />
            )}
          </>
        )}
      </article>
    );
  };
  return (
    <section className="ap-stack">
      <h3>{ar ? 'دفعات شام كاش قيد المراجعة' : 'Pending ShamCash payments'}</h3>
      {saved && (
        <p role="status" className="ap-notice ap-good">
          {ar ? 'تم تسجيل الإجراء.' : 'Review action recorded.'}
        </p>
      )}
      {pending.length === 0 && (
        <p className="ap-notice">
          {ar ? 'لا توجد إيصالات بانتظار المراجعة.' : 'No receipts awaiting review.'}
        </p>
      )}
      {pending.map(renderItem)}
      {resolved.length > 0 && (
        <details>
          <summary>{ar ? 'القرارات الأخيرة' : 'Recent decisions'}</summary>
          <div className="ap-stack">{resolved.map(renderItem)}</div>
        </details>
      )}
    </section>
  );
}
