// Invoked only by the gated, real-API PostgreSQL browser integration suite.
// Only failed/delayed public configuration reads are intercepted to exercise
// presentation recovery. Their successful retries, policy writes, authentication
// and persistence use the actual API. The parent captures the external sender
// and supplies synthetic recipient codes through this private IPC channel.
const assert = require('node:assert/strict');
const { mkdir, writeFile } = require('node:fs/promises');
const path = require('node:path');
const { chromium, expect } = require('@playwright/test');
const AxeBuilder = require('@axe-core/playwright').default;

let sequence = 0;
const pending = new Map();
function rpc(kind, payload = {}) {
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`Fixture ${kind} timed out`));
    }, 30_000);
    pending.set(id, { resolve, reject, timer });
    process.send({ id, kind, payload });
  });
}
process.on('message', async (message) => {
  if (message.reply) {
    const operation = pending.get(message.reply);
    if (!operation) return;
    clearTimeout(operation.timer);
    pending.delete(message.reply);
    if (message.error) operation.reject(new Error(message.error));
    else operation.resolve(message.data);
  } else if (message.kind === 'start') {
    try {
      await run(message.data);
      process.exit(0);
    } catch (error) {
      // Playwright errors can include request bodies or OTP input values.
      const source = /[a-z0-9-]+-browser\.cjs:\d+:\d+/u.exec(error?.stack ?? '')?.[0];
      process.send({
        kind: 'failure',
        error: source ? `Browser check failed at ${source}` : 'Browser check failed',
      });
      process.exit(1);
    }
  }
});

async function run(data) {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
    args: ['--no-sandbox'],
  });
  const phases = [];
  const pageErrors = [];
  const accessibility = [];
  const configurationRecovery = [];
  const signupRecovery = [];
  const restoredSignupRecovery = [];
  const registrationRecovery = [];
  const registrationJourneys = [];
  let signupPosts = 0;
  const mark = (name) => {
    phases.push(name);
    process.send({ kind: 'progress', name });
  };
  const snapshot = (page, name) =>
    page.screenshot({
      path: path.join(data.output, `${name}.png`),
      fullPage: true,
      animations: 'disabled',
    });
  const responseTo = (page, endpoint, method = 'POST') =>
    page.waitForResponse(
      (response) =>
        response.url() === `${data.api}${endpoint}` && response.request().method() === method,
    );
  async function newPage(lang = 'en', width = 390) {
    const context = await browser.newContext({
      viewport: { width, height: 844 },
      locale: 'en-US',
      timezoneId: 'UTC',
      reducedMotion: 'reduce',
      serviceWorkers: 'block',
    });
    await context.addInitScript((language) => localStorage.setItem('hsm.lang', language), lang);
    const page = await context.newPage();
    page.setDefaultTimeout(30_000);
    page.on('pageerror', () => pageErrors.push('browser-page-error'));
    page.on('request', (request) => {
      if (request.method() === 'POST' && request.url() === `${data.api}/v1/auth/register`)
        signupPosts += 1;
    });
    return { context, page };
  }
  async function probe(page, endpoint, method = 'GET', body) {
    return page.evaluate(
      async ({ url, method, body }) => {
        const csrf = globalThis.document.cookie.match(/(?:^|;\s*)hsm_csrf=([^;]*)/)?.[1];
        const response = await fetch(url, {
          method,
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-Client-Kind': 'web',
            ...(csrf ? { 'X-CSRF-Token': decodeURIComponent(csrf) } : {}),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
        return {
          status: response.status,
          body: response.status === 204 ? null : await response.json(),
        };
      },
      { url: `${data.api}${endpoint}`, method, body },
    );
  }
  async function noOverflow(page) {
    expect(
      await page.evaluate(
        () =>
          globalThis.document.documentElement.scrollWidth <=
          globalThis.document.documentElement.clientWidth + 1,
      ),
    ).toBe(true);
  }
  async function selectedPhone(page, role, lang = 'en') {
    await expect(page.getByTestId(`auth-hero-${role}`)).toBeVisible();
    await expect(page.getByTestId('auth-channel-whatsapp')).toBeVisible();
    await expect(page.locator('input[type=email]')).toHaveCount(0);
    await expect(page.locator('html')).toHaveAttribute('lang', lang);
    await expect(page.locator('html')).toHaveAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
    const accent = { seeker: 'from-amber-500', provider: 'from-blue-600', admin: 'from-slate-700' }[
      role
    ];
    await expect(page.getByTestId(`auth-hero-${role}`)).toHaveClass(new RegExp(accent));
  }
  const policyCopy = (lang) =>
    lang === 'ar'
      ? {
          pending: 'جارٍ تجهيز تسجيل الدخول…',
          unavailable: 'خدمة تسجيل الدخول غير متاحة مؤقتًا. يرجى إعادة المحاولة بعد قليل.',
          retry: 'إعادة المحاولة',
          send: 'إرسال رمز التحقق',
        }
      : {
          pending: 'Preparing secure sign in…',
          unavailable: 'The sign-in service is temporarily unavailable. Please try again shortly.',
          retry: 'Try again',
          send: 'Send verification code',
        };
  async function interruptConfiguration(page, hold = false) {
    let release;
    const barrier = new Promise((resolve) => {
      release = resolve;
    });
    if (!hold) release();
    let requests = 0;
    const credentialPosts = [];
    const recordPost = (request) => {
      if (
        request.method() === 'POST' &&
        ['/v1/auth/login', '/v1/auth/register', '/v1/auth/verify-otp', '/v1/auth/resend-otp'].some(
          (endpoint) => request.url() === `${data.api}${endpoint}`,
        )
      )
        credentialPosts.push(request.url());
    };
    const handler = async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      requests += 1;
      await barrier;
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        headers: {
          'access-control-allow-origin': data.web,
          'access-control-allow-credentials': 'true',
          'cache-control': 'no-store',
        },
        body: JSON.stringify({ error: { code: 'DEPENDENCY_UNAVAILABLE' } }),
      });
    };
    page.on('request', recordPost);
    await page.route(`${data.api}/v1/auth/config`, handler);
    return {
      release,
      requestCount: () => requests,
      credentialPosts,
      restore: async () => {
        release();
        await page.unroute(`${data.api}/v1/auth/config`, handler);
      },
      dispose: async () => {
        release();
        await page.unroute(`${data.api}/v1/auth/config`, handler);
        page.off('request', recordPost);
      },
    };
  }
  async function assertActualPolicy(response, channel) {
    expect(response.status()).toBe(200);
    expect(response.headers()['cache-control']).toContain('no-store');
    expect(await response.json()).toEqual({
      loginMode: channel,
      otpChannel: channel,
      whatsappAvailable: true,
    });
  }
  async function retryActualPolicy(page, lang, channel, interruption) {
    // Only the failure was intercepted. The keyboard retry must read the
    // actual controller and persisted setting after removing that interception.
    await interruption.restore();
    const recovered = responseTo(page, '/v1/auth/config', 'GET');
    const retry = page.getByRole('button', { name: policyCopy(lang).retry, exact: true });
    await retry.focus();
    await expect(retry).toBeFocused();
    await page.keyboard.press('Enter');
    await assertActualPolicy(await recovered, channel);
  }
  async function expectNoMethod(page) {
    await expect(page.locator('input[type="email"],input[type="tel"]')).toHaveCount(0);
    await expect(page.getByTestId('auth-channel-whatsapp')).toHaveCount(0);
    await expect(page.getByTestId('auth-channel-email')).toHaveCount(0);
    await expect(page.getByTestId('change-otp-channel')).toHaveCount(0);
  }
  async function recoverInitialPolicy(page, role, lang, channel = 'whatsapp') {
    const copy = policyCopy(lang);
    const interruption = await interruptConfiguration(page, true);
    try {
      await page.goto(
        `${data.web}/login?${new URLSearchParams({ returnTo: data.actors[role].path })}`,
      );
      await expect.poll(interruption.requestCount).toBeGreaterThan(0);
      await expect(page.getByTestId(`auth-hero-${role}`)).toBeVisible();
      await expect(page.getByRole('status').filter({ hasText: copy.pending })).toBeVisible();
      const phone = page.locator('input[type="tel"]');
      const send = page.getByRole('button', { name: copy.send, exact: true });
      await expectNoMethod(page);
      await expect(send).toHaveCount(0);
      expect(interruption.credentialPosts).toEqual([]);
      await snapshot(page, `${role}-${lang}-${channel}-policy-pending`);

      interruption.release();
      await expect(page.getByRole('alert').filter({ hasText: copy.unavailable })).toBeVisible();
      await expectNoMethod(page);
      await expect(send).toHaveCount(0);
      expect(interruption.credentialPosts).toEqual([]);
      if (channel === 'whatsapp') {
        for (const width of [320, 390, 430, 768, 1024, 1440]) {
          await page.setViewportSize({ width, height: 844 });
          await noOverflow(page);
          await snapshot(page, `${role}-${lang}-policy-unavailable-${width}`);
        }
        await page.setViewportSize({ width: 1440, height: 1000 });
        await page.evaluate(() => {
          globalThis.document.documentElement.style.zoom = '2';
        });
        await noOverflow(page);
        await snapshot(page, `${role}-${lang}-policy-unavailable-zoom-200`);
        await page.evaluate(() => {
          globalThis.document.documentElement.style.zoom = '';
        });
      } else {
        await noOverflow(page);
        await snapshot(page, `${role}-${lang}-saved-email-policy-unavailable`);
      }

      await retryActualPolicy(page, lang, channel, interruption);
      await expect(page.getByRole('alert').filter({ hasText: copy.unavailable })).toHaveCount(0);
      if (channel === 'whatsapp') {
        await selectedPhone(page, role, lang);
        await expect(page.getByTestId('dial-code-select')).toHaveValue('US');
        await expect(page.getByTestId('selected-country-flag')).toHaveAttribute(
          'data-country',
          'US',
        );
        await expect(phone).toBeEditable();
        await phone.fill(data.actors[role].phone);
        await expect(phone).toHaveValue(data.actors[role].phone);
        await expect(send).toBeEnabled();
      } else {
        await expect(page.getByTestId(`auth-hero-${role}`)).toBeVisible();
        await expect(page.getByTestId('auth-channel-email')).toBeVisible();
        await expect(page.locator('input[type="tel"]')).toHaveCount(0);
        await expect(page.locator('input[type="email"]')).toBeEditable();
        await expect(page.locator('input[type=email]')).toHaveAttribute(
          'autocomplete',
          'username webauthn',
        );
        await snapshot(page, `${role}-${lang}-saved-email-policy-recovered`);
      }
      expect(interruption.credentialPosts).toEqual([]);
      await expect(page.getByTestId('change-otp-channel')).toHaveCount(0);
      configurationRecovery.push({
        role,
        language: lang,
        initialFailure: 'INTERCEPTED_PUBLIC_CONFIG_503',
        recoveredPolicy: channel,
        successfulRead: 'ACTUAL_API_AND_POSTGRES',
        credentialPostsBeforeConfirmation: 0,
      });
    } finally {
      await interruption.dispose();
    }
  }
  async function recoverSignupPolicy(page, role, lang) {
    const copy = policyCopy(lang);
    const fullName = lang === 'ar' ? 'نورة أحمد' : 'Noura Ahmad';
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(
      `${data.web}/login?${new URLSearchParams({ returnTo: data.actors[role].path })}`,
    );
    await selectedPhone(page, role, lang);
    await expect(page.getByRole('button', { name: copy.send, exact: true })).toBeEnabled();
    await page.evaluate(() => sessionStorage.removeItem('hsm.signup.draft.v1'));
    const interruption = await interruptConfiguration(page, true);
    try {
      // Follow the real branded entry point. Its cached successful login policy
      // cannot authorize the newly mounted signup form before a fresh response.
      await page
        .getByRole('button', { name: lang === 'ar' ? 'إنشاء حساب' : 'Sign Up', exact: true })
        .click();
      await expect(page).toHaveURL(`${data.web}/signup`);
      await expect.poll(interruption.requestCount).toBeGreaterThan(0);
      await expect(page.getByRole('status').filter({ hasText: copy.pending })).toBeVisible();
      await expectNoMethod(page);
      await expect(page.locator('html')).toHaveAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
      const name = page.getByLabel(lang === 'ar' ? 'الاسم الكامل' : 'Full Name', { exact: true });
      const phone = page.locator('input[type="tel"]');
      const next = page.getByRole('button', {
        name: lang === 'ar' ? 'التالي' : 'Next',
        exact: true,
      });
      await expect(name).toBeEditable();
      await name.fill(fullName);
      await name.press('Enter');
      await expect(next).toBeDisabled();
      expect(interruption.credentialPosts).toEqual([]);
      await snapshot(page, `signup-${role}-${lang}-policy-pending`);

      interruption.release();
      const unavailable = page.getByRole('alert').filter({ hasText: copy.unavailable });
      await expect(unavailable).toBeVisible();
      await expect(name).toHaveValue(fullName);
      await expectNoMethod(page);
      await expect(next).toBeDisabled();
      for (const width of [320, 390, 430, 768, 1024, 1440]) {
        await page.setViewportSize({ width, height: 844 });
        await noOverflow(page);
        if (width === 320 || width === 390) {
          await unavailable.scrollIntoViewIfNeeded();
          await snapshot(page, `signup-${role}-${lang}-policy-unavailable-${width}`);
          await next.scrollIntoViewIfNeeded();
          await expect(next).toBeInViewport();
          await snapshot(page, `signup-${role}-${lang}-policy-unavailable-fields-${width}`);
        }
      }
      await page.setViewportSize({ width: 1440, height: 1000 });
      await page.evaluate(() => {
        globalThis.document.documentElement.style.zoom = '2';
      });
      await noOverflow(page);
      await unavailable.scrollIntoViewIfNeeded();
      await snapshot(page, `signup-${role}-${lang}-policy-unavailable-zoom-200`);
      await page.evaluate(() => {
        globalThis.document.documentElement.style.zoom = '';
      });
      await page.setViewportSize({ width: 390, height: 844 });
      await retryActualPolicy(page, lang, 'whatsapp', interruption);
      await expect(unavailable).toHaveCount(0);
      await expect(name).toHaveValue(fullName);
      await expect(page.getByTestId('dial-code-select')).toHaveValue('US');
      await expect(page.getByTestId('change-otp-channel')).toHaveCount(0);
      await expect(phone).toBeEditable();
      await phone.fill(data.actors[role].phone);
      await expect(phone).toHaveValue(data.actors[role].phone);
      await expect(next).toBeEnabled();
      expect(interruption.credentialPosts).toEqual([]);
      await phone.scrollIntoViewIfNeeded();
      await snapshot(page, `signup-${role}-${lang}-policy-recovered`);
      signupRecovery.push({
        brand: role,
        language: lang,
        initialFailure: 'INTERCEPTED_PUBLIC_CONFIG_503',
        successfulRead: 'ACTUAL_API_AND_POSTGRES_AFTER_UNROUTE',
        signupPosts: 0,
      });
    } finally {
      await interruption.dispose();
    }

    if (role !== 'seeker') return;
    // Reloading must not restore personal data or legal consent.

    await page
      .getByRole('button', { name: lang === 'ar' ? 'التالي' : 'Next', exact: true })
      .click();
    const consent = page.getByRole('checkbox');
    const create = page.getByRole('button', {
      name: lang === 'ar' ? 'إنشاء الحساب' : 'Create Account',
      exact: true,
    });
    await expect(consent).toBeEnabled();
    await consent.check();
    await expect(create).toBeEnabled();
    const draft = await page.evaluate(() => sessionStorage.getItem('hsm.signup.draft.v1'));
    expect(draft ?? '').not.toContain(fullName);

    const restored = await interruptConfiguration(page, true);
    try {
      await page.reload();
      await expect.poll(restored.requestCount).toBeGreaterThan(0);
      await expect(page.getByRole('status').filter({ hasText: copy.pending })).toBeVisible();
      const safeDraft =
        (await page.evaluate(() => sessionStorage.getItem('hsm.signup.draft.v1'))) ?? '';
      expect(safeDraft).not.toContain(data.actors[role].phone);
      expect(safeDraft).not.toContain('localNumber');
      await snapshot(page, `signup-seeker-${lang}-restored-channel-pending`);

      restored.release();
      const unavailable = page.getByRole('alert').filter({ hasText: copy.unavailable });
      await expect(unavailable).toBeVisible();
      await expect(create).toHaveCount(0);
      await expect(
        page.getByRole('button', { name: lang === 'ar' ? 'التالي' : 'Next', exact: true }),
      ).toBeDisabled();
      for (const width of [320, 390]) {
        await page.setViewportSize({ width, height: 844 });
        await noOverflow(page);
        await unavailable.scrollIntoViewIfNeeded();
        await snapshot(page, `signup-seeker-${lang}-restored-channel-unavailable-${width}`);
      }
      await retryActualPolicy(page, lang, 'whatsapp', restored);
      // Neither the name nor the phone should survive a reload.
      const restoredName = page.getByLabel(lang === 'ar' ? 'الاسم الكامل' : 'Full Name', {
        exact: true,
      });
      const restoredPhone = page.locator('input[type="tel"]');
      const restoredNext = page.getByRole('button', {
        name: lang === 'ar' ? 'التالي' : 'Next',
        exact: true,
      });
      await expect(restoredName).toHaveValue('');
      await expect(restoredPhone).toHaveValue('');
      await expect(restoredNext).toBeDisabled();
      await restoredName.fill(fullName);
      await restoredPhone.fill(data.actors[role].phone);
      await expect(restoredNext).toBeEnabled();
      await restoredNext.click();
      await expect(consent).not.toBeChecked();
      await expect(create).toBeDisabled();
      await consent.check();
      await expect(create).toBeEnabled();
      await consent.uncheck();
      await expect(create).toBeDisabled();
      await consent.check();
      await expect(create).toBeEnabled();
      expect(restored.credentialPosts).toEqual([]);
      await snapshot(page, `signup-seeker-${lang}-restored-phone-reentered`);
      restoredSignupRecovery.push({
        brand: role,
        language: lang,
        restoredStep: 1,
        consentRestored: false,
        phoneRestoredFromStorage: false,
        enteredDraftRetainedAfterRetry: true,
        signupPosts: 0,
      });
    } finally {
      await restored.dispose();
    }
  }
  async function reconnectForPolicy(context, page) {
    // Real browser online/offline events exercise the existing query reconnect
    // behavior without reaching into application state or inventing a test API.
    await context.setOffline(true);
    await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
    const response = responseTo(page, '/v1/auth/config', 'GET');
    await context.setOffline(false);
    await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(true);
    return response;
  }
  async function preserveConfirmedInputs(context, page, fields, channel, name) {
    const nodes = await Promise.all(fields.map(({ locator }) => locator.elementHandle()));
    expect(nodes.every(Boolean)).toBe(true);
    const assertRetained = async () => {
      for (const [index, { locator, value }] of fields.entries()) {
        await expect(locator).toHaveValue(value);
        expect(await nodes[index].evaluate((node) => node.isConnected)).toBe(true);
      }
    };
    const interruption = await interruptConfiguration(page);
    try {
      expect((await reconnectForPolicy(context, page)).status()).toBe(503);
      await assertRetained();
      expect(interruption.credentialPosts).toEqual([]);
      await snapshot(page, `${name}-policy-refresh-failed`);
      await interruption.restore();
      await assertActualPolicy(await reconnectForPolicy(context, page), channel);
      await assertRetained();
      expect(interruption.credentialPosts).toEqual([]);
      await snapshot(page, `${name}-policy-refresh-recovered`);
    } finally {
      await interruption.dispose();
      await Promise.all(nodes.map((node) => node.dispose()));
    }
  }
  async function submitLogin(page, button) {
    // Real shared-IP throttling remains enabled. Respect its bounded retry
    // delay when the six new accounts and existing role fixtures share a run.
    let response;
    for (let attempt = 0; attempt < 3; attempt++) {
      const pendingResponse = responseTo(page, '/v1/auth/login');
      await button.click();
      response = await pendingResponse;
      if (response.status() !== 429 || attempt === 2) return response;
      const seconds = Math.min(Number(response.headers()['retry-after']) || 60, 65);
      await page.waitForTimeout(seconds * 1000);
    }
    return response;
  }
  async function requestPhone(page, role, lang = 'en', phone = data.actors[role].phone) {
    const actor = data.actors[role];
    await page.goto(`${data.web}/login?${new URLSearchParams({ returnTo: actor.path })}`);
    await selectedPhone(page, role, lang);
    await page.locator('input[type="tel"]').fill(phone);
    const response = await submitLogin(
      page,
      page.getByRole('button', {
        name: lang === 'ar' ? 'إرسال رمز التحقق' : 'Send verification code',
        exact: true,
      }),
    );
    expect(response.status()).toBe(200);
    expect(response.request().postDataJSON()).toEqual({ phoneNumber: phone });
    const challenge = await response.json();
    expect(challenge).toMatchObject({
      otpRequired: true,
      channel: 'whatsapp',
      expiresInSeconds: 300,
      codeLength: 6,
    });
    await expect(page.getByTestId('otp-countdown')).toContainText(/0[45]:[0-5][0-9]/u);
    expect((await probe(page, '/v1/auth/me')).status).toBe(401);
    return challenge;
  }
  async function deliveredCode(phone, after = 0) {
    let latest;
    await expect
      .poll(async () => {
        latest = await rpc('code', { phone });
        return latest.count;
      })
      .toBeGreaterThan(after);
    assert.match(latest.code, /^[0-9]{6}$/u);
    return latest;
  }
  async function verify(page, code, expected = 200) {
    await page.getByTestId('otp-input').fill(code);
    const response = responseTo(page, '/v1/auth/verify-otp');
    await page.getByTestId('otp-input').press('Enter');
    const verified = await response;
    expect(verified.status()).toBe(expected);
    return verified;
  }
  async function assertCustomerDestination(page, role, phone) {
    const destination = {
      seeker: '/home',
      provider: '/provider/activate',
      admin: '/admin',
    }[role];
    await expect(page).toHaveURL(`${data.web}${destination}`);
    const me = await probe(page, '/v1/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.phoneNumber).toBe(phone);
    expect(me.body.roles).toEqual(['customer']);
    if (role === 'admin') {
      await expect(page.getByTestId('admin-access-required-icon')).toBeVisible();
      expect((await probe(page, '/v1/admin/users')).status).toBe(403);
    } else if (role === 'provider') {
      // Registration selects an experience, never provider work authority.
      // The explicit activation screen is available, but no upgrade is clicked.
      await expect(page.getByTestId('activation-screen')).toBeVisible();
      await expect(page.getByTestId('activation-cta')).toBeEnabled();
      await expect(page.getByTestId('provider-bottom-nav')).toHaveCount(0);
      expect((await probe(page, '/v1/me/provider/profile')).status).toBe(403);
      expect((await probe(page, '/v1/me/provider/onboarding/hub')).status).toBe(403);
      const capabilities = await probe(page, '/v1/me/provider/capabilities');
      expect(capabilities.status).toBe(200);
      expect(capabilities.body).toMatchObject({
        allowed: [],
        primaryReason: 'NO_PROVIDER_PROFILE',
      });
    }
    return destination;
  }
  async function completeCustomerJourney(page, role, lang, phone, deliveryCount) {
    const destination = await assertCustomerDestination(page, role, phone);
    let registered;
    await expect
      .poll(async () => {
        registered = await rpc('signupEvidence', { phone });
        return registered.acceptedDeliveries;
      })
      .toBe(deliveryCount);
    expect(registered).toMatchObject({
      sameAccount: true,
      status: 'ACTIVE',
      phoneVerified: true,
      roles: ['customer'],
      providerProfiles: 0,
      activeSessions: 1,
      acceptedDeliveries: deliveryCount,
      registrations: 1,
    });
    await snapshot(page, `signup-${role}-${lang}-verified-destination`);
    expect((await probe(page, '/v1/auth/logout', 'POST', {})).status).toBe(204);
    expect((await probe(page, '/v1/auth/me')).status).toBe(401);
    expect(await rpc('signupEvidence', { phone })).toMatchObject({ activeSessions: 0 });

    const sentBeforeLogin = (await rpc('code', { phone })).count;
    const loginChallenge = await requestPhone(page, role, lang, phone);
    const loginCode = await deliveredCode(phone, sentBeforeLogin);
    const verified = await verify(page, loginCode.code);
    expect(verified.request().postDataJSON().challengeId).toBe(loginChallenge.challengeId);
    expect(await assertCustomerDestination(page, role, phone)).toBe(destination);
    const signedIn = await rpc('signupEvidence', { phone });
    expect(signedIn).toMatchObject({
      sameAccount: true,
      roles: ['customer'],
      providerProfiles: 0,
      activeSessions: 1,
      acceptedDeliveries: deliveryCount,
    });
    expect((await probe(page, '/v1/auth/logout', 'POST', {})).status).toBe(204);
    expect((await probe(page, '/v1/auth/me')).status).toBe(401);
    await page.reload();
    await expect(page).toHaveURL(`${data.web}/login`);
    expect(await rpc('signupEvidence', { phone })).toMatchObject({
      sameAccount: true,
      roles: ['customer'],
      providerProfiles: 0,
      activeSessions: 0,
    });
    registrationJourneys.push({
      brand: role,
      language: lang,
      api: 'ACTUAL_REGISTER_VERIFY_LOGIN_AND_LOGOUT',
      roles: ['customer'],
      destination,
      samePersistedAccount: signedIn.sameAccount,
      providerProfilesCreated: 0,
      privilegedAccess: role === 'seeker' ? 'NOT_REQUESTED' : 'REFUSED_BY_REAL_API',
      sessionsBeforeOtpProof: 0,
      sessionsAfterFinalLogout: 0,
      externalDelivery: 'CAPTURED_TEST_ADAPTER_ONLY',
    });
  }
  async function registerNewAccount(role, lang) {
    const { context, page } = await newPage(lang);
    if (role === 'seeker') await page.clock.install();
    const phone = data.signupPhones[role][lang];
    const freshLabel = lang === 'ar' ? 'طلب رمز جديد' : 'Request a new code';
    const requests = [];
    page.on('request', (request) => {
      if (
        request.method() === 'POST' &&
        ['/v1/auth/register', '/v1/auth/login', '/v1/auth/resend-otp'].some(
          (endpoint) => request.url() === `${data.api}${endpoint}`,
        )
      )
        requests.push(new URL(request.url()).pathname);
    });
    await page.goto(
      `${data.web}/login?${new URLSearchParams({ returnTo: data.actors[role].path })}`,
    );
    await selectedPhone(page, role, lang);
    await page
      .getByRole('button', { name: lang === 'ar' ? 'إنشاء حساب' : 'Sign Up', exact: true })
      .click();
    await expect(page).toHaveURL(`${data.web}/signup`);
    await expect(page.getByTestId('auth-channel-whatsapp')).toBeVisible();
    await page
      .getByLabel(lang === 'ar' ? 'الاسم الكامل' : 'Full Name', { exact: true })
      .fill(lang === 'ar' ? 'نورة أحمد' : 'Noura Ahmad');
    await page.locator('input[type="tel"]').fill(phone);
    await page
      .getByRole('button', { name: lang === 'ar' ? 'التالي' : 'Next', exact: true })
      .click();
    await page.getByRole('checkbox').check();
    const initialResponse = responseTo(page, '/v1/auth/register');
    await page
      .getByRole('button', {
        name: lang === 'ar' ? 'إنشاء الحساب' : 'Create Account',
        exact: true,
      })
      .click();
    const registered = await initialResponse;
    expect(registered.status()).toBe(202);
    expect(registered.request().postDataJSON()).toMatchObject({ phoneNumber: phone });
    expect(registered.request().postDataJSON()).not.toHaveProperty('role');
    expect(registered.request().postDataJSON()).not.toHaveProperty('roles');
    const initial = await registered.json();
    expect(initial).toMatchObject({
      otpRequired: true,
      channel: 'whatsapp',
      expiresInSeconds: 300,
      codeLength: 6,
    });
    const first = await deliveredCode(phone);
    expect((await probe(page, '/v1/auth/me')).status).toBe(401);
    expect(await rpc('signupEvidence', { phone })).toMatchObject({
      sameAccount: true,
      status: 'PENDING_VERIFICATION',
      phoneVerified: false,
      roles: [],
      providerProfiles: 0,
      sessions: 0,
      registrations: 0,
    });
    if (role !== 'seeker') {
      const verified = await verify(page, first.code);
      expect(verified.request().postDataJSON().challengeId).toBe(initial.challengeId);
      expect(requests).toEqual(['/v1/auth/register']);
      await completeCustomerJourney(page, role, lang, phone, 1);
      await context.close();
      return;
    }
    await rpc('expireRegistration', { phone, challengeId: initial.challengeId });
    await page.clock.fastForward(301_000);
    await expect(page.getByTestId('otp-countdown')).toContainText('00:00');
    await expect(page.getByTestId('otp-input')).toBeDisabled();
    await snapshot(page, `signup-${lang}-expired-registration-390`);

    const fresh = page.getByRole('button', { name: freshLabel, exact: true });
    await expect(page.locator('html')).toHaveAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
    expect(requests).toEqual(['/v1/auth/register']);
    for (const width of [320, 390, 430, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      await noOverflow(page);
      if (width === 320 || width === 390) {
        await fresh.scrollIntoViewIfNeeded();
        await expect(fresh).toBeInViewport();
        await snapshot(page, `signup-${lang}-registration-recovery-${width}`);
      }
    }
    await page.setViewportSize({ width: 390, height: 844 });
    const scan = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    accessibility.push({
      surface: `pending-registration-recovery-${lang}`,
      violations: scan.violations.map(({ id, impact }) => ({ id, impact })),
    });
    expect(
      scan.violations.filter((violation) => ['serious', 'critical'].includes(violation.impact)),
    ).toEqual([]);
    await fresh.click();
    await page.getByRole('checkbox').check();
    const renewalResponse = responseTo(page, '/v1/auth/register');
    await page
      .getByRole('button', { name: lang === 'ar' ? 'إنشاء الحساب' : 'Create Account', exact: true })
      .click();
    const renewed = await renewalResponse;
    expect(renewed.status()).toBe(202);
    const recovered = await renewed.json();
    expect(recovered.challengeId).not.toBe(initial.challengeId);
    const latest = await deliveredCode(phone, first.count);
    await expect(page.getByTestId('otp-input')).toHaveValue('');
    await expect(page.getByTestId('otp-countdown')).not.toContainText('00:00');
    await snapshot(page, `signup-${lang}-registration-recovered-otp-390`);
    let evidence;
    await expect
      .poll(async () => {
        evidence = await rpc('signupEvidence', { phone });
        return evidence.acceptedDeliveries;
      })
      .toBe(2);
    expect(evidence).toMatchObject({
      sameAccount: true,
      status: 'PENDING_VERIFICATION',
      phoneVerified: false,
      sessions: 0,
      registrations: 0,
    });
    const oldCode = await probe(page, '/v1/auth/verify-otp', 'POST', {
      challengeId: initial.challengeId,
      code: first.code,
    });
    expect(oldCode.status).toBe(400);
    const verified = await verify(page, latest.code);
    expect(verified.request().postDataJSON().challengeId).toBe(recovered.challengeId);
    expect((await probe(page, '/v1/auth/me')).status).toBe(200);
    const completed = await rpc('signupEvidence', { phone });
    expect(completed).toMatchObject({
      sameAccount: true,
      status: 'ACTIVE',
      phoneVerified: true,
      sessions: 1,
      acceptedDeliveries: 2,
      registrations: 1,
    });
    expect(requests).toEqual(['/v1/auth/register', '/v1/auth/register']);
    registrationRecovery.push({
      language: lang,
      api: 'ACTUAL_REGISTER_AND_VERIFY_OTP',
      expiry: 'PRIVATE_IPC_OWNED_CHALLENGE_AND_BROWSER_CLOCK',
      samePersistedAccount: completed.sameAccount,
      registrationAuditCount: completed.registrations,
      acceptedCapturedDeliveries: completed.acceptedDeliveries,
      sessionsBeforeOtpProof: 0,
      sessionsAfterOtpProof: completed.sessions,
      staleChallengeRejected: true,
      loginOrResendRequests: 0,
    });
    await completeCustomerJourney(page, role, lang, phone, 2);
    await context.close();
  }
  try {
    await mkdir(data.output, { recursive: true });
    for (const lang of ['en', 'ar']) {
      const { context, page } = await newPage(lang);
      for (const role of Object.keys(data.actors)) {
        await page.setViewportSize({ width: 390, height: 844 });
        await recoverInitialPolicy(page, role, lang);
        for (const width of [320, 390, 430, 768, 1024, 1440]) {
          await page.setViewportSize({ width, height: 844 });
          await noOverflow(page);
          await snapshot(page, `${role}-${lang}-${width}`);
        }
      }
      await page.setViewportSize({ width: 1440, height: 1000 });
      await page.evaluate(() => {
        globalThis.document.documentElement.style.zoom = '2';
      });
      await noOverflow(page);
      await snapshot(page, `admin-${lang}-zoom-200`);
      await context.close();
    }
    mark('form-first-policy-failure-and-real-api-recovery');
    mark('responsive-selected-methods');

    for (const lang of ['en', 'ar']) {
      const { context, page } = await newPage(lang);
      for (const role of Object.keys(data.actors)) await recoverSignupPolicy(page, role, lang);
      await context.close();
    }
    mark('signup-policy-recovery-and-empty-reload');
    expect(signupPosts).toBe(0);
    for (const lang of ['en', 'ar']) {
      for (const role of ['seeker', 'provider', 'admin']) await registerNewAccount(role, lang);
    }
    mark('pending-signup-expiry-and-otp-renewal');
    expect(registrationJourneys).toHaveLength(6);
    mark('all-app-new-signup-login-and-logout-with-customer-authority');

    const signedIn = {};
    for (const role of ['seeker', 'provider', 'admin']) {
      const item = await newPage();
      signedIn[role] = item;
      const challenge = await requestPhone(item.page, role);
      const delivered = await deliveredCode(data.actors[role].phone);
      await snapshot(item.page, `${role}-otp`);
      if (role === 'seeker') {
        await item.page.getByTestId('otp-input').fill('12');
        await preserveConfirmedInputs(
          item.context,
          item.page,
          [{ locator: item.page.getByTestId('otp-input'), value: '12' }],
          'whatsapp',
          'seeker-issued-otp',
        );
        mark('issued-challenge-survives-policy-refresh');
        const result = await new AxeBuilder({ page: item.page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();
        accessibility.push({
          surface: 'whatsapp-otp',
          violations: result.violations.map(({ id, impact }) => ({ id, impact })),
        });
        expect(
          result.violations.filter((violation) =>
            ['serious', 'critical'].includes(violation.impact),
          ),
        ).toEqual([]);
        // Keep the reconnect notification in the full-page Axe scan above.
        // Produce a fresh notification afterward so keyboard dismissal does
        // not race its automatic timer while the accessibility scan runs.
        const dismiss = item.page.getByRole('button', {
          name: 'Dismiss notification',
          exact: true,
        });
        // Root shows the notification for 5000ms; Snackbar then takes 320ms
        // to remove it. Cover that lifecycle before creating another notice.
        await expect(dismiss).toHaveCount(0, { timeout: 6_000 });
        await assertActualPolicy(await reconnectForPolicy(item.context, item.page), 'whatsapp');
        await expect(dismiss).toBeVisible();
        await dismiss.focus();
        await expect(dismiss).toBeFocused();
        await item.page.keyboard.press('Enter');
        await expect(dismiss).toHaveCount(0);
        await expect(item.page.getByTestId('otp-input')).toHaveValue('12');
      }
      const verification = await verify(item.page, delivered.code);
      expect(verification.request().postDataJSON().challengeId).toBe(challenge.challengeId);
      const me = await probe(item.page, '/v1/auth/me');
      expect(me.status).toBe(200);
      expect(me.body.id).toBe(data.actors[role].userId);
      expect(me.body.phoneNumber).toBe(data.actors[role].phone);
      const replay = await probe(item.page, '/v1/auth/verify-otp', 'POST', {
        challengeId: challenge.challengeId,
        code: delivered.code,
      });
      expect(replay.status).toBe(400);
      if (role !== 'admin') await item.context.close();
    }
    mark('all-role-phone-only-sessions');

    const expiry = await newPage('ar');
    await expiry.page.clock.install();
    const beforeCount = (await rpc('code', { phone: data.actors.seeker.phone })).count;
    const old = await requestPhone(expiry.page, 'seeker', 'ar');
    await deliveredCode(data.actors.seeker.phone, beforeCount);
    await rpc('expire', { challengeId: old.challengeId });
    await expiry.page.clock.fastForward(301_000);
    await expect(expiry.page.getByTestId('otp-countdown')).toContainText('00:00');
    await expect(
      expiry.page.getByRole('status').filter({ hasText: 'انتهت صلاحية الرمز' }),
    ).toBeVisible();
    await expect(expiry.page.getByTestId('otp-input')).toHaveValue('');
    const requestNewCode = expiry.page.getByRole('button', {
      name: 'طلب رمز جديد',
      exact: true,
    });
    await expect(requestNewCode).toBeEnabled();
    await snapshot(expiry.page, 'seeker-ar-expired');
    const renewal = await submitLogin(expiry.page, requestNewCode);
    expect(renewal.status()).toBe(200);
    expect(renewal.request().postDataJSON()).toEqual({ phoneNumber: data.actors.seeker.phone });
    expect((await renewal.json()).challengeId).not.toBe(old.challengeId);
    const fresh = await deliveredCode(data.actors.seeker.phone, beforeCount + 1);
    await expect(expiry.page.getByTestId('otp-countdown')).not.toContainText('00:00');
    await verify(expiry.page, fresh.code);
    expect((await probe(expiry.page, '/v1/auth/me')).status).toBe(200);
    mark('expiry-and-fresh-code');
    await expiry.context.close();

    const admin = signedIn.admin.page;
    await admin.goto(`${data.web}/admin/settings`);
    await expect(admin.locator('input[name="auth-channel"][value="email"]')).toBeEnabled();
    await admin.locator('input[name="auth-channel"][value="email"]').check();
    const saved = responseTo(admin, '/v1/admin/settings', 'PATCH');
    await admin.getByRole('button', { name: 'Save changes', exact: true }).click();
    expect((await saved).status()).toBe(200);
    const evidence = await rpc('policyEvidence');
    expect(evidence.value).toBe('email');
    expect(evidence.history).toBeGreaterThan(0);
    await admin.reload();
    await expect(admin.locator('input[name="auth-channel"][value="email"]')).toBeChecked();
    mark('admin-policy-switch');

    for (const lang of ['en', 'ar']) {
      const { context, page } = await newPage(lang);
      for (const role of Object.keys(data.actors)) {
        await recoverInitialPolicy(page, role, lang, 'email');
      }
      await context.close();
    }
    mark('saved-admin-email-honored-after-config-recovery');

    const email = await newPage();
    await email.page.goto(`${data.web}/login`);
    await expect(email.page.getByTestId('auth-channel-email')).toBeVisible();
    await expect(email.page.locator('input[type="tel"]')).toHaveCount(0);
    await expect(email.page.getByTestId('auth-channel-whatsapp')).toHaveCount(0);
    await expect(email.page.locator('input[type=email]')).toHaveAttribute(
      'autocomplete',
      'username webauthn',
    );
    await snapshot(email.page, 'email-selected');
    await email.page.locator('input[type="email"]').fill(data.email);
    await preserveConfirmedInputs(
      email.context,
      email.page,
      [{ locator: email.page.locator('input[type="email"]'), value: data.email }],
      'email',
      'email-credential-draft',
    );
    mark('credential-draft-survives-policy-refresh');
    const challenge = responseTo(email.page, '/v1/auth/login');
    await email.page.getByRole('button', { name: 'Log In', exact: true }).click();
    expect((await challenge).status()).toBe(200);
    await verify(email.page, await rpc('emailCode'));
    expect((await probe(email.page, '/v1/auth/me')).status).toBe(200);
    mark('email-method-isolated');

    // Save the third mode through the same screen and exercise both choices
    // against the real public configuration across the three entry points.
    const dualOption = admin.locator('input[name="auth-channel"][value="both"]');
    await dualOption.check();
    const dualSaved = responseTo(admin, '/v1/admin/settings', 'PATCH');
    await admin.getByRole('button', { name: 'Save changes', exact: true }).click();
    expect((await dualSaved).status()).toBe(200);
    expect(await rpc('policyEvidence')).toMatchObject({ value: 'both', history: 2 });
    await admin.reload();
    await expect(dualOption).toBeChecked();
    for (const lang of ['en', 'ar']) {
      const duo = await newPage(lang, 320);
      for (const role of Object.keys(data.actors)) {
        const { page } = duo;
        await page.goto(
          `${data.web}/login?${new URLSearchParams({ returnTo: data.actors[role].path })}`,
        );
        await selectedPhone(page, role, lang);
        const change = page.getByTestId('change-otp-channel');
        await change.focus();
        await page.keyboard.press('Enter');
        await expect(page.locator('input[type=email]')).toBeEditable();
        await expect(page.locator('input[type=tel]')).toHaveCount(0);
        await noOverflow(page);
        await change.click();
        await selectedPhone(page, role, lang);
        await noOverflow(page);
        await snapshot(page, `${role}-dual-${lang}`);
      }
      await duo.context.close();
    }
    mark('admin-both-methods-and-keyboard-switch');
    // OTP submission above uses keyboard Enter against the real code field.
    mark('accessibility-and-keyboard');
    expect(pageErrors).toEqual([]);
    expect(signupPosts).toBe(8);
    await writeFile(
      path.join(data.output, 'acceptance.json'),
      JSON.stringify(
        {
          evidence: 'REAL_API_REAL_POSTGRES_REAL_REDIS_CAPTURED_EXTERNAL_WHATSAPP',
          providerDelivery: 'SIMULATED_EXTERNAL_BOUNDARY',
          publicConfigurationFailures: 'INTERCEPTED_PRESENTATION_ONLY',
          successfulConfigurationReads: 'ACTUAL_API_AND_POSTGRES_AFTER_UNROUTE',
          configurationRecovery,
          signupRecovery,
          restoredSignupRecovery,
          registrationRecovery,
          registrationJourneys,
          signupPosts,
          phases,
          accessibility,
          responsive: {
            widths: [320, 390, 430, 768, 1024, 1440],
            languages: ['en', 'ar'],
            brands: ['seeker', 'provider', 'admin'],
            cssZoom: '200%',
          },
          realWhatsAppRecipient: false,
        },
        null,
        2,
      ),
    );
  } finally {
    await Promise.all(browser.contexts().map((context) => context.close()));
    await browser.close();
  }
}
