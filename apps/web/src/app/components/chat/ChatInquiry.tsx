import type { ConversationSummary, MessageListResponse } from '@homeservicemarketplace/contracts';
import { LockKeyhole, ShieldCheck } from 'lucide-react';
import { useLang } from '../../i18n/LanguageContext';

const inquiryLabel = (ar: boolean) => (ar ? 'استفسار قبل التسعير' : 'Pre-bid inquiry');

export function InquiryBadge({ conversation }: { conversation: ConversationSummary }) {
  const { lang } = useLang();
  if (conversation.bookingId !== null || !conversation.requestId) return null;
  return (
    <span className="my-0.5 inline-flex rounded-md bg-teal-50 px-2 py-0.5 text-xs font-semibold text-teal-800 dark:bg-teal-900/50 dark:text-teal-100">
      {inquiryLabel(lang === 'ar')}
    </span>
  );
}

export function InquiryNotice({
  inquiry,
  embedded = false,
}: Pick<MessageListResponse, 'inquiry'> & { embedded?: boolean }) {
  const { lang } = useLang();
  if (!inquiry) return null;

  const ar = lang === 'ar';
  const Icon = inquiry.canReply ? ShieldCheck : LockKeyhole;
  const service = ar ? inquiry.serviceNameAr || inquiry.serviceName : inquiry.serviceName;
  return (
    <div
      role="status"
      className="flex shrink-0 items-start gap-2 border-b border-teal-100 bg-teal-50 px-4 py-2.5 text-teal-950 dark:border-teal-900 dark:bg-teal-950 dark:text-teal-50"
    >
      <Icon aria-hidden="true" size={18} className="mt-0.5 shrink-0" />
      <div className="min-w-0">
        <p className="text-sm font-bold [overflow-wrap:anywhere]">
          {!embedded && `${inquiryLabel(ar)} · `}
          <bdi>{service}</bdi>
        </p>
        <p className="text-xs leading-relaxed">
          {inquiry.canReply
            ? ar
              ? 'لحماية خصوصيتك، لا تشارك رقم هاتفك في المحادثة.'
              : 'Keep your phone number private while discussing the job.'
            : ar
              ? 'انتهى الاستفسار. يمكنك مراجعة الرسائل فقط.'
              : 'This inquiry is closed. You can still read past messages.'}
        </p>
      </div>
    </div>
  );
}
