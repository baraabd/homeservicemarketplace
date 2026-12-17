import { createContext, useContext } from 'react';

export interface VoiceCallControls {
  available: boolean;
  supported: boolean;
  busy: boolean;
  startCall(peer: { conversationId: string; participantName: string }): void;
}

export const idleControls: VoiceCallControls = {
  available: false,
  supported: true,
  busy: false,
  startCall: () => {},
};

export const VoiceCallContext = createContext(idleControls);

export function useVoiceCall() {
  return useContext(VoiceCallContext);
}
