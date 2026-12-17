import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { VoicePhone, type VoiceSnapshot } from './voice-phone';
export type { VoiceReason } from './voice-phone';

export interface VoiceCalls extends VoiceSnapshot {
  start(conversationId: string, peerName?: string): void;
  accept(): void;
  decline(): void;
  hangUp(): void;
  toggleMute(): void;
  dismiss(): void;
}

export function useVoiceCalls(enabled: boolean): VoiceCalls {
  const [phone] = useState(() => new VoicePhone());
  const state = useSyncExternalStore(phone.subscribe, phone.snapshot);
  useEffect(() => (enabled ? phone.connect() : undefined), [enabled, phone]);
  return useMemo(
    () => ({
      ...state,
      start: phone.start,
      accept: phone.accept,
      decline: phone.decline,
      hangUp: phone.hangUp,
      toggleMute: phone.toggleMute,
      dismiss: phone.dismiss,
    }),
    [phone, state],
  );
}
