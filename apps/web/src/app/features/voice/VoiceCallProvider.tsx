import { useMemo, type ReactNode } from 'react';
import { useVoiceCalls } from '../../../lib/voice/use-voice-calls';
import { VoiceCallContext, type VoiceCallControls } from './useVoiceCall';
import { VoiceCallSurface } from './VoiceCallSurface';

export function VoiceCallProvider({
  enabled,
  children,
}: {
  enabled: boolean;
  children: ReactNode;
}) {
  const calls = useVoiceCalls(enabled);
  const { phase, supported, ready, start } = calls;
  const available = enabled && supported && ready;
  const busy = enabled && phase !== 'idle' && phase !== 'ended';
  const controls = useMemo<VoiceCallControls>(
    () => ({
      available,
      supported,
      busy,
      startCall({ conversationId, participantName }) {
        if (available && !busy) start(conversationId, participantName);
      },
    }),
    [available, supported, busy, start],
  );

  return (
    <VoiceCallContext.Provider value={controls}>
      {children}
      {enabled && phase !== 'idle' && <VoiceCallSurface call={calls} />}
    </VoiceCallContext.Provider>
  );
}
