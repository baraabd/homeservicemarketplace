import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import {
  expectNoHorizontalPageOverflow,
  langToggle,
  seedLanguage,
  signedInAdmin,
  stubApi,
} from './fixtures';
import { serveVendoredAssets } from './prototype-assets';
import { report } from '../src/test-support/programs';

async function checkView(page: Page, selector = '.pg-desk') {
  await expectNoHorizontalPageOverflow(page);
  const audit = await new AxeBuilder({ page })
    .include(selector)
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(audit.violations).toEqual([]);
}

test('admin reviews an ambassador and verifies the program terms in both languages', async ({
  page,
}, info) => {
  await seedLanguage(page, 'ar');
  await serveVendoredAssets(page);
  await stubApi(page, {
    me: { ...signedInAdmin(), isPrimaryAdmin: true },
    extra: { '/admin/programs': report },
  });
  await page.goto('/admin/programs');
  const review = page.getByRole('button', { name: 'مراجعة الطلب', exact: true });
  await expect(review).toBeVisible();
  await checkView(page);
  await page.screenshot({ path: info.outputPath('ambassadors.png'), fullPage: true });
  await review.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toHaveAttribute('dir', 'rtl');
  await expect(dialog.getByRole('button', { name: 'تأكيد' })).toBeDisabled();
  await checkView(page, '[role="dialog"]');
  await page.keyboard.press('Escape');
  await expect(review).toBeFocused();
  await page.getByRole('link', { name: 'إعدادات البرامج' }).click();
  await expect(page.getByRole('textbox', { name: 'أشهر الاشتراك المجاني' })).toHaveValue('3');
  await langToggle(page).click();
  await page.getByRole('button', { name: 'Dark theme' }).click();
  await page.getByRole('textbox', { name: 'Free months' }).fill('6');
  await checkView(page);
  await page.screenshot({ path: info.outputPath('terms.png'), fullPage: true });
  await page.getByRole('button', { name: 'Review changes' }).click();
  await expect(dialog).toHaveAttribute('dir', 'ltr');
  await expect(dialog).toContainText('6 months');
  await checkView(page, '[role="dialog"]');
});
