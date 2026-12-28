import { ChatPhoto, PhotoPicker } from './ChatPhoto';
import { useEffect, useMemo } from 'react';
import { Send, Check, CheckCheck, Clock, Loader2 } from 'lucide-react';
import type { ConversationSummary, MessageSummary } from '@homeservicemarketplace/contracts';
import { useLang } from '../../i18n/LanguageContext';
import { useMarkConversationRead, useMessages, useSendMessage } from '../../hooks/seeker/useChat';
import { useMessageComposer } from './useMessageComposer';
import { ChatHeader } from './ChatHeader';
import { InquiryNotice } from './ChatInquiry';
import { ChatPagination } from './ChatPagination';
import { chatAccess } from '../../../lib/chat/contact';
import { useChatScroll } from './useChatScroll';

interface RenderMessage {
  id: string;
  text: string;
  hasPhoto?: boolean;
  sender: 'user' | 'pro';
  time: string;
  read: boolean;
  // pendingId on optimistic rows — replaced when the server response
  // arrives; never persisted.
  pending?: boolean;
}

function messageTime(date: Date, lang: 'en' | 'ar') {
  if (Number.isNaN(date.getTime())) return '';
  const locale = lang === 'ar' ? 'ar-SA' : 'en-US';
  const time = date.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  return date.toDateString() === new Date().toDateString()
    ? time
    : `${date.toLocaleDateString(locale)} · ${time}`;
}

function apiToRender(row: MessageSummary, lang: 'en' | 'ar'): RenderMessage {
  return {
    id: row.id,
    text: row.body,
    hasPhoto: row.hasPhoto,
    sender: row.sentByMe ? 'user' : 'pro',
    time: messageTime(new Date(row.createdAt), lang),
    // The contract doesn't expose a per-message read flag yet — it
    // ships at the conversation level via lastReadAt. We render
    // sender messages as "delivered" (single check) for now; a future
    // slice can reconcile this against the other participant's
    // lastReadAt.
    read: false,
  };
}

// ─── Props ────────────────────────────────────────────────────────────────────
interface ChatScreenProps {
  // The conversation backing this chat panel. Slice 3.3 makes this
  // the single source of truth — when null/undefined, the screen
  // shows an empty state. There is no SEED fallback.
  conversationId: string | null | undefined;
  participant?: ConversationSummary['otherParticipant'];
  onBack: () => void;
  isVisible: boolean;
}

// ─────────────────────────────────────────────────────────────────────────────
export function ChatScreen({ conversationId, participant, onBack, isVisible }: ChatScreenProps) {
  const { t, dir, lang } = useLang();
  const langKey: 'en' | 'ar' = lang === 'ar' ? 'ar' : 'en';

  const messagesQuery = useMessages(conversationId, { live: isVisible });
  const sendMut = useSendMessage();
  const markReadMut = useMarkConversationRead(conversationId);

  const { inquiry, accessUnknown, canReply, canCall } = chatAccess(messagesQuery);
  const composer = useMessageComposer({
    conversationId,
    canReply,
    mutation: sendMut,
    refreshAccess: () => void messagesQuery.refetch(),
    optimistic: true,
  });

  // One send can be pending. Use its actual request, never text matching:
  // two sends with identical text must remain distinct.
  const pending =
    sendMut.isPending && sendMut.variables.conversationId === conversationId
      ? sendMut.variables.draft
      : undefined;
  const messages = useMemo(() => {
    const rows = (messagesQuery.data?.items ?? []).map((m) => apiToRender(m, langKey));
    if (pending) {
      rows.push({
        id: `pending-${sendMut.submittedAt}`,
        text: pending.body,
        sender: 'user',
        time: messageTime(new Date(sendMut.submittedAt), langKey),
        read: false,
        pending: true,
      });
    }
    return rows;
  }, [messagesQuery.data, pending, sendMut.submittedAt, langKey]);

  const isInitialLoading = messagesQuery.isLoading && !messagesQuery.data;
  const isError = messagesQuery.isError && !messagesQuery.data;
  const { scrollRef, preservePosition } = useChatScroll(
    messages.at(-1)?.id,
    messages.length,
    messagesQuery.isFetchingNextPage,
  );

  // Mark read whenever the newest server message on screen changes. R17: keyed
  // on that message's id, not the page length — once the newest page is full a
  // reply replaces its oldest row and the length no longer changes. The server
  // reads up to this message only, so anything that arrived after it stays
  // unread; the conversation list invalidation updates the badge.
  const newestShownId = messagesQuery.data?.items.at(-1)?.id;
  useEffect(() => {
    if (!isVisible || !conversationId || !newestShownId) return;
    markReadMut.mutate(newestShownId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isVisible, conversationId, newestShownId]);

  const otherParticipant = inquiry?.otherParticipant ?? participant;
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      composer.send();
    }
  };

  return (
    <div
      className="absolute inset-0 bg-white dark:bg-slate-900 flex flex-col z-30 motion-safe:transition-transform duration-300 ease-[cubic-bezier(0.4,0,0.2,1)]"
      style={{
        transform: isVisible
          ? 'translateX(0)'
          : dir === 'rtl'
            ? 'translateX(-100%)'
            : 'translateX(100%)',
      }}
    >
      <ChatHeader
        viewer="seeker"
        participant={otherParticipant}
        onBack={onBack}
        callConversationId={isVisible && canCall ? (conversationId ?? undefined) : undefined}
      />
      <InquiryNotice inquiry={inquiry} accessUnknown={accessUnknown} />

      {/* ── Messages ── */}
      <div
        ref={scrollRef}
        data-testid="chat-scroll"
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain bg-slate-50 px-4 py-4 dark:bg-slate-900"
      >
        {isInitialLoading ? (
          <div
            className="flex flex-col items-center justify-center py-16 gap-3"
            role="status"
            aria-live="polite"
          >
            <Loader2 size={28} className="text-slate-500 motion-safe:animate-spin" />
            <p className="text-sm text-slate-600 dark:text-slate-300">
              {langKey === 'ar' ? 'جاري تحميل المحادثة...' : 'Loading conversation...'}
            </p>
          </div>
        ) : isError ? (
          <div className="flex flex-col items-center justify-center py-16 gap-3" role="alert">
            <p className="text-center text-sm font-semibold text-slate-700 dark:text-slate-200">
              {langKey === 'ar'
                ? 'تعذر تحميل المحادثة. حاول مرة أخرى.'
                : "We couldn't load this conversation. Please try again."}
            </p>
            <button
              onClick={() => messagesQuery.refetch()}
              className="min-h-11 rounded-xl bg-amber-800 px-5 text-sm font-bold text-white"
            >
              {langKey === 'ar' ? 'إعادة المحاولة' : 'Retry'}
            </button>
          </div>
        ) : !conversationId ? (
          <div className="flex flex-col items-center justify-center py-16 gap-3">
            <p className="text-sm text-slate-600 dark:text-slate-300">
              {langKey === 'ar' ? 'لا توجد محادثة محددة' : 'No conversation selected'}
            </p>
          </div>
        ) : messages.length === 0 && canReply ? (
          <div className="flex flex-col items-center justify-center py-16 gap-3">
            <p className="max-w-xs text-center text-sm leading-relaxed text-slate-600 dark:text-slate-300">
              {inquiry?.phase === 'BID'
                ? langKey === 'ar'
                  ? 'هل لديك سؤال عن العرض؟ أرسل رسالتك ليتمكن المهني من الردّ هنا قبل الحجز.'
                  : 'Have a question about the quote? Send a message so the provider can reply here before you book.'
                : langKey === 'ar'
                  ? 'ابدأ المحادثة بإرسال رسالة'
                  : 'Start the conversation by sending a message'}
            </p>
          </div>
        ) : (
          <>
            <ChatPagination
              kind="messages"
              query={messagesQuery}
              preservePosition={preservePosition}
            />
            {messages.map((msg, idx) => {
              const isUser = msg.sender === 'user';
              const showAvatar = !isUser && (idx === 0 || messages[idx - 1].sender !== 'pro');

              return (
                <div
                  key={msg.id}
                  data-testid="chat-message"
                  data-message-id={msg.id}
                  className={`flex items-end gap-2 mb-3 ${isUser ? 'justify-end' : 'justify-start'}`}
                >
                  {/* Pro avatar */}
                  {!isUser && (
                    <div className="flex-shrink-0 mb-1" style={{ width: '32px' }}>
                      {showAvatar && otherParticipant?.initials ? (
                        <div className="w-8 h-8 rounded-xl flex items-center justify-center bg-amber-100">
                          <span
                            className="text-amber-900"
                            style={{ fontSize: '10px', fontWeight: 800 }}
                          >
                            {otherParticipant?.initials}
                          </span>
                        </div>
                      ) : null}
                    </div>
                  )}

                  <div
                    className={`flex flex-col gap-0.5 max-w-[75%] ${isUser ? 'items-end' : 'items-start'}`}
                  >
                    {/* Bubble */}
                    <div
                      className={`[overflow-wrap:anywhere] whitespace-pre-wrap px-4 py-2.5 ${
                        isUser
                          ? `bg-amber-100 text-amber-950 rounded-[20px] rounded-ee-[6px] ${msg.pending ? 'opacity-70' : ''}`
                          : 'bg-white border border-slate-200 text-slate-800 rounded-[20px] rounded-es-[6px] shadow-sm dark:bg-slate-800 dark:border-slate-700 dark:text-slate-100'
                      }`}
                      style={{ fontSize: '14px', lineHeight: '1.5' }}
                      dir="auto"
                    >
                      {msg.hasPhoto && conversationId && (
                        <ChatPhoto room={conversationId} side="me" id={msg.id} />
                      )}
                      {msg.text}
                    </div>

                    {/* Time + read receipt */}
                    <div
                      className={`flex flex-wrap items-center gap-1 px-1 ${isUser ? 'flex-row-reverse' : ''}`}
                    >
                      <span className="text-xs text-slate-600 dark:text-slate-300">{msg.time}</span>
                      {/* R12: a message the server has not acknowledged says
                          so. Only an acknowledged one gets the check. */}
                      {isUser &&
                        (msg.pending ? (
                          <span
                            className="flex items-center gap-1 text-xs text-slate-600 dark:text-slate-300"
                            role="status"
                            data-testid="chat-message-pending"
                          >
                            <Clock size={11} aria-hidden="true" />
                            {composer.delivery}
                          </span>
                        ) : msg.read ? (
                          <CheckCheck size={12} className="text-amber-500" />
                        ) : (
                          <Check size={12} className="text-slate-400" />
                        ))}
                    </div>
                  </div>
                </div>
              );
            })}
          </>
        )}
      </div>

      {/* ── Input Bar ── */}
      {canReply && (
        <div className="flex-shrink-0 bg-white dark:bg-slate-800 border-t border-slate-100 dark:border-slate-700 px-4 py-3 shadow-[0_-4px_20px_rgba(0,0,0,0.06)]">
          <PhotoPicker key={conversationId} {...composer.picker} />
          {composer.error && (
            <div
              className="mb-2 px-3 py-2 rounded-xl bg-red-50 border border-red-100 text-red-700"
              style={{ fontSize: '12px', fontWeight: 600 }}
              role="alert"
              id={composer.errorId}
            >
              {composer.error}
            </div>
          )}
          <div className="flex items-end gap-3">
            <div className="flex min-w-0 flex-1 items-end">
              <textarea
                value={composer.draft}
                aria-describedby={composer.errorId}
                aria-invalid={composer.invalid}
                onChange={(e) => composer.edit(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder={t('typeMessage')}
                aria-label={t('typeMessage')}
                data-testid="chat-input"
                dir={composer.draft ? 'auto' : dir}
                rows={1}
                maxLength={composer.maxLength}
                className="min-h-11 min-w-0 flex-1 resize-none rounded-2xl bg-slate-100 px-4 py-2.5 text-slate-900 placeholder-slate-600 outline-none focus:ring-2 focus:ring-amber-700 dark:bg-slate-700 dark:text-slate-100 dark:placeholder-slate-300"
                style={{ fontSize: '16px', lineHeight: '1.5', maxHeight: '100px' }}
              />
            </div>

            {/* Send button */}
            <button
              type="button"
              onClick={composer.send}
              disabled={!composer.canSend}
              aria-label={langKey === 'ar' ? 'إرسال' : 'Send'}
              data-testid="chat-send"
              className={`w-11 h-11 rounded-xl flex items-center justify-center flex-shrink-0 transition-all active:scale-90 ${
                composer.canSend ? 'bg-amber-800' : 'bg-slate-200'
              }`}
            >
              <Send
                size={16}
                className={composer.canSend ? 'text-white' : 'text-slate-400'}
                style={dir === 'rtl' ? { transform: 'scaleX(-1)' } : undefined}
              />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
