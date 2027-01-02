import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { expectNoHorizontalPageOverflow, seedLanguage, stubApi } from './fixtures';

import { INTAKE_TEST_CATALOG } from '../src/app/features/request-intake/testFixtures';

const items = [
  { id: 'repairs', slug: 'repairs', labelEn: 'Repairs', labelAr: 'صيانة', isLeaf: false },
  {
    id: 'pipes',
    slug: 'plumbing',
    labelEn: 'Plumbing',
    labelAr: 'سباكة',
    parentId: 'repairs',
    isLeaf: true,
  },
  {
    id: 'wood',
    slug: 'custom-furniture',
    labelEn: 'Custom furniture',
    labelAr: 'تفصيل أثاث',
    isLeaf: true,
  },
  {
    id: 'power',
    slug: 'electrical',
    labelEn: 'Electrical',
    labelAr: 'كهرباء',
    parentId: 'repairs',
    isLeaf: true,
  },
];

async function prepare(page: Page, signedIn = false) {
  const me = signedIn
    ? {
        id: 'customer-1',
        firstName: 'Sam',
        lastName: 'Lee',
        roles: ['customer', 'provider'],
        email: 'sam@example.test',
        status: 'ACTIVE',
        permissions: [],
      }
    : null;
  await stubApi(page, {
    me,
    extra: {
      '/me/request-intakes/templates': { ...INTAKE_TEST_CATALOG, templates: [] },
      '/v1/services/annual-plans': [],
      '/v1/services': { items },
    },
  });
  await page.goto('/');
  await expect(page.getByTestId('service-plumbing')).toBeEnabled();
}

test('Arabic landing starts a guided guest request without exposing its description in history', async ({
  page,
}) => {
  const writes: string[] = [];
  page.on('request', (req) => {
    if (req.method() !== 'GET' && /\/v1\/(me|auth|provider|media)\//.test(req.url()))
      writes.push(req.url());
  });
  await prepare(page);
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByTestId('selector-brand')).toHaveText('بأمرك');
  const description = 'تسريب تحت المجلى في المطبخ';
  await page.getByRole('textbox', { name: 'ابحث عن خدمة أو صِف المشكلة' }).fill(description);
  await expect(page.getByTestId('service-electrical')).toHaveCount(0);
  await page.getByRole('button', { name: 'اطلب خدمة', exact: true }).click();
  await expect(page).toHaveURL(/\/explore$/);
  await expect(page.getByRole('dialog').locator('textarea').first()).toHaveValue(description);
  expect(await page.evaluate(() => JSON.stringify(history.state))).not.toContain(description);
  expect(writes).toEqual([]);
});

test('the same search keeps a dual-role customer signed in and opens the editor once', async ({
  page,
}) => {
  await seedLanguage(page, 'en');
  await prepare(page, true);
  const description = 'Custom furniture for the study';
  await page.getByRole('textbox', { name: /Find a service/ }).fill(description);
  await page.getByTestId('service-custom-furniture').click();
  await expect(page).toHaveURL(/\/home$/);
  await expect(page.getByRole('dialog').locator('textarea').first()).toHaveValue(description);
  await expect(page.getByRole('dialog')).toHaveCount(1);
});

test('ambiguous searches require a choice and never overwrite an existing guest draft', async ({
  page,
}) => {
  await seedLanguage(page, 'en');
  await prepare(page);
  const search = page.getByRole('textbox', { name: /Find a service/ });
  await search.fill('Plumbing electrical');
  await search.press('Enter');
  await expect(page.getByTestId('service-custom-furniture')).toHaveCount(0);
  await expect(page.getByTestId('service-electrical')).toBeVisible();
  await expect(page.getByTestId('service-plumbing')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await search.fill('Custom furniture for a bedroom');
  await page.getByTestId('service-custom-furniture').click();
  await expect(page.getByRole('dialog').locator('textarea')).toHaveValue(
    'Custom furniture for a bedroom',
  );
  await page.getByRole('dialog').locator('textarea').fill('Keep these notes');
  await page.goBack();
  await page.getByTestId('service-electrical').click();
  const confirm = page.getByRole('dialog', { name: 'You have an unfinished request' });
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await page.getByTestId('resume-guest-request').click();
  await expect(page.getByRole('dialog').locator('textarea')).toHaveValue('Keep these notes');
});

test('the service catalog uses only active leaf rows and the calculator does not price jobs', async ({
  page,
}) => {
  await prepare(page);
  await expectNoHorizontalPageOverflow(page);
  await expect(page.locator('#services .bm-tile')).toHaveCount(3);
  await expect(page.locator('#services')).not.toContainText(/ل\.س|دقيقة|\$|SYP/);
  await page.locator('#services').getByRole('button', { name: 'صيانة', exact: true }).click();
  await expect(page.locator('#services .bm-tile')).toHaveCount(2);
  await page.getByTestId('lang-toggle').click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  await expectNoHorizontalPageOverflow(page);
  await page.locator('footer').getByRole('link', { name: 'Useful tools' }).click();
  await page.getByRole('button', { name: 'Paint', exact: true }).click();
  await page.getByLabel('Area (m²)').fill('٣٠');
  await page.getByLabel('Coats').fill('٢');
  await page.getByLabel('Coverage (m²/L)').fill('١٠');
  await expect(page.locator('output')).toContainText('6');
  await expectNoHorizontalPageOverflow(page);
  await page.goBack();
  await page.getByTestId('app-card-provider').click();
  await expect(page).toHaveURL(/\/explore\/pro$/);
  await expect(page.getByText('BAmrak for professionals')).toBeVisible();
});

for (const lang of ['ar', 'en'] as const) {
  test('public launch page has accessible controls in ' + lang, async ({ page }) => {
    await seedLanguage(page, lang);
    await prepare(page);
    await page.evaluate(() => document.fonts.ready);
    const report = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(
      report.violations.map(({ id, nodes }) => [
        id,
        nodes.map((n) => [n.target, n.failureSummary]),
      ]),
    ).toEqual([]);
  });
}

test('public specialty exposes its canonical URL and starts a guest draft', async ({ page }) => {
  await seedLanguage(page, 'en');
  await prepare(page);
  await page.getByRole('link', { name: 'About Plumbing' }).click();
  await expect(page).toHaveURL(/\/services\/plumbing$/);
  await expect(page).toHaveTitle('Plumbing | BAmrak');
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    'href',
    /\/services\/plumbing$/,
  );
  const structured = await page.locator('script[type="application/ld+json"]').textContent();
  expect(JSON.parse(structured ?? '{}')).toMatchObject({
    '@type': 'Service',
    name: 'Plumbing',
    url: page.url(),
  });
  await expectNoHorizontalPageOverflow(page);
  await page.getByRole('button', { name: 'Request service' }).click();
  await expect(page).toHaveURL(/\/explore$/);
  await expect(page.getByRole('dialog')).toBeVisible();
});

test('dual-role session can reach shared tools and switch surfaces from profile', async ({
  page,
}) => {
  await seedLanguage(page, 'en');
  await prepare(page, true);
  await page.goto('/home/profile');
  const apps = page.getByRole('navigation', { name: 'Switch roles' });
  await expect(apps.getByRole('link', { name: 'Switch to professional' })).toHaveAttribute(
    'href',
    '/provider',
  );
  await apps.getByRole('link', { name: 'Useful tools' }).click();
  await expect(page).toHaveURL(/\/tools$/);
  await apps.getByRole('link', { name: 'Switch to customer' }).click();
  await expect(page).toHaveURL(/\/home$/);
  const mark = page.getByTestId('home-header-avatar');
  await expect(mark.getByRole('img', { name: 'Online' })).toBeVisible();
  await page.context().setOffline(true);
  await page.getByTestId('offline-continue').click();
  await expect(mark.getByRole('img', { name: 'Offline' })).toBeVisible();
  await page.context().setOffline(false);
  await expect(mark.getByRole('img', { name: 'Online' })).toBeVisible();
});

test('Arabic app guides open the guest journey for the selected role on a narrow phone', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await stubApi(page, { me: null, extra: { '/v1/services': { items } } });
  for (const [role, label, target] of [
    ['customer', 'افتح قسم العميل', '/explore'],
    ['professional', 'افتح قسم المهني', '/explore/pro'],
  ]) {
    await page.goto('/apps/' + role);
    const open = page.getByRole('link', { name: label, exact: true });
    await expect(open).toHaveAttribute('href', target);
    await expect(page.locator('link[rel=canonical]')).toHaveAttribute(
      'href',
      new URL('/apps/' + role, page.url()).href,
    );
    await expectNoHorizontalPageOverflow(page);
    await open.click();
    await expect(page).toHaveURL((url) => url.pathname === target);
  }
});

test('the mobile journal links to approved articles and filters results in Arabic', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const story = {
    category: 'decor',
    slug: 'wall-colour',
    title: 'كيف تختار لون غرفة الجلوس؟',
    summary: 'مقارنة العيّنات في ضوء الصباح والمساء.',
    publishedAt: '2026-12-29T18:00:00Z',
  };
  await seedLanguage(page, 'ar');
  await prepare(page);
  await page.route('**/v1/editorial/guides?*', (route) => {
    const params = new URL(route.request().url()).searchParams;
    return route.fulfill({
      json: { items: params.get('category') === 'cleaning' ? [] : [story], more: false },
    });
  });
  const button = page.getByRole('button', { name: 'القائمة', exact: true });
  await button.click();
  const menu = page.locator('#bm-nav');
  await expect(menu.getByText('أفكار لبيتك')).toBeVisible();
  await expectNoHorizontalPageOverflow(page);
  await page.keyboard.press('Escape');
  await expect(button).toBeFocused();
  await page.locator('#journal').scrollIntoViewIfNeeded();
  await expect(page.getByRole('link', { name: story.title })).toHaveAttribute(
    'href',
    '/guides/wall-colour',
  );
  await page.locator('#journal').getByRole('link', { name: 'كل المقالات' }).click();
  await expect(page).toHaveURL(/\/guides$/);
  await expect(page.getByRole('link', { name: story.title })).toBeVisible();
  await expectNoHorizontalPageOverflow(page);
  await page.getByRole('button', { name: 'تنظيف', exact: true }).click();
  await expect(page.getByText(/لا توجد مقالات/)).toBeVisible();
  await page.getByRole('button', { name: 'عرض الكل', exact: true }).click();
  await expect(page.getByRole('link', { name: story.title })).toBeVisible();
  const audit = await new AxeBuilder({ page })
    .include('.jr-index')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(audit.violations).toEqual([]);
});

test('all 30 published guides have public links across five reloadable pages', async ({ page }) => {
  await seedLanguage(page, 'ar');
  await prepare(page);
  const items = Array.from({ length: 30 }, (_, i) => ({
    slug: 'sample-' + (i + 1),
    title: 'دليل المنزل ' + (i + 1),
    category: 'decor',
    summary: 'نصائح للمنزل',
  }));
  await page.route('**/v1/editorial/guides?*', (route) => {
    const params = new URL(route.request().url()).searchParams;
    const size = Number(params.get('limit'));
    const offset = (Number(params.get('page')) - 1) * size;
    return route.fulfill({
      json: {
        items: items.slice(offset, offset + size),
        total: items.length,
        more: offset + size < items.length,
      },
    });
  });
  await page.goto('/guides');
  const links = page.locator('#journal-browse article a');
  const pages = page.locator('.jr-pages');
  const canonical = page.locator('head link[rel="canonical"]');
  const seen: string[] = [];
  for (let n = 1; n <= 5; n++) {
    const path = n === 1 ? '/guides' : '/guides?page=' + n;
    await expect(links.first()).toHaveAttribute('href', '/guides/sample-' + ((n - 1) * 7 + 1));
    await expect(canonical).toHaveAttribute('href', new URL(path, page.url()).href);
    await expect(page.locator('#journal-browse a[href="/guides-archive"]')).toBeVisible();
    await expectNoHorizontalPageOverflow(page);
    seen.push(
      ...(await links.evaluateAll((elements) =>
        elements.map((link) => link.getAttribute('href')!),
      )),
    );
    if (n === 5) break;
    const next = pages.locator('a[rel="next"]');
    await expect(next).toHaveAttribute('href', '/guides?page=' + (n + 1));
    await next.click();
    if (n === 1) await page.reload();
  }
  expect(seen).toEqual(items.map((item) => '/guides/' + item.slug));
  await expect(pages.locator('a[rel="next"]')).toHaveCount(0);
  await page.goBack();
  await expect(links.first()).toHaveAttribute('href', '/guides/sample-22');
  await expect(canonical).toHaveAttribute('href', new URL('/guides?page=4', page.url()).href);
});
