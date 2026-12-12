import { expect, test } from '@playwright/test';
import { seedLanguage, stubApi } from './fixtures';

for (const lang of ['en', 'ar'] as const) {
  test(`${lang}: the production application starts without external font services`, async ({
    page,
  }) => {
    const externalRequests: string[] = [];
    const startupErrors: string[] = [];
    const fontResponses: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error' && message.text().includes('[startup]')) {
        startupErrors.push(message.text());
      }
    });
    page.on('response', (response) => {
      if (new URL(response.url()).pathname.endsWith('.woff2') && response.ok()) {
        fontResponses.push(response.url());
      }
    });
    for (const host of ['fonts.googleapis.com', 'fonts.gstatic.com']) {
      await page.route(`**://${host}/**`, async (route) => {
        externalRequests.push(route.request().url());
        await route.abort('failed');
      });
    }
    await stubApi(page, { me: null });
    await seedLanguage(page, lang);
    await page.goto('/select');
    await expect(page.getByTestId('app-card-provider')).toBeVisible();
    const loaded = await page.evaluate(async () => {
      const sample = document.documentElement.lang === 'ar' ? 'خدمات المنزل' : 'Home services';
      const family = document.documentElement.lang === 'ar' ? 'Cairo' : 'Inter';
      const faces = await Promise.all(
        [300, 400, 500, 600, 700, 800, 900].map((weight) =>
          document.fonts.load(`${weight} 16px ${family}`, sample),
        ),
      );
      return faces.every(
        (weightFaces) =>
          weightFaces.length > 0 && weightFaces.every((face) => face.status === 'loaded'),
      );
    });
    expect(loaded).toBe(true);
    expect(fontResponses.length).toBeGreaterThan(0);
    expect(fontResponses.every((url) => new URL(url).origin === new URL(page.url()).origin)).toBe(
      true,
    );
    expect(externalRequests).toEqual([]);
    expect(startupErrors).toEqual([]);
  });
}

test('a failed local font file leaves the application usable with fallback typography', async ({
  page,
}) => {
  const failedFonts: string[] = [];
  await page.route('**/*.woff2', async (route) => {
    failedFonts.push(route.request().url());
    await route.abort('failed');
  });
  await stubApi(page, { me: null });
  await seedLanguage(page, 'ar');
  await page.goto('/select');
  const provider = page.getByTestId('app-card-provider');
  await expect(provider).toBeVisible();
  await expect(provider).toContainText('أنا مقدّم خدمة');
  await expect.poll(() => failedFonts.length).toBeGreaterThan(0);
  await expect(page.locator('#startup-error')).toBeHidden();
});
