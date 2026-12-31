import { randomBytes } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import type {
  AuthResponse,
  AuthTokens,
  OtpChallengeResponse,
} from '@homeservicemarketplace/contracts';
import {
  ACCESS_COOKIE,
  CSRF_COOKIE,
  REFRESH_COOKIE,
} from '../../src/modules/iam/authentication/helpers/cookies';
import { disputeHttpApp, httpSession, type DisputeHttpApp } from '../support/dispute-http-app';

const enabled = process.env.RUN_DB_INTEGRATION === '1' && process.env.RUN_REDIS_INTEGRATION === '1';
const suite = enabled ? describe : describe.skip;

suite('Mobile session over real HTTP with OTP, PostgreSQL and Redis', () => {
  jest.setTimeout(240_000);
  let h: DisputeHttpApp;
  beforeAll(async () => {
    h = await disputeHttpApp({
      env: {
        PUSH_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
        PUSH_APNS_TEAM_ID: 'synthetic-team',
        PUSH_APNS_KEY_ID: 'synthetic-key',
        PUSH_APNS_PRIVATE_KEY: 'synthetic-private',
      },
    });
  });
  afterAll(async () => h?.dispose());

  async function mobile(path: string, headers: Record<string, string> = {}, body?: unknown) {
    const response = await fetch(h.url + '/v1/auth/' + path, {
      method: path === 'session' ? 'GET' : 'POST',
      headers: {
        'X-Client-Kind': 'mobile',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...headers,
      },
      body: JSON.stringify(body),
    });
    expect(response.headers.has('set-cookie')).toBe(false);
    return response;
  }

  async function credentials(response: Response, userId: string): Promise<AuthTokens> {
    expect(response.status).toBe(200);
    const result = (await response.json()) as AuthResponse;
    expect(result.userId).toBe(userId);
    if (!result.tokens?.accessToken || !result.tokens.refreshToken || result.tokens.expiresIn <= 0)
      throw new Error('Missing native credentials');
    return result.tokens;
  }

  async function signIn(userId: string): Promise<AuthTokens> {
    const { password } = h.fixture;
    const email = userId + '@example.test';
    const login = () => mobile('login', {}, { email, password });
    let challenge = await login();
    // Parallel HTTP suites share the loopback IP's real login budget.
    for (let attempt = 1; challenge.status === 429 && attempt < 3; attempt++) {
      await wait(Math.min(Number(challenge.headers.get('retry-after')) || 60, 65) * 1000);
      challenge = await login();
    }
    expect(challenge.status).toBe(200);
    const start = (await challenge.json()) as OtpChallengeResponse;
    expect(start.otpRequired).toBe(true);
    expect(start).not.toHaveProperty('tokens');
    return credentials(
      await mobile(
        'verify-otp',
        {},
        {
          challengeId: start.challengeId,
          code: h.otp(email),
        },
      ),
      userId,
    );
  }

  it('rotates a cookie-free device session and signs out only its family using the refresh header', async () => {
    const { users } = h.fixture;
    const browser = await httpSession(h).login(users.seeker);
    const before = await signIn(users.seeker);
    const bearer = (pair: AuthTokens) => ({ Authorization: 'Bearer ' + pair.accessToken });
    const refresh = (pair: AuthTokens) => ({ 'X-Refresh-Token': pair.refreshToken });
    const session = await mobile('session', bearer(before));
    expect(session.status).toBe(200);
    expect(((await session.json()) as { id: string }).id).toBe(users.seeker);
    expect(
      (await mobile('session', { ...bearer(before), Cookie: ACCESS_COOKIE + '=browser' })).status,
    ).toBe(400);
    expect(
      (await mobile('refresh', { ...refresh(before), Cookie: REFRESH_COOKIE + '=browser' })).status,
    ).toBe(400);

    expect((await mobile('refresh', { ...refresh(before), 'X-Client-Kind': 'web' })).status).toBe(
      400,
    );
    // Moving a valid mobile credential into a cookie cannot convert its family.
    expect(
      (
        await mobile('refresh', {
          'X-Client-Kind': 'web',
          Cookie: REFRESH_COOKIE + '=' + before.refreshToken + '; ' + CSRF_COOKIE + '=test',
          'X-CSRF-Token': 'test',
        })
      ).status,
    ).toBe(401);

    const after = await credentials(await mobile('refresh', refresh(before)), users.seeker);
    expect(after.accessToken !== before.accessToken).toBe(true);
    expect(after.refreshToken !== before.refreshToken).toBe(true);
    expect((await mobile('session', bearer(before))).status).toBe(401);

    const bookingId = await h.fixture.booking();
    await h.fixture.db.booking.update({
      where: { id: bookingId },
      data: {
        status: 'IN_PROGRESS',
        execution: { create: { startedAt: new Date(), markedFinishedAt: new Date() } },
      },
    });
    const payment = await fetch(h.url + '/v1/me/bookings/' + bookingId + '/confirm-cash', {
      method: 'POST',
      headers: { ...bearer(after), 'X-Client-Kind': 'mobile' },
    });
    expect(payment.status).toBe(200);
    expect(await h.fixture.db.booking.findUnique({ where: { id: bookingId } })).toMatchObject({
      status: 'COMPLETED',
    });

    const logout = 'mobile/logout';
    expect(
      (await mobile(logout, { ...refresh(after), Cookie: ACCESS_COOKIE + '=browser' })).status,
    ).toBe(400);
    expect((await mobile(logout, { ...refresh(after), ...bearer(after) })).status).toBe(400);
    expect((await mobile('session', bearer(after))).status).toBe(200);
    expect((await mobile(logout, refresh(after))).status).toBe(204);
    expect((await mobile('session', bearer(after))).status).toBe(401);
    expect((await mobile('refresh', refresh(after))).status).toBe(401);
    expect((await browser.request('/v1/auth/session')).body).toMatchObject({ id: users.seeker });
  });

  it('keeps annual checkout on browser sessions while mobile providers can read payment history', async () => {
    const { users, db } = h.fixture;
    await db.providerProfile.update({
      where: { userId: users.provider },
      data: { status: 'ACTIVE', serviceAreaCountryCode: 'SY' },
    });
    const browser = await httpSession(h).login(users.provider);
    const catalog = '/v1/me/provider/annual-plans';
    expect((await browser.request(catalog)).status).toBe(200);

    const { accessToken } = await signIn(users.provider);
    const headers = { Authorization: 'Bearer ' + accessToken, 'X-Client-Kind': 'mobile' };
    const history = h.url + '/v1/me/annual-plans/payments';
    expect((await fetch(history, { headers })).status).toBe(200);
    expect((await fetch(history, { headers, method: 'POST' })).status).toBe(403);
    expect((await fetch(h.url + catalog, { headers })).status).toBe(403);
    const swapped = { Cookie: ACCESS_COOKIE + '=' + accessToken, 'X-Client-Kind': 'web' };
    expect((await fetch(h.url + catalog, { headers: swapped })).status).toBe(403);
  });

  it('upgrades one existing native registration and never reinstates a disabled one', async () => {
    const { users, db } = h.fixture;
    const { accessToken } = await signIn(users.seeker);
    const endpoint = h.url + '/v1/me/push';
    const headers = {
      Authorization: 'Bearer ' + accessToken,
      'X-Client-Kind': 'mobile',
      'Content-Type': 'application/json',
    };
    const upgrade = () =>
      fetch(endpoint + '/unified', {
        headers,
        method: 'POST',
        body: JSON.stringify({ channel: 'apns' }),
      });
    const where = { userId: users.seeker, channel: 'apns' };
    const body = JSON.stringify({
      channel: 'apns',
      surface: 'seeker',
      language: 'ar',
      address: randomBytes(32).toString('hex'),
    });
    expect((await fetch(endpoint, { headers, method: 'POST', body })).status).toBe(204);
    const original = await db.pushDevice.findFirstOrThrow({ where });
    expect((await upgrade()).status).toBe(204);
    expect((await upgrade()).status).toBe(204);
    expect(await db.pushDevice.findMany({ where })).toMatchObject([
      { id: original.id, familyId: original.familyId, surface: 'both' },
    ]);
    expect((await fetch(endpoint, { headers, method: 'DELETE' })).status).toBe(204);
    expect((await upgrade()).status).toBe(204);
    expect(await db.pushDevice.count({ where })).toBe(0);
  });
});
