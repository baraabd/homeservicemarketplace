/* global document, NodeFilter, innerHeight, window */
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const web = createRequire(new URL('../../apps/web/package.json', import.meta.url));
const { chromium } = web('@playwright/test');
const directory = new URL('./screenshots/', import.meta.url);
const origin = 'http://127.0.0.1:5173';
const api = 'http://127.0.0.1:4000';
const options = {
  viewport: { width: 430, height: 932 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
  locale: 'ar-SY',
  reducedMotion: 'reduce',
};

async function signIn(browser, role) {
  const page = await browser.newPage(options);
  await page.addInitScript(() => {
    if (!localStorage.getItem('hsm.lang')) localStorage.setItem('hsm.lang', 'en');
  });
  const password = process.env['STORE_REVIEW_' + role + '_PASSWORD'];
  const code = process.env['STORE_REVIEW_' + role + '_CODE'];
  if (!password || !code) throw new Error();
  await page.goto(origin + (role === 'CUSTOMER' ? '/home' : '/provider/bids'));
  const email = role.toLowerCase() + '@store-review.example.test';
  await page.locator('input[type=email]').fill(email);
  await page.locator('input[type=password]').fill(password);
  await page.getByRole('button', { name: 'Log In', exact: true }).click();
  await page.getByTestId('otp-input').fill(code);
  await page.getByRole('button', { name: 'Confirm' }).click();
  await page.waitForURL((url) => url.origin === origin && !url.pathname.startsWith('/login'));
  const session = await page.request.get(api + '/v1/auth/session');
  const user = await session.json();
  if (user?.email !== email || user.lastName !== 'Demo') throw new Error();
  await page.evaluate(() => localStorage.setItem('hsm.lang', 'ar'));
  return page;
}

async function screen(page, path, filename, ready) {
  await page.goto(origin + path);
  await ready();
  await page.evaluate(() => document.fonts.ready);
  await page.waitForLoadState('networkidle');
  if (page.url() !== origin + path || (await page.locator('input[type=password]').count()))
    throw new Error();
  // Check only text actually in the viewport. The full public policy includes
  // a support contact outside the captured permission guide.
  const text = await page.evaluate(() => {
    const visible = [];
    const nodes = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (nodes.nextNode()) {
      const range = document.createRange();
      range.selectNodeContents(nodes.currentNode);
      const rect = range.getBoundingClientRect();
      if (rect.height && rect.bottom > 0 && rect.top < innerHeight)
        visible.push(nodes.currentNode.textContent);
    }
    return visible.join(' ');
  });
  if (/@|\b[A-Za-z0-9_-]{24,}\b|\d{7,}/u.test(text)) throw new Error();
  const bytes = await page.screenshot({ animations: 'disabled', type: 'png' });
  if (bytes.length >= 800 * 1024) throw new Error();
  await writeFile(new URL(filename + '.png', directory), bytes);
  console.log(filename, bytes.length, 'bytes');
}

async function run() {
  if (process.env.STORE_REVIEW_ONLY !== 'isolated') throw new Error();
  await mkdir(fileURLToPath(directory), { recursive: true });
  const browser = await chromium.launch();
  try {
    const customer = await signIn(browser, 'CUSTOMER');
    await screen(customer, '/home', '01-services-ar', () =>
      customer.getByText('التمديدات الصحية', { exact: true }).first().waitFor(),
    );
    await screen(customer, '/home/bookings/review-booking', '02-booking-ar', () =>
      customer.getByText('مراحل الطلب', { exact: true }).waitFor(),
    );
    await customer.close();
    const provider = await signIn(browser, 'PROFESSIONAL');
    await screen(provider, '/provider/bids', '03-provider-bids-ar', () =>
      provider.locator('[data-testid^="provider-bid-open-booking-"]').first().waitFor(),
    );
    await provider.close();
    const privacy = await browser.newPage(options);
    await privacy.addInitScript(() => localStorage.setItem('hsm.lang', 'ar'));
    await screen(privacy, '/legal/privacy', '04-privacy-ar', async () => {
      const guide = privacy.locator('aside details > summary');
      await guide.click();
      await privacy.evaluate(() => document.fonts.ready);
      await guide.evaluate((element) => {
        element.scrollIntoView({ block: 'start', behavior: 'instant' });
        window.scrollBy(0, -document.querySelector('header').offsetHeight - 14);
      });
    });
  } finally {
    await browser.close();
  }
}

run().catch(() => {
  // Browser errors can contain form input. Do not log exceptions, traces or screenshots of login.
  console.error(
    'Capture stopped. Verify the isolated instance, demo data, browser and release build.',
  );
  process.exitCode = 1;
});
