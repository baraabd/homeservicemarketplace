import { setTimeout as wait } from 'node:timers/promises';
import type {
  AuthResponse,
  AuthTokens,
  OtpChallengeResponse,
} from '@homeservicemarketplace/contracts';
import {
  ACCESS_COOKIE,
  REFRESH_COOKIE,
} from '../../src/modules/iam/authentication/helpers/cookies';
import { disputeHttpApp, httpSession, type DisputeHttpApp } from '../support/dispute-http-app';

const enabled = process.env.RUN_DB_INTEGRATION === '1' && process.env.RUN_REDIS_INTEGRATION === '1';
const suite = enabled ? describe : describe.skip;

suite('Mobile session over real HTTP with OTP, PostgreSQL and Redis', () => {
  jest.setTimeout(240_000);
  let h: DisputeHttpApp;
  beforeAll(async () => {
    h = await disputeHttpApp();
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

  async function credentials(response: Response): Promise<AuthTokens> {
    expect(response.status).toBe(200);
    const result = (await response.json()) as AuthResponse;
    expect(result.userId).toBe(h.fixture.users.seeker);
    if (!result.tokens?.accessToken || !result.tokens.refreshToken || result.tokens.expiresIn <= 0)
      throw new Error('Missing native credentials');
    return result.tokens;
  }

  it('rotates a cookie-free device session and signs out only its family using the refresh header', async () => {
    const { users, password } = h.fixture;
    const browser = await httpSession(h).login(users.seeker);
    const email = users.seeker + '@example.test';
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
    const before = await credentials(
      await mobile(
        'verify-otp',
        {},
        {
          challengeId: start.challengeId,
          code: h.otp(email),
        },
      ),
    );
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

    const after = await credentials(await mobile('refresh', refresh(before)));
    expect(after.accessToken !== before.accessToken).toBe(true);
    expect(after.refreshToken !== before.refreshToken).toBe(true);
    expect((await mobile('session', bearer(before))).status).toBe(401);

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
});
