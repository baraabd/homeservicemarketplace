import { useEffect, useMemo, useRef, useState } from 'react';
import { Send, Check, CheckCheck, Clock, Loader2 } from 'lucide-react';
import type { ConversationSummary, MessageSummary } from '@homeservicemarketplace/contracts';
import { useLang } from '../../i18n/LanguageContext';
import { useMarkConversationRead, useMessages, useSendMessage } from '../../hooks/seeker/useChat';
import { keyForSend, type SendAttempt } from '../../../lib/chat/send-attempt';
import { ChatHeader } from './ChatHeader';
import { InquiryNotice } from './ChatInquiry';
import { ChatPagination } from './ChatPagination';
import { useChatScroll } from './useChatScroll';

interface RenderMessage {
  id: string;
  text: string;
  sender: 'user' | 'pro';
  time: string;
  read: boolean;
  // pendingId on optimistic rows — replaced when the server response
  // arrives; never persisted.
  pending?: boolean;
}

function apiToRender(row: MessageSummary, lang: 'en' | 'ar'): RenderMessage {
  const date = new Date(row.createdAt);
  const time = Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleTimeString(lang === 'ar' ? 'ar-SA' : 'en-US', {
        hour: '2-digit',
        minute: '2-digit',
      });
  return {
    id: row.id,
    text: row.body,
    sender: row.sentByMe ? 'user' : 'pro',
    time:
      time && date.toDateString() !== new Date().toDateString()
        ? `${date.toLocaleDateString(lang === 'ar' ? 'ar-SA' : 'en-US')} · ${time}`
        : time,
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
  const sendMut = useSendMessage(conversationId);
  const markReadMut = useMarkConversationRead(conversationId);

  const [pending, setPending] = useState<RenderMessage[]>([]);
  const [input, setInput] = useState('');
  const [sendError, setSendError] = useState<string | null>(null);
  // R12 — the last send that has not been acknowledged, with its key.
  const unacknowledged = useRef<SendAttempt | null>(null);

  // Server messages → render shape. Pending optimistic rows are
  // appended after the server-confirmed list so they always appear at
  // the bottom; they're removed once the corresponding server row
  // arrives (the response invalidates the messages query, which
  // triggers a refetch).
  const messages: RenderMessage[] = useMemo(() => {
    const rows = (messagesQuery.data?.items ?? []).map((m) => apiToRender(m, langKey));
    // R12 — pending rows are removed by their own outcome, never because some
    // server row has the same text: two identical messages are two messages.
    return [...rows, ...pending];
  }, [messagesQuery.data, pending, langKey]);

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

  const inquiry = messagesQuery.data?.inquiry;
  const otherParticipant = inquiry?.otherParticipant ?? participant;
  const canReply = messagesQuery.data?.canReply;
  const sendMessage = () => {
    const trimmed = input.trim();
    if (!canReply || !trimmed || sendMut.isPending || !conversationId) return;
    setSendError(null);

    // Optimistic-pending row. Reconciled by the messages-list
    // invalidation that the mutation's onSuccess fires. If the send
    // fails, we drop the pending row + surface a safe error.
    const pendingId = `pending-${Date.now()}`;
    // The same text sent again after a failure is the same logical message.
    const idempotencyKey = keyForSend(unacknowledged.current, conversationId, trimmed);
    unacknowledged.current = { conversationId, body: trimmed, idempotencyKey };
    const now = new Date();
    const timeStr = now.toLocaleTimeString(langKey === 'ar' ? 'ar-SA' : 'en-US', {
      hour: '2-digit',
      minute: '2-digit',
    });
    setPending((prev) => [
      ...prev,
      { id: pendingId, sender: 'user', text: trimmed, time: timeStr, read: false, pending: true },
    ]);
    setInput('');

    sendMut.mutate(
      { body: trimmed, idempotencyKey },
      {
        onSuccess: () => {
          // The acknowledged row is in the cache now (useSendMessage).
          if (unacknowledged.current?.idempotencyKey === idempotencyKey)
            unacknowledged.current = null;
          setPending((prev) => prev.filter((r) => r.id !== pendingId));
        },
        onError: (err) => {
          setPending((prev) => prev.filter((r) => r.id !== pendingId));
          const status =
            (err as { response?: { status?: number } } | undefined)?.response?.status ?? null;
          if (status === 403) void messagesQuery.refetch();
          if (status === 400) {
            setSendError(
              langKey === 'ar' ? 'لا يمكن إرسال رسالة فارغة.' : 'Empty message cannot be sent.',
            );
          } else if (status === 404) {
            setSendError(
              langKey === 'ar' ? 'لم يتم العثور على المحادثة.' : 'Conversation not found.',
            );
          } else {
            setSendError(
              langKey === 'ar'
                ? 'تعذر إرسال الرسالة. حاول مرة أخرى.'
                : "Couldn't send message. Please try again.",
            );
          }
          // Restore the input so the user can retry without retyping. Sending
          // it unchanged reuses the key, so a send that was stored but whose
          // reply was lost is not stored twice.
          setInput((value) => value || trimmed);
        },
      },
    );
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      sendMessage();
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
      <ChatHeader viewer="seeker" participant={otherParticipant} onBack={onBack} />
      <InquiryNotice inquiry={inquiry} />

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
            <p className="text-sm text-slate-600 dark:text-slate-300">
              {langKey === 'ar'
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
                      {msg.text}
                    </div>

                    {/* Time + read receipt */}
                    <div
                      className={`flex items-center gap-1 px-1 ${isUser ? 'flex-row-reverse' : ''}`}
                    >
                      <span className="text-xs text-slate-600 dark:text-slate-300">{msg.time}</span>
                      {/* R12: a message the server has not acknowledged says
                          so. Only an acknowledged one gets the check. */}
                      {isUser &&
                        (msg.pending ? (
                          <span
                            className="flex items-center gap-1 text-xs text-slate-600 dark:text-slate-300"
                            data-testid="chat-message-pending"
                          >
                            <Clock size={11} aria-hidden="true" />
                            {langKey === 'ar' ? 'جارٍ الإرسال…' : 'Sending…'}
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
          {sendError && (
            <div
              className="mb-2 px-3 py-2 rounded-xl bg-red-50 border border-red-100 text-red-700"
              style={{ fontSize: '12px', fontWeight: 600 }}
              role="alert"
            >
              {sendError}
            </div>
          )}
          <div className="flex items-end gap-3">
            <div className="flex min-w-0 flex-1 items-end">
              <textarea
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder={t('typeMessage')}
                aria-label={t('typeMessage')}
                data-testid="chat-input"
                dir={input ? 'auto' : dir}
                rows={1}
                maxLength={2000}
                className="min-h-11 min-w-0 flex-1 resize-none rounded-2xl bg-slate-100 px-4 py-2.5 text-slate-900 placeholder-slate-600 outline-none focus:ring-2 focus:ring-amber-700 dark:bg-slate-700 dark:text-slate-100 dark:placeholder-slate-300"
                style={{ fontSize: '16px', lineHeight: '1.5', maxHeight: '100px' }}
              />
            </div>

            {/* Send button */}
            <button
              type="button"
              onClick={sendMessage}
              disabled={!input.trim() || sendMut.isPending || !conversationId}
              aria-label={langKey === 'ar' ? 'إرسال' : 'Send'}
              data-testid="chat-send"
              className={`w-11 h-11 rounded-xl flex items-center justify-center flex-shrink-0 transition-all active:scale-90 ${
                input.trim() && !sendMut.isPending && conversationId
                  ? 'bg-amber-800'
                  : 'bg-slate-200'
              }`}
            >
              <Send
                size={16}
                className={input.trim() && !sendMut.isPending ? 'text-white' : 'text-slate-400'}
                style={dir === 'rtl' ? { transform: 'scaleX(-1)' } : undefined}
              />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
