import { expect, test, type Page } from '@playwright/test';

const startup = '**/v1/app/startup';

// Only API responses are fixtures. Vite, native ESM and the complete
// application graph are real; this is startup coverage, not API acceptance.
test.beforeEach(async ({ page }) => {
  await page.route(startup, (route) => route.fulfill({ json: { splashDurationSeconds: 3 } }));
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

// Measure in the document so Playwright polling and renderer round trips cannot
// inflate the duration. Moving the original splash outside #root keeps it live.
async function observeSplash(page: Page) {
  await page.addInitScript(() => {
    let start: number | undefined;
    let mounted: number | undefined;
    let shell: Element | null = null;
    const observer = new MutationObserver(() => {
      const splash = document.getElementById('startup-loading');
      if (splash) {
        start ??= performance.now();
        shell ??= splash.closest('main');
      }
      if (start === undefined) return;
      // The first React commit replaces the static main. The selector cards
      // may arrive later because that route is lazy-loaded.
      const root = document.getElementById('root');
      if (mounted === undefined && shell && !shell.isConnected && root?.firstElementChild) {
        mounted = performance.now();
        if (splash && root.inert) performance.mark('splash-inert');
      }
      if (!splash) {
        performance.measure('splash-duration', { start });
        if (mounted !== undefined) performance.measure('splash-after-mount', { start: mounted });
        observer.disconnect();
      }
    });
    observer.observe(document, { childList: true, subtree: true });
  });
}

async function splashTiming(page: Page) {
  await expect(page.locator('#startup-loading')).toHaveCount(0);
  await expect(page.locator('#root')).toHaveJSProperty('inert', false);
  await expect(page.getByTestId('app-card-seeker')).toBeVisible();
  const timing = await page.evaluate(() => ({
    elapsed: performance.getEntriesByName('splash-duration')[0].duration,
    afterMount: performance.getEntriesByName('splash-after-mount')[0]?.duration,
    mountedBehindSplash: performance.getEntriesByName('splash-inert').length > 0,
  }));
  expect(timing.afterMount, 'The splash must remain until React commits').toBeDefined();
  return timing;
}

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

test('the configured duration covers first paint and app startup only once per tab', async ({
  page,
}) => {
  const methods: string[] = [];
  await page.route(startup, (route) => {
    methods.push(route.request().method());
    return route.fulfill({ json: { splashDurationSeconds: 5 } });
  });
  await observeSplash(page);
  await page.goto('/select');
  const cold = await splashTiming(page);
  expect(cold.mountedBehindSplash).toBe(true);
  // Allow one frame for the browser timer's rounding.
  expect(cold.elapsed).toBeGreaterThanOrEqual(5_000 - 16);

  await page.reload();
  const warm = await splashTiming(page);
  expect(warm.afterMount).toBeLessThan(1_000);
  expect(methods).toEqual(['GET']);
});

test('the branded splash follows system preferences until React mounts', async ({ page }) => {
  await observeSplash(page);
  await page.route(startup, (route) => route.fulfill({ json: { splashDurationSeconds: 0 } }));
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
  expect((await splashTiming(page)).afterMount).toBeLessThan(1_000);
});

for (const modulePath of ['main.tsx', 'bootstrap.tsx', 'app/App.tsx']) {
  test(`failure in ${modulePath} reports once and keyboard Retry loads the application`, async ({
    page,
  }) => {
    await page.route(startup, (route) => route.fulfill({ json: { splashDurationSeconds: 10 } }), {
      times: 1,
    });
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
    await expect(page.locator('#startup-error[data-nosnippet]')).toBeVisible({ timeout: 5000 });
    await expect(page.locator('#root')).toHaveJSProperty('inert', false);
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
  await observeSplash(page);
  await page.route(startup, (route) => route.abort());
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
  expect((await splashTiming(page)).elapsed).toBeGreaterThanOrEqual(3_000 - 16);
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
