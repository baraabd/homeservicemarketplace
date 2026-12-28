import { expect, test, type Locator, type Page } from '@playwright/test';
import { expectNoHorizontalPageOverflow, seedLanguage, stubApi } from './fixtures';

// Exercise the real compiled worker, including a new document with no mounted
// React tree. Only the application's API is replaced with guest fixtures.
test.use({ serviceWorkers: 'allow' });

const screens = [
  { width: 320, height: 568, top: 28, bottom: 20, left: 8, right: 12 },
  { width: 360, height: 640, top: 44, bottom: 34, left: 10, right: 16 },
  { width: 568, height: 320, top: 12, bottom: 21, left: 44, right: 32 },
] as const;

type Screen = (typeof screens)[number];

async function prepareGuest(page: Page) {
  await seedLanguage(page, 'ar');
  await stubApi(page, {
    extra: {
      '/v1/services': {
        items: [
          {
            id: 'wood',
            slug: 'custom-furniture',
            labelEn: 'Custom furniture',
            labelAr: 'تفصيل أثاث',
            isLeaf: true,
          },
        ],
      },
    },
  });
}

async function openGuest(page: Page) {
  await prepareGuest(page);
  await page.goto('/explore');
  await expect(page.getByText('تفصيل أثاث', { exact: true })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
}

// Emulate the browser's env(safe-area-inset-*) so we test the application's
// actual CSS mappings, including the standalone worker document.
async function screenEmulator(page: Page) {
  const session = await page.context().newCDPSession(page);
  return async ({ width, height, ...insets }: Screen) => {
    await page.setViewportSize({ width, height });
    await session.send('Emulation.setSafeAreaInsetsOverride', { insets });
  };
}

async function expectWithinSafeArea(elements: Locator, screen: Screen) {
  await expect(elements.first()).toBeVisible();
  await expect
    .poll(
      () =>
        elements.evaluateAll(
          (items, safe) =>
            items.flatMap((element) => {
              const { top, bottom, left, right } = element.getBoundingClientRect();
              const fits =
                top >= safe.top - 1 &&
                bottom <= safe.height - safe.bottom + 1 &&
                left >= safe.left - 1 &&
                right <= safe.width - safe.right + 1;
              return fits ? [] : [{ text: element.textContent, top, bottom, left, right }];
            }),
          screen,
        ),
      { message: 'Outside safe area at ' + screen.width + '×' + screen.height },
    )
    .toEqual([]);
}

test('guest header and bottom tabs fit the asymmetric safe area in RTL', async ({ page }) => {
  await openGuest(page);
  const resize = await screenEmulator(page);
  for (const screen of screens) {
    await resize(screen);
    const tabs = page.getByRole('navigation').getByRole('button');
    await expect(tabs).toHaveCount(4);
    await expectWithinSafeArea(page.locator('header a'), screen);
    await expectWithinSafeArea(tabs, screen);
    await expectNoHorizontalPageOverflow(page);
  }
});

test('connection loss keeps a guest draft, allows retry and never replays a write', async ({
  page,
  context,
}) => {
  const writes: string[] = [];
  page.on('request', (request) => {
    if (
      ['POST', 'PATCH', 'PUT', 'DELETE'].includes(request.method()) &&
      /\/v1\/(me|media|conversations)\//.test(request.url())
    )
      writes.push(request.url());
  });
  await openGuest(page);
  const resize = await screenEmulator(page);
  await resize(screens[0]);
  await page.getByText('تفصيل أثاث', { exact: true }).click();
  const notes = page.locator('textarea').first();
  const draft = 'خزانة للمطبخ';
  await notes.fill(draft);
  const offline = page.getByRole('dialog', { name: 'انقطع الاتصال بالإنترنت' });
  for (const screen of screens) {
    await resize(screen);
    await context.setOffline(true);
    await expect(offline).toBeVisible();
    await expect(offline).toHaveAttribute('dir', 'rtl');
    await expect(offline).toContainText('لن تُرسل الطلبات أو المدفوعات تلقائيًا');
    await page.keyboard.press('Escape');
    await expect(offline).toBeVisible();
    const retry = offline.getByRole('button', { name: 'إعادة المحاولة' });
    await expectWithinSafeArea(offline.getByRole('button'), screen);
    await expect(retry).toBeInViewport({ ratio: 0.99 });
    await retry.click();
    const status = offline.getByRole('status');
    await expect(status).toHaveText('ما زال الاتصال منقطعًا');
    await expectWithinSafeArea(status, screen);
    await expectNoHorizontalPageOverflow(page);
    if (screen === screens.at(-1)) {
      await offline.getByRole('button', { name: 'متابعة دون اتصال' }).click();
      await expect(offline).toHaveCount(0);
      await expect(notes).toHaveValue(draft);
    }
    await context.setOffline(false);
    await expect(offline).toHaveCount(0);
    const notice = page.getByText('عاد الاتصال بالإنترنت', { exact: true });
    const close = page.getByRole('button', { name: 'إغلاق الإشعار', exact: true });
    await expectWithinSafeArea(notice, screen);
    // A partially transparent panel loses contrast against light form controls
    // even if its final colors are accessible. Include the transition itself.
    const panel = await notice.evaluate((label) => {
      const style = getComputedStyle(label.parentElement!);
      return { opacity: style.opacity, transition: style.transitionProperty };
    });
    expect(panel.opacity).toBe('1');
    expect(panel.transition).not.toMatch(/\b(?:all|opacity)\b/);
    await expectWithinSafeArea(close, screen);
    await close.press('Enter');
    await expect(notice).toHaveCount(0);
    await expect(notes).toHaveValue(draft);
  }
  expect(writes).toEqual([]);
});

test('installed worker serves a private-data-free retry page on offline relaunch', async ({
  page,
  context,
}) => {
  await openGuest(page);
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller?.state))
    .toBe('activated');
  await page.close();

  await context.setOffline(true);
  const restarted = await context.newPage();
  await prepareGuest(restarted);
  const resize = await screenEmulator(restarted);
  await resize(screens[0]);
  const result = await restarted.goto('/explore');
  expect(result?.fromServiceWorker()).toBe(true);
  expect(result?.status()).toBe(503);
  expect(result?.headers()['cache-control']).toBe('no-store');
  await expect(restarted.getByRole('heading', { name: 'تعذّر الاتصال بالإنترنت' })).toBeVisible();
  await expect(restarted.locator('html')).toHaveAttribute('dir', 'rtl');
  await expectNoHorizontalPageOverflow(restarted);
  expect(await restarted.evaluate(() => caches.keys())).toEqual([]);
  const retry = restarted.getByRole('link', { name: /Retry/ });
  await expect(retry).toBeInViewport({ ratio: 0.99 });
  await expectWithinSafeArea(retry, screens[0]);
  await context.setOffline(false);
  await retry.click();
  await expect(restarted.getByText('تفصيل أثاث', { exact: true })).toBeVisible();
  await expect(restarted).toHaveURL(/\/explore$/);
});
