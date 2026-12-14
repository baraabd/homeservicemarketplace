import { test, expect } from '@playwright/test';
import type { AnnualPlan, ShamCashConfig } from '@homeservicemarketplace/contracts';
import { expectNoHorizontalPageOverflow, seedLanguage, signedInAdmin, stubApi } from './fixtures';

// Native form validation, RTL and route wiring. Database settlement, grant and
// concurrent review invariants belong to the separate API integration suite.
const image =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0c0AAAAASUVORK5CYII=';
const shamCash: ShamCashConfig = {
  enabled: true,
  version: 3,
  recipientLabel: 'Test account',
  qrImageUrl: 'data:image/png;base64,' + image,
  instructionsAr: 'تحقق من المستلم',
  instructionsEn: 'Verify recipient',
  sypPerUsd: 100,
};
const current: AnnualPlan = {
  code: 'basic',
  version: 1,
  isActive: true,
  nameAr: 'المجانية',
  nameEn: 'Free',
  annualPriceUsd: 0,
  serviceCommissionSyp: 0,
  maxSpecialties: 1,
  specialtyApprovalMode: 'admin_low_priority',
  aiConfidenceThreshold: 0.9,
  mapDelayMinutes: 15,
  maxRadiusKm: 3,
  directoryTier: 'none',
  directBookingEnabled: false,
  maxConcurrentActiveJobs: 1,
  maxScheduledJobs: 0,
  allowScheduledQueueWhenBusy: false,
  priorityBidPlacement: false,
  autoCloseHours: 48,
  priorityAlerts: false,
  maxPortfolioItems: 5,
  qrCardEnabled: false,
};
const silver: AnnualPlan = {
  ...current,
  code: 'pro',
  nameAr: 'الفضية',
  nameEn: 'Silver',
  annualPriceUsd: 80,
  maxSpecialties: 3,
  specialtyApprovalMode: 'ai_auto',
  mapDelayMinutes: 0,
  maxRadiusKm: 10,
  directoryTier: 'certified_craftsman',
  maxScheduledJobs: 1,
  allowScheduledQueueWhenBusy: true,
  priorityBidPlacement: true,
  maxPortfolioItems: 10,
};
const plans: AnnualPlan[] = [
  current,
  silver,
  {
    ...silver,
    code: 'pro_plus',
    nameAr: 'الذهبية',
    nameEn: 'Gold',
    annualPriceUsd: 100,
    maxRadiusKm: 15,
    directoryTier: 'certified_craftsman_plus',
    directBookingEnabled: true,
    maxPortfolioItems: 20,
    qrCardEnabled: true,
  },
  {
    ...silver,
    code: 'business',
    nameAr: 'الورش والشركات',
    nameEn: 'Workshops & companies',
    annualPriceUsd: 120,
    maxRadiusKm: null,
    maxSpecialties: null,
    directoryTier: 'certified_workshop',
    directBookingEnabled: true,
    maxConcurrentActiveJobs: 3,
    maxPortfolioItems: 30,
    priorityAlerts: true,
    qrCardEnabled: true,
  },
];

test('Arabic financial dashboard edits a versioned plan with native price validation', async ({
  page,
}) => {
  await seedLanguage(page, 'ar');
  await stubApi(page, {
    me: signedInAdmin(),
    extra: {
      '/admin/financials/summary': {
        byCurrency: [],
        excluded: [],
        completedBookingsCount: 0,
        platformFeeRateBps: null,
      },
      '/admin/annual-plans/payments': { proofs: [] },
      '/admin/annual-plans': { paymentMode: 'DISABLED', plans, shamCash, history: [] },
    },
  });
  let update: unknown;
  await page.route('**/v1/admin/annual-plans/pro', async (route) => {
    update = route.request().postDataJSON();
    await route.fulfill({ json: { ...silver, annualPriceUsd: 12.5, version: 2 } });
  });
  await page.goto('/admin/financials');
  await expect(page.getByRole('heading', { name: 'اشتراكات المهنيين' })).toBeVisible();
  await expect(page.getByText(/التحصيل الفعلي معطّل/)).toBeVisible();
  await expectNoHorizontalPageOverflow(page);
  await page.getByRole('button', { name: 'تعديل الفضية' }).click();
  await page.getByLabel('السعر السنوي بالدولار').fill('12.50');
  await page.getByLabel('سبب التعديل').fill('تحديث السعر');
  await expectNoHorizontalPageOverflow(page);
  await page.getByRole('button', { name: 'حفظ التغييرات' }).click();
  await expect(page.getByText('تم حفظ التغييرات وتسجيل الإصدار الجديد.')).toBeVisible();
  expect(update).toEqual({ plan: { ...silver, annualPriceUsd: 12.5 }, reason: 'تحديث السعر' });
});

test('Arabic provider checkout submits a multipart receipt and waits for review', async ({
  page,
}) => {
  await seedLanguage(page, 'ar');
  await stubApi(page, {
    me: { ...signedInAdmin(), id: 'provider-1', roles: ['provider'] },
    extra: {
      '/me/provider/annual-plans': { current, plans, shamCash },
    },
  });
  let submitted = '';
  await page.route('**/v1/me/annual-plans/payments', async (route) => {
    if (route.request().method() === 'POST') {
      submitted = route.request().postDataBuffer()?.toString() ?? '';
      return route.fulfill({ status: 201, json: { id: 'receipt-1', status: 'pending_review' } });
    }
    const proof = {
      id: 'receipt-1',
      providerName: 'Test',
      planCode: 'pro',
      planVersion: 1,
      transactionRef: 'BROWSER-123',
      amountUsd: 80,
      indicativeSypShown: 8000,
      status: 'pending_review',
      adminNote: null,
      createdAt: '2026-12-01T10:00:00Z',
      reviewedAt: null,
      recipient: shamCash.recipientLabel,
      settlementRecorded: false,
      canApprove: false,
    };
    return route.fulfill({
      json: {
        paymentMode: 'SANDBOX',
        current: null,
        next: null,
        scannerReady: true,
        proofs: submitted ? [proof] : [],
      },
    });
  });
  await page.goto('/provider/annual-plans');
  const upgrade = page.getByRole('button', { name: 'ترقية إلى الفضية' });
  await expect(upgrade).toBeVisible();
  await expect(page.getByRole('button', { name: 'ترقية إلى الورش والشركات' })).toBeVisible();
  await expect(page.getByText('$120', { exact: true })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expectNoHorizontalPageOverflow(page);
  await upgrade.click();
  await expect(page.getByText(/استخدم إيصالًا تجريبيًا/)).toBeVisible();
  await expect(page.getByRole('img', { name: 'رمز التحويل عبر شام كاش' })).toBeVisible();
  await page.getByLabel('مرجع التحويل').fill('BROWSER-123');
  await page.getByLabel(/صورة الإيصال/).setInputFiles({
    name: 'proof.png',
    mimeType: 'image/png',
    buffer: Buffer.from(image, 'base64'),
  });
  const confirmation = page.getByRole('checkbox');
  await confirmation.focus();
  await page.keyboard.press('Space');
  await expect(confirmation).toBeChecked();
  await expectNoHorizontalPageOverflow(page);
  await page.getByRole('button', { name: 'إرسال الإيصال للمراجعة' }).click();
  await expect(page.getByText('قيد المراجعة').first()).toBeVisible();
  await expect(upgrade).toBeDisabled();
  expect(submitted).toContain('BROWSER-123');
  expect(submitted).toContain('filename="proof.png"');
  expect(submitted).not.toContain('amountUsd');
  await expectNoHorizontalPageOverflow(page);
});
