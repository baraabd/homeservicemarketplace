import { expect, test, type Page } from '@playwright/test';
import { WORKING_CAPABILITIES } from '../src/test-support/provider-capability-fixtures';
import { expectNoHorizontalPageOverflow, seedLanguage } from './fixtures';
import { assertFontsReady, serveVendoredAssets } from './prototype-assets';

const APPROVED_PROFILE = {
  id: 'provider-area-map',
  displayName: 'Test Provider',
  initials: 'TP',
  avatarUrl: null,
  bio: null,
  headline: null,
  phoneNumber: null,
  ratingAvg: 0,
  reviewCount: 0,
  completedJobs: 0,
  verified: true,
  topPro: false,
  availability: 'OFFLINE',
  status: 'ACTIVE',
  serviceAreaCountryCode: 'SA',
  serviceAreaCountry: 'Saudi Arabia',
  serviceAreaCity: 'Jeddah',
  serviceAreaLat: 21.5433,
  serviceAreaLng: 39.1728,
  serviceAreaRadiusKm: 25,
  serviceAreaRevision: 3,
  serviceCategories: [],
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-06T10:00:00.000Z',
};

async function openSavedWorkArea(page: Page, lang: 'en' | 'ar') {
  await seedLanguage(page, lang);
  const { missing } = await serveVendoredAssets(page);
  // Geometry uses the real Leaflet/CSS layout. Tile imagery and API responses
  // are fixtures; database persistence/approval is verified in API integration.
  await page.route('https://*.tile.openstreetmap.org/**', (route) => route.abort());
  await page.route('**/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    let response: unknown = { items: [], nextCursor: null };
    if (path === '/v1/auth/me') {
      response = {
        id: 'provider-user',
        email: 'provider@example.test',
        firstName: 'Test',
        lastName: 'Provider',
        status: 'ACTIVE',
        roles: ['customer', 'provider'],
        emailVerifiedAt: '2026-12-01T10:00:00.000Z',
        mfaEnabled: false,
      };
    } else if (path === '/v1/me/provider/profile') {
      response = { profile: APPROVED_PROFILE };
    } else if (path === '/v1/me/provider/capabilities') {
      response = WORKING_CAPABILITIES;
    } else if (path === '/v1/me/provider/work-area-change') {
      response = {
        current: {
          countryCode: 'SA',
          country: 'Saudi Arabia',
          city: 'Jeddah',
          lat: 21.5433,
          lng: 39.1728,
          radiusKm: 25,
          timezone: 'Asia/Riyadh',
        },
        revision: 3,
        canRequestChange: true,
        pending: null,
        latest: null,
      };
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(response),
    });
  });
  await page.goto('/provider/jobs');
  await expect(page.getByTestId('provider-map-work-area')).toHaveText('Jeddah, Saudi Arabia');
  await assertFontsReady(page);
  expect(missing).toEqual([]);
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
      await expect(page.getByTestId('provider-map-work-area')).toHaveText('Jeddah, Saudi Arabia');
      await expect(page.getByTestId('pull-up-control')).toBeVisible();
      await page.getByTestId('pull-up-control').focus();
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('pull-up-control')).toHaveCount(0);
    });
  }
});
