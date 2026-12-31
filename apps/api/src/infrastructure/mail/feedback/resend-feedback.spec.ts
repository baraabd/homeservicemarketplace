import { createHmac, randomBytes } from 'node:crypto';
import { recipientHash } from '../mail-envelope.cipher';
import { resendFeedback, verifyResendSignature } from './resend-feedback';

const bytes = randomBytes(24);
const secret = `whsec_${bytes.toString('base64')}`;
const now = 1_800_000_000_000;
const ts = String(now / 1000);
const id = 'msg_signed_fixture';
const raw = Buffer.from('{"id": 42}');
const deliveryId = 'c'.repeat(25);
const address = 'demo@example.test';
const time = new Date(now).toISOString();
const data = { to: [address], tags: { bamrak_delivery_id: deliveryId }, subject: 'private' };

describe('native Resend webhook verification', () => {
  const valid =
    'v1,' +
    createHmac('sha256', bytes)
      .update(id + '.' + ts + '.')
      .update(raw)
      .digest('base64');
  it('authenticates exact bytes, time and event ID, allowing rotated signatures', () => {
    expect(verifyResendSignature(secret, id, ts, `v1,old ${valid}`, raw, now)).toBe('ok');
    expect(verifyResendSignature(secret, id, ts, valid, raw, now + 301_000)).toBe('stale');
    expect(verifyResendSignature(secret, id, ts, valid, raw, now - 61_000)).toBe('stale');
    expect(verifyResendSignature(secret, id, ts, valid, Buffer.from('{"id":42}'), now)).toBe(
      'signature',
    );
    expect(verifyResendSignature(secret, 'another', ts, valid, raw, now)).toBe('signature');
    expect(verifyResendSignature(secret, id, String(Number(ts) + 1), valid, raw, now)).toBe(
      'signature',
    );
    expect(verifyResendSignature(secret, id, ts, valid.replace('v1,', 'v2,'), raw, now)).toBe(
      'signature',
    );
    expect(verifyResendSignature('invalid', id, ts, valid, raw, now)).toBe('signature');
  });
  it.each([
    ['email.delivered', undefined, 'DELIVERED'],
    ['email.complained', undefined, 'COMPLAINT'],
    ['email.bounced', 'Permanent', 'BOUNCE_PERMANENT'],
    ['email.bounced', 'Transient', 'BOUNCE_TRANSIENT'],
    ['email.bounced', 'Undetermined', 'BOUNCE_TRANSIENT'],
  ])('normalizes %s %s without retaining raw addresses or content', (type, bounce, kind) => {
    const input = {
      type,
      created_at: time,
      data: { ...data, ...(bounce && { bounce: { type: bounce, message: 'private' } }) },
    };
    expect(resendFeedback.parse(input)).toEqual({
      kind,
      deliveryId,
      occurredAt: new Date(now),
      recipientHash: recipientHash(address),
    });
  });
  it('does not infer delivery from an address or provider message ID', () => {
    const input = {
      type: 'email.complained',
      created_at: time,
      data: { to: [address], message_id: deliveryId },
    };
    expect(resendFeedback.parse(input).deliveryId).toBeNull();
    expect(resendFeedback.safeParse({ ...input, type: 'email.bounced' }).success).toBe(false);
    expect(resendFeedback.safeParse({ ...input, type: 'email.opened' }).success).toBe(false);
    expect(
      resendFeedback.safeParse({ ...input, data: { ...data, to: [address, address] } }).success,
    ).toBe(false);
  });
});
