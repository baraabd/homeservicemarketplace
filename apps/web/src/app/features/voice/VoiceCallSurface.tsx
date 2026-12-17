import * as Dialog from '@radix-ui/react-dialog';
import {
  AudioLines,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Phone,
  PhoneIncoming,
  PhoneOff,
  UserRound,
  Volume2,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { VoiceCalls } from '../../../lib/voice/use-voice-calls';
import { useLang } from '../../i18n/LanguageContext';
import { useCallAudio } from './use-call-audio';
import { voiceCopy } from './voice-copy';

const action =
  'flex min-h-12 min-w-0 items-center justify-center gap-2 rounded-2xl px-3 text-sm font-bold leading-snug focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300 motion-safe:transition-colors';
const hangupStyle = action + ' bg-red-700 text-white hover:bg-red-800';
const neutralStyle = action + ' bg-slate-700 text-white hover:bg-slate-600';

function CallTimer({ started }: { started: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const elapsed = Math.max(0, Math.floor((now - started) / 1000));
  const minutes = Math.floor(elapsed / 60);
  return (
    <time role="timer" dir="ltr" className="font-semibold tabular-nums text-emerald-300">
      {String(minutes).padStart(2, '0')}:{String(elapsed % 60).padStart(2, '0')}
    </time>
  );
}

function peerLabel(name: string | null) {
  // Names should already be projected. Never display raw contact details.
  const label = name?.replace(/\p{Cf}/gu, '').trim();
  return label && !/[@\p{N}]/u.test(label) ? label : null;
}

export function VoiceCallSurface({ call }: { call: VoiceCalls }) {
  const { lang, dir } = useLang();
  const copy = voiceCopy[lang];
  const { phase, connectedAt, muted, reason } = call;
  const { audio, play, needsGesture } = useCallAudio(call);
  const [compactSince, setCompactSince] = useState<number | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const expand = useRef<HTMLButtonElement>(null);
  if (phase === 'idle') return null;

  const incoming = phase === 'incoming';
  const active = phase === 'active';
  const ended = phase === 'ended';
  const compact = active && connectedAt !== null && compactSince === connectedAt && !needsGesture;
  const status = phase === 'ended' ? copy.reason[reason ?? 'ended'] : copy.phase[phase];
  const name = peerLabel(call.peerName);
  const Avatar = ended ? PhoneOff : incoming ? PhoneIncoming : UserRound;
  const MicIcon = muted ? MicOff : Mic;
  const muteLabel = muted ? copy.unmute : copy.mute;
  const minimize = () => setCompactSince(connectedAt);
  const close = incoming ? call.decline : ended ? call.dismiss : active ? minimize : call.hangUp;
  const duration = active && connectedAt !== null && <CallTimer started={connectedAt} />;
  const muteButton = active && (
    <button
      type="button"
      data-testid="voice-mute"
      aria-label={muteLabel}
      aria-pressed={muted}
      className={muted ? action + ' bg-amber-300 text-slate-950 hover:bg-amber-200' : neutralStyle}
      onClick={call.toggleMute}
    >
      <MicIcon aria-hidden="true" size={20} className="shrink-0" />
      {!compact && (muted ? copy.unmuteShort : copy.muteShort)}
    </button>
  );
  const hangup = (
    <button
      type="button"
      data-testid="voice-hangup"
      className={hangupStyle}
      aria-label={active ? copy.end : copy.cancel}
      onClick={call.hangUp}
    >
      <PhoneOff aria-hidden="true" size={20} className="shrink-0" />
      {!compact && (active ? copy.end : copy.cancel)}
    </button>
  );

  return (
    <>
      {/* Preserve the stream while moving between full and compact controls. */}
      <audio data-testid="voice-audio" ref={audio} autoPlay playsInline />
      {compact ? (
        <aside
          dir={dir}
          lang={lang}
          aria-label={copy.title}
          className="pointer-events-auto fixed top-[calc(env(safe-area-inset-top)+0.5rem)] left-1/2 z-[1400] flex max-w-[calc(100%-1rem)] -translate-x-1/2 items-center gap-1.5 rounded-3xl bg-slate-950 p-2 text-white shadow-xl"
        >
          <button
            type="button"
            ref={expand}
            aria-label={copy.expand}
            onClick={() => setCompactSince(null)}
            className={action + ' hover:bg-slate-800'}
          >
            <Maximize2 size={17} aria-hidden="true" />
            {duration}
          </button>
          {muteButton}
          {hangup}
        </aside>
      ) : (
        <Dialog.Root
          open
          onOpenChange={(open) => {
            if (!open) close();
          }}
        >
          <Dialog.Portal>
            <Dialog.Overlay className="fixed inset-0 z-[1400] bg-slate-950/60 backdrop-blur-sm" />
            <Dialog.Content
              dir={dir}
              lang={lang}
              data-testid="voice-call"
              data-phase={phase}
              onInteractOutside={(event) => event.preventDefault()}
              onOpenAutoFocus={(event) => {
                event.preventDefault();
                if (!opener.current && document.activeElement instanceof HTMLElement) {
                  opener.current = document.activeElement;
                }
                heading.current?.focus();
              }}
              onCloseAutoFocus={(event) => {
                const target = expand.current ?? opener.current;
                if (!target?.isConnected) return;
                event.preventDefault();
                target.focus({ preventScroll: true });
              }}
              className="fixed top-1/2 left-1/2 z-[1401] max-h-[92dvh] w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-[2rem] border border-white/15 bg-slate-950 p-5 text-center text-white shadow-2xl sm:p-6"
            >
              <div className="mb-5 flex min-h-11 items-center justify-between gap-2">
                <span className="flex items-center gap-2 text-sm font-bold text-amber-300">
                  <AudioLines aria-hidden="true" size={20} />
                  {name ? copy.title : copy.inApp}
                </span>
                {active && connectedAt !== null && !needsGesture && (
                  <button
                    type="button"
                    className={neutralStyle}
                    onClick={minimize}
                    aria-label={copy.minimize}
                  >
                    <Minimize2 size={18} aria-hidden="true" />
                  </button>
                )}
              </div>

              <div className="relative mx-auto mb-5 grid size-20 place-items-center rounded-full bg-slate-800 ring-4 ring-slate-900">
                {(incoming || phase === 'outgoing') && (
                  <span
                    className="absolute -inset-2 rounded-full border-2 border-amber-300/70 motion-safe:animate-pulse"
                    aria-hidden="true"
                  />
                )}
                <Avatar size={32} aria-hidden="true" className="text-amber-200" />
              </div>
              <Dialog.Title
                ref={heading}
                tabIndex={-1}
                className="text-xl font-bold wrap-anywhere outline-none"
              >
                <bdi>{name ?? copy.title}</bdi>
              </Dialog.Title>
              <Dialog.Description
                aria-live="polite"
                className="mt-2 text-base leading-relaxed text-slate-200"
              >
                {active && muted ? copy.muted : status}
              </Dialog.Description>
              {duration && <div className="mt-2 text-lg">{duration}</div>}
              {!ended && (
                <p className="mt-2 text-sm leading-relaxed text-slate-300">{copy.private}</p>
              )}
              {needsGesture && (
                <button
                  data-testid="voice-hear"
                  type="button"
                  onClick={play}
                  className={action + ' mt-4 w-full bg-amber-300 text-slate-950 hover:bg-amber-200'}
                >
                  <Volume2 size={18} aria-hidden="true" />
                  {copy.hear}
                </button>
              )}
              <div
                className={
                  'mt-6 grid gap-3 ' + (active || incoming ? 'grid-cols-2' : 'grid-cols-1')
                }
              >
                {incoming ? (
                  <>
                    <button
                      key="decline"
                      type="button"
                      className={hangupStyle}
                      data-testid="voice-decline"
                      onClick={call.decline}
                    >
                      <PhoneOff aria-hidden="true" size={20} />
                      {copy.decline}
                    </button>
                    <button
                      key="answer"
                      type="button"
                      className={action + ' bg-emerald-700 text-white hover:bg-emerald-800'}
                      data-testid="voice-accept"
                      onClick={call.accept}
                    >
                      <Phone aria-hidden="true" size={20} />
                      {copy.accept}
                    </button>
                  </>
                ) : ended ? (
                  <button
                    type="button"
                    className={neutralStyle}
                    data-testid="voice-dismiss"
                    onClick={call.dismiss}
                  >
                    {copy.close}
                  </button>
                ) : (
                  <>
                    {muteButton}
                    {hangup}
                  </>
                )}
              </div>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      )}
    </>
  );
}
