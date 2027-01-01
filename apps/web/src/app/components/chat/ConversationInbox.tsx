import { useLayoutEffect, useRef } from 'react';
import { LoaderCircle, MessageCircle } from 'lucide-react';
import type { UseInfiniteQueryResult } from '@tanstack/react-query';
import type { ConversationSummary } from '@homeservicemarketplace/contracts';
import type { conversationsFromPages } from '../../../lib/chat/pages';
import { formatRelativeTime } from '../../../lib/provider/available-jobs-adapter';
import { useLang } from '../../i18n/LanguageContext';
import { ChatPagination } from './ChatPagination';
import { ParticipantAvatar, ParticipantName } from './ChatHeader';
import { RequestReference } from './ChatInquiry';

interface InboxProps {
  query: UseInfiniteQueryResult<ReturnType<typeof conversationsFromPages>>;
  viewer: 'provider' | 'seeker';
  activeId?: string;
  onOpen: (id: string) => void;
}

function ConversationPreview({
  conversation,
  viewer,
}: Pick<InboxProps, 'viewer'> & { conversation: ConversationSummary }) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const { serviceName, serviceNameAr, lastMessageAt, otherParticipant, unreadCount } = conversation;
  const service =
    (ar && serviceNameAr) ||
    serviceName ||
    (conversation.bookingId ? (ar ? 'حجز' : 'Booking') : ar ? 'طلب خدمة' : 'Service request');

  return (
    <>
      <ParticipantAvatar viewer={viewer} participant={otherParticipant} />
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex items-center justify-between gap-2 text-sm font-bold text-slate-950 dark:text-white">
          <ParticipantName viewer={viewer} participant={otherParticipant} />
          {lastMessageAt && (
            <time
              dateTime={lastMessageAt}
              className="shrink-0 text-xs font-normal text-slate-600 dark:text-slate-300"
            >
              {formatRelativeTime(lastMessageAt, lang)}
            </time>
          )}
        </span>
        <span
          className={`flex items-baseline gap-2 text-xs font-semibold ${
            viewer === 'provider'
              ? 'text-blue-800 dark:text-blue-200'
              : 'text-amber-900 dark:text-amber-200'
          }`}
        >
          <bdi className="truncate">{service}</bdi>
          <RequestReference id={conversation.requestId} code={conversation.requestCode} />
          {conversation.canReply === false && (
            <span className="shrink-0 rounded-md bg-slate-100 px-1.5 py-0.5 text-slate-700 dark:bg-slate-700 dark:text-slate-200">
              {ar ? 'للقراءة فقط' : 'Read only'}
            </span>
          )}
        </span>
        <span className="flex items-center justify-between gap-2">
          <bdi
            className={`truncate text-sm ${
              unreadCount > 0
                ? 'font-semibold text-slate-900 dark:text-white'
                : 'font-normal text-slate-600 dark:text-slate-300'
            }`}
          >
            {conversation.lastMessageBody ?? (ar ? 'لا توجد رسائل بعد' : 'No messages yet')}
          </bdi>
          {unreadCount > 0 && (
            <span
              className={`inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full px-1.5 text-xs font-bold text-white ${
                viewer === 'provider' ? 'bg-blue-700' : 'bg-amber-800'
              }`}
            >
              {unreadCount > 99 ? '99+' : unreadCount}
              <span className="sr-only">{ar ? ' غير مقروءة' : ' unread'}</span>
            </span>
          )}
        </span>
      </span>
    </>
  );
}

function InboxStatus({ query }: Pick<InboxProps, 'query'>) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  return (
    <div
      role={query.isError ? 'alert' : 'status'}
      className="flex flex-col items-center gap-3 px-5 py-14 text-center text-sm text-slate-700 dark:text-slate-200"
    >
      {query.isError ? (
        <>
          <p>{ar ? 'تعذّر تحميل المحادثات.' : 'Could not load conversations.'}</p>
          <button
            type="button"
            onClick={() => void query.refetch()}
            className="min-h-11 rounded-xl border border-slate-300 px-4 font-bold focus-visible:outline-2 focus-visible:outline-blue-600"
          >
            {ar ? 'إعادة المحاولة' : 'Retry'}
          </button>
        </>
      ) : query.isPending ? (
        <>
          <LoaderCircle aria-hidden="true" size={22} className="motion-safe:animate-spin" />
          <p>{ar ? 'جارٍ تحميل المحادثات…' : 'Loading conversations…'}</p>
        </>
      ) : (
        <>
          <MessageCircle aria-hidden="true" size={26} />
          <p className="font-bold">{ar ? 'لا توجد محادثات بعد' : 'No conversations yet'}</p>
        </>
      )}
    </div>
  );
}

export function ConversationInbox({ query, viewer, activeId, onOpen }: InboxProps) {
  const { lang } = useLang();
  const provider = viewer === 'provider';
  const items = query.data?.items ?? [];
  const selected = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    if (!activeId && selected.current) {
      selected.current.focus();
      selected.current = null;
    }
  }, [activeId]);

  return (
    <div data-testid="chat-inbox" className="flex h-full flex-col bg-slate-50 dark:bg-slate-900">
      <header className="shrink-0 px-4 pb-3 pt-4">
        <h2 className="text-xl font-extrabold text-slate-950 dark:text-white">
          {lang === 'ar' ? 'المحادثات' : 'Conversations'}
        </h2>
        <p className="mt-1 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
          {provider
            ? lang === 'ar'
              ? 'لكل طلب محادثة مستقلة. في الباقة المجانية، يمكنك الردّ على استفسارات العملاء هنا.'
              : 'Each request has its own chat. On the free plan, you can reply to customer messages here.'
            : lang === 'ar'
              ? 'لكل طلب محادثة مستقلة مع كل مهني.'
              : 'Each provider has a separate chat for each request.'}
        </p>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-4 pt-1">
        {items.length === 0 ? (
          <InboxStatus query={query} />
        ) : (
          <ul className="space-y-2">
            {items.map((conversation) => {
              const active = conversation.id === activeId;
              return (
                <li key={conversation.id}>
                  <button
                    ref={(button) => {
                      if (button && active) selected.current = button;
                    }}
                    type="button"
                    data-testid={`chat-conversation-${conversation.id}`}
                    onClick={() => onOpen(conversation.id)}
                    aria-current={active ? 'page' : undefined}
                    className={`flex w-full items-start gap-3 rounded-2xl border p-3 text-start shadow-sm motion-safe:transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:focus-visible:outline-blue-300 ${
                      active
                        ? 'border-blue-600 bg-blue-50 dark:border-blue-300 dark:bg-blue-950'
                        : 'border-slate-200 bg-white hover:border-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:hover:border-slate-500'
                    }`}
                  >
                    <ConversationPreview conversation={conversation} viewer={viewer} />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {query.data && <ChatPagination kind="conversations" query={query} />}
      </div>
    </div>
  );
}
