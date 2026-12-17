import { useState } from 'react';
import { FileImage, RefreshCw } from 'lucide-react';
import { useLang } from '../../i18n/LanguageContext';
import type { Payments } from './annual-plans.api';
import { canReceiveReceipt } from './checkout-methods';

interface RecoveryProps {
  message: string;
  methodId?: string;
  reference: string;
  fileName: string;
  onRefresh: () => Promise<Payments | undefined>;
  onHistory: () => void;
  onResume: () => void;
}

/** A status check must only read the account. Never replay a transfer on recovery. */
export function ReceiptRecovery({
  message,
  methodId,
  reference,
  fileName,
  onRefresh,
  onHistory,
  onResume,
}: RecoveryProps) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const [state, setState] = useState<'idle' | 'checking' | 'blocked' | 'failed'>('idle');
  const checking = state === 'checking';

  async function check() {
    setState('checking');
    const payments = await onRefresh();
    if (!payments) {
      setState('failed');
      return;
    }
    if (
      payments.proofs.some(
        (proof) =>
          proof.status === 'pending_review' ||
          (proof.status === 'approved' &&
            proof.methodId === methodId &&
            proof.transactionRef === reference.trim().toUpperCase()),
      )
    ) {
      onHistory();
      return;
    }
    if (!canReceiveReceipt(payments, methodId)) {
      setState('blocked');
      return;
    }
    onResume();
  }

  return (
    <section className="ap-stack ap-small ap-recovery">
      <div role="alert" className="ap-notice ap-wait">
        <h3>{ar ? 'حالة الإيصال' : 'Receipt status'}</h3>
        <p>{message}</p>
      </div>
      <div className="ap-name">
        <FileImage aria-hidden size={22} />
        <div>
          <strong>
            <bdi dir="ltr">{reference}</bdi>
          </strong>
          <p className="ap-hint">
            <bdi>{fileName}</bdi>
          </p>
        </div>
      </div>
      <button
        type="button"
        className="ap-button ap-primary"
        autoFocus
        disabled={checking}
        onClick={() => void check()}
      >
        <RefreshCw aria-hidden size={16} />
        {checking
          ? ar
            ? 'جارٍ التحقّق…'
            : 'Checking…'
          : ar
            ? 'تحقّق من حالة الدفعة'
            : 'Check payment status'}
      </button>
      <p className="ap-hint" role="status">
        {state === 'failed'
          ? ar
            ? 'تعذّر تحديث حالة الدفعة. تأكّد من الاتصال ثم حاول مجددًا.'
            : 'Unable to refresh the payment. Check your connection and try again.'
          : state === 'blocked'
            ? ar
              ? 'ما زال استقبال الإيصالات متوقفًا. حاول لاحقًا.'
              : 'Receipt review is still unavailable. Check again later.'
            : ar
              ? 'لن يُرسل الإيصال مرة أخرى عند التحقّق.'
              : 'Checking will not resubmit your receipt.'}
      </p>
    </section>
  );
}
