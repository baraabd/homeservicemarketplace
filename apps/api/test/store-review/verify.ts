// Explicitly run only on a second empty review cluster. Never reset a reviewer's instance.
import assert from 'node:assert/strict';
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import type {
  AuthResponse,
  AuthTokens,
  OtpChallengeResponse,
  ProviderCapabilitiesResponse,
  MessageListResponse,
} from '@homeservicemarketplace/contracts';
import { prisma } from '@homeservicemarketplace/database';
import {
  assertDatabase,
  assertTarget,
  customer,
  marker,
  professional,
  type Reviewer,
} from './isolation';
import { provision } from './provision';
import { startReviewServer } from './server';

function credentials() {
  const values = {
    STORE_REVIEW_CUSTOMER_PASSWORD: randomBytes(24).toString('base64url'),
    STORE_REVIEW_PROFESSIONAL_PASSWORD: randomBytes(24).toString('base64url'),
    STORE_REVIEW_CUSTOMER_CODE: randomInt(100000, 500000).toString(),
    STORE_REVIEW_PROFESSIONAL_CODE: randomInt(500000, 1000000).toString(),
  };
  Object.assign(process.env, values);
  return values;
}

async function verify() {
  assertTarget(process.env);
  assert.equal(process.env.STORE_REVIEW_VERIFY, 'empty-test-only');
  await assertDatabase(prisma);
  assert.equal(await prisma.user.count(), 0, 'Use a fresh disposable cluster.');
  assert.equal(await prisma.platformSetting.count({ where: { key: marker } }), 0);
  process.env.STORE_REVIEW_CODE_KEY = randomBytes(32).toString('base64');
  const first = credentials();
  await provision('provision');
  await provision('provision');
  assert.equal(await prisma.user.count(), 2);
  assert.equal(await prisma.booking.count(), 1);
  assert.equal(await prisma.message.count(), 2);
  const app = await startReviewServer();
  try {
    const base = (await app.getUrl()) + '/v1/';
    async function http<T = unknown>(
      path: string,
      expected: number,
      data?: object,
      token?: string,
    ) {
      const response = await fetch(base + path, {
        method: data ? 'POST' : 'GET',
        headers: {
          'Content-Type': 'application/json',
          'X-Client-Kind': 'mobile',
          ...(token && { Authorization: 'Bearer ' + token }),
        },
        body: JSON.stringify(data),
      });
      assert.equal(response.status, expected, path + ' returned HTTP ' + response.status);
      return response.json() as Promise<T>;
    }
    const challenge = async (person: Reviewer, password: string, expected = 200) =>
      (await http<OtpChallengeResponse>('auth/login', expected, { email: person.email, password }))
        .challengeId;
    const enter = (challengeId: string, code: string, expected = 200) =>
      http<AuthResponse & { tokens: AuthTokens }>('auth/verify-otp', expected, {
        challengeId,
        code,
      });
    assert.equal((await http<{ otpChannel: string }>('auth/config', 200)).otpChannel, 'email');
    for (const origin of ['https://localhost', 'capacitor://localhost', 'https://other.invalid']) {
      const response = await fetch(base + 'auth/config', { headers: { Origin: origin } });
      assert.equal(
        response.headers.get('access-control-allow-origin'),
        origin.endsWith('localhost') ? origin : null,
      );
    }
    await challenge(customer, first.STORE_REVIEW_PROFESSIONAL_PASSWORD, 401);
    const id = await challenge(customer, first.STORE_REVIEW_CUSTOMER_PASSWORD);
    await enter(id, first.STORE_REVIEW_PROFESSIONAL_CODE, 400);
    await http('auth/resend-otp', 202, { challengeId: id });
    const buyer = await enter(id, first.STORE_REVIEW_CUSTOMER_CODE);
    await enter(id, first.STORE_REVIEW_CUSTOMER_CODE, 400);
    const second = await challenge(professional, first.STORE_REVIEW_PROFESSIONAL_PASSWORD);
    const worker = await enter(second, first.STORE_REVIEW_PROFESSIONAL_CODE);
    assert.deepEqual(buyer.roles, ['customer']);
    assert.deepEqual(worker.roles.slice().sort(), ['customer', 'provider']);
    const token = buyer.tokens.accessToken;
    const proToken = worker.tokens.accessToken;
    const get = <T = unknown>(path: string, credential: string) =>
      http<T>(path, 200, undefined, credential);
    const capabilities = await get<ProviderCapabilitiesResponse>(
      'me/provider/capabilities',
      proToken,
    );
    assert.ok(capabilities.allowed.includes('VIEW_MARKETPLACE'));
    assert.ok(capabilities.allowed.includes('MANAGE_BOOKINGS'));
    for (const [prefix, access] of [
      ['me', token],
      ['provider', proToken],
    ]) {
      const bookings = await get<{ items: unknown[] }>(prefix + '/bookings', access);
      assert.equal(bookings.items.length, 1);
      const thread = await get<MessageListResponse>(
        prefix + '/conversations/review-conversation/messages',
        access,
      );
      assert.equal(thread.inquiry?.canReply, true);
      assert.equal(thread.items.length, 2);
    }
    await http(
      'me/conversations/review-conversation/messages',
      201,
      { body: 'Thank you', idempotencyKey: randomUUID() },
      token,
    );
    await provision('provision');
    assert.equal(await prisma.message.count(), 3);
    const blocked = await challenge(customer, first.STORE_REVIEW_CUSTOMER_PASSWORD);
    for (let attempt = 1; attempt <= 5; attempt++)
      await enter(blocked, first.STORE_REVIEW_PROFESSIONAL_CODE, attempt === 5 ? 403 : 400);
    await enter(blocked, first.STORE_REVIEW_CUSTOMER_CODE, 403);
    const outstanding = await challenge(customer, first.STORE_REVIEW_CUSTOMER_PASSWORD);
    await assert.rejects(provision('rotate'));
    await get('auth/session', token);
    let next = credentials();
    while (
      next.STORE_REVIEW_CUSTOMER_CODE === first.STORE_REVIEW_CUSTOMER_CODE ||
      next.STORE_REVIEW_PROFESSIONAL_CODE === first.STORE_REVIEW_PROFESSIONAL_CODE
    )
      next = credentials();
    await provision('rotate');
    await http('auth/session', 401, undefined, token);
    await http('auth/session', 401, undefined, proToken);
    await enter(outstanding, first.STORE_REVIEW_CUSTOMER_CODE, 400);
    await challenge(customer, first.STORE_REVIEW_CUSTOMER_PASSWORD, 401);
    const rotated = await challenge(customer, next.STORE_REVIEW_CUSTOMER_PASSWORD);
    await enter(rotated, first.STORE_REVIEW_CUSTOMER_CODE, 400);
    const current = await enter(rotated, next.STORE_REVIEW_CUSTOMER_CODE);
    await provision('revoke');
    await provision('revoke');
    await assert.rejects(provision('provision'));
    await http('auth/session', 401, undefined, current.tokens.accessToken);
    await challenge(customer, next.STORE_REVIEW_CUSTOMER_PASSWORD, 401);
    assert.equal(await prisma.session.count({ where: { revokedAt: null } }), 0);
    assert.equal(await prisma.providerWorkAccessGrant.count({ where: { revokedAt: null } }), 0);
    console.log(
      'Verified review login, roles, booking, chat, retry budgets, rotation and revocation.',
    );
  } finally {
    await app.close();
  }
}

void verify()
  .catch((error: unknown) => {
    console.error(
      error instanceof assert.AssertionError ? error.message : 'Review verification failed.',
    );
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
