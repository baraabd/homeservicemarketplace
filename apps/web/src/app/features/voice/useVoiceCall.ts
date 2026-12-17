import { createContext, useContext } from 'react';

export interface VoiceCallControls {
  available: boolean;
  supported: boolean;
  busy: boolean;
  startCall(peer: { conversationId: string; participantName: string }): void;
}

export const VoiceCallContext = createContext<VoiceCallControls>({
  available: false,
  supported: true,
  busy: false,
  startCall: () => {},
});

export function useVoiceCall() {
  return useContext(VoiceCallContext);
}
