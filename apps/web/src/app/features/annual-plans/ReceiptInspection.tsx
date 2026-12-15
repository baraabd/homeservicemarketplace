import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ScanText, ZoomIn } from 'lucide-react';
import { RequestPhotoViewer } from '../../components/ds/RequestPhotoViewer';
import { useLang } from '../../i18n/LanguageContext';
import {
  analyzeReceipt,
  annualKeys,
  getReceipt,
  reviewProof,
  type Proof,
} from './annual-plans.api';
import { describeError } from './display';

type ReviewProps = { proof: Proof; userId: string; onSaved: () => void };

export function ReceiptInspection(props: ReviewProps) {
  const { proof } = props;
  const { lang } = useLang();
  const ar = lang === 'ar';
  const [url, setUrl] = useState<string>();
  const [failed, setFailed] = useState(false);
  const [inspected, setInspected] = useState(false);
  const [opener, setOpener] = useState<HTMLButtonElement>();
  const method = ar ? proof.methodNameAr : proof.methodNameEn;
  const title = ar
    ? `إيصال الدفع عبر ${method ?? 'شام كاش'}`
    : `${method ?? 'ShamCash'} transfer receipt`;

  // Never put this private blob into a public URL, query cache or browser storage.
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

  const pending = proof.status === 'pending_review';
  return (
    <div className={`ap-inspection ${pending ? 'ap-split' : 'ap-stack'}`}>
      <div>
        {failed ? (
          <p role="alert" className="ap-notice ap-bad">
            {ar
              ? 'تعذّر فتح الإيصال. أغلق المراجعة وافتحها مجددًا.'
              : 'Could not load receipt. Close and reopen the review.'}
          </p>
        ) : url ? (
          <>
            <button
              type="button"
              className="ap-open-receipt"
              disabled={!inspected}
              aria-haspopup="dialog"
              aria-label={ar ? 'تكبير الإيصال' : 'Enlarge receipt'}
              onClick={(event) => setOpener(event.currentTarget)}
            >
              <img
                className="ap-receipt"
                src={url}
                alt={title}
                referrerPolicy="no-referrer"
                onLoad={() => setInspected(true)}
                onError={() => setFailed(true)}
              />
              <span className="ap-purchase-label">
                <ZoomIn size={18} aria-hidden />
                {ar ? 'تكبير الإيصال' : 'Enlarge receipt'}
              </span>
            </button>
            {opener && (
              <RequestPhotoViewer
                title={title}
                lang={lang}
                photos={[url]}
                initialIndex={0}
                opener={opener}
                onClose={() => setOpener(undefined)}
              />
            )}
          </>
        ) : (
          <p role="status">{ar ? 'جارٍ تحميل الإيصال…' : 'Loading receipt…'}</p>
        )}
      </div>
      {pending && <ReviewForm {...props} inspected={inspected && !failed} />}
    </div>
  );
}

// The admin selects the final covered UTC day. The API stores an exclusive instant.
function exclusiveEnd(lastDay: string) {
  const end = new Date(`${lastDay}T00:00:00.000Z`);
  end.setUTCDate(end.getUTCDate() + 1);
  return end.toISOString();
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
      const total = !amount && suggestion.amountUsd;
      if (ref) setReference(ref);
      if (total) setAmount(String(total));
      setAnalysis(ref || total ? 'filled' : 'empty');
    } catch {
      if (!request.signal.aborted) setAnalysis('error');
    }
  }

  const review = useMutation({
    mutationFn: () =>
      reviewProof(
        proof.id,
        reject
          ? { decision: 'reject', adminNote: note.trim() }
          : proof.settlementRecorded
            ? {
                decision: 'approve',
                adminNote: note.trim(),
                ...(lastDay ? { expiresAt: exclusiveEnd(lastDay) } : {}),
              }
            : { transactionRef: reference.trim(), amountUsd: Number(amount) },
      ),
    retry: false,
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: annualKeys.queue(userId) }),
        client.invalidateQueries({ queryKey: annualKeys.pending(userId) }),
      ]);
      onSaved();
    },
  });
  const canApprove = !proof.settlementRecorded || proof.canApprove;
  const mismatch =
    !proof.settlementRecorded &&
    ((!!reference.trim() && reference.trim().toUpperCase() !== proof.transactionRef) ||
      (!!amount && Number(amount) !== proof.amountUsd));
  const busy = review.isPending || analysis === 'reading' || !inspected;
  const valid = reject
    ? Boolean(note.trim())
    : canApprove &&
      checked &&
      !mismatch &&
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
          {ar ? 'طلب إيصال جديد مع توضيح السبب' : 'Reject this receipt and request a replacement'}
        </label>
        {!reject &&
          (!canApprove ? (
            <p className="ap-notice ap-wait">
              {ar
                ? 'سجّلتَ الدفعة. يجب أن يعتمدها مسؤول آخر.'
                : 'You recorded this transfer. A second administrator must approve it.'}
            </p>
          ) : (
            <>
              {proof.settlementRecorded ? (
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
              ) : (
                <>
                  <p className="ap-hint">
                    {ar
                      ? 'طابق بيانات الإيصال مع سجل المدفوعات الفعلي. سيعتمد الدفعة مسؤول آخر.'
                      : 'Check the receipt against your payment records. Another administrator will approve payment.'}
                  </p>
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
                  <label>
                    {ar ? 'مرجع الدفعة الواردة' : 'Incoming transfer reference'}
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
                  {mismatch && (
                    <p className="ap-notice ap-wait" role="status">
                      {ar
                        ? 'راجع الرقم والمبلغ. القيم لا تطابق بيانات الطلب.'
                        : 'Reference or amount differs from this purchase request.'}
                    </p>
                  )}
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
                  ? 'راجعت الإيصال وتحقّقت من استلام المبلغ في سجل المدفوعات.'
                  : 'I checked the receipt and verified the funds in the payment records.'}
              </label>
            </>
          ))}
        {(reject || (proof.settlementRecorded && canApprove)) && (
          <label>
            {reject
              ? ar
                ? 'رسالة للمهني لتصحيح الإيصال وإعادة إرساله'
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
                  ? 'رفض الإيصال وإرسال الرسالة'
                  : 'Confirm rejection'
                : proof.settlementRecorded
                  ? ar
                    ? 'اعتماد الدفعة وتفعيل الفترة'
                    : 'Approve payment and grant period'
                  : ar
                    ? 'تسجيل الدفعة المستلمة'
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
  );
}
