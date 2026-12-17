import { useEffect, useId, useRef } from 'react';
import { ArrowLeft, UserRound } from 'lucide-react';
import type { ConversationSummary } from '@homeservicemarketplace/contracts';
import { useLang } from '../../i18n/LanguageContext';
import { CallIconButton } from './CallIconButton';
import { participantLabel } from '../../../lib/chat/contact';
import { useConversationCall } from '../../hooks/shared/useConversationCall';

interface ParticipantProps {
  viewer: 'provider' | 'seeker';
  participant?: ConversationSummary['otherParticipant'];
}

export function ParticipantAvatar({ viewer, participant }: ParticipantProps) {
  return (
    <span
      aria-hidden="true"
      className={`inline-flex size-10 shrink-0 items-center justify-center rounded-2xl text-sm font-bold ${
        viewer === 'provider'
          ? 'bg-blue-100 text-blue-900 dark:bg-blue-950 dark:text-blue-100'
          : 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-100'
      }`}
    >
      {participant?.initials || <UserRound size={18} />}
    </span>
  );
}

export function ParticipantName({ viewer, participant }: ParticipantProps) {
  const { lang } = useLang();
  return <bdi className="truncate">{participantLabel(viewer, participant, lang)}</bdi>;
}

export function ChatHeader({
  viewer,
  participant,
  onBack,
  callConversationId,
}: ParticipantProps & { onBack: () => void; callConversationId?: string }) {
  const voice = useConversationCall(viewer);
  const noteId = useId();
  const { lang } = useLang();
  const backButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    backButton.current?.focus({ preventScroll: true });
  }, []);
  const back = lang === 'ar' ? 'العودة إلى المحادثات' : 'Back to conversations';
  return (
    <header className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-slate-200 bg-white px-3 py-2.5 dark:border-slate-700 dark:bg-slate-800">
      <button
        ref={backButton}
        type="button"
        onClick={onBack}
        aria-label={back}
        title={back}
        className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-700 hover:bg-slate-200 focus-visible:outline-2 focus-visible:outline-blue-600 dark:bg-slate-700 dark:text-white dark:hover:bg-slate-600 dark:focus-visible:outline-blue-300"
      >
        <ArrowLeft size={20} aria-hidden="true" className="rtl:rotate-180" />
      </button>
      <ParticipantAvatar viewer={viewer} participant={participant} />
      <h2 className="flex min-w-0 flex-1 text-base font-bold text-slate-900 dark:text-white">
        <ParticipantName viewer={viewer} participant={participant} />
      </h2>
      {callConversationId && (
        <CallIconButton
          testId="chat-call"
          label={voice.label}
          note={voice.note}
          noteId={voice.reason ? noteId : undefined}
          disabled={!!voice.reason}
          onCall={() => voice.call(callConversationId, participant)}
        />
      )}
      {callConversationId && voice.reason && (
        <p
          id={noteId}
          className="w-full text-center text-xs leading-relaxed text-slate-600 dark:text-slate-300"
        >
          {voice.reason}
        </p>
      )}
    </header>
  );
}
