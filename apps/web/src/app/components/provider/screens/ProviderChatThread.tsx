import { ChatPhoto, PhotoPicker } from '../../chat/ChatPhoto';
import { useEffect } from 'react';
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
import { useMessageComposer } from '../../chat/useMessageComposer';
import { ChatPagination } from '../../chat/ChatPagination';
import { InquiryNotice } from '../../chat/ChatInquiry';
import { chatAccess } from '../../../../lib/chat/contact';
import { useChatScroll } from '../../chat/useChatScroll';

// Both chat surfaces share the same event delivery and outage schedule.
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
  const sendMessage = useSendProviderMessage();
  const markRead = useMarkProviderConversationRead();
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

  const { inquiry, accessUnknown, canReply, canCall } = chatAccess(messagesQuery);
  const composer = useMessageComposer({
    conversationId,
    canReply,
    mutation: sendMessage,
    refreshAccess: () => void messagesQuery.refetch(),
  });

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
  };

  const handleSend = (e: React.FormEvent) => {
    e.preventDefault();
    composer.send();
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {onBack && (
        <ChatHeader
          viewer="provider"
          callConversationId={canCall ? conversationId : undefined}
          participant={inquiry?.otherParticipant ?? participant}
          onBack={onBack}
        />
      )}
      <InquiryNotice inquiry={inquiry} accessUnknown={accessUnknown} embedded={!onBack} />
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
                  {m.hasPhoto && <ChatPhoto room={conversationId} side="provider" id={m.id} />}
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
      {composer.delivery && (
        <p
          role="status"
          className="shrink-0 px-4 py-1 text-start text-xs text-slate-600 dark:text-slate-300"
        >
          {composer.delivery}
        </p>
      )}
      {canReply && <PhotoPicker key={conversationId} {...composer.picker} />}
      {canReply && (
        <form
          onSubmit={handleSend}
          className="flex shrink-0 items-center gap-2 px-3 py-3 border-t border-slate-100 dark:border-slate-700 bg-white dark:bg-slate-800"
        >
          <input
            type="text"
            dir={composer.draft ? 'auto' : dir}
            value={composer.draft}
            aria-describedby={composer.errorId}
            aria-invalid={composer.invalid}
            onChange={(e) => composer.edit(e.target.value)}
            placeholder={L.placeholder}
            maxLength={composer.maxLength}
            aria-label={L.placeholder}
            className="min-w-0 min-h-11 flex-1 bg-slate-100 dark:bg-slate-700 rounded-2xl px-4 py-2.5 text-slate-900 dark:text-slate-100 placeholder-slate-500 dark:placeholder-slate-300 outline-none focus:ring-2 focus:ring-blue-500"
            style={{ fontSize: '16px' }}
          />
          <button
            type="submit"
            disabled={!composer.canSend}
            className="w-11 h-11 shrink-0 rounded-2xl bg-blue-600 text-white flex items-center justify-center disabled:opacity-60 disabled:cursor-not-allowed active:scale-95"
            aria-label={L.send}
          >
            <Send size={16} className="rtl:-scale-x-100" />
          </button>
        </form>
      )}
      {canReply && composer.error && (
        <p
          role="alert"
          id={composer.errorId}
          className="px-4 pb-2 text-center text-sm text-red-700 dark:text-red-300"
        >
          {composer.error}
        </p>
      )}
    </div>
  );
}
