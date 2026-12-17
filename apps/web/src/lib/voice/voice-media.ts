import type { VoiceIceResponse, VoiceSignal } from '@homeservicemarketplace/contracts';
import { api } from '../api';

export function supportsVoice(): boolean {
  return (
    globalThis.isSecureContext === true &&
    typeof globalThis.RTCPeerConnection === 'function' &&
    typeof globalThis.navigator?.mediaDevices?.getUserMedia === 'function'
  );
}

interface PeerEvents {
  send(signal: VoiceSignal): void;
  connected(): void;
  stream(remote: MediaStream): void;
  failed(): void;
}

export class VoiceMediaError extends Error {
  constructor(
    readonly reason:
      | 'microphone-denied'
      | 'microphone-unavailable'
      | 'forbidden'
      | 'unavailable'
      | 'relay-required'
      | 'relay-unavailable',
  ) {
    super(reason);
  }
}

// A permission dialog can outlive the call. A late grant must release the
// microphone immediately, without attaching media to a new call or account.
async function microphone(signal: AbortSignal, interrupted: () => void): Promise<MediaStream> {
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true },
      video: false,
    });
  } catch (error) {
    const name = (error as { name?: string })?.name;
    throw new VoiceMediaError(
      name === 'NotAllowedError' || name === 'SecurityError'
        ? 'microphone-denied'
        : 'microphone-unavailable',
    );
  }
  const release = () => {
    for (const track of stream.getTracks()) {
      track.onended = null;
      track.stop();
    }
  };
  if (signal.aborted || !stream.getAudioTracks().length) {
    release();
    throw new VoiceMediaError('microphone-unavailable');
  }
  signal.addEventListener('abort', release, { once: true });
  for (const track of stream.getAudioTracks()) {
    track.enabled = false;
    track.onended = interrupted;
  }
  return stream;
}

async function iceConfiguration(conversationId: string, signal: AbortSignal) {
  try {
    const { data } = await api.get<VoiceIceResponse>('/v1/voice/ice', {
      params: { conversationId },
      signal,
      timeout: 8_000,
    });
    const { iceServers, iceTransportPolicy } = data;
    if (!Array.isArray(iceServers) || !['all', 'relay'].includes(iceTransportPolicy))
      throw new VoiceMediaError('unavailable');
    if (iceTransportPolicy === 'relay' && !iceServers.length)
      throw new VoiceMediaError('relay-required');
    return { iceServers, iceTransportPolicy };
  } catch (error) {
    if (error instanceof VoiceMediaError) throw error;
    const response = (
      error as {
        response?: { status?: number; data?: { error?: { details?: { reason?: string } } } };
      }
    )?.response;
    const status = response?.status;
    if (status === 503 && response?.data?.error?.details?.reason === 'VOICE_RELAY_REQUIRED')
      throw new VoiceMediaError('relay-required');
    if (status === 503 && response?.data?.error?.details?.reason === 'VOICE_RELAY_UNAVAILABLE')
      throw new VoiceMediaError('relay-unavailable');
    throw new VoiceMediaError(status === 403 || status === 404 ? 'forbidden' : 'unavailable');
  }
}

/** Called only from the user's start/accept gesture. Configuration is per-call,
 * never cached, and a rejected relay cannot silently switch to a direct path. */
export async function prepareVoice(
  conversationId: string,
  signal: AbortSignal,
  interrupted: () => void,
) {
  const [stream, config] = await Promise.all([
    microphone(signal, interrupted),
    iceConfiguration(conversationId, signal),
  ]);
  return { stream, config };
}

export type PreparedVoice = Awaited<ReturnType<typeof prepareVoice>>;

export class VoicePeer {
  private readonly peer: RTCPeerConnection;
  private readonly pending: RTCIceCandidateInit[] = [];
  private readonly events: PeerEvents;
  private receiving = Promise.resolve();
  private disconnectTimer?: ReturnType<typeof setTimeout>;
  private closed = false;

  constructor(
    private readonly callId: string,
    private readonly caller: boolean,
    media: PreparedVoice,
    events: PeerEvents,
    signal: AbortSignal,
  ) {
    this.events = events;
    const peer = new RTCPeerConnection(media.config);
    this.peer = peer;
    signal.addEventListener('abort', () => this.close(), { once: true });
    peer.onicecandidate = ({ candidate }) => {
      if (!candidate?.candidate || this.closed) return;
      const { candidate: value, sdpMid, sdpMLineIndex, usernameFragment } = candidate;
      events.send({
        type: 'ice',
        callId,
        candidate: value,
        sdpMid,
        sdpMLineIndex,
        usernameFragment,
      });
    };
    peer.ontrack = ({ track }) => {
      if (this.closed || track.kind !== 'audio') return;
      events.stream(new MediaStream([track]));
    };
    peer.onconnectionstatechange = () => {
      clearTimeout(this.disconnectTimer);
      if (peer.connectionState === 'connected') events.connected();
      if (peer.connectionState === 'failed' || peer.connectionState === 'closed') events.failed();
      if (peer.connectionState === 'disconnected') {
        this.disconnectTimer = setTimeout(() => events.failed(), 8_000);
      }
    };
    for (const track of media.stream.getAudioTracks()) {
      track.enabled = true;
      peer.addTrack(track, media.stream);
    }
    if (caller) void this.describe('offer').catch(events.failed);
  }

  private async describe(type: 'offer' | 'answer') {
    const peer = this.peer;
    const description = type === 'offer' ? await peer.createOffer() : await peer.createAnswer();
    if (this.closed) return;
    await peer.setLocalDescription(description);
    if (!this.closed && description.sdp)
      this.events.send({ type, callId: this.callId, sdp: description.sdp });
  }

  receive(signal: VoiceSignal) {
    // Socket delivery is ordered. Browser SDP/ICE operations are asynchronous.
    this.receiving = this.receiving.then(() => this.apply(signal)).catch(this.events.failed);
  }

  private async apply(signal: VoiceSignal) {
    if (this.closed) return;
    if (signal.type === 'ice') {
      const { candidate, sdpMid, sdpMLineIndex, usernameFragment } = signal;
      const ice = { candidate, sdpMid, sdpMLineIndex, usernameFragment };
      if (this.peer.remoteDescription) await this.peer.addIceCandidate(ice);
      else if (this.pending.length < 64) this.pending.push(ice);
      return;
    }
    if (signal.type !== (this.caller ? 'answer' : 'offer') || this.peer.remoteDescription) return;
    await this.peer.setRemoteDescription({ type: signal.type, sdp: signal.sdp });
    for (const ice of this.pending.splice(0)) {
      if (this.closed) return;
      await this.peer.addIceCandidate(ice);
    }
    if (!this.closed && !this.caller) await this.describe('answer');
  }

  private close() {
    this.closed = true;
    clearTimeout(this.disconnectTimer);
    this.pending.length = 0;
    this.peer.onicecandidate = null;
    this.peer.ontrack = null;
    this.peer.onconnectionstatechange = null;
    this.peer.close();
  }
}
