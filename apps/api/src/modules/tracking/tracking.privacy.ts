import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import { ServiceUnavailableException } from '@nestjs/common';
import type { TrackingUtm } from '@homeservicemarketplace/contracts';

export function digest(value: string) {
  return createHash('sha256').update(value).digest('hex');
}
export function protectContact(value: string, pepper: string | undefined) {
  if (!pepper || pepper.length < 32)
    throw new ServiceUnavailableException({ code: 'TRACKING_PEPPER_UNAVAILABLE' });
  const normalized = value.trim().toLowerCase();
  return {
    contactHash: createHmac('sha256', pepper).update(normalized).digest('hex'),
    contactMasked: normalized.includes('@')
      ? normalized[0] + '***@***'
      : normalized.slice(0, 3) + '****' + normalized.slice(-3),
  };
}

// Separate encryption key, purpose and authenticated session binding. Neither
// contact nor ciphertext is part of an analytics event or outbox payload.
export function sealContact(value: string, session: string, key?: string) {
  if (!key || key.length < 32) return null;
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', createHash('sha256').update(key).digest(), iv);
  cipher.setAAD(Buffer.from(session));
  const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
}
export function openContact(envelope: string, session: string, key: string) {
  const buf = Buffer.from(envelope, 'base64');
  const cipher = createDecipheriv(
    'aes-256-gcm',
    createHash('sha256').update(key).digest(),
    buf.subarray(0, 12),
  );
  cipher.setAuthTag(buf.subarray(12, 28));
  cipher.setAAD(Buffer.from(session));
  return Buffer.concat([cipher.update(buf.subarray(28)), cipher.final()]).toString('utf8');
}
export function allowedUtm(utm: TrackingUtm, marketing: boolean) {
  const { gclid, fbclid, ttclid, ...tags } = utm;
  return marketing ? { ...tags, gclid, fbclid, ttclid } : tags;
}
export function recoveryKey(lead: { id: string; lastActivityAt: Date }) {
  return 'recovery:' + lead.id + ':' + lead.lastActivityAt.valueOf();
}
export function signature(secret: string, time: string, body: Buffer | string) {
  return createHmac('sha256', secret)
    .update(time + '.')
    .update(body)
    .digest('hex');
}
export function authenticMmp(
  secret: string | undefined,
  time: string | undefined,
  sig: string | undefined,
  body: unknown,
) {
  if (
    !secret ||
    secret.length < 32 ||
    !time ||
    !/^\d{10}$/.test(time) ||
    !sig ||
    !/^[a-f0-9]{64}$/.test(sig) ||
    !Buffer.isBuffer(body)
  )
    return false;
  return (
    Math.abs(Date.now() - Number(time) * 1000) <= 300_000 &&
    timingSafeEqual(Buffer.from(signature(secret, time, body), 'hex'), Buffer.from(sig, 'hex'))
  );
}
