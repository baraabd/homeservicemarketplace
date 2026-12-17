import type { CashExecution } from '@homeservicemarketplace/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { confirmCashBooking } from '../../../lib/seeker/bookings-api';
import { seekerQueryKeys } from '../../../lib/seeker/query-keys';

interface Props {
  lang: 'ar' | 'en';
  bookingId: string;
  execution: CashExecution;
}

export function CashConfirmation({ lang, bookingId, execution }: Props) {
  const ar = lang === 'ar';
  const client = useQueryClient();
  const confirm = useMutation({
    mutationFn: confirmCashBooking,
    retry: false,
    onSettled: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: seekerQueryKeys.bookings.root }),
        client.invalidateQueries({ queryKey: seekerQueryKeys.conversations.root }),
        client.invalidateQueries({ queryKey: seekerQueryKeys.requests.root }),
      ]);
    },
  });
  const waiting = execution.state === 'awaiting_customer_confirmation';
  if (execution.state === 'cancelled') return null;
  return (
    <section className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-50">
      <h3 className="font-semibold">
        {ar
          ? 'الدفع نقداً للمهني · عمولة المنصة ٠ ل.س'
          : 'Cash paid directly to the provider · 0 SYP commission'}
      </h3>
      {execution.state === 'queued' && (
        <p className="mt-2">
          {ar
            ? 'حجزك في قائمة الانتظار حتى يتفرغ المهني.'
            : 'Your job is queued until the provider is available.'}
        </p>
      )}
      {execution.state === 'auto_closed' && (
        <p className="mt-2">
          {ar
            ? 'أُغلق الحجز تلقائياً بعد انتهاء مهلة التأكيد.'
            : 'The booking closed automatically when the confirmation period ended.'}
        </p>
      )}
      {waiting && (
        <>
          <p className="my-2">
            {ar
              ? 'أبلغ المهني عن إنهاء العمل واستلام المبلغ نقداً. أكّد فقط إذا تم العمل ودفعت له.'
              : 'The provider reported finishing the work and receiving cash. Confirm only if the work is done and you paid.'}
          </p>
          {execution.autoCloseAt && (
            <p className="mb-3">
              {ar
                ? 'موعد الإغلاق التلقائي ما لم يوجد نزاع مفتوح '
                : 'Automatic closure unless disputed '}
              <time dateTime={execution.autoCloseAt}>
                {new Intl.DateTimeFormat(lang, {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                  calendar: 'gregory',
                }).format(new Date(execution.autoCloseAt))}
              </time>
            </p>
          )}
          <button
            type="button"
            disabled={confirm.isPending}
            aria-busy={confirm.isPending}
            onClick={() => confirm.mutate(bookingId)}
            className="min-h-11 w-full rounded-xl bg-emerald-700 px-3 py-2 font-semibold text-white hover:bg-emerald-800 disabled:opacity-60"
          >
            {confirm.isPending
              ? ar
                ? 'جارٍ التأكيد…'
                : 'Confirming…'
              : ar
                ? 'أؤكد إنجاز العمل والدفع نقداً'
                : 'Confirm work and cash payment'}
          </button>
          {import.meta.env.VITE_DISPUTE_INTAKE_V1 === 'true' && (
            <a
              className="mt-2 inline-flex min-h-11 items-center underline"
              href={`/disputes/new?bookingId=${encodeURIComponent(bookingId)}`}
            >
              {ar ? 'الإبلاغ عن مشكلة' : 'Report an issue'}
            </a>
          )}
          {confirm.isError && (
            <p role="alert" className="mt-2 text-red-700 dark:text-red-300">
              {ar
                ? 'تعذّر التأكيد. تحقق من حالة الحجز وأي نزاع مفتوح.'
                : 'Could not confirm. Check the booking and any open dispute.'}
            </p>
          )}
        </>
      )}
    </section>
  );
}
