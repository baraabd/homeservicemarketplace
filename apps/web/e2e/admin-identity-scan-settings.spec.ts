import { expect, test } from '@playwright/test';
import { expectNoHorizontalPageOverflow, seedLanguage, signedInAdmin, stubApi } from './fixtures';

for (const lang of ['en', 'ar'] as const) {
  test(`identity screening selection is keyboard accessible and retained (${lang})`, async ({
    page,
  }) => {
    await seedLanguage(page, lang);
    await stubApi(page, {
      me: signedInAdmin(),
      extra: { '/admin/settings': { values: {}, schema: [], lastUpdatedAt: null } },
    });
    let mode = 'CLAMAV';
    let changes = 0;
    await page.route('**/v1/admin/verification/scan-settings', (route) => {
      if (route.request().method() === 'PUT') {
        changes++;
        mode = route.request().postDataJSON().mode;
      }
      return route.fulfill({ json: { mode, configured: false, ready: null } });
    });

    await page.goto('/admin/settings#identity-scan');
    const panel = page.locator('#identity-scan');
    const automatic = panel.getByRole('radio', { name: /ClamAV/ });
    const manual = panel.getByRole('radio', { name: /Manual review|المراجعة اليدوية/ });
    const save = panel.getByRole('button', { name: /Save screening mode|حفظ طريقة الفحص/ });
    await expect(automatic).toBeChecked();
    await expect(panel).toHaveAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
    await expect(save).toBeDisabled();
    await automatic.press('ArrowDown');
    await expect(manual).toBeChecked();
    await expect(manual).toBeFocused();
    await expectNoHorizontalPageOverflow(page);
    expect(changes).toBe(0);
    await save.press('Enter');
    await expect(panel.getByText(/Screening mode saved|حُفظت طريقة الفحص/)).toBeVisible();
    await page.reload();
    await expect(manual).toBeChecked();
    await expect(save).toBeDisabled();
    expect(changes).toBe(1);
    await page.getByRole('button', { name: /Dark theme|الوضع الداكن/ }).click();
    await expect(page.locator('.dark #identity-scan')).toBeVisible();
    await expectNoHorizontalPageOverflow(page);
  });
}
