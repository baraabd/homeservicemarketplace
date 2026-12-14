// Extracted from ProviderApp.tsx (Mode B, workspace routing IA).
//
// Conversation list and thread.
//
// ProviderApp.tsx was 3,251 lines holding every workspace screen plus the
// shell, and the shell chose between them with `useState('jobs')`. That made
// the screens unreachable by URL and unsplittable by the bundler. Each screen
// is now its own module behind its own route; behaviour is unchanged by this
// move.

import { useEffect, useMemo, useRef } from 'react';
import { useNavigate, useParams } from 'react-router';
import { useLang } from '../../../i18n/LanguageContext';
import { useProviderConversations } from '../../../hooks/provider/useProviderChat';
import { formatPrivacyDisplayName } from '../../../../lib/privacy-name';
import { MessageCircle } from 'lucide-react';
import { ChatPagination } from '../../chat/ChatPagination';
import { InquiryBadge } from '../../chat/ChatInquiry';
import { ProviderChatThread } from './ProviderChatThread';

// ─── Provider chat screen (Sprint 5.5) ───────────────────────────────────────
// Two-pane: left lists conversations, right shows the active thread
// + send-message form. On mobile width the right pane is full-screen
// once a conversation is selected (the back arrow returns to the list).
export function ProviderChatScreen() {
  const { lang } = useLang();
  const navigate = useNavigate();
  const conversationsQuery = useProviderConversations();
  const items = useMemo(() => conversationsQuery.data?.items ?? [], [conversationsQuery.data]);

  // The open thread is the URL, not component state (Mode B).
  //
  // A conversation is the single most linkable thing in the workspace — "see
  // this thread" is what support and providers actually say to each other —
  // and it was the one thing that could not be linked to. It also means the
  // phone back gesture now closes a thread, which is what a phone user
  // expects, instead of leaving the workspace entirely.
  const { threadId } = useParams<{ threadId: string }>();
  const activeId = threadId ?? null;
  const openThread = (id: string) => navigate(`/provider/messages/${id}`);

  // When the list first arrives, open the most recent so the provider lands in
  // a thread without an extra tap. `replace` so it does not add a history
  // entry, and the ref makes it happen ONCE per mount — without that guard,
  // closing a thread would navigate back to the list and be bounced straight
  // into the newest thread again, making the back arrow look broken.
  const autoSelectedRef = useRef(false);
  useEffect(() => {
    if (autoSelectedRef.current) return;
    // A direct booking/message link already chose a thread. Back must expose
    // the conversation list instead of automatically selecting that thread again.
    if (threadId) {
      autoSelectedRef.current = true;
      return;
    }
    if (!threadId && items.length > 0) {
      autoSelectedRef.current = true;
      navigate(`/provider/messages/${items[0].id}`, { replace: true });
    }
  }, [items, threadId, navigate]);

  const L = {
    title: lang === 'ar' ? 'الدردشات' : 'Chats',
    empty:
      lang === 'ar'
        ? 'ستظهر هنا استفساراتك قبل التسعير ومحادثات الحجوزات.'
        : 'Your pre-bid inquiries and booking messages will appear here.',
    loading: lang === 'ar' ? 'جارٍ التحميل…' : 'Loading conversations…',
    failed: lang === 'ar' ? 'تعذّر تحميل المحادثات.' : 'Could not load conversations.',
    selectThread: lang === 'ar' ? 'اختر محادثة من القائمة.' : 'Pick a conversation to open it.',
  };

  return (
    <div className="absolute inset-0 flex bg-slate-50 dark:bg-slate-900 overflow-hidden">
      <aside
        className={`flex-shrink-0 w-full md:w-[320px] bg-white dark:bg-slate-800 border-e border-slate-100 dark:border-slate-700 flex flex-col ${
          activeId ? 'hidden md:flex' : 'flex'
        }`}
      >
        <div className="px-5 pt-5 pb-3">
          <h2
            className="text-slate-900 dark:text-white"
            style={{ fontSize: '20px', fontWeight: 800 }}
          >
            {L.title}
          </h2>
        </div>
        <div className="flex-1 overflow-y-auto" style={{ scrollbarWidth: 'none' }}>
          {items.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 px-6 gap-3 text-center">
              <div className="w-14 h-14 rounded-2xl bg-slate-100 dark:bg-slate-700 flex items-center justify-center">
                <MessageCircle size={20} className="text-slate-300" />
              </div>
              <p role="status" className="text-slate-400" style={{ fontSize: '13px' }}>
                {conversationsQuery.isError
                  ? L.failed
                  : conversationsQuery.isPending
                    ? L.loading
                    : L.empty}
              </p>
            </div>
          ) : (
            items.map((conv) => {
              const isActive = conv.id === activeId;
              const previewText = conv.lastMessageBody ?? '';
              return (
                <button
                  type="button"
                  key={conv.id}
                  onClick={() => openThread(conv.id)}
                  className={`w-full text-start px-4 py-3 border-b border-slate-50 dark:border-slate-700/50 active:bg-slate-50 transition-colors ${
                    isActive ? 'bg-blue-50 dark:bg-blue-900/20' : ''
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-2xl bg-slate-100 dark:bg-slate-700 flex items-center justify-center text-lg flex-shrink-0">
                      {conv.otherParticipant?.initials || '👤'}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p
                        className="text-slate-900 dark:text-white truncate"
                        style={{ fontSize: '13px', fontWeight: 700 }}
                      >
                        {formatPrivacyDisplayName(
                          { displayName: conv.otherParticipant?.displayName ?? '' },
                          { roleFallback: lang === 'ar' ? 'مستخدم' : 'User' },
                        )}
                      </p>
                      <InquiryBadge conversation={conv} />
                      <p
                        className="text-slate-500 dark:text-slate-400 truncate"
                        style={{ fontSize: '12px' }}
                      >
                        {previewText}
                      </p>
                    </div>
                    {conv.unreadCount > 0 && (
                      <span
                        className="min-w-[18px] h-[18px] px-1 rounded-full bg-blue-600 text-white flex items-center justify-center"
                        style={{ fontSize: '10px', fontWeight: 800 }}
                      >
                        {conv.unreadCount > 99 ? '99+' : conv.unreadCount}
                      </span>
                    )}
                  </div>
                </button>
              );
            })
          )}
          <ChatPagination
            kind="conversations"
            hasMore={conversationsQuery.hasNextPage}
            loading={conversationsQuery.isFetching}
            failed={conversationsQuery.isError || Boolean(conversationsQuery.data?.paginationError)}
            onLoad={() => {
              if (
                conversationsQuery.data?.paginationError ||
                (conversationsQuery.isError && !conversationsQuery.isFetchNextPageError)
              )
                void conversationsQuery.refetch();
              else void conversationsQuery.fetchNextPage({ cancelRefetch: false });
            }}
            lang={lang}
          />
        </div>
      </aside>
      <section
        className={`min-w-0 flex-1 flex-col bg-slate-50 dark:bg-slate-900 ${
          activeId ? 'flex' : 'hidden md:flex'
        }`}
      >
        {activeId ? (
          <ProviderChatThread
            key={activeId}
            conversationId={activeId}
            onBack={() => navigate('/provider/messages')}
          />
        ) : (
          <div className="flex-1 flex items-center justify-center px-6">
            <p role="status" className="text-slate-400" style={{ fontSize: '13px' }}>
              {L.selectThread}
            </p>
          </div>
        )}
      </section>
    </div>
  );
}
