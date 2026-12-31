import { useEffect, useRef, useState } from 'react';
import { Mic, Square, X } from 'lucide-react';

// Both the standard and prefixed browser APIs implement this one-shot subset.
// Keep audio out of the application, telemetry, history and storage.
interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: (event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
  onerror: (event: { error: string }) => void;
  onend: () => void;
  start: () => void;
  abort: () => void;
}
type SpeechWindow = Window & {
  SpeechRecognition?: new () => Recognition;
  webkitSpeechRecognition?: new () => Recognition;
};

function recognizer() {
  if (typeof window === 'undefined' || window.isSecureContext === false) return;
  const browser = window as SpeechWindow;
  return browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
}

type State = 'idle' | 'consent' | 'listening' | 'denied' | 'failed';

export function VoiceSearch({ ar, onText }: { ar: boolean; onText: (text: string) => void }) {
  const [state, setState] = useState<State>('idle');
  const current = useRef<Recognition | null>(null);
  const Speech = recognizer();
  useEffect(() => {
    const cancel = () => {
      const session = current.current;
      current.current = null;
      session?.abort();
    };
    const pause = () => {
      if (document.hidden && current.current) {
        cancel();
        setState('idle');
      }
    };
    document.addEventListener('visibilitychange', pause);
    return () => {
      document.removeEventListener('visibilitychange', pause);
      cancel();
    };
  }, []);
  if (!Speech) return null;

  function finish(state: State) {
    const session = current.current;
    current.current = null;
    setState(state);
    session?.abort();
  }

  function listen() {
    if (!Speech || current.current) return;
    try {
      const session = new Speech();
      current.current = session;
      session.continuous = false;
      session.interimResults = false;
      session.lang = ar ? 'ar-SY' : 'en-US';
      session.onend = () => {
        if (current.current !== session) return;
        current.current = null;
        setState('failed');
      };
      session.onerror = ({ error }) => {
        if (current.current !== session) return;
        current.current = null;
        setState(['not-allowed', 'service-not-allowed'].includes(error) ? 'denied' : 'failed');
      };
      session.onresult = ({ results }) => {
        if (current.current !== session) return;
        const text = results[0]?.[0]?.transcript.trim();
        finish(text ? 'idle' : 'failed');
        if (text) onText(text);
      };
      setState('listening');
      session.start();
    } catch {
      finish('failed');
    }
  }

  const listening = state === 'listening';
  return (
    <>
      <button
        type="button"
        className="bm-voice"
        aria-label={
          listening
            ? ar
              ? 'إلغاء الإملاء'
              : 'Cancel dictation'
            : ar
              ? 'البحث الصوتي'
              : 'Voice search'
        }
        aria-expanded={state !== 'idle'}
        onClick={() => (state === 'idle' ? setState('consent') : finish('idle'))}
      >
        {listening ? <Square size={18} aria-hidden /> : <Mic size={20} aria-hidden />}
      </button>
      {state !== 'idle' && (
        <div
          className="bm-speech-panel"
          onKeyDown={(e) => {
            if (e.key === 'Escape') finish('idle');
          }}
        >
          <span role="status">
            {state === 'consent'
              ? ar
                ? 'قد يرسل المتصفّح صوتك إلى خدمة الإملاء. راجع النص قبل المتابعة.'
                : 'Your browser may send audio to its speech service. Review the text before continuing.'
              : listening
                ? ar
                  ? 'عم نسمعك… احكِ عن المشكلة.'
                  : 'Listening… Describe your problem.'
                : state === 'denied'
                  ? ar
                    ? 'الميكروفون غير متاح. اكتب المشكلة أو راجع إذن المتصفّح.'
                    : 'Microphone unavailable. Type instead or check browser permissions.'
                  : ar
                    ? 'تعذّر فهم الصوت. جرّب مجددًا أو اكتب المشكلة.'
                    : 'No speech recognized. Try again or type instead.'}
          </span>
          {state === 'consent' && (
            <button type="button" onClick={listen}>
              {ar ? 'بدء الإملاء' : 'Start dictation'}
            </button>
          )}
          <button
            type="button"
            onClick={() => finish('idle')}
            aria-label={ar ? 'إغلاق الإملاء' : 'Close dictation'}
          >
            <X size={18} aria-hidden />
          </button>
        </div>
      )}
    </>
  );
}
