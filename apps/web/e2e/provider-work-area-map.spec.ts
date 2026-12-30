import { expectStreetMap } from './street-map';
import { expect, test, type Page } from '@playwright/test';
import { expectNoHorizontalPageOverflow } from './fixtures';
import { assertFontsReady } from './prototype-assets';
import { installProviderMarketWorkspace } from './provider-market-fixtures';

const areaName = (lang: 'en' | 'ar') =>
  lang === 'ar' ? 'Jeddah, المملكة العربية السعودية' : 'Jeddah, Saudi Arabia';

async function openSavedWorkArea(page: Page, lang: 'en' | 'ar') {
  const fixture = await installProviderMarketWorkspace(page, lang);
  await page.goto('/provider/jobs');
  await expect(page.getByTestId('provider-map-work-area')).toHaveText(areaName(lang));
  await expectStreetMap(page.locator('.leaflet-container'));
  await assertFontsReady(page);
  expect(fixture.missing).toEqual([]);
}

test.describe('Provider saved work area and request button', () => {
  for (const lang of ['en', 'ar'] as const) {
    test(`request button remains centered and usable (${lang})`, async ({ page }, testInfo) => {
      // Reproduce the reported iPhone16 viewport; the other projects retain
      // their standard tablet/desktop widths from playwright.config.ts.
      if (testInfo.project.name === 'chromium-mobile') {
        await page.setViewportSize({ width: 393, height: 852 });
      }
      await openSavedWorkArea(page, lang);
      await expect(page.locator('html')).toHaveAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
      const control = page.getByTestId('pull-up-control');
      const area = page.getByTestId('provider-jobs-map-area');
      await expect(control).toBeVisible();
      const [buttonBox, areaBox] = await Promise.all([control.boundingBox(), area.boundingBox()]);
      expect(buttonBox).not.toBeNull();
      expect(areaBox).not.toBeNull();
      expect(
        Math.abs(buttonBox!.x + buttonBox!.width / 2 - areaBox!.x - areaBox!.width / 2),
      ).toBeLessThanOrEqual(1);
      expect(buttonBox!.x).toBeGreaterThanOrEqual(areaBox!.x);
      expect(buttonBox!.x + buttonBox!.width).toBeLessThanOrEqual(areaBox!.x + areaBox!.width);
      // Animated translation can introduce subpixel floating-point noise.
      expect(Math.round(buttonBox!.height * 100) / 100).toBeGreaterThanOrEqual(44);
      await expectNoHorizontalPageOverflow(page);
      await testInfo.attach(`provider-map-${lang}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });

      // The hint deliberately bounces forever. Click its actual hit target;
      // locator.click() would wait indefinitely for that animation to stop.
      const clickBox = (await control.boundingBox())!;
      await page.mouse.click(clickBox.x + clickBox.width / 2, clickBox.y + clickBox.height / 2);
      await expect(
        page.getByText(lang === 'ar' ? 'لا توجد وظائف حالياً' : 'No jobs right now', {
          exact: true,
        }),
      ).toBeVisible();
      await expect(control).toHaveCount(0);

      // A new page load obtains the same approved city from the profile.
      await page.reload();
      await expect(page.getByTestId('provider-map-work-area')).toHaveText(areaName(lang));
      await expect(page.getByTestId('pull-up-control')).toBeVisible();
      await page.getByTestId('pull-up-control').focus();
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('pull-up-control')).toHaveCount(0);
    });
  }
});
