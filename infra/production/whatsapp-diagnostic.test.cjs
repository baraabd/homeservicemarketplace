'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const {
  readInput,
  greenOrigin,
  inspectAccount,
  inspectProvider,
  runDiagnostic,
} = require('./whatsapp-diagnostic.cjs');

const phone = '+966500000031';
const code = '012345';
const secret = 'diagnostic_fixture_secret_not_real';
const env = {
  WHATSAPP_PROVIDER: 'greenapi',
  GREEN_API_URL: 'https://7107.api.greenapi.com',
  GREEN_API_ID_INSTANCE: '7107000000',
  GREEN_API_TOKEN: secret,
  HSM_AUTH_DIAGNOSTIC_PHONE: phone,
};
function redacted(report) {
  for (const value of [phone, code, secret, 'private-user-id', 'private-consent-version'])
    assert.ok(!JSON.stringify(report).includes(value));
}
function fixture(privacy = true) {
  const calls = [];
  const now = new Date('2026-11-30T10:00:00Z');
  const tx = {
    $executeRaw: async (sql) => {
      calls.push(sql.join(''));
    },
    user: {
      findUnique: async (query) => {
        calls.push({ user: query });
        return {
          id: 'private-user-id',
          status: 'PENDING_VERIFICATION',
          isActive: true,
          deletedAt: null,
          email: null,
          phoneVerifiedAt: null,
          emailVerifiedAt: null,
          lockedUntil: null,
          userRoles: [{ role: { name: 'customer', deletedAt: null } }],
        };
      },
    },
    userLegalAcceptance: {
      findFirst: async (query) => {
        calls.push({ consent: query });
        return query.where.documentKind === 'TERMS_OF_SERVICE' || privacy
          ? { documentKind: query.where.documentKind }
          : null;
      },
    },
    emailDelivery: {
      findMany: async (query) => {
        calls.push({ deliveries: query });
        return [
          {
            status: 'ACCEPTED',
            template: 'auth.registration_otp',
            attempts: 1,
            createdAt: now,
            acceptedAt: now,
            lastErrorClass: null,
          },
        ];
      },
    },
  };
  const client = {
    $transaction: async (callback, options) => {
      calls.push({ options });
      return callback(tx);
    },
    $disconnect: async () => {
      calls.push('disconnect');
    },
  };
  return { calls, client };
}

test('strict input validates E164 and bounded message IDs without modifying them', () => {
  assert.deepEqual(readInput({ ...env, HSM_AUTH_DIAGNOSTIC_MESSAGE_ID: 'BAE5_abc-1' }), {
    phone,
    messageId: 'BAE5_abc-1',
  });
  for (const invalid of ['', '966500000031', '+0', '+966500000031\nother', '+1234567890123456'])
    assert.throws(() => readInput({ ...env, HSM_AUTH_DIAGNOSTIC_PHONE: invalid }));
  for (const invalid of ['id/with/path', 'line\nbreak', 'x'.repeat(513)])
    assert.throws(() => readInput({ ...env, HSM_AUTH_DIAGNOSTIC_MESSAGE_ID: invalid }));
});

test('provider origin accepts only the existing HTTPS GREEN host family', () => {
  assert.equal(greenOrigin(env.GREEN_API_URL), env.GREEN_API_URL);
  assert.equal(greenOrigin('https://api.green-api.com/'), 'https://api.green-api.com');
  for (const value of [
    'http://api.green-api.com',
    'https://api.green-api.com.attacker.test',
    'https://user:password@api.green-api.com',
    'https://api.green-api.com/token',
    'https://api.green-api.com/?token=x',
    'https://api.green-api.com/#x',
    'https://api.green-api.com:444',
    'https://127.0.0.1',
  ])
    assert.equal(greenOrigin(value), null);
});

for (const status of ['delivered', 'read']) {
  test(`exact outgoing ${status} journal receipt confirms delivery without returning contact/content`, async () => {
    const calls = [];
    const fetchImpl = async (url, init) => {
      calls.push({ url, init });
      return Response.json(
        calls.length === 1
          ? { stateInstance: 'authorized', secret }
          : {
              type: 'outgoing',
              idMessage: 'BAE500ABC',
              chatId: `${phone.slice(1)}@c.us`,
              statusMessage: status,
              textMessage: `Code: ${code}`,
              description: phone,
              secret,
            },
      );
    };
    const report = await inspectProvider(env, { phone, messageId: 'BAE500ABC' }, fetchImpl);
    assert.deepEqual(report, {
      provider: 'greenapi',
      configured: true,
      checked: true,
      senderState: 'authorized',
      message: { matched: true, status, deliveryConfirmed: true },
    });
    assert.equal(calls.length, 2);
    assert.equal(calls[0].init.method, 'GET');
    assert.match(calls[0].url, /\/getStateInstance\//u);
    assert.equal(calls[1].init.method, 'POST');
    assert.match(calls[1].url, /\/getMessage\//u);
    assert.deepEqual(JSON.parse(calls[1].init.body), {
      chatId: `${phone.slice(1)}@c.us`,
      idMessage: 'BAE500ABC',
    });
    assert.ok(
      calls.every(
        (call) =>
          call.init.redirect === 'error' &&
          call.init.cache === 'no-store' &&
          call.init.signal instanceof AbortSignal,
      ),
    );
    redacted(report);
  });
}

for (const status of ['pending', 'sent', 'failed', 'yellowCard', 'unknown']) {
  test(`provider status ${status} is not a delivery receipt`, async () => {
    let count = 0;
    const report = await inspectProvider(env, { phone, messageId: 'id-1' }, async () =>
      Response.json(
        ++count === 1
          ? { stateInstance: 'authorized' }
          : {
              type: 'outgoing',
              idMessage: 'id-1',
              chatId: `${phone.slice(1)}@c.us`,
              statusMessage: status,
            },
      ),
    );
    assert.equal(report.message.deliveryConfirmed, false);
  });
}

test('journal recipient, message and outgoing direction must all match exactly', async () => {
  for (const changed of [{ chatId: 'other@c.us' }, { idMessage: 'other' }, { type: 'incoming' }]) {
    let count = 0;
    const report = await inspectProvider(env, { phone, messageId: 'id-1' }, async () =>
      Response.json(
        ++count === 1
          ? { stateInstance: 'authorized' }
          : {
              type: 'outgoing',
              idMessage: 'id-1',
              chatId: `${phone.slice(1)}@c.us`,
              statusMessage: 'read',
              ...changed,
            },
      ),
    );
    assert.deepEqual(report.message, {
      matched: false,
      status: 'unknown',
      deliveryConfirmed: false,
    });
  }
});

test('HTTP, connection, malformed, oversized and unknown-state responses are sanitized', async () => {
  for (const fetchImpl of [
    async () => {
      throw new Error(`${secret}/${phone}/${code}`);
    },
    async () => new Response(`${secret}/${phone}/${code}`, { status: 401 }),
    async () => new Response(`${secret}/${phone}/${code}`, { status: 200 }),
    async () => Response.json({ stateInstance: `${secret}/${phone}/${code}` }),
    async () => new Response('x'.repeat(65 * 1024)),
    async () => new Response('x', { headers: { 'content-length': String(65 * 1024) } }),
  ]) {
    const report = await inspectProvider(env, { phone, messageId: '' }, fetchImpl);
    assert.equal(report.senderState, 'unknown');
    redacted(report);
  }
});

test('invalid provider config and unsupported Meta diagnosis never contact a network', async () => {
  const forbidden = async () => {
    assert.fail('No request permitted');
  };
  for (const change of [
    { GREEN_API_URL: 'https://other.test' },
    { GREEN_API_ID_INSTANCE: '../123' },
    { GREEN_API_TOKEN: 'token/with/path' },
    { GREEN_API_TOKEN: '' },
    { WHATSAPP_PROVIDER: undefined },
  ]) {
    const report = await inspectProvider(
      { ...env, ...change },
      { phone, messageId: '' },
      forbidden,
    );
    assert.equal(report.configured, false);
    assert.equal(report.checked, false);
  }
  assert.deepEqual(
    await inspectProvider({ WHATSAPP_PROVIDER: 'meta' }, { phone, messageId: '' }, forbidden),
    { provider: 'meta', checked: false, reason: 'UNSUPPORTED_DIAGNOSTIC_PROVIDER' },
  );
});

test('account inspection establishes readonly before bounded schema-correct selects', async () => {
  const { client, calls } = fixture();
  const report = await inspectAccount(client, phone);
  assert.deepEqual(calls[0], {
    options: { isolationLevel: 'RepeatableRead', maxWait: 5000, timeout: 5000 },
  });
  assert.equal(calls[1], 'SET TRANSACTION READ ONLY');
  assert.equal(calls[2], "SET LOCAL statement_timeout = '3000ms'");
  const query = calls[3].user;
  assert.deepEqual(query.where, { phoneNumber: phone });
  assert.deepEqual(query.select.userRoles, {
    select: { role: { select: { name: true, deletedAt: true } } },
  });
  assert.ok(!('roles' in query.select));
  for (const [index, kind] of ['TERMS_OF_SERVICE', 'PRIVACY_NOTICE'].entries()) {
    assert.deepEqual(calls[index + 4].consent, {
      where: { userId: 'private-user-id', documentKind: kind, source: 'SIGNUP' },
      select: { documentKind: true },
    });
  }
  assert.equal(calls[6].deliveries.take, 8);
  assert.deepEqual(calls[6].deliveries.where, { userId: 'private-user-id', category: 'AUTH' });
  assert.equal(report.status, 'PENDING_VERIFICATION');
  assert.equal(report.phoneVerified, false);
  assert.deepEqual(report.signupAcceptance, { terms: true, privacy: true });
  assert.equal(report.deliveries[0].status, 'ACCEPTED');
  redacted(report);
});

test('terms acceptance never implies a missing privacy acceptance', async () => {
  assert.deepEqual((await inspectAccount(fixture(false).client, phone)).signupAcceptance, {
    terms: true,
    privacy: false,
  });
});

test('DB-only injected runtime uses no provider configuration or network', async () => {
  const { client, calls } = fixture();
  const report = await runDiagnostic({
    env: { HSM_AUTH_DIAGNOSTIC_PHONE: phone },
    clientFactory: () => client,
    fetchImpl: async () => {
      assert.fail('DB-only diagnosis must not call provider');
    },
  });
  assert.equal(report.account.found, true);
  assert.deepEqual(report.provider, { provider: 'none', configured: false, checked: false });
  assert.equal(calls.at(-1), 'disconnect');
  redacted(report);
});

test('invalid input creates no client and makes no provider request', async () => {
  const report = await runDiagnostic({
    env: { ...env, HSM_AUTH_DIAGNOSTIC_PHONE: 'invalid' },
    clientFactory: () => {
      assert.fail('must not create client');
    },
    fetchImpl: async () => {
      assert.fail('must not fetch');
    },
  });
  assert.equal(report.error, 'DIAGNOSTIC_INPUT_OR_RUNTIME_ERROR');
});

test('database and disconnect failures do not expose details or block provider diagnosis', async () => {
  let closed = false;
  const report = await runDiagnostic({
    env,
    clientFactory: () => ({
      $transaction: async () => {
        throw new Error(secret);
      },
      $disconnect: async () => {
        closed = true;
        throw new Error(secret);
      },
    }),
    fetchImpl: async () => Response.json({ stateInstance: 'authorized' }),
  });
  assert.equal(closed, true);
  assert.equal(report.account.error, 'ACCOUNT_READ_FAILED');
  assert.equal(report.provider.senderState, 'authorized');
  redacted(report);
});
