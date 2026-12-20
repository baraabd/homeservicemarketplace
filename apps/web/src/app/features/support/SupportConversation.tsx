import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, Send } from 'lucide-react';
import type { SupportMessageView } from '@homeservicemarketplace/contracts';
import { formatSupportTime } from './support-format';

interface SupportConversationProps {
  messages: SupportMessageView[];
  lang: 'ar' | 'en';
  ownRole: 'REQUESTER' | 'SUPPORT';
  body: string;
  onBodyChange: (value: string) => void;
  onSend: () => void;
  onTyping: (typing: boolean) => void;
  canReply: boolean;
  busy: boolean;
  typing: boolean;
}

/** Messages scroll independently; the composer stays underneath the latest
 * message. Reading older replies is never interrupted by an incoming one. */
export function SupportConversation({
  messages,
  lang,
  ownRole,
  body,
  onBodyChange,
  onSend,
  onTyping,
  canReply,
  busy,
  typing,
}: SupportConversationProps) {
  const ar = lang === 'ar';
  const viewport = useRef<HTMLDivElement>(null);
  const previousIds = useRef(new Set<string>());
  const nearBottom = useRef(true);
  const lastScrollTop = useRef(0);
  const [unread, setUnread] = useState(0);
  const sendLabel = ar ? 'إرسال' : 'Send';
  const inputLabel =
    ownRole === 'SUPPORT'
      ? ar
        ? 'رد الدعم'
        : 'Support reply'
      : ar
        ? 'صف المشكلة أو السؤال'
        : 'Describe the problem or question';

  const followLatest = useCallback(() => {
    const element = viewport.current;
    if (!element) return;
    element.scrollTop = element.scrollHeight;
    lastScrollTop.current = element.scrollTop;
    nearBottom.current = true;
  }, []);

  const scrollToLatest = useCallback(() => {
    followLatest();
    setUnread(0);
  }, [followLatest]);

  useLayoutEffect(() => {
    const added = messages.filter((message) => !previousIds.current.has(message.id));
    const firstLoad = previousIds.current.size === 0;
    const follow =
      firstLoad || nearBottom.current || added.some((message) => message.authorRole === ownRole);
    // Replacing the composer with the resolution changes the scroll range
    // even if no message was added. Pin the latest reply before paint.
    if (follow) followLatest();
    if (!firstLoad && added.length === 0) return;
    const frame = requestAnimationFrame(() => {
      // A newer refresh can cancel this frame. Only consume IDs when the
      // corresponding scroll or unread update actually takes effect.
      previousIds.current = new Set(messages.map((message) => message.id));
      if (nearBottom.current) scrollToLatest();
      else if (!follow) setUnread((value) => value + added.length);
    });
    return () => cancelAnimationFrame(frame);
  }, [messages, ownRole, canReply, followLatest, scrollToLatest]);

  useEffect(() => () => onTyping(false), [onTyping]);

  useEffect(() => {
    const element = viewport.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    // Closing a ticket, opening its rating, or a mobile keyboard changes the
    // available message height. Keep following the last message only when the
    // person was already there; preserve a deliberate history position.
    const observer = new ResizeObserver(() => {
      if (nearBottom.current) scrollToLatest();
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [scrollToLatest]);

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="support-conversation">
      <div
        ref={viewport}
        data-testid="support-message-list"
        role="log"
        aria-label={ar ? 'رسائل الدعم' : 'Support messages'}
        aria-live="polite"
        aria-relevant="additions text"
        onScroll={() => {
          const element = viewport.current;
          if (!element) return;
          // A shrinking log can trigger a downward scroll before the resize
          // observer runs. Only scrolling up can leave follow mode.
          const movedUp = element.scrollTop < lastScrollTop.current;
          lastScrollTop.current = element.scrollTop;
          if (element.scrollHeight - element.scrollTop - element.clientHeight < 72) {
            nearBottom.current = true;
            setUnread(0);
          } else if (movedUp) nearBottom.current = false;
        }}
        className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-1 py-3"
      >
        {messages.map((message) => (
          <div
            key={message.id}
            data-testid={`support-message-${message.id}`}
            className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm ${
              message.authorRole === ownRole
                ? 'ms-auto bg-amber-500 text-slate-950'
                : 'me-auto border border-slate-200 bg-white text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100'
            }`}
          >
            <p dir="auto" className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
              {message.body}
            </p>
            <time dateTime={message.createdAt} className="mt-1 block text-[10px] opacity-75">
              {formatSupportTime(message.createdAt, lang)}
            </time>
          </div>
        ))}
      </div>
      {unread > 0 && (
        <button
          type="button"
          onClick={scrollToLatest}
          className="mx-auto flex min-h-11 shrink-0 items-center gap-2 rounded-full bg-blue-50 px-4 text-sm font-semibold text-blue-800 dark:bg-blue-950 dark:text-blue-100"
        >
          <ArrowDown size={16} aria-hidden="true" />
          {ar ? `رسائل جديدة (${unread})` : `New messages (${unread})`}
        </button>
      )}
      <div className="min-h-6 shrink-0 text-xs text-slate-500" role="status" aria-live="polite">
        {typing &&
          (ownRole === 'SUPPORT'
            ? ar
              ? 'صاحب الطلب يكتب…'
              : 'The requester is typing…'
            : ar
              ? 'فريق الدعم يكتب…'
              : 'Support is typing…')}
      </div>
      {canReply && (
        <div
          className="shrink-0 border-t border-slate-200 bg-inherit pt-3 dark:border-slate-700"
          data-testid="support-composer"
        >
          <div className="flex items-end gap-2">
            <label className="min-w-0 flex-1">
              <span className="sr-only">{inputLabel}</span>
              <textarea
                value={body}
                disabled={busy}
                onChange={(event) => {
                  onBodyChange(event.target.value);
                  onTyping(Boolean(event.target.value.trim()));
                }}
                onBlur={() => onTyping(false)}
                onKeyDown={(event) => {
                  if (
                    event.key !== 'Enter' ||
                    event.shiftKey ||
                    event.altKey ||
                    event.ctrlKey ||
                    event.metaKey ||
                    event.repeat ||
                    event.nativeEvent.isComposing ||
                    event.nativeEvent.keyCode === 229 ||
                    !window.matchMedia('(pointer: fine)').matches
                  )
                    return;
                  event.preventDefault();
                  if (!busy && body.trim()) {
                    onTyping(false);
                    onSend();
                  }
                }}
                rows={2}
                maxLength={4000}
                className="min-h-11 max-h-40 w-full resize-y rounded-xl border border-slate-300 bg-white p-3 text-base dark:border-slate-600 dark:bg-slate-800"
                placeholder={inputLabel}
              />
            </label>
            <button
              type="button"
              onClick={() => {
                onTyping(false);
                onSend();
              }}
              disabled={busy || !body.trim()}
              aria-label={sendLabel}
              className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-amber-500 text-slate-950 disabled:opacity-50"
            >
              <Send size={18} aria-hidden="true" />
            </button>
          </div>
          <p className="mt-1 text-[11px] text-slate-500">
            {ar
              ? 'على الكمبيوتر: Enter للإرسال، وShift + Enter لسطر جديد.'
              : 'On a computer: Enter to send, Shift + Enter for a new line.'}
          </p>
        </div>
      )}
    </div>
  );
}
