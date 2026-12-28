import { nativeRuntime } from '../../../../runtime/environment';
import { lazy, Suspense, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import * as Dialog from '@radix-ui/react-dialog';
import { ArrowLeft, ChevronRight, LoaderCircle, LockKeyhole, MessageCircle } from 'lucide-react';
import { Link } from 'react-router';
import { isAxiosError } from 'axios';
import { openRequestConversation } from '../../../../lib/provider/provider-chat-api';
import { providerQueryKeys } from '../../../../lib/provider/query-keys';
import { useMoneyAccess } from '../../../hooks/provider/useMoneyAccess';
import type { Lang } from '../../../i18n/translations';

const ProviderChatThread = lazy(() =>
  import('./ProviderChatThread').then(({ ProviderChatThread }) => ({
    default: ProviderChatThread,
  })),
);

interface Props {
  lang: Lang;
  requestId: string;
  canInquire: boolean;
  annualMarket: boolean;
}

function PlanNotice({ annualMarket, lang }: Pick<Props, 'annualMarket' | 'lang'>) {
  const ar = lang === 'ar';
  const showAnnual = nativeRuntime || annualMarket;
  const { canReadSelf } = useMoneyAccess(!showAnnual);
  return (
    <aside
      data-testid="job-inquiry-locked"
      className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-600 dark:bg-slate-900/50"
    >
      <LockKeyhole aria-hidden size={18} className="shrink-0 text-slate-500 dark:text-slate-300" />
      <p className="flex-1 text-xs leading-relaxed text-slate-700 dark:text-slate-200">
        {ar ? 'مراسلة العميل قبل تقديم العرض متاحة ' : 'Messaging before a bid is available '}
        <strong>{ar ? 'للباقات المدفوعة فقط.' : 'on paid plans only.'}</strong>
      </p>
      {(showAnnual || canReadSelf) && (
        <Link
          to={showAnnual ? '/provider/annual-plans' : '/provider/my-plan'}
          className="inline-flex min-h-11 items-center gap-0.5 rounded-lg text-xs font-bold text-blue-700 hover:underline focus-visible:outline-2 dark:text-blue-300"
        >
          {ar ? 'عرض الباقات' : 'View plans'}
          <ChevronRight size={15} aria-hidden className="rtl:rotate-180" />
        </Link>
      )}
    </aside>
  );
}

function inquiryError(status: number | undefined, ar: boolean) {
  if (status === 403)
    return ar
      ? 'المراسلة غير متاحة حاليًا. تحقق من صلاحية اشتراكك.'
      : 'Messaging is unavailable. Check your subscription.';
  if (status === 404)
    return ar ? 'لم يعد هذا الطلب متاحًا للاستفسار.' : 'This job is no longer open for questions.';
  return ar ? 'تعذّر فتح المحادثة. حاول مرة أخرى.' : 'Could not open chat. Try again.';
}

/** Open only after a deliberate click. Keep the job mounted so Back preserves the reading position. */
export function JobInquiry({ requestId, canInquire, annualMarket, lang }: Props) {
  const ar = lang === 'ar';
  const [open, setOpen] = useState(false);
  const client = useQueryClient();
  const inquiry = useMutation({
    mutationFn: openRequestConversation,
    retry: false,
    onError: (error) => {
      if (isAxiosError(error) && [403, 404].includes(error.response?.status ?? 0)) {
        void client.invalidateQueries({ queryKey: providerQueryKeys.availableRequests.root });
      }
    },
  });
  const status = isAxiosError(inquiry.error) ? inquiry.error.response?.status : undefined;
  const loading = (
    <p
      role="status"
      className="m-auto flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200"
    >
      <LoaderCircle aria-hidden size={18} className="motion-safe:animate-spin" />
      {ar ? 'جارٍ فتح المحادثة…' : 'Opening chat…'}
    </p>
  );
  if (!canInquire && !open) return <PlanNotice annualMarket={annualMarket} lang={lang} />;

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild>
        <button
          type="button"
          data-testid="job-inquiry-open"
          className="flex min-h-14 w-full items-center gap-3 rounded-2xl border border-blue-200 bg-blue-50 px-3 py-2 text-start text-blue-900 hover:bg-blue-100 focus-visible:outline-2 focus-visible:outline-blue-600 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-100"
          onClick={() => inquiry.mutate(requestId)}
        >
          <MessageCircle aria-hidden size={20} className="shrink-0" />
          <span className="flex-1 text-sm font-bold">
            {ar ? 'اسأل العميل قبل تقديم العرض' : 'Ask the customer before bidding'}
            <span className="block text-xs font-normal text-blue-800 dark:text-blue-200">
              {ar ? 'للباقات المدفوعة فقط' : 'In-app chat · Paid plans only'}
            </span>
          </span>
          <ChevronRight aria-hidden size={18} className="shrink-0 rtl:rotate-180" />
        </button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[1200] bg-slate-950/65 backdrop-blur-sm" />
        <Dialog.Content
          dir={ar ? 'rtl' : 'ltr'}
          aria-describedby={undefined}
          className="fixed inset-x-0 bottom-0 z-[1201] mx-auto flex h-[min(90dvh,42rem)] max-w-lg flex-col overflow-hidden rounded-t-3xl bg-slate-50 pb-[env(safe-area-inset-bottom)] shadow-xl sm:inset-y-0 sm:my-auto sm:rounded-3xl dark:bg-slate-900"
        >
          <header className="flex items-center gap-3 border-b border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-800">
            <Dialog.Close
              data-testid="job-inquiry-back"
              className="flex min-h-11 items-center gap-1 rounded-xl bg-slate-100 px-3 text-xs font-bold text-slate-700 dark:bg-slate-700 dark:text-white"
            >
              <ArrowLeft size={16} aria-hidden className="rtl:rotate-180" />
              {ar ? 'العودة للطلب' : 'Back to job'}
            </Dialog.Close>
            <Dialog.Title className="text-sm font-bold text-slate-900 dark:text-white">
              {ar ? 'مراسلة العميل' : 'Message customer'}
            </Dialog.Title>
          </header>
          {inquiry.isError ? (
            <div className="m-auto p-5 text-center text-sm text-slate-800 dark:text-slate-100">
              <p role="alert">{inquiryError(status, ar)}</p>
              {status !== 403 && status !== 404 && (
                <button
                  type="button"
                  className="mt-3 min-h-11 rounded-xl bg-blue-700 px-5 font-semibold text-white"
                  onClick={() => inquiry.mutate(requestId)}
                >
                  {ar ? 'إعادة المحاولة' : 'Retry'}
                </button>
              )}
            </div>
          ) : (
            <Suspense fallback={loading}>
              {inquiry.data ? (
                <ProviderChatThread
                  key={inquiry.data.conversation.id}
                  conversationId={inquiry.data.conversation.id}
                />
              ) : (
                loading
              )}
            </Suspense>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
