import { MessagesSquare } from 'lucide-react';
import { useNavigate, useParams } from 'react-router';
import { useLang } from '../../../i18n/LanguageContext';
import { useProviderConversations } from '../../../hooks/provider/useProviderChat';
import { ConversationInbox } from '../../chat/ConversationInbox';
import { ProviderChatThread } from './ProviderChatThread';

const inboxPath = '/provider/messages';

export function ProviderChatScreen() {
  const { lang } = useLang();
  const navigate = useNavigate();
  const query = useProviderConversations();
  // Only an explicit thread URL opens the room and marks its messages read.
  const { threadId } = useParams<{ threadId: string }>();
  const current = query.data?.items.find((item) => item.id === threadId);

  return (
    <div className="absolute inset-0 flex overflow-hidden bg-slate-50 dark:bg-slate-900">
      <div className="mx-auto flex w-full max-w-6xl">
        <aside
          className={`w-full shrink-0 md:w-[22rem] md:border-e md:border-slate-200 dark:md:border-slate-700 ${
            threadId ? 'hidden md:block' : ''
          }`}
        >
          <ConversationInbox
            query={query}
            viewer="provider"
            activeId={threadId}
            onOpen={(id) => {
              if (id !== threadId) navigate(`${inboxPath}/${encodeURIComponent(id)}`);
            }}
          />
        </aside>
        {threadId ? (
          <ProviderChatThread
            key={threadId}
            conversationId={threadId}
            participant={current?.otherParticipant}
            onBack={() => navigate(inboxPath, { replace: true })}
          />
        ) : (
          <div className="hidden flex-1 flex-col items-center justify-center gap-4 px-6 text-center text-slate-600 md:flex dark:text-slate-300">
            <MessagesSquare
              size={34}
              aria-hidden="true"
              className="text-blue-700 dark:text-blue-300"
            />
            <p>{lang === 'ar' ? 'اختر محادثة من القائمة.' : 'Pick a conversation to open it.'}</p>
          </div>
        )}
      </div>
    </div>
  );
}
