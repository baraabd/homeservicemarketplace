import { useEffect, useRef, useState } from 'react';
import { triggerNotificationUX } from '../../../lib/realtime/notification-ux';
import type { VoiceCalls } from '../../../lib/voice/use-voice-calls';

async function playStream(
  element: HTMLAudioElement,
  stream: MediaStream,
  reportBlock: (stream: MediaStream | null) => void,
) {
  try {
    await element.play();
    if (element.srcObject === stream) reportBlock(null);
  } catch {
    // A late rejection from a detached stream must not affect the next call.
    if (element.srcObject === stream) reportBlock(stream);
  }
}

export function useCallAudio({ phase, remoteStream }: VoiceCalls) {
  const audio = useRef<HTMLAudioElement>(null);
  const [blocked, setBlocked] = useState<MediaStream | null>(null);

  useEffect(() => {
    if (phase !== 'incoming' && phase !== 'outgoing') return;
    const ring = () => {
      // Reuse the app's sound preference and avoid queued tones before a gesture.
      if (navigator.userActivation?.hasBeenActive === false) return;
      triggerNotificationUX({ vibration: phase === 'incoming' });
    };
    ring();
    const timer = window.setInterval(ring, 3200);
    return () => window.clearInterval(timer);
  }, [phase]);

  function play() {
    if (audio.current && remoteStream) void playStream(audio.current, remoteStream, setBlocked);
  }

  useEffect(() => {
    const element = audio.current;
    if (!element || !remoteStream) return;
    element.srcObject = remoteStream;
    void playStream(element, remoteStream, setBlocked);
    return () => {
      element.pause();
      element.srcObject = null;
    };
  }, [remoteStream]);

  return { audio, play, needsGesture: Boolean(remoteStream && blocked === remoteStream) };
}
