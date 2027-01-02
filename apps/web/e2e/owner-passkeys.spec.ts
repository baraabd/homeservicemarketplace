import { randomBytes } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { expectNoHorizontalPageOverflow, seedLanguage, signedInAdmin, stubApi } from './fixtures';

const key = (name: string) => ({
  id: name.toLowerCase(),
  name,
  createdAt: '2027-01-01T10:00:00Z',
  lastUsedAt: null,
});

function registrationOptions(rpId: string, challengeId: string) {
  return {
    challengeId,
    options: {
      challenge: randomBytes(32).toString('base64url'),
      timeout: 120_000,
      rp: { id: rpId, name: 'Owner UI test' },
      user: { id: 'b3duZXI', name: 'owner', displayName: 'Owner' },
      pubKeyCredParams: [
        { type: 'public-key', alg: -7 },
        { type: 'public-key', alg: -257 },
      ],
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    },
  };
}

async function setupOwner(
  page: Page,
  baseURL: string | undefined,
  lang: 'ar' | 'en',
  automaticPresenceSimulation: boolean,
) {
  // WebAuthn requires a domain for the relying party. Use the same preview
  // listener as the other UI tests, reached by its loopback name.
  const team = new URL('/admin/team#owner-passkeys', baseURL);
  if (team.hostname === '127.0.0.1') team.hostname = 'localhost';
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'usb',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation,
    },
  });
  await seedLanguage(page, lang);
  const csrf = 'synthetic-owner-csrf';
  await page.context().addCookies([{ url: team.origin, name: 'hsm_csrf', value: csrf }]);
  await stubApi(page, {
    me: { ...signedInAdmin(), isPrimaryAdmin: true },
    extra: { '/admin/team': { members: [], audit: [] } },
  });
  return { team, csrf, cdp, authenticatorId };
}

for (const lang of ['ar', 'en'] as const) {
  const ar = lang === 'ar';
  test(`owner can cancel a pending device prompt and register with a fresh challenge in ${lang}`, async ({
    page,
    baseURL,
  }, testInfo) => {
    // Reproduce the narrow viewport from the report in desktop Chrome too.
    if (testInfo.project.name === 'chromium-desktop')
      await page.setViewportSize({ width: 412, height: 968 });
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.name));
    page.on('console', (message) => {
      if (
        message.type() === 'error' ||
        (message.type() === 'warning' && /webauthn|publickey|passkey/i.test(message.text()))
      ) {
        errors.push(message.type() + ' at ' + message.location().url.split('?')[0]);
      }
    });
    const { team, cdp, authenticatorId } = await setupOwner(page, baseURL, lang, false);
    const attempts: string[] = [];
    const verified: string[] = [];
    await page.route(/\/v1\/admin\/passkeys(?:\/|$)/, async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path === '/v1/admin/passkeys') {
        return route.fulfill({
          json: {
            required: true,
            canRegisterFirst: !verified.length,
            keys: verified.length ? [key('Laptop')] : [],
          },
        });
      }
      if (path.endsWith('/register/options')) {
        const options = registrationOptions(team.hostname, 'attempt-' + (attempts.length + 1));
        attempts.push(options.options.challenge);
        return route.fulfill({ json: options });
      }
      if (path.endsWith('/register/verify')) {
        const { challengeId, response } = request.postDataJSON();
        const client = JSON.parse(
          Buffer.from(response.response.clientDataJSON, 'base64url').toString(),
        );
        expect(client).toMatchObject({
          type: 'webauthn.create',
          origin: team.origin,
          challenge: attempts[1],
        });
        verified.push(challengeId);
        return route.fulfill({ json: { ok: true } });
      }
      return route.fallback();
    });
    await page.goto(team.href);
    const section = page.locator('#owner-passkeys');
    const name = section.getByLabel(ar ? 'اسم مفتاح المرور' : 'Passkey name');
    const add = section.getByRole('button', { name: ar ? 'إضافة مفتاح مرور' : 'Add passkey' });
    const create = section.getByRole('button', {
      name: ar ? 'إنشاء مفتاح المرور' : 'Create passkey',
    });
    await name.fill('Laptop');
    await add.click();
    await expect(create).toHaveAccessibleDescription(
      ar ? /لا تحتاج إلى موافقة مسؤول آخر/ : /No other administrator needs to approve/,
    );
    await create.click();
    await expect(section.getByRole('status')).toContainText(
      ar ? 'أكّد على جهازك' : 'Confirm on your device',
    );
    await expect(section.getByRole('timer')).toContainText(ar ? 'الوقت المتبقي' : 'Time left');
    await expectNoHorizontalPageOverflow(page);
    const cancel = section.getByRole('button', { name: ar ? 'إلغاء الطلب' : 'Cancel request' });
    await expect(cancel).toBeEnabled();
    await cancel.click();
    await expect(section.getByRole('timer')).toHaveCount(0);
    await expect(name).toHaveValue('Laptop');
    await expect(add).toBeEnabled();
    expect(verified).toHaveLength(0);
    // Allow the real CTAP2 authenticator to finish only after cancellation.
    await cdp.send('WebAuthn.setAutomaticPresenceSimulation', { authenticatorId, enabled: true });
    await add.click();
    await create.click();
    await expect(
      section.getByRole('button', { name: ar ? 'إزالة Laptop' : 'Remove Laptop' }),
    ).toBeDisabled();
    expect(attempts).toHaveLength(2);
    expect(attempts[0]).not.toBe(attempts[1]);
    expect(verified).toEqual(['attempt-2']);
    expect(errors).toEqual([]);
  });

  test(`owner can cancel a sensitive request in ${lang} without sending a proof or replaying`, async ({
    page,
    baseURL,
  }) => {
    await seedLanguage(page, lang);
    await page.context().addCookies([{ url: baseURL!, name: 'hsm_csrf', value: 'test-owner' }]);
    await stubApi(page, {
      me: { ...signedInAdmin(), isPrimaryAdmin: true },
      extra: {
        '/admin/team': { members: [], audit: [] },
        '/admin/passkeys': {
          required: true,
          canRegisterFirst: false,
          keys: [key('Laptop'), key('Backup')],
        },
      },
    });
    const calls: string[] = [];
    await page.route('**/v1/admin/passkeys/**', async (route) => {
      const request = route.request();
      if (request.method() !== 'POST') return route.fallback();
      calls.push(new URL(request.url()).pathname);
      return route.fulfill({
        status: 409,
        json: {
          error: {
            code: 'OWNER_PASSKEY_REQUIRED',
            details: {
              challengeId: 'owner-attempt',
              action: 'POST /v1/admin/passkeys/:id/remove',
              options: { challenge: 'dGVzdA', userVerification: 'required' },
            },
          },
        },
      });
    });
    await page.goto('/admin/team');
    const remove = page.getByRole('button', { name: ar ? 'إزالة Laptop' : 'Remove Laptop' });
    await expect(remove).toBeEnabled();
    await expectNoHorizontalPageOverflow(page);
    await remove.click();
    const dialog = page.getByRole('dialog', { name: ar ? 'تأكيد الإجراء' : 'Confirm this action' });
    await expect(dialog).toHaveAttribute('dir', ar ? 'rtl' : 'ltr');
    await expect(dialog.getByText(ar ? 'إزالة مفتاح مرور' : 'Remove a passkey')).toBeVisible();
    await expect(
      dialog.getByRole('button', {
        name: ar ? 'التحقق بمفتاح المرور' : 'Verify with passkey',
      }),
    ).toBeVisible();
    await expectNoHorizontalPageOverflow(page);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(remove).toBeEnabled();
    expect(calls).toEqual(['/v1/admin/passkeys/laptop/remove']);
  });
}

test('only one remaining key cannot be removed, including from the mobile owner page', async ({
  page,
}) => {
  await seedLanguage(page, 'ar');
  await stubApi(page, {
    me: { ...signedInAdmin(), isPrimaryAdmin: true },
    extra: {
      '/admin/team': { members: [], audit: [] },
      '/admin/passkeys': { required: true, canRegisterFirst: false, keys: [key('Laptop')] },
    },
  });
  await page.goto('/admin/team');
  await expect(page.getByRole('button', { name: 'إزالة Laptop' })).toBeDisabled();
  await expectNoHorizontalPageOverflow(page);
});

test('enrolls a passkey and retries exactly the reviewed invitation once after verification', async ({
  page,
  baseURL,
}) => {
  const { team, csrf } = await setupOwner(page, baseURL, 'ar', true);

  const challenge = randomBytes(32).toString('base64url');
  const approval = 'synthetic-single-use-approval';
  const posts: string[] = [];
  const invites: (string | null)[] = [];
  let credentialId: string | undefined;
  await page.route('**/v1/admin/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.slice('/v1/admin/'.length);
    if (path === 'passkeys')
      return route.fulfill({
        json: {
          required: true,
          canRegisterFirst: !credentialId,
          keys: credentialId ? [key('Laptop')] : [],
        },
      });
    if (request.method() !== 'POST') return route.fallback();
    posts.push(path);
    const headers = request.headers();
    expect(headers['x-csrf-token']).toBe(csrf);
    expect(headers['x-owner-approval']).toBe(
      path === 'team/invite' && invites.length === 1 ? approval : undefined,
    );
    const body = request.postDataJSON();
    if (path === 'passkeys/register/options') {
      expect(body).toEqual({ name: 'Laptop' });
      return route.fulfill({ json: registrationOptions(team.hostname, 'registration') });
    }
    if (path === 'passkeys/register/verify') {
      expect(body.challengeId).toBe('registration');
      credentialId = body.response.id;
      return route.fulfill({ json: { ok: true } });
    }
    if (path === 'passkeys/verify') {
      expect(body.challengeId).toBe('invitation');
      expect(body.response.id).toBe(credentialId);
      const { clientDataJSON, signature } = body.response.response;
      expect(signature).toBeTruthy();
      expect(JSON.parse(Buffer.from(clientDataJSON, 'base64url').toString())).toMatchObject({
        type: 'webauthn.get',
        origin: team.origin,
        challenge,
      });
      return route.fulfill({ json: { approval } });
    }
    if (path !== 'team/invite') return route.fallback();
    invites.push(request.postData());
    if (invites.length === 1)
      return route.fulfill({
        status: 409,
        json: {
          error: {
            code: 'OWNER_PASSKEY_REQUIRED',
            details: {
              challengeId: 'invitation',
              action: 'POST /v1/admin/team/invite',
              options: {
                challenge,
                userVerification: 'required',
                rpId: team.hostname,
                allowCredentials: [{ type: 'public-key', id: credentialId }],
              },
            },
          },
        },
      });
    return route.fulfill({ status: 201, json: { member: { ...body, status: 'INVITED' } } });
  });

  await page.goto(team.href);
  await page.getByLabel('اسم مفتاح المرور').fill('Laptop');
  await page.getByRole('button', { name: 'إضافة مفتاح مرور' }).click();
  await page.getByRole('button', { name: 'إنشاء مفتاح المرور' }).click();
  await expect(page.getByRole('button', { name: 'إزالة Laptop' })).toBeDisabled();
  await page.getByRole('button', { name: 'دعوة موظف' }).click();
  const form = page.getByRole('dialog', { name: 'دعوة موظف' });
  await form.getByLabel('الاسم الأول').fill('ليلى');
  await form.getByLabel('اسم العائلة').fill('حسن');
  await form.getByLabel('بريد العمل').fill('invitee@example.test');
  await form.getByLabel('محاسب', { exact: true }).check();
  await form.getByLabel('سبب القرار').fill('مراجعة التسويات');
  await form.getByRole('button', { name: 'مراجعة القرار' }).click();
  await form.getByRole('button', { name: 'تأكيد القرار' }).click();
  const prompt = page.getByRole('dialog', { name: 'تأكيد الإجراء' });
  await expect(prompt.getByText('دعوة موظف')).toBeVisible();
  expect(invites).toHaveLength(1);
  await prompt.getByRole('button', { name: 'التحقق بمفتاح المرور' }).click();
  await expect(page.getByText('حُفظ القرار للحساب')).toBeVisible();
  expect(posts).toEqual([
    'passkeys/register/options',
    'passkeys/register/verify',
    'team/invite',
    'passkeys/verify',
    'team/invite',
  ]);
  expect(JSON.parse(invites[0]!)).toMatchObject({
    email: 'invitee@example.test',
    roles: ['accountant'],
  });
  expect(invites[1]).toBe(invites[0]);
});
