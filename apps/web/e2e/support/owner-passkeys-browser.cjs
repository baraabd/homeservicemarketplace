// Forked only by the owner-passkeys integration spec. The authenticator is
// virtual, but the ceremonies, OTP login, HTTP requests and guards are real.
const assert = require('node:assert/strict');
const { dirname, resolve } = require('node:path');
const { chromium } = require('@playwright/test');

const keys = '/v1/admin/passkeys';
const invite = '/v1/admin/team/invite';
const library = resolve(
  dirname(require.resolve('@simplewebauthn/browser')),
  '../dist/bundle/index.umd.min.js',
);

function fixture(kind, value) {
  return new Promise((done) => {
    process.once('message', (message) => done(message.reply));
    process.send({ kind, value });
  });
}

async function request(page, path, data, approval) {
  return page.evaluate(
    async ({ path, data, approval }) => {
      const headers = { 'X-Client-Kind': 'web' };
      if (approval) headers['X-Owner-Approval'] = approval;
      if (data) {
        headers['Content-Type'] = 'application/json';
        const csrf = globalThis.document.cookie
          .split('; ')
          .find((value) => value.startsWith('hsm_csrf='));
        if (csrf) headers['X-CSRF-Token'] = decodeURIComponent(csrf.slice('hsm_csrf='.length));
      }
      const response = await fetch(path, {
        method: data ? 'POST' : 'GET',
        headers,
        body: JSON.stringify(data),
      });
      return { status: response.status, body: await response.json() };
    },
    { path, data, approval },
  );
}

async function login(browser, origin, email) {
  const page = await browser.newPage();
  await page.goto(origin);
  const start = await request(page, '/v1/auth/login', { email });
  assert.equal(start.status, 200);
  const code = await fixture('otp', email);
  const result = await request(page, '/v1/auth/verify-otp', {
    challengeId: start.body.challengeId,
    code,
  });
  assert.equal(result.status, 200);
  return page;
}

async function authenticator(cdp) {
  return cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'usb',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
}

async function register(page, data, approval) {
  const start = await request(page, keys + '/register/options', data, approval);
  assert.equal(start.status, 200);
  const { challengeId, options } = start.body;
  assert.equal(options.authenticatorSelection.userVerification, 'required');
  const response = await page.evaluate(
    (optionsJSON) => globalThis.SimpleWebAuthnBrowser.startRegistration({ optionsJSON }),
    options,
  );
  const posted = await request(page, keys + '/register/verify', { challengeId, response });
  assert.equal(posted.status, 200);
  assert.equal(posted.body.ok, true);
}

async function assertion(page, path, body) {
  const response = await request(page, path, body);
  assert.equal(response.status, 409);
  assert.equal(response.body.error.code, 'OWNER_PASSKEY_REQUIRED');
  const { options, challengeId } = response.body.error.details;
  assert.equal(options.userVerification, 'required');
  return {
    challengeId,
    response: await page.evaluate(
      (optionsJSON) => globalThis.SimpleWebAuthnBrowser.startAuthentication({ optionsJSON }),
      options,
    ),
  };
}

async function approve(page, signed) {
  const response = await request(page, keys + '/verify', signed);
  assert.equal(response.status, 200);
  assert.ok(response.body.approval);
  return response.body.approval;
}

function invalid(response) {
  assert.equal(response.status, 403);
  assert.equal(response.body.error.code, 'OWNER_PASSKEY_INVALID');
}

async function run({ origin, owner, secondary, recruit }) {
  const browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
  });
  try {
    const other = await login(browser, origin, secondary);
    assert.equal((await request(other, keys)).status, 403);
    const first = { name: 'Owner key' };
    assert.equal((await request(other, keys + '/register/options', first)).status, 403);
    await other.close();

    const page = await login(browser, origin, owner);
    await page.addScriptTag({ path: library });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('WebAuthn.enable');
    const device = await authenticator(cdp);
    const status = () => request(page, keys).then((result) => result.body);
    assert.equal((await status()).canRegisterFirst, true);
    await register(page, first);
    const enrolled = await status();
    assert.equal(enrolled.keys.length, 1);
    const remove = keys + '/' + enrolled.keys[0].id + '/remove';
    const last = await request(
      page,
      remove,
      {},
      await approve(page, await assertion(page, remove, {})),
    );
    assert.equal(last.status, 409);
    assert.equal(last.body.error.code, 'OWNER_PASSKEY_LAST');

    const employee = {
      email: recruit,
      firstName: 'Synthetic',
      lastName: 'Employee',
      roles: ['support_agent'],
      reason: 'Owner step up acceptance',
    };
    const expired = await assertion(page, invite, employee);
    await fixture('expire', expired.challengeId);
    invalid(await request(page, keys + '/verify', expired));

    const anotherSession = await login(browser, origin, owner);
    const bound = await approve(page, await assertion(page, invite, employee));
    invalid(await request(anotherSession, invite, employee, bound));
    await anotherSession.close();

    const proof = await assertion(page, invite, employee);
    const approval = await approve(page, proof);
    invalid(await request(page, keys + '/verify', proof));
    invalid(await request(page, invite, { ...employee, roles: ['accountant'] }, approval));
    const stale = await assertion(page, invite, employee);
    const staleApproval = await approve(page, stale);
    await fixture('expire', stale.challengeId);
    invalid(await request(page, invite, employee, staleApproval));

    const singleUse = await approve(page, await assertion(page, invite, employee));
    const results = await Promise.all([
      request(page, invite, employee, singleUse),
      request(page, invite, employee, singleUse),
    ]);
    assert.deepEqual(results.map((result) => result.status).sort(), [201, 403]);
    invalid(results.find((result) => result.status === 403));
    assert.deepEqual(
      results.find((result) => result.status === 201).body.member.roles,
      employee.roles,
    );

    // Authorize adding a backup with the first key. Only the new authenticator
    // remains present for the removal of the old one.
    const second = { name: 'Backup key' };
    const add = await approve(page, await assertion(page, keys + '/register/options', second));
    await cdp.send('WebAuthn.removeVirtualAuthenticator', device);
    await authenticator(cdp);
    await register(page, second, add);
    assert.equal((await status()).keys.length, 2);
    const discard = await approve(page, await assertion(page, remove, {}));
    assert.equal((await request(page, remove, {}, discard)).status, 200);
    assert.deepEqual(
      (await status()).keys.map((key) => key.name),
      [second.name],
    );
  } finally {
    await browser.close();
  }
}

// Never serialize the Playwright error, its input, OTPs, cookies or credentials.
process.once('message', async (data) => {
  try {
    await run(data);
    process.send({ kind: 'done' }, () => process.exit(0));
  } catch (error) {
    const line = /owner-passkeys-browser\.cjs:\d+:\d+/u.exec(error.stack)?.[0];
    process.send(
      { kind: 'failure', value: 'Passkey ceremony failed at ' + (line ?? 'browser startup') },
      () => process.exit(1),
    );
  }
});
