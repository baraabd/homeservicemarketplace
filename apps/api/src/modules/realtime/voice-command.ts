import type { VoiceCommand, VoiceSignal } from '@homeservicemarketplace/contracts';
import { z } from 'zod';

const callId = z.uuid();
const description = z
  .string()
  .max(24_576)
  .refine((value) => {
    // One WebRTC audio transceiver only. A second m-line (including application
    // data or video), legacy SCTP attributes and unencrypted RTP are forbidden.
    if (value.includes('\0') || /\r(?!\n)/u.test(value)) return false;
    const lines = value.split(/\r?\n/u);
    if (lines[0] !== 'v=0') return false;
    const media = lines.filter((line) => /^\s*m\s*=/iu.test(line));
    return (
      media.length === 1 &&
      /^m=audio [1-9]\d{0,4} UDP\/TLS\/RTP\/SAVPF(?: \d{1,3})+$/u.test(media[0]) &&
      !lines.some((line) => /^\s*a\s*=\s*(?:sctp|dcmap|dcsa)/iu.test(line))
    );
  });

const schema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('start'),
    conversationId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/u),
  }),
  z.strictObject({ type: z.enum(['accept', 'decline', 'end', 'heartbeat']), callId }),
  z.strictObject({ type: z.enum(['offer', 'answer']), callId, sdp: description }),
  z.strictObject({
    type: z.literal('ice'),
    callId,
    candidate: z
      .string()
      .max(2048)
      .regex(/^(?:candidate:[ -~]+)?$/u),
    sdpMid: z
      .string()
      .max(64)
      .regex(/^[!-~]+$/u)
      .nullish(),
    sdpMLineIndex: z.literal(0).nullish(),
    usernameFragment: z
      .string()
      .max(256)
      .regex(/^[!-~]+$/u)
      .nullish(),
  }),
]);

export function parseVoiceCommand(input: unknown): VoiceCommand | undefined {
  return schema.safeParse(input).data;
}

// The candidate type is the eighth ICE field. An extension containing
// "typ relay" must not disguise a host or server-reflexive candidate.
function relayCandidate(candidate: string): boolean {
  const fields = candidate.split(/ +/u);
  return fields[6] === 'typ' && fields[7] === 'relay' && !fields.includes('typ', 8);
}

export function relayOnly(signal: VoiceSignal): boolean {
  if (signal.type === 'ice') return !signal.candidate || relayCandidate(signal.candidate);
  return signal.sdp
    .split(/\r?\n/u)
    .every(
      (line) =>
        !/^\s*a\s*=\s*candidate\s*:/iu.test(line) ||
        (line.startsWith('a=candidate:') && relayCandidate(line.slice(2))),
    );
}
