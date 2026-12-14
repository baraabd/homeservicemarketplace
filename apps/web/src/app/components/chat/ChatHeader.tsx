import { useEffect, useRef } from 'react';
import { ArrowLeft, PhoneOff, UserRound } from 'lucide-react';
import type { ConversationSummary } from '@homeservicemarketplace/contracts';
import { useLang } from '../../i18n/LanguageContext';
import { formatPrivacyDisplayName } from '../../../lib/privacy-name';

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
  const fallback =
    viewer === 'provider'
      ? lang === 'ar'
        ? 'العميل'
        : 'Customer'
      : lang === 'ar'
        ? 'المهني'
        : 'Provider';
  const displayName = participant?.displayName?.trim();
  // Providers already receive a privacy projection such as “Rami F.” or “سارة أ.”.
  // Leave that exact shape readable, and abbreviate unprojected names as usual.
  const projected =
    viewer === 'provider' && displayName && /^[\p{L}\p{M}’'-]+ \p{L}\.$/u.test(displayName);
  const placeholder = displayName === (viewer === 'provider' ? 'Customer' : 'Provider');
  return (
    <bdi className="truncate">
      {projected
        ? displayName
        : formatPrivacyDisplayName(
            { displayName: placeholder ? undefined : displayName },
            { roleFallback: fallback },
          )}
    </bdi>
  );
}

export function ChatHeader({
  viewer,
  participant,
  onBack,
}: ParticipantProps & { onBack: () => void }) {
  const { lang } = useLang();
  const backButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    backButton.current?.focus({ preventScroll: true });
  }, []);
  const back = lang === 'ar' ? 'العودة إلى المحادثات' : 'Back to conversations';
  const unavailable =
    lang === 'ar' ? 'المكالمات غير متاحة في التطبيق' : 'Calls aren’t available in the app';
  return (
    <header className="flex shrink-0 items-center gap-3 border-b border-slate-200 bg-white px-3 py-2.5 dark:border-slate-700 dark:bg-slate-800">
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
      {viewer === 'seeker' && (
        <button
          type="button"
          disabled
          aria-label={unavailable}
          title={unavailable}
          data-testid="chat-call-unavailable"
          className="flex size-11 shrink-0 cursor-not-allowed items-center justify-center rounded-xl bg-slate-50 text-slate-500 dark:bg-slate-700 dark:text-slate-300"
        >
          <PhoneOff size={16} aria-hidden="true" />
        </button>
      )}
    </header>
  );
}
