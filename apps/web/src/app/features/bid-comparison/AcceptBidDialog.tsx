import * as AlertDialog from '@radix-ui/react-alert-dialog';
import { BidNote } from '../../components/ds/BidNote';
import { useLang } from '../../i18n/LanguageContext';
import type { Quote } from './quote';

export interface ReviewSelection {
  quote: Quote;
  opener: HTMLButtonElement;
}

interface Props extends ReviewSelection {
  service: string;
  busy: boolean;
  available: boolean;
  error: string | null;
  onClose: () => void;
  onConfirm: () => void;
}

export function AcceptBidDialog({
  quote,
  opener,
  service,
  busy,
  available,
  error,
  onClose,
  onConfirm,
}: Props) {
  const { lang, dir } = useLang();
  const ar = lang === 'ar';
  const { bid, name, basis, value, duration } = quote;
  const warning =
    error ??
    (!available && !busy
      ? ar
        ? 'تغيّر العرض أو لم يعد متاحاً. راجع العروض الحالية.'
        : 'This offer changed or is no longer available. Review the current offers.'
      : null);
  return (
    <AlertDialog.Root
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="fixed inset-0 z-[1000] bg-slate-950/45 backdrop-blur-xs" />
        <AlertDialog.Content
          dir={dir}
          className="fixed inset-x-0 bottom-0 z-[1001] mx-auto max-h-[92dvh] w-full max-w-md space-y-4 overflow-auto overscroll-contain rounded-t-3xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-start text-slate-950 shadow-2xl sm:inset-y-0 sm:my-auto sm:h-fit sm:rounded-3xl dark:bg-slate-900 dark:text-white"
          onTouchStart={(event) => event.stopPropagation()}
          onTouchEnd={(event) => event.stopPropagation()}
          onCloseAutoFocus={(event) => {
            if (opener.isConnected) {
              event.preventDefault();
              opener.focus({ preventScroll: true });
            }
          }}
        >
          <AlertDialog.Title className="text-xl font-bold">
            {ar ? 'مراجعة العرض' : 'Review offer'}
          </AlertDialog.Title>
          <AlertDialog.Description className="text-sm leading-6">
            {ar
              ? 'عند تأكيد الحجز، يُقبل هذا العرض وتُرفض العروض الأخرى على الطلب.'
              : 'Confirming creates a booking and declines any other offers on this request.'}
          </AlertDialog.Description>
          <div className="space-y-2 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-slate-950 wrap-anywhere">
            <p className="font-semibold">
              <bdi>{service}</bdi> · <bdi>{name}</bdi>
            </p>
            <p className="text-lg font-bold">
              <bdi dir="ltr">{value}</bdi> · {basis}
            </p>
            {duration && (
              <p className="text-sm">
                {ar ? 'مدة التنفيذ المتوقّعة' : 'Estimated duration'} · {duration}
              </p>
            )}
            {bid.pricingType === 'HOURLY' && (
              <p className="text-sm leading-6">
                {ar
                  ? 'توافق على أجرة الساعة. يعتمد الإجمالي على ساعات العمل الفعلية التي تتفق عليها مع المهني.'
                  : 'You agree to the hourly rate. The total depends on the hours worked and agreed with the provider.'}
              </p>
            )}
          </div>
          <BidNote note={bid.note} lang={lang} viewer="seeker" />
          {bid.currency === 'SYP' && (
            <p className="text-sm leading-6">
              {ar
                ? 'قد يدخل الحجز الخاص أو المجدول قائمة الانتظار إذا كان المهني مشغولاً.'
                : 'Private or scheduled bookings may enter a queue if the provider is busy.'}
            </p>
          )}
          {warning && (
            <p role="alert" className="text-sm font-semibold text-red-700 dark:text-red-300">
              {warning}
            </p>
          )}
          <div className="flex flex-wrap gap-3">
            <AlertDialog.Cancel
              type="button"
              disabled={busy}
              className="min-h-12 flex-1 rounded-xl border border-slate-300 px-4 font-semibold focus-visible:outline-2 focus-visible:outline-amber-600"
            >
              {ar ? 'رجوع' : 'Back'}
            </AlertDialog.Cancel>
            <button
              type="button"
              disabled={busy || !available}
              aria-busy={busy}
              onClick={onConfirm}
              className="min-h-12 grow rounded-xl bg-amber-400 px-4 font-bold text-slate-950 hover:bg-amber-500 focus-visible:outline-2 focus-visible:outline-amber-700 disabled:opacity-60"
            >
              {busy
                ? ar
                  ? 'جارٍ التأكيد…'
                  : 'Confirming…'
                : ar
                  ? 'قبول العرض وتأكيد الحجز'
                  : 'Accept offer and confirm booking'}
            </button>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
