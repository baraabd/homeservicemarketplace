import { expect, test } from '@playwright/test';

// Only auth HTTP responses are fixtures. Vite, native ESM and the complete
// application graph are real; this is startup coverage, not API acceptance.
test.beforeEach(async ({ page }) => {
  await page.route('**/v1/auth/**', (route) => {
    const request = route.request();
    const publicPolicy =
      request.method() === 'GET' && new URL(request.url()).pathname === '/v1/auth/config';
    const anonymousSession =
      request.method() === 'GET' && new URL(request.url()).pathname === '/v1/auth/session';
    return route.fulfill({
      status: publicPolicy || anonymousSession ? 200 : 401,
      contentType: 'application/json',
      body: JSON.stringify(
        publicPolicy
          ? { otpChannel: 'email', whatsappAvailable: false }
          : anonymousSession
            ? null
            : { message: 'Unauthorized' },
      ),
    });
  });
});

test('cold entry renders and all three application choices reach their login', async ({
  page,
}, testInfo) => {
  const errors: string[] = [];
  const brokenModules: string[] = [];
  const policyStatuses: number[] = [];
  const identityStatuses: number[] = [];
  const bootSignals: string[] = [];
  await page.route('**/v1/technical/incidents/startup', (route) => {
    bootSignals.push(route.request().postDataJSON().signal);
    return route.fulfill({ status: 202, json: {} });
  });
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('response', (response) => {
    const pathname = new URL(response.url()).pathname;
    if (pathname === '/v1/auth/config') policyStatuses.push(response.status());
    if (pathname === '/v1/auth/session') identityStatuses.push(response.status());
    if (response.request().resourceType() === 'script' && response.status() >= 400) {
      brokenModules.push(`${response.status()} ${response.url()}`);
    }
  });
  const started = Date.now();
  await page.goto('/');
  await expect(page.getByTestId('app-card-seeker')).toBeVisible();
  await expect(page.getByTestId('app-card-provider')).toBeVisible();
  await expect(page.getByTestId('app-card-admin')).toBeVisible();
  await testInfo.attach('entry-timing', {
    body: JSON.stringify({ coldEntryMs: Date.now() - started }),
    contentType: 'application/json',
  });
  await testInfo.attach('entry', {
    body: await page.screenshot({ fullPage: true }),
    contentType: 'image/png',
  });

  for (const app of ['seeker', 'provider', 'admin']) {
    await page.goto('/select');
    await page.getByTestId(app === 'admin' ? 'app-card-admin' : `app-signin-${app}`).click();
    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByTestId(`auth-hero-${app}`)).toBeVisible();
    await expect(page.locator('input[type="email"]')).toBeVisible();
  }
  expect(errors).toEqual([]);
  expect(brokenModules).toEqual([]);
  expect(bootSignals).not.toContain('WEB_BOOT');
  expect(policyStatuses.length).toBeGreaterThanOrEqual(3);
  expect(policyStatuses.every((status) => status === 200)).toBe(true);
  expect(identityStatuses.length).toBeGreaterThan(0);
  expect(identityStatuses.every((status) => status === 200)).toBe(true);
});

test('the branded splash follows system preferences until React mounts', async ({ page }) => {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const bootstrap = '**/src/bootstrap.tsx*';
  await page.route(bootstrap, async (route) => {
    await pending;
    await route.continue();
  });

  const splash = page.locator('#startup-loading');
  const animations = () => splash.evaluate((el) => el.getAnimations({ subtree: true }).length);
  try {
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'no-preference' });
    await Promise.all([
      page.waitForRequest(bootstrap),
      page.goto('/', { waitUntil: 'domcontentloaded' }),
    ]);
    await expect(splash).toHaveRole('status');
    await expect(splash.locator('.startup-label')).toHaveCSS('width', '1px');
    const announcement = await splash.ariaSnapshot();
    expect(announcement).toContain('تحميل');
    expect(announcement).toContain('Loading');
    const city = splash.locator('.startup-city');
    await expect(city).toBeVisible();
    await city.evaluate((img: HTMLImageElement) => img.decode());
    await expect(splash.locator('.startup-dots i')).toHaveCount(3);
    await expect.poll(animations).toBeGreaterThan(0);

    const light = await splash.evaluate((el) => getComputedStyle(el).backgroundColor);
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
    await expect(splash).not.toHaveCSS('background-color', light);
    await expect.poll(animations).toBe(0);

    const mark = splash.locator('img[src="/bamrak/mark.svg"]');
    await expect(mark).toBeVisible();
    await mark.evaluate((img: HTMLImageElement) => img.decode());
    const box = (await mark.boundingBox())!;
    const viewport = page.viewportSize()!;
    expect(box.width).toBeGreaterThanOrEqual(Math.min(viewport.width * 0.4, 200));
    expect(Math.abs(box.x + box.width / 2 - viewport.width / 2)).toBeLessThan(2);
    expect(Math.abs(box.y + box.height / 2 - viewport.height / 2)).toBeLessThan(
      viewport.height * 0.1,
    );
  } finally {
    release();
  }
  await expect(page.getByTestId('app-card-seeker')).toBeVisible();
  await expect(splash).toHaveCount(0);
});

for (const modulePath of ['main.tsx', 'bootstrap.tsx', 'app/App.tsx']) {
  test(`failure in ${modulePath} reports once and keyboard Retry loads the application`, async ({
    page,
  }) => {
    const moduleUrl = '**/src/' + modulePath + '*';
    const reports: unknown[] = [];
    await page.route('**/v1/technical/incidents/startup', (route) => {
      reports.push(route.request().postDataJSON());
      return route.fulfill({ status: 202, json: {} });
    });
    // Let the component load, then fail while React renders it. A rejected
    // dynamic import alone cannot exercise the rendering boundary.
    await page.route(moduleUrl, (route) =>
      modulePath === 'app/App.tsx'
        ? route.fulfill({
            contentType: 'text/javascript',
            body: 'export default function App() { throw new Error("render failure"); }',
          })
        : route.abort(),
    );
    await page.goto('/');
    await expect(page.locator('#startup-error[data-nosnippet]')).toBeVisible();
    await expect(page.getByRole('alert')).toContainText('The application could not start');
    await expect(page.getByRole('alert')).toContainText('تعذّر بدء التطبيق');
    await expect(page.locator('#startup-loading')).toBeHidden();
    await expect.poll(() => reports).toEqual([{ signal: 'WEB_BOOT', application: 'UNKNOWN' }]);
    await page.unroute(moduleUrl);
    const retry = page.getByRole('button', { name: 'إعادة المحاولة / Retry' });
    await expect(retry).toBeFocused();
    await retry.press('Enter');
    await expect(page.getByTestId('app-card-seeker')).toBeVisible();
    await expect(page.locator('#startup-error')).toHaveCount(0);
    expect(reports).toHaveLength(1);
  });
}

test('the public selector renders when the API is unavailable', async ({ page }) => {
  await page.addInitScript(() => window.localStorage.setItem('hsm.lang', 'en'));
  await page.route('**/v1/auth/**', (route) => route.abort());
  const errors: string[] = [];
  const credentialRequests: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => {
    if (
      request.method() === 'POST' &&
      ['/v1/auth/login', '/v1/auth/register'].includes(new URL(request.url()).pathname)
    )
      credentialRequests.push(request.url());
  });
  await page.goto('/');
  await expect(page.getByTestId('app-card-seeker')).toBeVisible();
  await expect(page.getByTestId('app-card-provider')).toBeVisible();
  await page.getByTestId('app-signin-seeker').click();
  await expect(page.getByTestId('auth-hero-seeker')).toBeVisible();
  await expect(page.getByTestId('auth-channel-whatsapp')).toBeVisible();
  await expect(page.getByRole('alert')).toHaveText(
    'The sign-in service is temporarily unavailable. Please try again shortly.',
  );
  const phone = page.locator('input[type="tel"]');
  await phone.fill('2025550123');
  await phone.press('Enter');
  await expect(phone).toHaveValue('2025550123');
  await expect(page.locator('input[type="email"]')).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Send verification code', exact: true }),
  ).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Try again', exact: true })).toBeEnabled();
  expect(credentialRequests).toEqual([]);
  expect(errors).toEqual([]);
});
