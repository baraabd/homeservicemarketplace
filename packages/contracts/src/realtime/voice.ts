/** Ephemeral Socket.IO signaling. Never persist these as chat or replay events.
 * Participants are resolved from the conversation, never from a client-supplied user id. */
export type VoiceSignal =
  | { type: 'offer' | 'answer'; callId: string; sdp: string }
  | {
      type: 'ice';
      callId: string;
      candidate: string;
      sdpMid?: string | null;
      sdpMLineIndex?: number | null;
      usernameFragment?: string | null;
    };

export type VoiceCommand =
  | { type: 'start'; conversationId: string }
  | { type: 'accept'; callId: string }
  | { type: 'decline'; callId: string }
  | { type: 'end'; callId: string }
  | { type: 'heartbeat'; callId: string }
  | VoiceSignal;

export type VoiceEndReason =
  | 'DECLINED'
  | 'ENDED'
  | 'UNAVAILABLE'
  | 'TIMEOUT'
  | 'ANSWERED_ELSEWHERE'
  | 'FORBIDDEN'
  | 'DISCONNECTED';

export type VoiceEvent =
  | { type: 'incoming'; callId: string; conversationId: string; callerName: string }
  | { type: 'accepted'; callId: string }
  | { type: 'ended'; callId: string; reason: VoiceEndReason }
  | VoiceSignal;

export type VoiceAck =
  | { ok: true; callId: string }
  | {
      ok: false;
      code: 'UNAVAILABLE' | 'BUSY' | 'FORBIDDEN' | 'RATE_LIMITED' | 'INVALID' | 'NOT_ACTIVE';
    };

export interface VoiceIceResponse {
  iceServers: { urls: string[]; username?: string; credential?: string }[];
  iceTransportPolicy: 'all' | 'relay';
}
