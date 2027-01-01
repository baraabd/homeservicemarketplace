import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, HelpCircle } from 'lucide-react';
import type { SupportTicketExperience } from '@homeservicemarketplace/contracts';

import { useLang } from '../../i18n/LanguageContext';
import { SupportConversation } from '../../features/support/SupportConversation';
import {
  SupportResolution,
  SupportResolutionHistory,
  SupportTicketInfo,
} from '../../features/support/SupportTicketInfo';
import { supportStatusLabel } from '../../features/support/support-format';
import {
  createSupportTicket,
  sendSupportMessage,
  rateSupportTicket,
  invalidateSupportQueries,
  useSupportTicket,
  useSupportTickets,
} from '../../../lib/support/support-api';
import { useSupportTyping } from '../../../lib/support/use-support-typing';

import { HELP_FAQS } from '../../features/support/help-faqs';

function submissionKey() {
  return crypto.randomUUID().replace(/-/g, '');
}

export interface HelpSupportPageProps {
  onBack: () => void;
  experience?: SupportTicketExperience;
  initialTicketId?: string | null;
  registrationStep?: number;
}

function ResolutionRating({
  busy,
  onRate,
  lang,
}: {
  busy: boolean;
  onRate: (score: number, comment: string) => void;
  lang: 'ar' | 'en';
}) {
  const ar = lang === 'ar';
  const [score, setScore] = useState(0);
  const [comment, setComment] = useState('');
  const [later, setLater] = useState(false);
  if (later)
    return (
      <button
        type="button"
        className="min-h-11 font-semibold text-amber-800 dark:text-amber-300"
        onClick={() => setLater(false)}
      >
        {ar ? 'تقييم الحل' : 'Rate the resolution'}
      </button>
    );
  return (
    <form
      className="mt-3 space-y-3 rounded-xl border border-amber-200 p-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (score && !busy) onRate(score, comment.trim());
      }}
      data-testid="support-rating-form"
    >
      <fieldset disabled={busy}>
        <legend className="font-semibold">
          {ar ? 'ما مدى رضاك عن الحل؟' : 'How satisfied are you with the resolution?'}
        </legend>
        <div className="flex gap-2" dir="ltr">
          {[1, 2, 3, 4, 5].map((value) => (
            <label
              key={value}
              className="relative flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-lg border border-slate-200 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-amber-500"
            >
              <input
                type="radio"
                name="resolution-rating"
                value={value}
                checked={score === value}
                onChange={() => setScore(value)}
                className="absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0"
                aria-label={ar ? `تقييم ${value} من 5` : `${value} out of 5`}
              />
              <span
                aria-hidden="true"
                className={value <= score ? 'text-2xl text-amber-500' : 'text-2xl text-slate-300'}
              >
                ★
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <label className="block text-sm">
        <span>{ar ? 'ملاحظتك (اختياري)' : 'Your feedback (optional)'}</span>
        <textarea
          value={comment}
          onChange={(event) => setComment(event.target.value)}
          maxLength={2000}
          rows={2}
          className="mt-1 w-full rounded-xl border border-slate-300 bg-transparent p-2 text-base"
          disabled={busy}
        />
      </label>
      <div className="flex flex-wrap gap-2">
        <button
          type="submit"
          disabled={!score || busy}
          className="min-h-11 rounded-xl bg-amber-500 px-4 font-semibold text-slate-950 disabled:opacity-50"
        >
          {ar ? 'إرسال التقييم' : 'Submit rating'}
        </button>
        <button
          type="button"
          onClick={() => setLater(true)}
          className="min-h-11 px-4"
          disabled={busy}
        >
          {ar ? 'لاحقًا' : 'Later'}
        </button>
      </div>
    </form>
  );
}

function RequesterTicket({
  id,
  lang,
  onUnavailable,
}: {
  id: string;
  lang: 'ar' | 'en';
  onUnavailable: () => void;
}) {
  const ar = lang === 'ar';
  const queryClient = useQueryClient();
  const detail = useSupportTicket(id, false);
  const ticket = detail.data;
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const inFlight = useRef(false);
  const attempt = useRef<{ body: string; key: string } | null>(null);
  const live = useSupportTyping(id, {
    admin: false,
    enabled: Boolean(ticket && ticket.status !== 'CLOSED'),
  });

  async function send() {
    const value = body.trim();
    if (!ticket?.actions.canReply || !value || inFlight.current) return;
    if (!attempt.current || attempt.current.body !== value)
      attempt.current = { body: value, key: submissionKey() };
    inFlight.current = true;
    setBusy(true);
    setError('');
    live.setTyping(false);
    try {
      await sendSupportMessage(id, { body: value, idempotencyKey: attempt.current.key }, false);
      attempt.current = null;
      setBody('');
      await invalidateSupportQueries(queryClient);
    } catch {
      setError(
        ar
          ? 'تعذر إرسال الرسالة. احتفظنا بنصها لتعيد المحاولة.'
          : 'The message could not be sent. Your text is preserved so you can try again.',
      );
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  async function rate(score: number, comment: string) {
    if (!ticket?.actions.canRate || !ticket.currentResolution || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      await rateSupportTicket(id, {
        resolutionId: ticket.currentResolution.id,
        score,
        ...(comment ? { comment } : {}),
      });
      await invalidateSupportQueries(queryClient);
    } catch {
      setError(
        ar
          ? 'تعذر حفظ التقييم. ربما تغيرت حالة التذكرة؛ حدّثها وأعد المحاولة.'
          : 'The rating could not be saved. The ticket may have changed; refresh it and try again.',
      );
      void detail.refetch();
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  if (detail.isError)
    return (
      <div className="p-4">
        <p role="alert">
          {ar ? 'تعذر تحميل الدعم. حاول مجدداً.' : 'Could not load support. Try again.'}
        </p>
        <button
          type="button"
          className="mt-3 min-h-11 rounded-xl border px-4"
          onClick={() => void detail.refetch()}
        >
          {ar ? 'إعادة المحاولة' : 'Try again'}
        </button>
        <button type="button" className="mt-3 min-h-11 px-4" onClick={onUnavailable}>
          {ar ? 'طلب دعم جديد' : 'Create ticket'}
        </button>
      </div>
    );
  if (!ticket)
    return (
      <p role="status" className="p-4">
        {ar ? 'جارٍ التحميل…' : 'Loading…'}
      </p>
    );

  return (
    <section aria-label={ticket.subject} className="flex min-h-0 flex-1 flex-col p-4">
      <div className="max-h-[36%] shrink-0 space-y-2 overflow-y-auto pb-2">
        <h3 className="font-bold text-slate-900 dark:text-white">{ticket.subject}</h3>
        <SupportTicketInfo ticket={ticket} lang={lang} />
        {ticket.escalation && (
          <a
            className="inline-flex min-h-11 items-center rounded-xl border px-3 text-sm font-bold"
            href={
              ticket.escalation.disputeId
                ? `/disputes/${encodeURIComponent(ticket.escalation.disputeId)}`
                : `/disputes/new?ticket=${encodeURIComponent(ticket.id)}`
            }
          >
            {ticket.escalation.disputeId
              ? ar
                ? 'فتح النزاع المرتبط'
                : 'View linked dispute'
              : ar
                ? 'اختيار حجز لتصعيد التذكرة إلى نزاع'
                : 'Choose a booking to escalate this ticket'}
          </a>
        )}
        <SupportResolutionHistory
          resolutions={ticket.resolutions}
          currentId={ticket.currentResolution?.id}
          lang={lang}
        />
      </div>
      {error && (
        <p role="alert" className="my-2 rounded-xl bg-rose-50 p-3 text-sm text-rose-700">
          {error}
        </p>
      )}
      <SupportConversation
        messages={ticket.messages}
        lang={lang}
        ownRole="REQUESTER"
        body={body}
        onBodyChange={setBody}
        onSend={() => void send()}
        onTyping={live.setTyping}
        canReply={ticket.actions.canReply}
        busy={busy}
        typing={live.typing}
      />
      {ticket.currentResolution && (
        <div className="mt-3 max-h-[45%] shrink-0 overflow-y-auto">
          <SupportResolution resolution={ticket.currentResolution} lang={lang} />
          {ticket.actions.canRate && (
            <ResolutionRating
              key={ticket.currentResolution.id}
              lang={lang}
              busy={busy}
              onRate={(score, comment) => void rate(score, comment)}
            />
          )}
        </div>
      )}
    </section>
  );
}

export function HelpSupportPage({
  onBack,
  experience,
  initialTicketId,
  registrationStep,
}: HelpSupportPageProps) {
  const { lang, dir } = useLang();
  const ar = lang === 'ar';
  const queryClient = useQueryClient();
  const ticketsQuery = useSupportTickets({ admin: false });
  const tickets = ticketsQuery.data?.pages.flatMap((page) => page.items) ?? [];
  const unclosed = ticketsQuery.data?.pages[0]?.counts.unclosed;
  const [selectedId, setSelectedId] = useState<string | null>(initialTicketId ?? null);
  const [subject, setSubject] = useState(
    registrationStep ? (ar ? 'مساعدة في تسجيل المهني' : 'Professional registration help') : '',
  );
  const [message, setMessage] = useState(
    registrationStep
      ? (ar ? 'أحتاج مساعدة في الخطوة ' : 'I need help with step ') + registrationStep + '. '
      : '',
  );
  const [faqOpen, setFaqOpen] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const inFlight = useRef(false);
  const createAttempt = useRef<{ signature: string; key: string } | null>(null);

  async function createTicket() {
    const s = subject.trim();
    const m = message.trim();
    if (!s || !m || inFlight.current) return;
    const signature = `${experience ?? ''}\n${s}\n${m}`;
    if (!createAttempt.current || createAttempt.current.signature !== signature)
      createAttempt.current = { signature, key: submissionKey() };
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      const data = await createSupportTicket({
        subject: s,
        message: m,
        idempotencyKey: createAttempt.current.key,
        ...(experience ? { experience } : {}),
      });
      createAttempt.current = null;
      setSubject('');
      setMessage('');
      setSelectedId(data.ticket.id);
      await invalidateSupportQueries(queryClient);
    } catch {
      setError(
        ar
          ? 'تعذر إنشاء التذكرة. احتفظنا بالبيانات لتعيد المحاولة.'
          : 'The ticket could not be created. Your details are preserved so you can try again.',
      );
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <div
      data-testid="help-support-page"
      className="absolute inset-0 flex min-h-0 flex-col bg-slate-50 dark:bg-slate-900"
      dir={dir}
    >
      <header className="flex shrink-0 items-center gap-3 border-b border-slate-200 bg-white px-4 py-3 dark:border-slate-700 dark:bg-slate-800">
        <button
          type="button"
          onClick={selectedId ? () => setSelectedId(null) : onBack}
          aria-label={ar ? 'العودة' : 'Back'}
          className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-700"
        >
          {dir === 'rtl' ? <ChevronRight size={20} /> : <ChevronLeft size={20} />}
        </button>
        <div className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-amber-500 text-slate-950">
          <HelpCircle size={20} />
        </div>
        <div className="min-w-0">
          <h2 className="font-extrabold text-slate-900 dark:text-white">
            {ar ? 'المساعدة والدعم' : 'Help & Support'}
          </h2>
          <p className="text-xs text-slate-500">
            {ar
              ? 'تابع تذكرتك وتواصل مع فريق الدعم.'
              : 'Follow your ticket and talk to our support team.'}
          </p>
        </div>
        {unclosed !== undefined && (
          <span
            className="ms-auto rounded-full bg-amber-100 px-2.5 py-1 text-xs font-bold text-amber-900"
            aria-label={ar ? `${unclosed} تذاكر غير مغلقة` : `${unclosed} unclosed tickets`}
            data-testid="support-unclosed-count"
          >
            {unclosed}
          </span>
        )}
      </header>
      {selectedId ? (
        <RequesterTicket
          key={selectedId}
          id={selectedId}
          lang={lang}
          onUnavailable={() => setSelectedId(null)}
        />
      ) : (
        <main className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4">
          {error && (
            <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">
              {error}
            </p>
          )}
          <section>
            <h3 className="mb-2 font-bold text-slate-900 dark:text-white">
              {ar ? 'أسئلة شائعة' : 'Frequently asked questions'}
            </h3>
            <div className="space-y-2">
              {HELP_FAQS.map((faq, index) => (
                <div
                  key={faq.en}
                  className="rounded-2xl border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-800"
                >
                  <button
                    type="button"
                    onClick={() => setFaqOpen(faqOpen === index ? null : index)}
                    className="min-h-11 w-full px-4 py-3 text-start font-semibold"
                    aria-expanded={faqOpen === index}
                  >
                    {ar ? faq.ar : faq.en}
                  </button>
                  {faqOpen === index && (
                    <p className="px-4 pb-4 text-sm text-slate-600 dark:text-slate-300">
                      {ar ? faq.answerAr : faq.answerEn}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </section>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void createTicket();
            }}
            className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-800"
          >
            <h3 className="mb-3 font-bold">{ar ? 'طلب دعم جديد' : 'New support ticket'}</h3>
            <label className="mb-3 block">
              <span className="mb-1 block text-sm font-semibold">{ar ? 'الموضوع' : 'Subject'}</span>
              <input
                value={subject}
                onChange={(event) => setSubject(event.target.value)}
                maxLength={160}
                className="min-h-11 w-full rounded-xl border border-slate-300 bg-transparent px-3"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-sm font-semibold">
                {ar ? 'صف المشكلة أو السؤال' : 'Describe the problem or question'}
              </span>
              <textarea
                value={message}
                onChange={(event) => setMessage(event.target.value)}
                rows={4}
                maxLength={4000}
                className="w-full rounded-xl border border-slate-300 bg-transparent p-3 text-base"
              />
            </label>
            <button
              type="submit"
              disabled={busy || !subject.trim() || !message.trim()}
              className="mt-3 min-h-11 rounded-xl bg-amber-500 px-4 font-bold text-slate-950 disabled:opacity-50"
            >
              {ar ? 'إرسال الطلب' : 'Create ticket'}
            </button>
          </form>
          <section>
            <h3 className="mb-2 font-bold">{ar ? 'تذاكري' : 'My support tickets'}</h3>
            {ticketsQuery.isPending ? (
              <p role="status">{ar ? 'جارٍ التحميل…' : 'Loading…'}</p>
            ) : ticketsQuery.isError ? (
              <div role="alert">
                <p>{ar ? 'تعذر تحميل التذاكر.' : 'Could not load tickets.'}</p>
                <button
                  className="min-h-11 font-semibold"
                  onClick={() => void ticketsQuery.refetch()}
                >
                  {ar ? 'إعادة المحاولة' : 'Try again'}
                </button>
              </div>
            ) : tickets.length === 0 ? (
              <p className="text-sm text-slate-500">
                {ar ? 'لا توجد طلبات دعم بعد.' : 'No support tickets yet.'}
              </p>
            ) : (
              <div className="space-y-2">
                {tickets.map((ticket) => (
                  <button
                    key={ticket.id}
                    type="button"
                    onClick={() => setSelectedId(ticket.id)}
                    className="min-h-11 w-full rounded-2xl border border-slate-200 bg-white p-4 text-start dark:border-slate-700 dark:bg-slate-800"
                    data-testid={`support-ticket-${ticket.id}`}
                  >
                    <span className="block font-semibold">
                      <bdi>#{ticket.publicCode ?? ticket.ticketNumber}</bdi> · {ticket.subject}
                    </span>
                    <span className="text-xs text-slate-500">
                      {supportStatusLabel(ticket.status, ar)}
                    </span>
                  </button>
                ))}
              </div>
            )}
            {ticketsQuery.hasNextPage && (
              <button
                type="button"
                disabled={ticketsQuery.isFetchingNextPage}
                onClick={() => void ticketsQuery.fetchNextPage()}
                className="mt-3 min-h-11 rounded-xl border px-4"
              >
                {ar ? 'عرض المزيد' : 'Load more'}
              </button>
            )}
          </section>
        </main>
      )}
    </div>
  );
}
