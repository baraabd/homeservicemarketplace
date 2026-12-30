import { randomUUID } from 'node:crypto';
import { evaluateBrowsing } from './tracking.engagement';
import { leadState } from './tracking.leads';
import { classifyFailure } from './tracking.errors';
import {
  allowedUtm,
  authenticMmp,
  openContact,
  protectContact,
  sealContact,
  signature,
} from './tracking.privacy';
import { batchSchema, progressSchema } from './tracking.schema';

const rule = {
  fullSiteMinPages: 2,
  fullSiteMinScrollPages: 1,
  fullSiteMinScrollPercent: 75,
  fullSiteMinSeconds: 120,
  requiredPageGroups: ['home', 'services'],
  abandonedThresholdMinutes: 30,
  providerHesitationSeconds: 90,
};
const pages = [
  { path: '/', group: 'home', depth: 90 },
  { path: '/explore', group: 'services', depth: 50 },
];
const key = randomUUID();
describe('consented tracking boundaries', () => {
  it('requires distinct paths, groups, depth and active seconds together', () => {
    expect(evaluateBrowsing(pages, 120, rule)).toBe(true);
    expect(evaluateBrowsing(pages, 119, rule)).toBe(false);
    expect(evaluateBrowsing([pages[0], pages[0]], 121, rule)).toBe(false);
    expect(evaluateBrowsing(pages, 120, { ...rule, fullSiteMinScrollPages: 2 })).toBe(false);
    expect(evaluateBrowsing(pages, 120, { ...rule, requiredPageGroups: ['faq'] })).toBe(false);
  });
  it('never sends advertising click identifiers to analytics-only sessions', () => {
    const utm = { source: 'social', gclid: 'opaque', fbclid: 'secret', ttclid: 'other' };
    expect(allowedUtm(utm, false)).toEqual({ source: 'social' });
    expect(allowedUtm(utm, true)).toEqual(utm);
  });
  it('masks and keys normalized addresses and binds reminder data to its own session', () => {
    const protectedValue = protectContact('Test@example.org', key);
    expect(protectedValue).toEqual(protectContact('test@example.org', key));
    expect(protectedValue.contactMasked).toBe('t***@***');
    expect(protectContact('+963900000001', key).contactMasked).toBe('+96****001');
    expect(protectContact('test@example.org', randomUUID()).contactHash).not.toEqual(
      protectedValue.contactHash,
    );
    expect(() => protectContact('test@example.org', undefined)).toThrow();
    const envelope = sealContact('test@example.org', 'first', key)!;
    expect(openContact(envelope, 'first', key)).toBe('test@example.org');
    expect(() => openContact(envelope, 'second', key)).toThrow();
  });
  it('checks the exact signed bytes, timestamp window and secret availability', () => {
    const now = String(Math.floor(Date.now() / 1000));
    const bytes = Buffer.from('{"id":1}');
    const sig = signature(key, now, bytes);
    expect(authenticMmp(key, now, sig, bytes)).toBe(true);
    expect(authenticMmp(key, now, sig, Buffer.from('{"id": 1}'))).toBe(false);
    expect(authenticMmp(undefined, now, sig, bytes)).toBe(false);
    expect(authenticMmp(key, '1234567890', signature(key, '1234567890', bytes), bytes)).toBe(false);
  });
  it('does not silently clear help, reopen completion, or abandon active assistance', () => {
    expect(leadState('needs_help', 'progress')).toBe('needs_help');
    expect(leadState('completed', 'feedback')).toBe('completed');
    expect(leadState('in_progress', 'timeout')).toBe('abandoned');
    expect(leadState('abandoned', 'progress')).toBe('in_progress');
    expect(leadState('in_progress', 'feedback')).toBe('needs_help');
  });
  it('categorizes server failures without using response contents', () => {
    expect(classifyFailure('/v1/auth/verify-otp', 400)?.error_code).toBe('otp_invalid_or_expired');
    expect(classifyFailure('/v1/auth/register', 503)?.error_code).toBe('otp_delivery_failed');
    expect(classifyFailure('/v1/me/provider/onboarding', 504)?.error_code).toBe('api_timeout');
    expect(classifyFailure('/v1/media/uploads', 413)?.error_code).toBe('document_upload_failed');
    expect(classifyFailure('/v1/admin/tracking', 500)).toBeUndefined();
  });
  it('rejects event spoofing, oversized batches, clock skew and privileged properties', () => {
    const session = {
      session_id: randomUUID(),
      session_token: randomUUID(),
      anonymous_id: randomUUID(),
      platform: 'web',
      role: 'customer',
      consent_granted: true,
      marketing_consent: false,
      recovery_consent: false,
      context: { path: '/', utm_first: {}, utm_last: {} },
    };
    const e = {
      event_id: randomUUID(),
      idempotency_key: randomUUID(),
      event_name: 'page_view',
      event_category: 'visit',
      schema_version: '1.0.0',
      occurred_at: new Date().toISOString(),
      properties: { page_view_id: randomUUID(), path: '/', page_group: 'home' },
    };
    expect(batchSchema.safeParse({ ...session, events: [e] }).success).toBe(true);
    for (const events of [
      Array(26).fill(e),
      [{ ...e, occurred_at: '2000-01-01T00:00:00Z' }],
      [{ ...e, event_name: 'sign_up_completed' }],
      [{ ...e, properties: { ...e.properties, otp: 'should never pass' } }],
    ]) {
      expect(batchSchema.safeParse({ ...session, events }).success).toBe(false);
    }
    expect(
      progressSchema.safeParse({
        ...session,
        step_name: 'signup_completed',
        idempotency_key: randomUUID(),
      }).success,
    ).toBe(false);
  });
});
