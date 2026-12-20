import { useLayoutEffect } from 'react';
import { setVoiceBusy } from '../../../lib/auth-access-window';
import { useVoiceCalls } from '../../../lib/voice/use-voice-calls';
import { idleControls, type VoiceCallControls } from './useVoiceCall';
import { VoiceCallSurface } from './VoiceCallSurface';

export default function VoiceSession({
  publish,
}: {
  publish: (controls: VoiceCallControls) => void;
}) {
  const calls = useVoiceCalls(true);
  const { phase, supported, ready, start } = calls;
  const available = supported && ready;
  const busy = phase !== 'idle' && phase !== 'ended';

  useLayoutEffect(() => {
    setVoiceBusy(busy);
    return () => setVoiceBusy(false);
  }, [busy]);

  useLayoutEffect(() => {
    publish({
      available,
      supported,
      busy,
      startCall({ conversationId, participantName }) {
        if (available && !busy) start(conversationId, participantName);
      },
    });
    return () => publish(idleControls);
  }, [available, supported, busy, start, publish]);

  return phase === 'idle' ? null : <VoiceCallSurface call={calls} />;
}
