import type { MessageListResponse } from '@homeservicemarketplace/contracts';
import { LockKeyhole, ShieldCheck } from 'lucide-react';
import { useLang } from '../../i18n/LanguageContext';
import { CUSTOMER_MESSAGE_REQUIRED, PAID_PLAN_REQUIRED } from './chat-guidance';

type Context = NonNullable<MessageListResponse['inquiry']>;

/** The same short reference distinguishes similar requests in the list and the room. */
export function RequestReference({ id, code }: { id?: string | null; code?: string }) {
  const { lang } = useLang();
  if (!id && !code) return null;
  return (
    <span className="shrink-0 text-xs tabular-nums">
      <span className="sr-only">{lang === 'ar' ? 'رقم الطلب ' : 'Request '}</span>
      <bdi dir="ltr">#{code ?? id?.slice(-8)}</bdi>
    </span>
  );
}

function phaseLabel(phase: Context['phase'], ar: boolean) {
  if (phase === 'BOOKING') return ar ? 'الحجز' : 'Booking';
  if (phase === 'BID') return ar ? 'عرض السعر' : 'Quote';
  return ar ? 'استفسار قبل التسعير' : 'Pre-bid inquiry';
}

function guidance(context: Context, ar: boolean) {
  if (context.canReply)
    return ar
      ? 'تواصل داخل التطبيق فقط. لا تشارك رقم هاتفك أو روابط خارجية.'
      : 'Keep your phone number private. Discuss the job here without external links.';
  if (context.reason === 'CUSTOMER_MESSAGE_REQUIRED' || context.reason === 'PAID_PLAN_REQUIRED') {
    const reason =
      context.reason === 'CUSTOMER_MESSAGE_REQUIRED'
        ? CUSTOMER_MESSAGE_REQUIRED
        : PAID_PLAN_REQUIRED;
    return ar ? 'للقراءة فقط. ' + reason.ar : 'Read only. ' + reason.en;
  }
  return ar
    ? 'أُغلقت المحادثة. يمكنك مراجعة الرسائل فقط. يتاح التواصل مجددًا عند وجود عرض جديد.'
    : 'This conversation is closed. You can still read past messages and get in touch again with a new offer.';
}

export function InquiryNotice({
  inquiry,
  embedded = false,
  accessUnknown = false,
}: Pick<MessageListResponse, 'inquiry'> & { embedded?: boolean; accessUnknown?: boolean }) {
  const { lang } = useLang();
  if (accessUnknown)
    return (
      <p
        role="status"
        className="shrink-0 bg-amber-50 px-4 py-2 text-sm text-amber-950 dark:bg-amber-950 dark:text-amber-50"
      >
        {lang === 'ar'
          ? 'تعذّر تأكيد صلاحية التواصل. المحادثة للقراءة فقط.'
          : 'Contact permission could not be verified. This conversation is read only.'}
      </p>
    );
  if (!inquiry) return null;

  const ar = lang === 'ar';
  const Icon = inquiry.canReply ? ShieldCheck : LockKeyhole;
  const service = ar ? inquiry.serviceNameAr || inquiry.serviceName : inquiry.serviceName;
  return (
    <div
      role="status"
      className={`flex shrink-0 items-start gap-2 border-b px-4 py-2.5 ${
        inquiry.canReply
          ? 'border-teal-100 bg-teal-50 text-teal-950 dark:border-teal-900 dark:bg-teal-950 dark:text-teal-50'
          : 'border-amber-200 bg-amber-50 text-amber-950 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-50'
      }`}
    >
      <Icon aria-hidden="true" size={18} className="mt-0.5 shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-baseline gap-x-2 text-sm font-bold">
          {!embedded && (
            <span className="rounded-md border border-current/20 bg-white/70 px-1.5 py-0.5 text-xs dark:bg-white/10">
              {phaseLabel(inquiry.phase, ar)}
            </span>
          )}
          <bdi className="line-clamp-2 min-w-0 flex-1 basis-20 [overflow-wrap:anywhere]">
            {service}
          </bdi>
          <RequestReference id={inquiry.requestId} code={inquiry.requestCode} />
        </p>
        <p className="text-xs leading-relaxed">{guidance(inquiry, ar)}</p>
      </div>
    </div>
  );
}
