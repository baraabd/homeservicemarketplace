import { randomBytes, randomUUID } from 'node:crypto';
import { disputeHttpApp, httpSession, type DisputeHttpApp } from '../support/dispute-http-app';

const enabled = process.env.RUN_DB_INTEGRATION === '1' && process.env.RUN_REDIS_INTEGRATION === '1';
const suite = enabled ? describe : describe.skip;
const resource = '/v1/me/push';

suite('Push enrolment through real cookie auth and CSRF guards', () => {
  jest.setTimeout(240_000);
  let h: DisputeHttpApp;
  beforeAll(async () => {
    h = await disputeHttpApp({
      env: {
        PUSH_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
        PUSH_VAPID_SUBJECT: 'mailto:ops@example.test',
        PUSH_VAPID_PUBLIC_KEY: 'synthetic-public',
        PUSH_VAPID_PRIVATE_KEY: 'synthetic-private',
      },
    });
  });
  afterAll(async () => h?.dispose());

  it('enrols only the signed-in session and never returns its delivery credential', async () => {
    const status = resource + '?channel=web';
    const browser = httpSession(h);
    expect((await browser.request(status)).status).toBe(401);
    await browser.login(h.fixture.users.seeker);
    const before = await browser.request(status);
    expect(before.status).toBe(200);
    expect(before.headers.get('cache-control')).toBe('no-store');
    expect(before.body).toEqual({
      available: true,
      enabled: false,
      applicationServerKey: 'synthetic-public',
    });
    const body = {
      channel: 'web',
      surface: 'both',
      language: 'ar',
      auth: 'a'.repeat(22),
      p256dh: 'B'.repeat(87),
      address: 'https://fcm.googleapis.com/fcm/send/' + randomUUID(),
    };
    expect((await browser.request(resource, { method: 'POST', body, csrf: false })).status).toBe(
      403,
    );
    expect(
      (
        await browser.request(resource, {
          method: 'POST',
          body: { ...body, userId: h.fixture.users.outsider },
        })
      ).status,
    ).toBe(400);
    expect((await browser.request(resource, { method: 'POST', body })).status).toBe(204);
    expect(
      (await browser.request(resource + '/unified', { method: 'POST', body: { channel: 'apns' } }))
        .status,
    ).toBe(403);
    expect(
      (
        await browser.request(resource, {
          method: 'POST',
          body: { channel: 'apns', surface: 'both', language: 'ar', address: 'a'.repeat(64) },
        })
      ).status,
    ).toBe(403);
    expect((await browser.request(status)).body).toEqual({ ...before.body, enabled: true });
    expect((await browser.request(resource, { method: 'DELETE', csrf: false })).status).toBe(403);
    expect((await browser.request(resource, { method: 'DELETE' })).status).toBe(204);
    expect((await browser.request(status)).body).toEqual(before.body);
  });
});
