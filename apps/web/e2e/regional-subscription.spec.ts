import { expect, test } from '@playwright/test';
import { expectNoHorizontalPageOverflow, seedLanguage, signedInAdmin, stubApi } from './fixtures';

// Exercise the bundled router and the native launch boundary. Device payment
// sheets and signed receipts require the separate store acceptance run.
for (const os of ['ios', 'android'] as const) {
  test(
    os + ' keeps Syrian digital plans free of external checkout even on a legacy link',
    async ({ page }) => {
      const insets = { left: 10, right: 17, top: 32, bottom: 25 };
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets });
      await seedLanguage(page, 'ar');
      await page.addInitScript((platform) => {
        Object.assign(window, {
          CapacitorCustomPlatform: { name: platform },
          Capacitor: {
            getPlatform: () => platform,
            isNativePlatform: () => true,
            PluginHeaders: [
              { name: 'SecureStorage', methods: [{ name: 'internalGetItem', rtype: 'promise' }] },
            ],
            nativePromise: async () => ({ data: null }),
          },
          ApplePaySession: { canMakePayments: () => true },
        });
      }, os);
      const endpoint = '/me/annual-plans/store';
      const requests: string[] = [];
      page.on('request', (req) => {
        const path = new URL(req.url()).pathname;
        if (/^\/v1\/.*(?:annual-plans|money|manual-payments|subscriptions)/u.test(path))
          requests.push(path);
      });
      await stubApi(page, {
        me: { ...signedInAdmin(), id: 'provider-1', roles: ['provider'] },
        extra: {
          [endpoint]: {
            countryCode: 'SY',
            current: { code: 'basic', nameAr: 'المجانية', nameEn: 'Basic' },
            membership: null,
            blocked: false,
            store: null,
          },
        },
      });
      await page.goto(os === 'ios' ? '/provider/my-plan' : '/provider/manual-payments/draft');
      await expect(page.getByText('المجانية', { exact: true })).toBeVisible();
      await expect(page.getByText(/غير متاح حاليًا/)).toBeVisible();
      await expect(page.getByRole('main')).toHaveAttribute('dir', 'rtl');
      await expect(page.getByRole('main')).not.toContainText(/Apple Pay|شام كاش|تحويل|شراء عبر/iu);
      await expect(page.locator('main a[href^="http"]')).toHaveCount(0);
      expect(requests).toEqual(['/v1' + endpoint]);
      await expectNoHorizontalPageOverflow(page);
      const nav = await page.getByRole('navigation').boundingBox();
      expect(nav!.y).toBeGreaterThanOrEqual(insets.top);
      expect(nav!.x).toBeGreaterThanOrEqual(insets.left);
      expect(nav!.x + nav!.width).toBeLessThanOrEqual(
        page.viewportSize()!.width - insets.right + 1,
      );
    },
  );
}
