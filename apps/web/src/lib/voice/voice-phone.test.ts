import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VoiceAck, VoiceCommand, VoiceEvent } from '@homeservicemarketplace/contracts';
import { AUTH_BOUNDARY_KEY } from '../auth-session-boundary';
import { TECHNICAL_FAILURE_EVENT } from '../technical/technical-events';
import { VoicePhone } from './voice-phone';

const { credentials, subscribe } = vi.hoisted(() => ({ credentials: vi.fn(), subscribe: vi.fn() }));
vi.mock('../api', () => ({ api: { get: credentials } }));
vi.mock('../realtime/socket-client', () => ({ subscribeRealtimeSocket: subscribe }));

class AudioTrack {
  kind = 'audio';
  enabled = true;
  onended?: () => void;
  stop = vi.fn();
}
class Stream {
  constructor(readonly tracks: AudioTrack[] = [new AudioTrack()]) {}
  getAudioTracks() {
    return this.tracks;
  }
  getTracks() {
    return this.tracks;
  }
}

const callId = 'c-1';
const conversationId = 'thread-1';
const incoming = { type: 'incoming', callId, conversationId, callerName: 'Alex' } as const;
const relay = { iceTransportPolicy: 'relay', iceServers: [{ urls: ['turns:media.example.test'] }] };
const sessions: FakePeer[] = [];

class FakePeer {
  constructor(readonly config: RTCConfiguration) {
    sessions.push(this);
  }
  connectionState = 'new';
  onconnectionstatechange?: () => void;
  ontrack?: (e: { track: AudioTrack }) => void;
  onicecandidate?: (e: { candidate: RTCIceCandidateInit }) => void;
  remoteDescription?: RTCSessionDescriptionInit;
  createOffer = async () => ({ type: 'offer', sdp: 'local-offer' });
  createAnswer = async () => ({ type: 'answer', sdp: 'local-answer' });
  setRemoteDescription = async (value: RTCSessionDescriptionInit) => {
    this.remoteDescription = value;
  };
  setLocalDescription = vi.fn();
  addTrack = vi.fn();
  addIceCandidate = vi.fn();
  close = vi.fn();

  connect() {
    this.connectionState = 'connected';
    this.onconnectionstatechange?.();
  }
}

class Channel {
  connected = true;
  timeout = vi.fn().mockReturnThis();
  emitWithAck = vi.fn(
    async (_event: string, _command: VoiceCommand): Promise<VoiceAck> => ({ ok: true, callId }),
  );
  private listeners = new Map<string, (event: unknown) => void>();
  on(event: string, fn: (event: unknown) => void) {
    this.listeners.set(event, fn);
  }
  off(event: string, fn: (event: unknown) => void) {
    if (this.listeners.get(event) === fn) this.listeners.delete(event);
  }
  receive(event: VoiceEvent) {
    this.listeners.get('voice.event')?.(event);
  }
  bookingChanged() {
    this.listeners.get('realtime.event')?.({ type: 'booking.status_changed' });
  }
  commands() {
    return this.emitWithAck.mock.calls.map(([, input]) => input);
  }
}

let socket: Channel;
let microphone: Stream;
let phone: VoicePhone;
let release: () => void;
let switchSocket: (socket: Channel | null) => void;
const capture = vi.fn();
const flush = () => vi.advanceTimersByTimeAsync(0);
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { resolve, promise };
}

beforeEach(() => {
  vi.useFakeTimers();
  sessions.length = 0;
  microphone = new Stream();
  capture.mockReset().mockResolvedValue(microphone);
  credentials.mockReset().mockResolvedValue({ data: relay });
  vi.stubGlobal('isSecureContext', true);
  vi.stubGlobal('RTCPeerConnection', FakePeer);
  vi.stubGlobal('MediaStream', Stream);
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: capture } });
  socket = new Channel();
  subscribe.mockImplementation((listen) => {
    switchSocket = listen;
    listen(socket);
    return () => {};
  });
  phone = new VoicePhone();
  release = phone.connect();
});

afterEach(() => {
  release();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function dial() {
  phone.start(conversationId);
  await flush();
  socket.receive({ type: 'accepted', callId });
  await flush();
  const peer = sessions[0];
  peer.connect();
  return peer;
}

describe('authenticated voice call lifecycle', () => {
  it.each(['failed', 'timeout', 'hangup'])(
    'reports only technical peer connection failures (%s)',
    async (mode) => {
      const observed = vi.fn();
      window.addEventListener(TECHNICAL_FAILURE_EVENT, observed);
      try {
        phone.start(conversationId);
        await flush();
        socket.receive({ type: 'accepted', callId });
        await flush();
        if (mode === 'timeout') await vi.advanceTimersByTimeAsync(32_000);
        else if (mode === 'hangup') phone.hangUp();
        else {
          sessions[0].connectionState = 'failed';
          sessions[0].onconnectionstatechange?.();
        }
        if (mode === 'hangup') expect(observed).not.toHaveBeenCalled();
        else {
          expect(observed).toHaveBeenCalledOnce();
          const report = (observed.mock.calls[0][0] as CustomEvent).detail;
          expect(report).toMatchObject({
            code: mode === 'failed' ? 'NETWORK_ERROR' : 'REQUEST_TIMEOUT',
            operation: 'voice_connection',
            route: '/voice',
          });
          expect(JSON.stringify(report)).not.toMatch(
            /thread-1|c-1|turns:|media.example|local-offer/u,
          );
        }
      } finally {
        window.removeEventListener(TECHNICAL_FAILURE_EVENT, observed);
      }
    },
  );

  it('only captures audio on explicit user action and never opens a peer until consent', async () => {
    socket.receive(incoming);
    expect(phone.snapshot()).toMatchObject({ phase: 'incoming', peerName: 'Alex' });
    expect(capture).not.toHaveBeenCalled();
    expect(credentials).not.toHaveBeenCalled();
    phone.decline();
    expect(socket.commands()).toEqual([{ type: 'decline', callId }]);
    phone.dismiss();
    phone.start(conversationId, 'Customer');
    phone.start('second-thread');
    await flush();
    expect(capture).toHaveBeenCalledTimes(1);
    expect(capture).toHaveBeenCalledWith({ audio: expect.any(Object), video: false });
    expect(credentials).toHaveBeenCalledWith(
      '/v1/voice/ice',
      expect.objectContaining({ params: { conversationId } }),
    );
    expect(microphone.tracks[0].enabled).toBe(false);
    expect(phone.snapshot().phase).toBe('outgoing');
    expect(sessions).toHaveLength(0);
    socket.receive({ type: 'accepted', callId: 'unrelated' });
    await vi.advanceTimersByTimeAsync(32_000);
    expect(phone.snapshot()).toMatchObject({ phase: 'ended', reason: 'no-answer' });
    expect(microphone.tracks[0].stop).toHaveBeenCalledOnce();
    expect(socket.commands().at(-1)).toEqual({ type: 'end', callId });
  });

  it('uses the server transport policy, handles early acceptance and trickled ICE, and mutes a live track', async () => {
    socket.emitWithAck.mockImplementationOnce(async () => {
      socket.receive({ type: 'accepted', callId });
      return { ok: true, callId };
    });
    phone.start(conversationId);
    await flush();
    const peer = sessions[0];
    expect(peer.config).toEqual(relay);
    expect(peer.addTrack).toHaveBeenCalledWith(microphone.tracks[0], microphone);
    expect(socket.commands()).toEqual([
      { type: 'start', conversationId },
      { type: 'offer', callId, sdp: 'local-offer' },
    ]);
    const ice = { candidate: 'candidate:one', sdpMid: '0', sdpMLineIndex: 0 };
    peer.onicecandidate?.({ candidate: ice });
    expect(socket.commands().at(-1)).toMatchObject({ type: 'ice', callId, ...ice });
    socket.receive({ type: 'ice', callId, ...ice });
    await flush();
    expect(peer.addIceCandidate).not.toHaveBeenCalled();
    socket.receive({ type: 'answer', callId, sdp: 'remote-answer' });
    await flush();
    expect(peer.addIceCandidate).toHaveBeenCalledWith(expect.objectContaining(ice));
    expect(peer.remoteDescription).toEqual({ type: 'answer', sdp: 'remote-answer' });
    const remote = new AudioTrack();
    peer.ontrack?.({ track: remote });
    peer.connect();
    expect(phone.snapshot().remoteStream?.getTracks()).toEqual([remote]);
    expect(phone.snapshot()).toMatchObject({ phase: 'active', connectedAt: Date.now() });
    phone.toggleMute();
    expect(microphone.tracks[0].enabled).toBe(false);
    phone.toggleMute();
    expect(microphone.tracks[0].enabled).toBe(true);
    phone.hangUp();
    expect(microphone.tracks[0].stop).toHaveBeenCalledOnce();
    expect(remote.stop).toHaveBeenCalledOnce();
    expect(peer.close).toHaveBeenCalledOnce();
    expect(phone.snapshot().remoteStream).toBeNull();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(socket.commands().at(-1)).toEqual({ type: 'end', callId });
  });

  it('answers on the accepting device only and handles offer before acceptance acknowledgement', async () => {
    socket.receive(incoming);
    socket.emitWithAck.mockImplementationOnce(async () => {
      socket.receive({ type: 'offer', callId, sdp: 'remote-offer' });
      return { ok: true, callId };
    });
    phone.accept();
    phone.accept();
    await flush();
    expect(socket.commands()).toEqual([
      { type: 'accept', callId },
      { type: 'answer', callId, sdp: 'local-answer' },
    ]);
    expect(sessions[0].remoteDescription).toEqual({ type: 'offer', sdp: 'remote-offer' });
    socket.receive({ type: 'ended', callId, reason: 'ENDED' });
    expect(sessions[0].close).toHaveBeenCalledOnce();
    expect(socket.commands()).toHaveLength(2);
  });

  it('releases a late microphone grant after another device answered', async () => {
    const late = deferred<Stream>();
    capture.mockReturnValueOnce(late.promise);
    socket.receive(incoming);
    phone.accept();
    socket.receive({ type: 'ended', callId, reason: 'ANSWERED_ELSEWHERE' });
    late.resolve(microphone);
    await flush();
    expect(microphone.tracks[0].stop).toHaveBeenCalledOnce();
    expect(socket.commands()).toHaveLength(0);
    expect(phone.snapshot().reason).toBe('answered-elsewhere');
  });

  it('does not decline an unanswered invitation on behalf of another tab', async () => {
    socket.receive(incoming);
    await vi.advanceTimersByTimeAsync(32_000);
    expect(phone.snapshot().reason).toBe('no-answer');
    expect(socket.commands()).toHaveLength(0);
    expect(capture).not.toHaveBeenCalled();
  });

  it('retires a call whose start acknowledgement arrives after cancellation', async () => {
    const late = deferred<VoiceAck>();
    socket.emitWithAck.mockReturnValueOnce(late.promise);
    phone.start(conversationId);
    await flush();
    phone.hangUp();
    late.resolve({ ok: true, callId });
    await flush();
    expect(socket.commands().at(-1)).toEqual({ type: 'end', callId });
    expect(phone.snapshot().phase).toBe('ended');
    expect(sessions).toHaveLength(0);
  });

  it('revalidates immediately on booking events and periodically, closing if permission is revoked', async () => {
    const peer = await dial();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(socket.commands().at(-1)).toEqual({ type: 'heartbeat', callId });
    socket.emitWithAck.mockResolvedValueOnce({ ok: false, code: 'FORBIDDEN' });
    socket.bookingChanged();
    socket.bookingChanged();
    await flush();
    expect(socket.commands().filter((x) => x.type === 'heartbeat')).toHaveLength(2);
    expect(peer.close).toHaveBeenCalledOnce();
    expect(microphone.tracks[0].stop).toHaveBeenCalledOnce();
    expect(phone.snapshot().reason).toBe('forbidden');
  });

  it('closes the media connection if a heartbeat does not receive an acknowledgement', async () => {
    const peer = await dial();
    socket.emitWithAck.mockRejectedValueOnce(new Error('timeout'));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(phone.snapshot().reason).toBe('unavailable');
    expect(peer.close).toHaveBeenCalledOnce();
    expect(microphone.tracks[0].stop).toHaveBeenCalledOnce();
  });

  it('purges peer information on a change of identity in another tab', async () => {
    const peer = await dial();
    window.dispatchEvent(new StorageEvent('storage', { key: 'other' }));
    expect(phone.snapshot().phase).toBe('active');
    window.dispatchEvent(new StorageEvent('storage', { key: AUTH_BOUNDARY_KEY }));
    expect(phone.snapshot()).toMatchObject({ phase: 'idle', conversationId: null, peerName: null });
    expect(peer.close).toHaveBeenCalledOnce();
    expect(microphone.tracks[0].stop).toHaveBeenCalledOnce();
  });

  it.each([
    'socket',
    'pagehide',
    'auth:session-expired',
    'auth:credentials-reset',
    'unmount',
    'device',
  ])('releases the peer and microphone on %s', async (mode) => {
    const peer = await dial();
    if (mode === 'socket') switchSocket(null);
    else if (mode === 'device') microphone.tracks[0].onended?.();
    else if (mode === 'unmount') release();
    else window.dispatchEvent(new Event(mode));
    expect(peer.close).toHaveBeenCalledOnce();
    expect(microphone.tracks[0].stop).toHaveBeenCalledOnce();
    if (mode === 'socket') {
      expect(phone.snapshot()).toMatchObject({ ready: false, phase: 'ended', reason: 'offline' });
      socket.receive(incoming);
      expect(phone.snapshot().phase).toBe('ended');
    }
  });

  it.each([
    ['VOICE_RELAY_REQUIRED', 'relay-required'],
    ['VOICE_RELAY_UNAVAILABLE', 'relay-unavailable'],
  ])('does not send an invitation after capture denial or %s', async (reason, expected) => {
    capture.mockRejectedValueOnce(new DOMException('sensitive device', 'NotAllowedError'));
    phone.start(conversationId);
    await flush();
    expect(phone.snapshot().reason).toBe('microphone-denied');
    credentials.mockRejectedValueOnce({
      response: { status: 503, data: { error: { details: { reason } } } },
    });
    phone.start(conversationId);
    await flush();
    expect(phone.snapshot().reason).toBe(expected);
    expect(microphone.tracks[0].stop).toHaveBeenCalledOnce();
    expect(socket.commands()).toHaveLength(0);
  });

  it('skips capture when unsupported or disconnected and never accepts a denied call', async () => {
    vi.stubGlobal('isSecureContext', false);
    const unsupported = new VoicePhone();
    unsupported.start(conversationId);
    expect(unsupported.snapshot().reason).toBe('unsupported');
    switchSocket(null);
    phone.start(conversationId);
    expect(phone.snapshot().reason).toBe('offline');
    expect(capture).not.toHaveBeenCalled();
    switchSocket(socket);
    socket.emitWithAck.mockResolvedValueOnce({ ok: false, code: 'BUSY' });
    phone.start(conversationId);
    await flush();
    expect(phone.snapshot().reason).toBe('busy');
    expect(microphone.tracks[0].stop).toHaveBeenCalledOnce();
    expect(sessions).toHaveLength(0);
  });
});
