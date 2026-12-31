import { expect, test, type Locator, type Page } from '@playwright/test';
import { expectNoHorizontalPageOverflow, seedLanguage, stubApi } from './fixtures';

const services = [
  ['ac-repair', 'البرادات والمكيفات', 'Refrigerators and air conditioning'],
  ['plumbing', 'التمديدات الصحية', 'Plumbing'],
  ['cleaning', 'تنظيف المنازل والمحلات', 'Home and commercial cleaning'],
  ['electrical', 'الكهرباء', 'Electrical'],
].map(([slug, labelAr, labelEn], i) => ({
  id: slug,
  slug,
  labelAr,
  labelEn,
  isLeaf: true,
  parentId: i === 2 ? 'care' : 'maintenance',
}));
const groups = [
  {
    id: 'maintenance',
    slug: 'maintenance',
    labelAr: 'الصيانة المنزلية',
    labelEn: 'Home maintenance',
    isLeaf: false,
  },
  { id: 'care', slug: 'care', labelAr: 'العناية بالمنزل', labelEn: 'Home care', isLeaf: false },
];

// Reproduce a signed-in device, where the asynchronously loaded activity card
// participates in the mobile hero's layout. A guest-only overflow check cannot
// catch an inline-size container collapsing inside a centered flex column.
async function assertActivityGeometry(page: Page, card: Locator) {
  await expect(card).toBeVisible();
  const geometry = await card.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const text = element.querySelector('strong')!.getBoundingClientRect();
    const action = element.querySelector('.bm-personal-action')!.getBoundingClientRect();
    return {
      width: rect.width,
      height: rect.height,
      titleWidth: text.width,
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
      actionContained:
        action.left >= rect.left - 1 &&
        action.right <= rect.right + 1 &&
        action.bottom <= rect.bottom + 1,
    };
  });
  const viewport = page.viewportSize()!;
  expect(geometry.width).toBeGreaterThanOrEqual(Math.min(245, viewport.width * 0.76));
  expect(geometry.height).toBeLessThan(220);
  expect(geometry.titleWidth).toBeGreaterThan(70);
  expect(geometry.scrollWidth - geometry.clientWidth).toBeLessThanOrEqual(1);
  expect(geometry.actionContained).toBe(true);
  await expectNoHorizontalPageOverflow(page);
}

for (const lang of ['ar', 'en'] as const) {
  test(
    'signed-in Android landing keeps activity, services and footer readable in ' + lang,
    async ({ page }, info) => {
      if (info.project.name === 'chromium-mobile')
        await page.setViewportSize({ width: lang === 'ar' ? 320 : 390, height: 844 });
      await seedLanguage(page, lang);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.addInitScript(() => {
        Object.assign(window, {
          CapacitorCustomPlatform: { name: 'android' },
          Capacitor: {
            getPlatform: () => 'android',
            isNativePlatform: () => true,
            PluginHeaders: [
              { name: 'SecureStorage', methods: [{ name: 'internalGetItem', rtype: 'promise' }] },
            ],
            nativePromise: async () => ({ data: null }),
          },
        });
      });
      await stubApi(page, {
        me: {
          id: 'landing-owner',
          firstName: 'Sam',
          lastName: 'Lee',
          email: 'sam@example.test',
          status: 'ACTIVE',
          roles: ['customer', 'provider'],
          permissions: [],
        },
        extra: {
          '/v1/services/annual-plans': [],
          '/v1/services': { items: [...groups, ...services] },
          '/v1/me/provider/capabilities': {
            allowed: ['VIEW_MARKETPLACE', 'VIEW_OWN_PROFILE', 'EDIT_OWN_PROFILE'],
          },
          '/v1/me/provider/profile': { profile: { availability: 'ONLINE' } },
          '/v1/provider/available-requests': { items: [], nextCursor: null },
          '/v1/me/requests': {
            items: [
              { id: 'request-1', status: 'OPEN_FOR_BIDS', bidsCount: 2, category: services[0] },
            ],
            nextCursor: null,
          },
        },
      });
      await page.goto('/');
      await expect(page.locator('.bm-installed')).toBeVisible();
      const hero = page.locator('.bm-hero');
      await hero.getByRole('button', { name: lang === 'ar' ? 'أنا مهني' : 'I’m a pro' }).click();
      const card = hero.locator('.bm-personal-card');
      await expect(card).toHaveAttribute('href', '/provider/jobs');
      await assertActivityGeometry(page, card);
      const availability = hero.locator('.bm-personal-availability');
      await expect(availability).toHaveAttribute('href', '/provider/profile');
      expect((await availability.boundingBox())!.height).toBeLessThan(100);
      await expect(hero.getByRole('combobox')).toBeEnabled();
      if (info.project.name === 'chromium-mobile')
        await info.attach('professional-hero', {
          body: await hero.screenshot(),
          contentType: 'image/png',
        });

      // The catalog retains two independent, readable actions on every card.
      const tiles = page.locator('#services .bm-tile');
      await expect(tiles).toHaveCount(4);
      for (const tile of await tiles.all()) {
        const box = (await tile.boundingBox())!;
        expect(box.width).toBeGreaterThan(95);
        expect(box.height).toBeGreaterThan(90);
      }
      const details = page.locator('#services .bm-service-details');
      await expect(details).toHaveCount(4);
      for (const detail of await details.all())
        expect((await detail.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await expect(
        page.getByRole('link', {
          name: lang === 'ar' ? 'تفاصيل التمديدات الصحية' : 'About Plumbing',
        }),
      ).toHaveAttribute('href', '/services/plumbing');
      const catalog = page.locator('#services');
      await catalog
        .getByRole('button', { name: lang === 'ar' ? 'العناية بالمنزل' : 'Home care' })
        .click();
      await expect(tiles).toHaveCount(1);
      await catalog
        .getByRole('button', { name: lang === 'ar' ? 'الكل' : 'All', exact: true })
        .click();
      await expect(tiles).toHaveCount(4);
      const footer = page.locator('.market-footer');
      await expect(
        footer.getByRole('link', { name: lang === 'ar' ? 'من نحن' : 'About us' }),
      ).toHaveCount(1);
      await expect(
        footer.getByRole('link', { name: lang === 'ar' ? 'المركز الإعلامي' : 'Press room' }),
      ).toHaveCount(1);
      if (page.viewportSize()!.width <= 760) {
        const footerGroups = await footer.locator('.market-links section').all();
        expect(footerGroups).toHaveLength(4);
        const pro = (await footerGroups[2].boundingBox())!;
        const customer = (await footerGroups[3].boundingBox())!;
        expect(Math.abs(pro.y - customer.y)).toBeLessThanOrEqual(1);
        expect(Math.abs(pro.width - customer.width)).toBeLessThanOrEqual(1);
      }
      if (info.project.name === 'chromium-mobile') {
        await info.attach('services', {
          body: await page.locator('#services').screenshot(),
          contentType: 'image/png',
        });
        await info.attach('footer', {
          body: await footer.screenshot(),
          contentType: 'image/png',
        });
      }
      await expectNoHorizontalPageOverflow(page);
      await hero
        .getByRole('button', { name: lang === 'ar' ? 'أحتاج خدمة' : 'I need help' })
        .click();
      await expect(card).toHaveAttribute('href', '/home/requests/request-1/bids');
      await assertActivityGeometry(page, card);
    },
  );
}
