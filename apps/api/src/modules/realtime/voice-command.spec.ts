import { randomUUID } from 'node:crypto';
import { parseVoiceCommand, relayOnly } from './voice-command';

const callId = randomUUID();
const sdp = 'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111 0 8\r\na=mid:0\r\n';
const offer = { type: 'offer', callId, sdp } as const;
const host = 'candidate:123 1 udp 2122260223 192.0.2.1 50312 typ host generation 0';
const relay = 'candidate:456 1 UDP 16777215 198.51.100.1 59400 typ relay raddr 0.0.0.0 rport 0';
const ice = { type: 'ice', callId, candidate: host, sdpMid: '0', sdpMLineIndex: 0 } as const;

describe('voice signaling input', () => {
  it.each([
    { type: 'start', conversationId: 'booking_123-1' },
    { type: 'accept', callId },
    { type: 'decline', callId },
    { type: 'heartbeat', callId },
    { type: 'end', callId },
    offer,
    { ...offer, type: 'answer', sdp: sdp.replaceAll('\r\n', '\n') },
    ice,
    { ...ice, candidate: relay, usernameFragment: 'wRx5', sdpMid: null },
  ])('accepts $type with browser fields', (value) => {
    expect(parseVoiceCommand(value)).toEqual(value);
  });

  it.each([
    { type: 'start', conversationId: 'id', callerName: 'forged' },
    { type: 'start', conversationId: 'id', peerUserId: 'other' },
    { type: 'start', conversationId: '../other' },
    { type: 'accept', callId, socketId: 'other' },
    { type: 'heartbeat', callId: 'not-a-uuid' },
    { ...ice, candidate: host + '\r\nm=video' },
    { ...ice, candidate: 'candidate:' + '1'.repeat(2048) },
    { ...ice, sdpMLineIndex: 1 },
    { ...ice, sdpMid: '0\r\n' },
    { ...offer, sdp: 'v=0\r\n' },
    { ...offer, sdp: sdp.replace('UDP/TLS/RTP/SAVPF', 'RTP/AVP') },
    { ...offer, sdp: sdp + 'm=video 9 UDP/TLS/RTP/SAVPF 123' },
    { ...offer, sdp: sdp + 'm=application 9 UDP/DTLS/SCTP webrtc-datachannel' },
    { ...offer, sdp: sdp + 'm=audio 9 UDP/TLS/RTP/SAVPF 111' },
    { ...offer, sdp: sdp + 'a=sctp-port:5000' },
    { ...offer, sdp: sdp + 'a=x\rm=video' },
    { ...offer, sdp: sdp + 'a=x\0m=video' },
    { ...offer, sdp: sdp + 'a=x'.repeat(8192) },
  ])('rejects invalid $type (#%#)', (value) => {
    expect(parseVoiceCommand(value)).toBeUndefined();
  });

  it('checks both trickle and embedded ICE when relaying', () => {
    expect(relayOnly(offer)).toBe(true);
    expect(relayOnly({ ...ice, candidate: relay })).toBe(true);
    expect(relayOnly({ ...offer, sdp: sdp + 'a=' + relay })).toBe(true);
    expect(relayOnly(ice)).toBe(false);
    expect(relayOnly({ ...ice, candidate: host + ' typ relay' })).toBe(false);
    expect(relayOnly({ ...ice, candidate: host.replace('typ host', 'typ srflx') })).toBe(false);
    expect(relayOnly({ ...offer, sdp: sdp + 'a=' + relay + '\r\na=' + host })).toBe(false);
  });
});
