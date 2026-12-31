import { expect, test } from '@playwright/test';
import { expectNoHorizontalPageOverflow, seedLanguage, stubApi } from './fixtures';

// Exercise the bundled router in a phone viewport. The mocked bridge only
// reports an empty keychain, so this test never reads a device credential.
for (const os of ['android', 'ios'] as const) {
  test(
    os + ' offers both roles from one install and keeps the customer session on cancel',
    async ({ page }) => {
      await page.setViewportSize({ width: os === 'android' ? 320 : 390, height: 844 });
      await seedLanguage(page, os === 'android' ? 'ar' : 'en');
      await page.addInitScript((platform) => {
        localStorage.setItem('hsm.ff.providerOnboardingV2', 'true');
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
        });
      }, os);
      const writes: string[] = [];
      page.on('request', (req) => {
        const path = new URL(req.url()).pathname;
        if (req.method() === 'POST' && /^\/v1\/(?:auth\/|me\/provider\/upgrade)/u.test(path))
          writes.push(path);
      });
      await stubApi(page, { me: null });
      await page.goto('/');
      const customer = page.getByTestId('app-card-seeker');
      const professional = page.getByTestId('app-card-provider');
      await expect(customer).toHaveAttribute('href', '/explore');
      await expect(professional).toHaveAttribute('href', '/explore/pro');
      await expect(page.getByTestId('app-signup-seeker')).toHaveAttribute('href', '/signup');
      await expect(page.getByTestId('app-signup-provider')).toHaveAttribute('href', '/signup');
      await expect(
        page.locator(
          'a[href^="/admin"], a[href^="/technical"], a[href^="https://play.google.com"], a[href^="https://apps.apple.com"]',
        ),
      ).toHaveCount(0);
      await expectNoHorizontalPageOverflow(page);

      await stubApi(page, {
        me: {
          id: 'existing-customer',
          firstName: 'Sam',
          lastName: 'Example',
          roles: ['customer'],
          status: 'ACTIVE',
          email: 'sam@example.test',
        },
      });
      await page.goto('/home/profile');
      await page.getByTestId('profile-open-provider').click();
      await expect(page.getByTestId('activation-cta')).toBeVisible();
      await page.getByTestId('onboarding-v2-close').click();
      await expect(page).toHaveURL(/\/select$/);
      await expect(customer).toHaveAttribute('href', '/home');
      await expect(professional).toHaveAttribute('href', '/provider');
      await expect(page.getByTestId('app-signup-provider')).toHaveCount(0);
      await expectNoHorizontalPageOverflow(page);
      expect(writes).toEqual([]);
    },
  );
}
