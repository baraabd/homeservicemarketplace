import { MAX_ANNUAL_PRICE_SYP } from '@homeservicemarketplace/contracts';
import { acceptsServiceCountry } from '../../../runtime/commercial-market';
import { validPaymentAmount } from './pricing';
import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ScanText, ShieldCheck } from 'lucide-react';
import { ReceiptPreview } from './ReceiptPreview';
import { useLang } from '../../i18n/LanguageContext';
import {
  analyzeReceipt,
  annualKeys,
  getReceipt,
  reviewProof,
  type Proof,
} from './annual-plans.api';
import { describeError } from './display';

type ReviewProps = {
  proof: Proof;
  userId: string;
  onSaved: (action: 'approved' | 'settled' | 'rejected') => void;
};

export function ReceiptInspection(props: ReviewProps) {
  const { proof } = props;
  const [inspected, setInspected] = useState(false);
  const pending = proof.status === 'pending_review';
  return (
    <div className={`ap-inspection ${pending ? 'ap-split' : 'ap-stack'}`}>
      <div>
        <ReceiptPreview proof={proof} fetchImage={getReceipt} onInspected={setInspected} />
      </div>
      {pending && <ReviewForm {...props} inspected={inspected} />}
    </div>
  );
}

// The admin selects the final covered UTC day. The API stores an exclusive instant.
function exclusiveEnd(lastDay: string) {
  const end = new Date(`${lastDay}T00:00:00.000Z`);
  end.setUTCDate(end.getUTCDate() + 1);
  return end.toISOString();
}

// datetime-local has no offset. Use the submitting device's zone for both the
// input bound and the conversion to the exact UTC instant sent to the server.
function localDateTime(iso: string) {
  const instant = new Date(iso);
  return new Date(instant.getTime() - instant.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 19);
}

function ReviewForm({ proof, userId, onSaved, inspected }: ReviewProps & { inspected: boolean }) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const client = useQueryClient();
  const [reject, setReject] = useState(false);
  const [note, setNote] = useState('');
  const [reference, setReference] = useState('');
  const [amount, setAmount] = useState('');
  const [checked, setChecked] = useState(false);
  const manual = proof.manualApproval === true && !proof.settlementRecorded;
  const [paymentTime, setPaymentTime] = useState('');
  const [lastDay, setLastDay] = useState('');
  const [analysis, setAnalysis] = useState<'idle' | 'reading' | 'filled' | 'empty' | 'error'>(
    'idle',
  );
  const analysisRequest = useRef<AbortController | null>(null);
  useEffect(() => () => analysisRequest.current?.abort(), []);

  async function readNumbers() {
    const request = new AbortController();
    analysisRequest.current?.abort();
    analysisRequest.current = request;
    setAnalysis('reading');
    setChecked(false);
    try {
      const suggestion = await analyzeReceipt(proof.id, request.signal);
      if (request.signal.aborted) return;
      const ref = !reference.trim() && suggestion.transactionRef;
      const total = !amount && suggestion.amountSyp;
      if (ref) setReference(ref);
      if (total) setAmount(String(total));
      setAnalysis(ref || total ? 'filled' : 'empty');
    } catch {
      if (!request.signal.aborted) setAnalysis('error');
    }
  }

  const paidAt = Date.parse(paymentTime);
  const invalidTime = !Number.isFinite(paidAt) || paidAt > Date.parse(proof.createdAt);
  const activation = proof.settlementRecorded;

  function submit() {
    const adminNote = note.trim();
    if (reject) return reviewProof(proof.id, { decision: 'reject', adminNote });
    if (proof.settlementRecorded) {
      return reviewProof(proof.id, {
        decision: 'approve',
        adminNote,
        ...(lastDay ? { expiresAt: exclusiveEnd(lastDay) } : {}),
      });
    }
    const transfer = { transactionRef: reference.trim(), amountSyp: Number(amount) };
    if (!manual) return reviewProof(proof.id, transfer);
    return reviewProof(proof.id, {
      ...transfer,
      paidAt: new Date(paidAt).toISOString(),
      companyAccountVerified: true,
    });
  }

  const review = useMutation({
    mutationFn: submit,
    retry: false,
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: annualKeys.queue(userId) }),
        // A settlement alone leaves the proof pending for the independent reviewer.
        reject || activation
          ? client.invalidateQueries({ queryKey: annualKeys.pending(userId) })
          : undefined,
      ]);
      onSaved(reject ? 'rejected' : activation ? 'approved' : 'settled');
    },
  });

  function submitLabel() {
    if (review.isPending) return ar ? 'جارٍ الحفظ…' : 'Saving…';
    if (reject) return ar ? 'رفض الإيصال وإرسال الرسالة' : 'Confirm rejection';
    if (proof.settlementRecorded)
      return ar ? 'اعتماد الدفعة وتفعيل الفترة' : 'Approve payment and grant period';
    return ar ? 'تسجيل الدفعة المستلمة' : 'Record received transfer';
  }

  const localMarket = acceptsServiceCountry(proof.countryCode);
  const priced = localMarket && validPaymentAmount(proof.amountSyp);
  const enterTransfer = priced && !reject && !proof.settlementRecorded;
  const canApprove = priced && (!proof.settlementRecorded || proof.canApprove);
  const mismatch =
    !proof.settlementRecorded &&
    ((!!reference.trim() && reference.trim().toUpperCase() !== proof.transactionRef) ||
      (!!amount && Number(amount) !== proof.amountSyp));
  const busy = review.isPending || analysis === 'reading' || !inspected;
  const valid = reject
    ? Boolean(note.trim())
    : canApprove &&
      checked &&
      !mismatch &&
      (!manual || !invalidTime) &&
      (proof.settlementRecorded || (!!reference.trim() && Number(amount) > 0));
  return (
    <form
      className="ap-stack"
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy && valid) review.mutate();
      }}
    >
      <fieldset disabled={busy} className="ap-stack">
        <legend>{ar ? 'مراجعة الدفعة' : 'Payment review'}</legend>
        {manual && enterTransfer && (
          <div className="ap-company-check">
            <ShieldCheck aria-hidden size={20} />
            <p>
              {ar
                ? 'افتح حساب الشركة في شام كاش، وتحقّق من وصول التحويل إلى الحساب الصحيح. أدخل بيانات الحركة من كشف الحساب.'
                : 'Open the company ShamCash account. Verify the destination and enter the incoming transfer details from the statement.'}
            </p>
          </div>
        )}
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
          {priced
            ? ar
              ? 'طلب إيصال جديد مع توضيح السبب'
              : 'Reject this receipt and request a replacement'
            : ar
              ? 'رفض الإيصال مع توضيح السبب'
              : 'Reject this receipt with a reason'}
        </label>
        {!priced && (
          <p className="ap-notice ap-wait">
            {!localMarket
              ? ar
                ? 'هذا الإيصال خارج سوق الخدمة المعتمد في سوريا. يمكن مراجعته أو رفضه فقط.'
                : 'This receipt is outside the Syrian market. You can inspect or reject it only.'
              : ar
                ? 'لا يوجد مبلغ معتمد بالليرة السورية لهذا الإيصال القديم. يمكن مراجعة الإيصال أو رفضه فقط.'
                : 'This older receipt has no verified SYP amount. You can inspect or reject it only.'}
          </p>
        )}
        {priced && !reject && !canApprove && (
          <p className="ap-notice ap-wait">
            {ar
              ? 'سجّلتَ الدفعة. يجب أن يعتمدها مسؤول آخر.'
              : 'You recorded this transfer. A second administrator must approve it.'}
          </p>
        )}
        {!reject && canApprove && proof.settlementRecorded && (
          <>
            <label>
              {ar
                ? 'آخر يوم للاشتراك بالتوقيت العالمي (اختياري)'
                : 'Last covered day in UTC (optional)'}
              <input
                type="date"
                min={new Date().toISOString().slice(0, 10)}
                value={lastDay}
                onChange={(e) => {
                  setLastDay(e.target.value);
                  setChecked(false);
                }}
              />
            </label>
            <p className="ap-hint">
              {ar
                ? 'اترك التاريخ فارغًا لاعتماد سنة كاملة. تبدأ الترقية فور الاعتماد والتجديد عند انتهاء الباقة الحالية.'
                : 'Leave blank for one full year. Upgrades start on approval. Renewals start at current expiry.'}
            </p>
          </>
        )}
        {enterTransfer && (
          <p className="ap-hint">
            {ar
              ? 'طابق بيانات الإيصال مع سجل المدفوعات الفعلي. سيعتمد الدفعة مسؤول آخر.'
              : 'Check the receipt against your payment records. Another administrator will approve payment.'}
          </p>
        )}
        {enterTransfer && !manual && !proof.manualReview && (
          <>
            <button
              className="ap-button"
              type="button"
              disabled={!!(reference.trim() && amount)}
              onClick={() => void readNumbers()}
            >
              <ScanText size={18} aria-hidden />
              {analysis === 'reading'
                ? ar
                  ? 'جارٍ قراءة الإيصال…'
                  : 'Reading receipt…'
                : ar
                  ? 'استخراج الأرقام من الإيصال'
                  : 'Read numbers from receipt'}
            </button>
            {analysis === 'filled' && (
              <p className="ap-notice ap-wait" role="status">
                {ar
                  ? 'الأرقام المقترحة قابلة للتعديل. راجعها قبل التأكيد.'
                  : 'Check and correct the suggested values before confirming.'}
              </p>
            )}
            {(analysis === 'empty' || analysis === 'error') && (
              <p className="ap-notice ap-wait" role="status">
                {ar
                  ? 'تعذّرت قراءة الأرقام. أدخل البيانات يدويًا.'
                  : 'No suggestions available. Enter the details manually.'}
              </p>
            )}
          </>
        )}
        {enterTransfer && (
          <>
            <label>
              {ar ? 'مرجع الدفعة الواردة' : 'Incoming transfer reference'}
              <input
                dir="ltr"
                autoComplete="off"
                required
                maxLength={100}
                value={reference}
                onChange={(e) => {
                  setReference(e.target.value);
                  if (manual || proof.manualReview) setChecked(false);
                }}
              />
            </label>
            <label>
              {ar ? 'المبلغ المستلم بالليرة السورية' : 'Amount received in SYP'}
              <input
                dir="ltr"
                type="number"
                inputMode="numeric"
                step="1"
                min="1"
                max={MAX_ANNUAL_PRICE_SYP}
                required
                value={amount}
                onChange={(e) => {
                  setAmount(e.target.value);
                  if (manual || proof.manualReview) setChecked(false);
                }}
              />
            </label>
            {manual && (
              <>
                <label>
                  {ar
                    ? 'تاريخ ووقت الدفع بتوقيت جهازك'
                    : 'Payment date and time in your local timezone'}
                  <bdi dir="ltr" className="ap-hint">
                    {Intl.DateTimeFormat().resolvedOptions().timeZone}
                  </bdi>
                  <input
                    dir="ltr"
                    type="datetime-local"
                    required
                    step="1"
                    max={localDateTime(proof.createdAt)}
                    value={paymentTime}
                    onChange={(e) => {
                      setPaymentTime(e.target.value);
                      setChecked(false);
                    }}
                  />
                </label>
                {paymentTime && invalidTime && (
                  <p role="status" className="ap-notice ap-wait">
                    {ar
                      ? 'تحقّق من التوقيت. يجب ألّا يتجاوز وقت الدفع وقت إرسال الإيصال.'
                      : 'Check the timezone. Payment cannot be later than receipt submission.'}
                  </p>
                )}
              </>
            )}
            {mismatch && (
              <p className="ap-notice ap-wait" role="status">
                {ar
                  ? 'راجع الرقم والمبلغ. القيم لا تطابق بيانات الطلب.'
                  : 'Reference or amount differs from this purchase request.'}
              </p>
            )}
          </>
        )}
        {!reject && canApprove && (
          <label className="ap-check">
            <input
              type="checkbox"
              checked={checked}
              onChange={(e) => setChecked(e.target.checked)}
              required
            />
            {manual
              ? ar
                ? 'راجعت الإيصال وطابقت المرجع والمبلغ ووقت الدفع مع التحويل الوارد إلى حساب الشركة في شام كاش.'
                : 'I matched the receipt reference, amount and time to the incoming transfer in the company ShamCash account.'
              : ar
                ? 'راجعت الإيصال وتحقّقت من استلام المبلغ في سجل المدفوعات.'
                : 'I checked the receipt and verified the funds in the payment records.'}
          </label>
        )}
        {(reject || (activation && canApprove)) && (
          <label>
            {reject
              ? ar
                ? 'رسالة للمهني توضّح سبب الرفض'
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
            {submitLabel()}
          </button>
        )}
      </fieldset>
      {review.isError && (
        <p className="ap-notice ap-bad" role="alert">
          {describeError(review.error, lang)}
        </p>
      )}
    </form>
  );
}
