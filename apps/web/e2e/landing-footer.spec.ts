import { expect, test } from '@playwright/test';
import { expectNoHorizontalPageOverflow, seedLanguage, stubApi } from './fixtures';

for (const lang of ['ar', 'en'] as const) {
  test(
    'footer guidance, support, store fallback and request entry in ' + lang,
    async ({ page }, info) => {
      const ar = lang === 'ar';
      if (info.project.name === 'chromium-mobile')
        await page.setViewportSize({ width: ar ? 320 : 390, height: 844 });
      await seedLanguage(page, lang);
      await stubApi(page, { me: null });
      await page.goto('/');
      const footer = page.getByTestId('app-cards-secondary');
      const guide = footer.getByRole('button', {
        name: ar ? 'دليل الاستخدام المسؤول' : 'Responsible use guide',
      });
      await guide.scrollIntoViewIfNeeded();
      await expect(footer.locator('.market-scene img')).toHaveJSProperty('complete', true);
      await expect
        .poll(() =>
          footer
            .locator('.market-scene img')
            .evaluate((image) => (image as HTMLImageElement).naturalWidth),
        )
        .toBeGreaterThan(0);
      await page.evaluate(() => document.fonts.ready);
      await expectNoHorizontalPageOverflow(page);
      expect(await footer.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      await info.attach('footer-' + lang, {
        // Only remove the sticky header from this off-screen, full-footer capture.
        body: await footer.screenshot({ style: '.bm-header { position: static !important }' }),
        contentType: 'image/png',
      });
      await guide.click();
      const modal = page.getByRole('dialog');
      await expect(modal).toHaveAttribute('dir', ar ? 'rtl' : 'ltr');
      await expect(
        modal.getByRole('heading', { name: ar ? 'قبل الحجز' : 'Before booking' }),
      ).toBeVisible();
      await modal.getByRole('button', { name: ar ? 'للمهني' : 'Professionals' }).click();
      await expect(
        modal.getByRole('heading', { name: ar ? 'عند تقديم العرض' : 'When preparing a quote' }),
      ).toBeVisible();
      await modal
        .getByRole('button', { name: ar ? 'الدعم والمساعدة' : 'Help and support' })
        .click();
      await expect(
        modal.getByRole('link', { name: ar ? 'صفحة التواصل' : 'Contact us' }),
      ).toHaveAttribute('href', '/legal/contact');
      await page.keyboard.press('Escape');
      await expect(guide).toBeFocused();
      await footer
        .getByRole('button', { name: ar ? 'عرض التذييل الفاتح' : 'Use light footer' })
        .click();
      await expect(footer).toHaveCSS('color-scheme', 'light');
      await footer.getByRole('button', { name: /QR/ }).click();
      await expect(modal.getByRole('img')).toBeVisible();
      await expect(modal.getByRole('link')).toHaveAttribute('href', 'https://bamrak.com/#apps');
      await modal.getByRole('button', { name: ar ? 'إغلاق' : 'Close' }).click();
      await footer.getByRole('button', { name: ar ? 'انضم كمهني' : 'Join as a pro' }).click();
      await expect(modal.getByRole('link')).toHaveAttribute('href', '/explore/pro');
      await page.keyboard.press('Escape');
      const android = footer.getByRole('button', { name: /Android/ });
      if (await android.isVisible()) {
        await android.click();
        await expect(
          modal.getByRole('link', { name: ar ? 'استخدم نسخة الويب' : 'Use the web app' }),
        ).toHaveAttribute('href', '#apps');
        await page.keyboard.press('Escape');
      } else {
        await expect(footer.getByRole('link', { name: /Google Play/ })).toHaveAttribute(
          'href',
          /^https:\/\/play\.google\.com\/store\/apps\/details\?/,
        );
      }
      await footer
        .getByRole('button', { name: ar ? 'اطلب خدمة منزلية' : 'Request a home service' })
        .click();
      await expect(page).toHaveURL(/\/explore$/);
      await expect(page.getByRole('dialog')).toHaveCount(1);
    },
  );
}
