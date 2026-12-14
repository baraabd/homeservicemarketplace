import { useEffect, useRef, useState } from 'react';
import { isAxiosError } from 'axios';
import { Send } from 'lucide-react';
import type { ConversationSummary } from '@homeservicemarketplace/contracts';
import { ChatHeader } from '../../chat/ChatHeader';
import { useLang } from '../../../i18n/LanguageContext';
import {
  useProviderMessages,
  useSendProviderMessage,
  useMarkProviderConversationRead,
} from '../../../hooks/provider/useProviderChat';
import { formatRelativeTime } from '../../../../lib/provider/available-jobs-adapter';
import { keyForSend, type SendAttempt } from '../../../../lib/chat/send-attempt';
import { ChatPagination } from '../../chat/ChatPagination';
import { InquiryNotice } from '../../chat/ChatInquiry';
import { useChatScroll } from '../../chat/useChatScroll';

// Active thread (Sprint 5.5): polls /v1/provider/conversations/:id/
// messages every 4 s, sends new messages via the canonical send
// endpoint. Trims body, enforces 1..2000 chars on the client too so
// the user gets immediate feedback before the wire-side validator
// runs.
export function ProviderChatThread({
  conversationId,
  participant,
  onBack,
}: {
  conversationId: string;
  participant?: ConversationSummary['otherParticipant'];
  /** Omit inside the job sheet, which has its own navigation. */
  onBack?: () => void;
}) {
  const { lang, dir } = useLang();
  const messagesQuery = useProviderMessages(conversationId);
  const sendMessage = useSendProviderMessage(conversationId);
  const markRead = useMarkProviderConversationRead();
  const [draft, setDraft] = useState('');
  // R12 — the last send that has not been acknowledged, with its key. A failed
  // send keeps the draft; sending it unchanged reuses the key.
  const unacknowledged = useRef<SendAttempt | null>(null);
  const messages = messagesQuery.data?.items ?? [];
  const newestShownId = messages.at(-1)?.id;
  const { scrollRef, preservePosition } = useChatScroll(
    newestShownId,
    messages.length,
    messagesQuery.isFetchingNextPage,
  );
  useEffect(() => {
    if (newestShownId) markRead.mutate({ conversationId, upToMessageId: newestShownId });
    // The mutation is keyed by the newest message displayed, including a full page replacement.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId, newestShownId]);

  const inquiry = messagesQuery.data?.inquiry;
  const canReply = messagesQuery.data?.canReply;
  const trimmed = draft.trim();
  const canSend =
    canReply && trimmed.length > 0 && trimmed.length <= 2000 && !sendMessage.isPending;

  const L = {
    placeholder: lang === 'ar' ? 'اكتب رسالة…' : 'Type a message…',
    send: lang === 'ar' ? 'إرسال' : 'Send',
    empty:
      inquiry && (!inquiry.phase || inquiry.phase === 'REQUEST')
        ? lang === 'ar'
          ? 'اسأل العميل عن التفاصيل التي تحتاجها لتحديد السعر.'
          : 'Ask the customer for the details you need to price the job.'
        : lang === 'ar'
          ? 'ابدأ المحادثة بإرسال أول رسالة.'
          : 'Start the conversation by sending the first message.',
    loading: lang === 'ar' ? 'جارٍ تحميل الرسائل…' : 'Loading messages…',
    failed: lang === 'ar' ? 'تعذّر تحميل الرسائل.' : 'Could not load messages.',
    sendFailed: lang === 'ar' ? 'تعذّر إرسال الرسالة.' : 'Could not send the message.',
  };

  const handleSend = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSend) return;
    const idempotencyKey = keyForSend(unacknowledged.current, conversationId, trimmed);
    unacknowledged.current = { conversationId, body: trimmed, idempotencyKey };
    sendMessage.mutate(
      { body: trimmed, idempotencyKey },
      {
        onSuccess: () => {
          if (unacknowledged.current?.idempotencyKey === idempotencyKey) {
            unacknowledged.current = null;
          }
          setDraft((current) => (current === draft ? '' : current));
        },
        onError: (error) => {
          if (isAxiosError(error) && error.response?.status === 403) {
            void messagesQuery.refetch();
          }
        },
      },
    );
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {onBack && (
        <ChatHeader
          viewer="provider"
          participant={inquiry?.otherParticipant ?? participant}
          onBack={onBack}
        />
      )}
      <InquiryNotice inquiry={inquiry} embedded={!onBack} />
      <div
        ref={scrollRef}
        data-testid="chat-scroll"
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3 space-y-2"
        style={{ scrollbarWidth: 'none' }}
      >
        <ChatPagination kind="messages" query={messagesQuery} preservePosition={preservePosition} />
        {messages.length === 0 ? (
          <p
            role="status"
            className="text-slate-600 dark:text-slate-300 text-center py-10"
            style={{ fontSize: '13px' }}
          >
            {messagesQuery.isError
              ? L.failed
              : messagesQuery.isPending
                ? L.loading
                : canReply
                  ? L.empty
                  : null}
          </p>
        ) : (
          messages.map((m) => {
            const mine = m.senderRole === 'PROVIDER';
            return (
              <div
                key={m.id}
                data-testid="chat-message"
                data-message-id={m.id}
                className={`flex ${mine ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-[78%] rounded-2xl px-3 py-2 ${
                    mine
                      ? 'bg-blue-600 text-white'
                      : 'bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 border border-slate-100 dark:border-slate-700'
                  }`}
                >
                  {/* `body` is server-emitted text — React renders as text,
                      never HTML, so no XSS surface. */}
                  <p
                    dir="auto"
                    className="whitespace-pre-wrap text-sm leading-relaxed [overflow-wrap:anywhere]"
                  >
                    {m.body}
                  </p>
                  <p
                    className={`mt-1 text-xs ${mine ? 'text-white' : 'text-slate-600 dark:text-slate-300'}`}
                  >
                    {formatRelativeTime(m.createdAt, lang)}
                  </p>
                </div>
              </div>
            );
          })
        )}
      </div>
      {canReply && (
        <form
          onSubmit={handleSend}
          className="flex shrink-0 items-center gap-2 px-3 py-3 border-t border-slate-100 dark:border-slate-700 bg-white dark:bg-slate-800"
        >
          <input
            type="text"
            dir={draft ? 'auto' : dir}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={L.placeholder}
            maxLength={2000}
            aria-label={L.placeholder}
            className="min-w-0 min-h-11 flex-1 bg-slate-100 dark:bg-slate-700 rounded-2xl px-4 py-2.5 text-slate-900 dark:text-slate-100 placeholder-slate-500 dark:placeholder-slate-300 outline-none focus:ring-2 focus:ring-blue-500"
            style={{ fontSize: '16px' }}
          />
          <button
            type="submit"
            disabled={!canSend}
            className="w-11 h-11 shrink-0 rounded-2xl bg-blue-600 text-white flex items-center justify-center disabled:opacity-60 disabled:cursor-not-allowed active:scale-95"
            aria-label={L.send}
          >
            <Send size={16} className="rtl:-scale-x-100" />
          </button>
        </form>
      )}
      {canReply && sendMessage.isError && (
        <p role="alert" className="text-red-600 text-center pb-2" style={{ fontSize: '12px' }}>
          {L.sendFailed}
        </p>
      )}
    </div>
  );
}
