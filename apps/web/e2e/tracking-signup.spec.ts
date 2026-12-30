import { expect, test } from '@playwright/test';
import { expectNoHorizontalPageOverflow, seedLanguage, stubApi } from './fixtures';

test('consented provider smart link, assistance, survey and withdrawal', async ({ page }) => {
  await seedLanguage(page, 'en');
  await stubApi(page);
  const calls: { path: string; payload: Record<string, unknown> }[] = [];
  await page.route('**/v1/tracking/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === 'POST') calls.push({ path, payload: request.postDataJSON() });
    if (path.endsWith('/resolve/join-pro'))
      return route.fulfill({
        json: {
          slug: 'join-pro',
          campaign: 'Winter',
          channel: 'email',
          destinationUrl: '/signup',
          appDeepLink: '/provider',
        },
      });
    if (path.endsWith('/rules')) return route.fulfill({ json: { providerHesitationSeconds: 90 } });
    return route.fulfill({ json: { accepted: true } });
  });
  await page.goto('/r/provider/join-pro?utm_medium=newsletter&gclid=private-click');
  const privacy = page.getByRole('button', { name: 'Privacy choices' });
  const help = page.getByRole('button', { name: 'Need help registering?' });
  await expect(help).toBeVisible();
  expect(calls).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem('bm.device.v1'))).toBeNull();
  await privacy.click();
  await page.getByRole('checkbox', { name: /Visit and signup analytics/ }).check();
  await page.getByRole('button', { name: 'Save choices' }).click();
  await expect
    .poll(() => calls.find((call) => call.path.endsWith('/progress'))?.payload.step_name)
    .toBe('signup_started');
  await expect.poll(() => JSON.stringify(calls)).toContain('link_opened');
  expect(JSON.stringify(calls)).not.toContain('private-click');
  expect(calls.find((call) => call.path.endsWith('/progress'))?.payload).toMatchObject({
    role: 'provider',
    marketing_consent: false,
    recovery_consent: false,
    context: {
      link_slug: 'join-pro',
      utm_first: { campaign: 'Winter', medium: 'newsletter', source: 'email' },
    },
  });
  await help.click();
  await expect(page.getByRole('dialog', { name: 'Need help registering?' })).toContainText(
    'Step 1',
  );
  await page.getByRole('button', { name: 'Report a signup issue' }).click();
  const survey = page.getByRole('dialog', { name: 'What stopped you from registering?' });
  await expect(survey).toBeVisible();
  await expectNoHorizontalPageOverflow(page);
  await survey.getByRole('button', { name: /verification code/ }).click();
  await expect(survey).not.toBeVisible();
  const feedback = calls.filter((call) => call.path.endsWith('/feedback'));
  expect(feedback).toHaveLength(2);
  expect(feedback[0].payload).toMatchObject({ role: 'provider', step_name: 'signup_started' });
  expect(feedback[0].payload).not.toHaveProperty('reason');
  expect(feedback[1].payload).toMatchObject({
    reason: 'otp_problem',
    session_id: feedback[0].payload.session_id,
  });
  await privacy.click();
  await page.getByRole('button', { name: 'Essential only' }).click();
  await expect.poll(() => calls.some((call) => call.path.endsWith('/withdraw'))).toBe(true);
  expect(
    await page.evaluate(() => [
      localStorage.getItem('bm.device.v1'),
      sessionStorage.getItem('bm.session.v1'),
    ]),
  ).toEqual([null, null]);
  await help.click();
  await expect(page.getByRole('button', { name: 'Report a signup issue' })).toHaveCount(0);
});

test('disabled analytics never prevents anonymous Arabic help', async ({ page }) => {
  await seedLanguage(page, 'ar');
  await stubApi(page);
  const posts: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().includes('/v1/tracking/')) posts.push(r.url());
  });
  await page.goto('/select');
  await page.getByRole('link', { name: 'انضم كمهني' }).click();
  await page.getByRole('button', { name: 'تحتاج مساعدة في التسجيل؟' }).click();
  const dialog = page.getByRole('dialog', { name: 'تحتاج مساعدة في التسجيل؟' });
  await expect(dialog).toHaveAttribute('dir', 'rtl');
  await expectNoHorizontalPageOverflow(page);
  await dialog.getByRole('button', { name: 'متابعة التسجيل' }).click();
  expect(posts).toEqual([]);
});
