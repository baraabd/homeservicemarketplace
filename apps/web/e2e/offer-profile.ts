import { expect, type Page } from '@playwright/test';

export async function customerOffers(page: Page, requestId: string, lang: 'ar' | 'en') {
  const ar = lang === 'ar';
  await page.goto('/home');
  await page.getByTestId('view-all-requests').click();
  await page.getByTestId(`request-row-${requestId}`).click();

  const trigger = page.getByRole('button', { name: ar ? /^عرض الملف المهني/ : /^View profile/ });
  await expect(trigger).toBeVisible();
  const dialog = page.getByRole('dialog', { name: ar ? 'الملف المهني' : 'Provider profile' });
  const messageLabel = ar ? /^مراسلة / : /^Message /;
  return {
    trigger,
    dialog,
    reviews: dialog.getByRole('tab', { name: ar ? 'تقييمات العملاء' : 'Customer reviews' }),
    portfolio: dialog.getByRole('tab', { name: ar ? 'معرض الأعمال' : 'Portfolio' }),
    more: dialog.getByRole('button', { name: ar ? 'عرض المزيد' : 'Show more' }),
    message: dialog.getByRole('button', { name: messageLabel }),
    messageOnCard: page.getByRole('button', { name: messageLabel }),
  };
}
