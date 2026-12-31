import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { expectNoHorizontalPageOverflow, seedLanguage, stubApi } from './fixtures';

const painting = {
  id: 'listed-paint-service',
  slug: 'painting',
  labelAr: 'دهان وديكور',
  labelEn: 'Painting and decorating',
  isLeaf: true,
};

test.beforeEach(async ({ page }) => {
  await stubApi(page, { me: null, extra: { '/v1/services': { items: [painting] } } });
});

async function checkPage(page: Page) {
  await page.evaluate(() => document.fonts.ready);
  const viewport = page.viewportSize()!;
  for (const width of [320, 390, 430, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    await expectNoHorizontalPageOverflow(page);
  }
  await page.setViewportSize(viewport);
  const report = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    report.violations.map(({ id, nodes }) => [
      id,
      nodes.map((node) => [node.target, node.failureSummary]),
    ]),
  ).toEqual([]);
}

for (const lang of ['ar', 'en'] as const) {
  const ar = lang === 'ar';
  test(
    'calculator directory and paint worksheet are accessible and responsive in ' + lang,
    async ({ page }) => {
      await seedLanguage(page, lang);
      await page.goto('/tools');
      await expect(page.locator('html')).toHaveAttribute('dir', ar ? 'rtl' : 'ltr');
      const cards = page.locator('.calc-card');
      await expect(cards).toHaveCount(20);
      await checkPage(page);

      await page.getByRole('searchbox').fill(ar ? 'دهان الجدران' : 'wall paint');
      const paint = page.locator('.calc-card[href="/tools/paint"]');
      await expect(paint).toBeVisible();
      await expect(page.locator('.calc-card[href="/tools/tiles"]')).toHaveCount(0);
      await paint.press('Enter');
      await expect(page).toHaveURL(/\/tools\/paint$/);
      await expect(page.getByTestId('calc-request')).toBeEnabled();
      await checkPage(page);
    },
  );

  test(
    'paint estimates survive a language change and open an editable guest draft in ' + lang,
    async ({ page }) => {
      const writes: string[] = [];
      page.on('request', (req) => {
        if (req.method() !== 'GET' && /\/v1\/(me|auth|provider|media)\//.test(req.url()))
          writes.push(req.url());
      });
      await seedLanguage(page, lang);
      await page.goto('/tools/paint');
      const area = page.locator('#calc-area');
      const openings = page.locator('#calc-openings');
      const result = page.locator('.calc-result > [aria-live="polite"]');
      const request = page.getByTestId('calc-request');
      await expect(request).toBeEnabled();
      await area.fill(ar ? '١١٧' : '117');
      await openings.fill('117');
      await expect(request).toBeDisabled();
      await expect(openings).toHaveAttribute('aria-invalid', 'true');
      await expect(openings).toHaveAccessibleDescription(
        ar ? /مساحة الفتحات/ : /Openings must be smaller/,
      );
      await expect(result).toContainText(ar ? /مساحة الفتحات/ : /Openings must be smaller/);
      await expectNoHorizontalPageOverflow(page);
      await openings.fill(ar ? '٧' : '7');
      // 110 m² net, two coats, 10 m²/L.
      await expect(result).toContainText(/22|٢٢/);
      await expect(openings).toHaveAttribute('aria-invalid', 'false');
      await expect(request).toBeEnabled();
      await page.getByTestId('lang-toggle').click();
      await expect(page.locator('html')).toHaveAttribute('dir', ar ? 'ltr' : 'rtl');
      await expect(result).toContainText(/22|٢٢/);
      await expectNoHorizontalPageOverflow(page);
      await page.getByTestId('lang-toggle').click();
      await expect(page.locator('html')).toHaveAttribute('dir', ar ? 'rtl' : 'ltr');
      await expect(page).toHaveURL(/\/tools\/paint$/);
      await request.click();

      await expect(page).toHaveURL(/\/explore$/);
      const dialog = page.getByRole('dialog');
      await expect(dialog).toContainText(ar ? painting.labelAr : painting.labelEn);
      const notes = dialog.locator('textarea#intake-description');
      await expect(notes).toBeEditable();
      await expect(notes).toHaveValue(ar ? /(?:117|١١٧) م²/ : /117 m²/);
      await expect(notes).toHaveValue(ar ? /الدهان المطلوب (?:22|٢٢) لتر/ : /Paint required 22 L/);
      const historyState = await page.evaluate(() => history.state);
      expect(historyState.usr).toEqual({ requestEntry: expect.any(String) });
      expect(JSON.stringify(historyState)).not.toContain(await notes.inputValue());
      await notes.fill(ar ? 'طبقة إضافية' : 'One more coat');
      await expect(notes).toHaveValue(ar ? 'طبقة إضافية' : 'One more coat');
      expect(writes).toEqual([]);
    },
  );
}
