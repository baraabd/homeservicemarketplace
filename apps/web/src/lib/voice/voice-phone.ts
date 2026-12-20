import type {
  RealtimeEvent,
  VoiceAck,
  VoiceCommand,
  VoiceEndReason,
  VoiceEvent,
} from '@homeservicemarketplace/contracts';
import type { Socket } from 'socket.io-client';

import { AUTH_BOUNDARY_KEY } from '../auth-session-boundary';
import { observeDirectTransport } from '../direct-transport';
import { subscribeRealtimeSocket } from '../realtime/socket-client';
import {
  prepareVoice,
  type PreparedVoice,
  supportsVoice,
  VoiceMediaError,
  VoicePeer,
} from './voice-media';

export type VoiceReason =
  | 'unsupported'
  | 'offline'
  | 'busy'
  | 'unavailable'
  | 'relay-required'
  | 'relay-unavailable'
  | 'forbidden'
  | 'microphone-denied'
  | 'microphone-unavailable'
  | 'declined'
  | 'no-answer'
  | 'failed'
  | 'ended'
  | 'answered-elsewhere';

export interface VoiceSnapshot {
  supported: boolean;
  ready: boolean;
  phase: 'idle' | 'preparing' | 'outgoing' | 'incoming' | 'connecting' | 'active' | 'ended';
  conversationId: string | null;
  peerName: string | null;
  muted: boolean;
  connectedAt: number | null;
  reason: VoiceReason | null;
  remoteStream: MediaStream | null;
}

const idle = {
  phase: 'idle',
  conversationId: null,
  peerName: null,
  muted: false,
  connectedAt: null,
  reason: null,
  remoteStream: null,
} as const;

const endReasons: Record<VoiceEndReason, VoiceReason> = {
  DECLINED: 'declined',
  ENDED: 'ended',
  UNAVAILABLE: 'unavailable',
  TIMEOUT: 'no-answer',
  ANSWERED_ELSEWHERE: 'answered-elsewhere',
  FORBIDDEN: 'forbidden',
  DISCONNECTED: 'offline',
};

const rejections: Record<Extract<VoiceAck, { ok: false }>['code'], VoiceReason> = {
  UNAVAILABLE: 'unavailable',
  BUSY: 'busy',
  FORBIDDEN: 'forbidden',
  RATE_LIMITED: 'unavailable',
  INVALID: 'failed',
  NOT_ACTIVE: 'ended',
};

interface Call {
  socket: Socket;
  conversationId: string;
  caller: boolean;
  id?: string;
  controller: AbortController;
  deadline?: ReturnType<typeof setTimeout>;
  heartbeat?: ReturnType<typeof setInterval>;
  checking?: boolean;
  media?: PreparedVoice;
  peer?: VoicePeer;
  // A fast peer can answer before the corresponding Socket.IO acknowledgement.
  pending: VoiceEvent[];
  accepting?: boolean;
}

async function command(socket: Socket, input: VoiceCommand): Promise<VoiceAck> {
  if (!socket.connected) return { ok: false, code: 'UNAVAILABLE' };
  const transport = observeDirectTransport('realtime_delivery');
  try {
    const ack: VoiceAck = await socket.timeout(5_000).emitWithAck('voice.command', input);
    if (ack?.ok === false) return ack;
    if (ack?.ok && ack.callId && (input.type === 'start' || input.callId === ack.callId))
      return ack;
    if (socket.connected) transport.report('NETWORK_ERROR');
  } catch {
    if (socket.connected) transport.report('REQUEST_TIMEOUT');
  }
  return { ok: false, code: 'UNAVAILABLE' };
}

/** One in-memory session per authenticated socket, independent of chat routing.
 * Every continuation checks its originating call, even on a rapid redial. */
export class VoicePhone {
  private socket: Socket | null = null;
  private call?: Call;
  private readonly listeners = new Set<() => void>();
  private state: VoiceSnapshot = { ...idle, ready: false, supported: supportsVoice() };

  snapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private update(patch: Partial<VoiceSnapshot>) {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }

  connect() {
    const setSocket = (socket: Socket | null) => {
      if (this.socket === socket) return;
      this.socket?.off('voice.event', this.receive);
      this.socket?.off('realtime.event', this.revalidate);
      const dropped = Boolean(this.call && !socket);
      if (this.call) this.finish(this.call, 'offline', false);
      this.socket = socket;
      socket?.on('voice.event', this.receive);
      socket?.on('realtime.event', this.revalidate);
      this.update({
        ...idle,
        ready: Boolean(socket),
        ...(dropped && { phase: 'ended', reason: 'offline' }),
      });
    };
    const unbind = subscribeRealtimeSocket(setSocket);
    const leave = () => {
      if (this.call) this.finish(this.call, 'ended', this.state.phase !== 'incoming');
    };
    const resetIdentity = () => {
      leave();
      setSocket(null);
    };
    const identityChanged = (event: StorageEvent) => {
      if (event.key === AUTH_BOUNDARY_KEY) resetIdentity();
    };
    window.addEventListener('pagehide', leave);
    window.addEventListener('auth:session-expired', resetIdentity);
    window.addEventListener('auth:credentials-reset', resetIdentity);
    window.addEventListener('storage', identityChanged);
    return () => {
      window.removeEventListener('pagehide', leave);
      window.removeEventListener('auth:session-expired', resetIdentity);
      window.removeEventListener('auth:credentials-reset', resetIdentity);
      window.removeEventListener('storage', identityChanged);
      unbind();
      resetIdentity();
    };
  }

  private begin(conversationId: string, peerName: string | null, id?: string) {
    if (this.call) return;
    if (!this.state.supported || !this.socket?.connected) {
      this.update({
        ...idle,
        phase: 'ended',
        reason: !this.state.supported ? 'unsupported' : 'offline',
      });
      return;
    }
    const call: Call = {
      socket: this.socket,
      conversationId,
      id,
      caller: !id,
      pending: [],
      controller: new AbortController(),
    };
    this.call = call;
    this.update({ ...idle, conversationId, peerName, phase: id ? 'incoming' : 'preparing' });
    this.deadline(call, id ? 'no-answer' : 'failed');
    if (!id) void this.prepare(call);
  }

  start = (conversationId: string, peerName?: string) => {
    this.begin(conversationId, peerName ?? null);
  };

  accept = () => {
    if (!this.call || this.state.phase !== 'incoming') return;
    this.update({ phase: 'preparing' });
    void this.prepare(this.call);
  };

  decline = () => {
    if (this.call && this.state.phase === 'incoming') this.finish(this.call, 'declined');
  };

  hangUp = () => {
    if (this.call) this.finish(this.call, 'ended');
  };

  dismiss = () => {
    if (!this.call) this.update(idle);
  };

  toggleMute = () => {
    if (!this.call?.peer || !this.call.media) return;
    const muted = !this.state.muted;
    for (const track of this.call.media.stream.getAudioTracks()) track.enabled = !muted;
    this.update({ muted });
  };

  private deadline(call: Call, reason: VoiceReason, onTimeout?: () => void) {
    clearTimeout(call.deadline);
    // An unanswered tab should not decline on behalf of other devices.
    call.deadline = setTimeout(() => {
      if (call !== this.call) return;
      onTimeout?.();
      this.finish(call, reason, call.caller || !!call.accepting);
    }, 32_000);
  }

  private async prepare(call: Call) {
    try {
      call.media = await prepareVoice(call.conversationId, call.controller.signal, () => {
        this.finish(call, 'microphone-unavailable');
      });
    } catch (error) {
      this.finish(call, error instanceof VoiceMediaError ? error.reason : 'failed');
      return;
    }
    if (this.call !== call) return;
    call.accepting = !call.caller;
    const ack = await command(
      call.socket,
      call.id
        ? { type: 'accept', callId: call.id }
        : { type: 'start', conversationId: call.conversationId },
    );
    if (this.call !== call) {
      if (ack.ok) void command(call.socket, { type: 'end', callId: ack.callId });
      return;
    }
    if (!ack.ok) return this.finish(call, rejections[ack.code] ?? 'failed', false);
    call.id = ack.callId;
    if (call.caller) {
      this.update({ phase: 'outgoing' });
      this.deadline(call, 'no-answer');
    } else {
      this.negotiate(call, ack.callId);
    }
    for (const event of call.pending.splice(0)) {
      if (call === this.call) this.receive(event);
    }
  }

  private receive = (event: VoiceEvent) => {
    if (!event?.callId || !this.socket?.connected) return;
    if (event.type === 'incoming') {
      this.begin(event.conversationId, event.callerName || null, event.callId);
      return;
    }
    const call = this.call;
    if (!call || (call.id && call.id !== event.callId)) return;
    if (event.type === 'ended' && call.id)
      return this.finish(call, endReasons[event.reason] ?? 'ended', false);
    if (this.state.phase === 'preparing') {
      if (call.media && call.pending.length < 64) call.pending.push(event);
      return;
    }
    if (event.type === 'accepted') {
      if (call.caller && this.state.phase === 'outgoing') this.negotiate(call, event.callId);
    } else if (event.type === 'ice' || event.type === 'offer' || event.type === 'answer') {
      call.peer?.receive(event);
    }
  };

  // Lifecycle events are hints only. Ask the server about this call, never
  // trust a different job's event to terminate the current conversation.
  private revalidate = (event: RealtimeEvent) => {
    if (
      this.call &&
      [
        'booking.status_changed',
        'bid.status_changed',
        'bid.accepted',
        'provider.status_changed',
      ].includes(event?.type)
    ) {
      void this.heartbeat(this.call);
    }
  };

  private async heartbeat(call: Call) {
    if (call !== this.call || !call.id || call.checking || (!call.caller && !call.peer)) return;
    call.checking = true;
    const ack = await command(call.socket, { type: 'heartbeat', callId: call.id });
    call.checking = false;
    if (!ack.ok) this.finish(call, rejections[ack.code] ?? 'failed');
  }

  private negotiate(call: Call, callId: string) {
    if (!call.media) return;
    const transport = observeDirectTransport('voice_connection', call.controller.signal);
    const failed = () => {
      if (call !== this.call) return;
      transport.report('NETWORK_ERROR');
      this.finish(call, 'failed');
    };
    this.update({ phase: 'connecting' });
    this.deadline(call, 'failed', () => transport.report('REQUEST_TIMEOUT'));
    const send = async (input: VoiceCommand) => {
      if (call !== this.call) return;
      const ack = await command(call.socket, input);
      if (!ack.ok) this.finish(call, rejections[ack.code] ?? 'failed');
    };
    // Never continue a direct media session without a live, authorized lease.
    call.heartbeat = setInterval(() => void this.heartbeat(call), 10_000);
    try {
      call.peer = new VoicePeer(
        callId,
        call.caller,
        call.media,
        {
          send,
          stream: (remoteStream) => {
            if (call === this.call) this.update({ remoteStream });
          },
          connected: () => {
            if (call !== this.call) return;
            clearTimeout(call.deadline);
            this.update({ phase: 'active', connectedAt: this.state.connectedAt ?? Date.now() });
          },
          failed,
        },
        call.controller.signal,
      );
    } catch {
      failed();
    }
  }

  private finish(call: Call, reason: VoiceReason, notify = true) {
    if (call !== this.call) return;
    this.call = undefined;
    clearTimeout(call.deadline);
    clearInterval(call.heartbeat);
    call.controller.abort();
    for (const track of this.state.remoteStream?.getTracks() ?? []) track.stop();
    if (notify && call.id) {
      const type = call.caller || call.accepting ? 'end' : 'decline';
      void command(call.socket, { type, callId: call.id });
    }
    this.update({ phase: 'ended', reason, muted: false, remoteStream: null });
  }
}
