import { test, expect } from '@playwright/test';
import type { AnnualPlan, ShamCashConfig } from '@homeservicemarketplace/contracts';
import { expectNoHorizontalPageOverflow, seedLanguage, signedInAdmin, stubApi } from './fixtures';

// Native form validation, RTL and route wiring. Database settlement, grant and
// concurrent review invariants belong to the separate API integration suite.
const image =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0c0AAAAASUVORK5CYII=';
// Synthetic 25-module QR for the wallet fixture, distinct from the receipt image.
const walletImage =
  'iVBORw0KGgoAAAANSUhEUgAAAQgAAAEIAQMAAACZOPi8AAAABlBMVEX///83SXFyX5WNAAAE7klEQVR4AWNgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGAYWSoYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYRpYKBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGhpGlgoGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgWFkqWBgYGBg+P////////8zMPxn+M/A8J+BgeH/////////z8DAwDCyVDAwMDAw/GdgYGBg+M/w//9/BgYGhv8MDP8ZGBgYGP4zMDAwjCwVDAwMDAz/Gf7//8/wn4HhP8P//wz//zMw/Gf4//8/w38GBgaGkaWCgYGBgeE/w////xn+M/xn+M/w/z/D//8M/xn+///P8J+BgYFhZKlgYGBgYPjP8P//f4b/DAz/Gf4zMPxnYGD4z/D//3+G/wwMDAwjSwUDAwMDw38GBgYGhv8M////Z/j/n+E/A8N/BgYGBob/DAwMDCNLBQMDAwPD/////////5/hP8N/hv8M/xn+M/z/////////GRgYGEaWCgYGBgYGBgYGBgYGBgaG/////2dgYPjPwMDAwMDAwMDAwMAwslQwMDAwMPz/////f4b///8z/Gf4/5/hP8N/hv8M/xn+MzAwMDCMLBUMDAwMDP///2dgYGD4z/Cf4T8Dw3+G//8ZGBj+M/xnYGBgYBhZKhgYGBgYGP4z/Gf4/5/hP8N/Bob/DP//MzAwMPz/z/CfgYGBYWSpYGBgYGD4//8/w///DP8Z/jMw/Gf4//////8M//8z/P/PwMDAMLJUMDAwMDD8/8/w/////////2dg+P+f4T/D/////zP8Z/jPwMDAMLJUMDAwMDD8/8/w/z8Dw38GBob/DAz/Gf4zMDAw/Gf4z8DAwMAwslQwMDAwMPxnYGBg+P///38GBgYGhv//GRj+///P8J/hPwMDA8PIUsHAwMDA8J/h////DAwM////Z/jPwPD//////xn+MzD8Z2BgYBhZKhgYGBgY/jP8Z/jP8P//f4b//xn+M/z///////8M/xn+MzAwMIwsFQwMDAwMDAwMDAwMDAz//zP8/8/w//9/BgaG/wwM/xkYGBgYRpYKBgYGBob/////////P8P//wwM/xn+M/xn+M/w/z8Dw38GBgaGkaWCgYGBgeE/AwMDA8N/Bob/DAz/Gf4z/GdgYPj/n4HhPwMDA8PIUsHAwMDA8J/h////DP8Z/v///5/hP8P////////P8J/hPwMDA8PIUsHAwMDA8J/h////DP8Z/jP8//+f4T/D//////9nYGBgYGBgYBhZKhgYGBgY/jP8//+f4T/DfwYGBob///8zMDAwMDAwMPxnYGBgGFkqGBgYGBj+MzAwMDD8Z/jPwPCfgYHh/3+G/wz//zMw/GdgYGAYWSoYGBgYGP7/////////DP8Z/jMw/GdgYGBg+M/A8P//fwYGBoaRpYKBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYFhZKlgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgGFkqGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGEaWCgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBoaRpQIAKrdWNwd5MeEAAAAASUVORK5CYII=';
const shamCash: ShamCashConfig = {
  enabled: true,
  version: 3,
  recipientLabel: '0123456789abcdef'.repeat(2),
  qrImageUrl: 'data:image/png;base64,' + walletImage,
  instructionsAr: 'تحقق من المستلم',
  instructionsEn: 'Verify recipient',
};
const shamCashMethod = {
  ...shamCash,
  id: 'shamcash',
  countryCode: 'SY',
  nameAr: 'شام كاش',
  nameEn: 'ShamCash',
  kind: 'QR',
  checkoutUrl: '',
  officeAddress: '',
  officePhotos: [],
};
const current: AnnualPlan = {
  code: 'basic',
  version: 1,
  isActive: true,
  nameAr: 'المجانية',
  nameEn: 'Free',
  annualPriceSyp: 0,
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
  annualPriceSyp: 1_000_000,
  maxSpecialties: 3,
  maxConcurrentActiveJobs: 3,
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
    annualPriceSyp: 1_500_000,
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
    annualPriceSyp: 1_800_000,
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

for (const lang of ['ar', 'en'] as const) {
  test(`Guest sees only Syrian-pound annual prices in ${lang}`, async ({ page }) => {
    await seedLanguage(page, lang);
    await stubApi(page, { extra: { '/v1/services/annual-plans': plans } });
    await page.goto('/explore/pro');
    const currency = lang === 'ar' ? 'ليرة سورية' : 'SYP';
    for (const amount of ['0', '1,000,000', '1,500,000', '1,800,000']) {
      await expect(page.getByText(`${amount} ${currency}`, { exact: true })).toBeVisible();
    }
    await expect(page.locator('body')).not.toContainText(/USD|دولار|\$/i);
    await expectNoHorizontalPageOverflow(page);
  });
}

const pendingShamCash = {
  id: 'receipt-1',
  providerName: 'هالة',
  methodId: shamCashMethod.id,
  methodNameAr: shamCashMethod.nameAr,
  methodNameEn: shamCashMethod.nameEn,
  countryCode: shamCashMethod.countryCode,
  planCode: silver.code,
  planVersion: silver.version,
  transactionRef: 'BROWSER-123',
  amountSyp: silver.annualPriceSyp,
  status: 'pending_review',
  adminNote: null,
  createdAt: '2026-12-01T10:00:00Z',
  reviewedAt: null,
  recipient: shamCash.recipientLabel,
  settlementRecorded: false,
  canApprove: false,
};

const financialsSummary = {
  byCurrency: [],
  excluded: [],
  completedBookingsCount: 0,
  platformFeeRateBps: null,
};

test('Arabic financial dashboard edits a versioned plan with native price validation', async ({
  page,
}) => {
  await seedLanguage(page, 'ar');
  await stubApi(page, {
    me: signedInAdmin(),
    extra: {
      '/admin/financials/summary': financialsSummary,
      '/admin/annual-plans/payments/count': { count: 0 },
      '/admin/annual-plans/payments': { proofs: [] },
      '/admin/annual-plans': { paymentMode: 'DISABLED', plans, shamCash, history: [] },
    },
  });
  let update: unknown;
  await page.route('**/v1/admin/annual-plans/pro', async (route) => {
    update = route.request().postDataJSON();
    await route.fulfill({ json: { ...silver, annualPriceSyp: 1_250_000, version: 2 } });
  });
  await page.goto('/admin/financials');
  await expect(page.getByRole('heading', { name: 'اشتراكات المهنيين' })).toBeVisible();
  await expect(page.getByText(/التحصيل الفعلي معطّل/)).toBeVisible();
  await expectNoHorizontalPageOverflow(page);
  await expect(page.getByRole('heading', { name: 'طلبات شراء الباقات' })).toBeVisible();
  await page.getByRole('button', { name: 'الباقات', exact: true }).click();
  await page.getByRole('button', { name: 'تعديل الفضية' }).click();
  await page.getByLabel('السعر السنوي بالليرة السورية').fill('1250000');
  await page.getByLabel('سبب التعديل').fill('تحديث السعر');
  await expectNoHorizontalPageOverflow(page);
  await page.getByRole('button', { name: 'حفظ التغييرات' }).click();
  await expect(page.getByText('تم حفظ التغييرات وتسجيل الإصدار الجديد.')).toBeVisible();
  expect(update).toEqual({ plan: { ...silver, annualPriceSyp: 1_250_000 }, reason: 'تحديث السعر' });
});

test('Arabic Finance replaces the QR and shares only the new wallet code', async ({ page }) => {
  await seedLanguage(page, 'ar');
  await stubApi(page, {
    me: signedInAdmin(),
    extra: {
      '/admin/financials/summary': financialsSummary,
      '/admin/annual-plans/payments/count': { count: 0 },
      '/admin/annual-plans/payments': { proofs: [] },
      '/admin/annual-plans': { paymentMode: 'SANDBOX', plans, shamCash, methods: [], history: [] },
    },
  });
  await page.goto('/admin/financials');
  await page.getByRole('button', { name: 'وسائل الدفع', exact: true }).click();
  await page.getByRole('button', { name: 'تعديل شام كاش' }).click();
  const wallet = page.getByLabel('اسم أو رقم حساب المستلم');
  const code = 'abcdef01'.repeat(4);
  await wallet.fill(code);
  const generate = page.getByRole('button', { name: 'إنشاء الرمز من كود المحفظة' });
  const share = page.getByRole('link', { name: 'مشاركة الكود عبر واتساب' });
  await expect(share).toHaveCount(0);
  await generate.click();
  await expect(share).toHaveAttribute('href', 'https://wa.me/?text=' + code);
  const qr = page.getByRole('img', { name: 'رمز التحويل عبر شام كاش' });
  await expect(qr).toHaveAttribute('src', /^data:image\/png;base64,/);
  expect(await qr.getAttribute('src')).not.toBe(shamCash.qrImageUrl);
  await expectNoHorizontalPageOverflow(page);
  await page.getByLabel('استيراد كود المحفظة من صورة').setInputFiles({
    name: 'wallet.png',
    mimeType: 'image/png',
    buffer: Buffer.from(walletImage, 'base64'),
  });
  await expect(wallet).toHaveValue(shamCash.recipientLabel);
  await expect(qr).toHaveCount(0);
  await expect(share).toHaveCount(0);
  await expect(generate).toBeVisible();

  // Exercise the shipped pixels with the real in-browser QR reader, without a live transfer.
  const updates: ShamCashConfig[] = [];
  await page.route('**/v1/admin/annual-plans/shamcash', async (route) => {
    const { config } = route.request().postDataJSON() as { config: ShamCashConfig };
    updates.push(config);
    await route.fulfill({ json: { ...config, version: config.version + 1 } });
  });
  const receiver = '8c1998911c6f88f31bfc619dc26f246a';
  await page.getByRole('button', { name: 'معاينة رمز بأمرك' }).click();
  await expect(wallet).toHaveValue(receiver);
  await expect(share).toHaveAttribute('href', 'https://wa.me/?text=' + receiver);
  await expect(qr).toBeVisible();
  const picture = await qr.getAttribute('src');
  await page.getByLabel('سبب التعديل').fill('اختبار اعتماد المحفظة');
  const save = page.getByRole('button', { name: 'حفظ التغييرات' });
  await expect(save).toBeDisabled();
  await expectNoHorizontalPageOverflow(page);
  await page.getByRole('checkbox', { name: /تحقّقت من حساب المستلم/ }).check();
  await expect(save).toBeEnabled();
  expect(updates).toHaveLength(0);
  await save.click();
  await expect(page.getByText('تم حفظ التغييرات وتسجيل الإصدار الجديد.')).toBeVisible();
  expect(updates).toEqual([{ ...shamCash, recipientLabel: receiver, qrImageUrl: picture }]);
});

test('Arabic comparison distinguishes the current Silver plan in both themes', async ({ page }) => {
  await seedLanguage(page, 'ar');
  await stubApi(page, {
    me: { ...signedInAdmin(), id: 'provider-1', roles: ['provider'] },
    extra: {
      '/me/provider/annual-plans': {
        current: silver,
        plans,
        shamCash,
        countryCode: 'SY',
        methods: [shamCashMethod],
        simulation: { endsAt: '2035-02-01T12:00:00Z' },
      },
      '/me/annual-plans/payments': {
        paymentMode: 'SANDBOX',
        current: null,
        next: null,
        scannerReady: false,
        manualReviewEnabled: true,
        proofs: [],
      },
    },
  });
  await page.goto('/provider/annual-plans');
  const active = page.getByRole('article', { name: 'الفضية' });
  const free = page.getByRole('article', { name: 'المجانية' });
  await expect(page.getByText('الأيام المتبقية')).toBeVisible();
  await expect(active).toHaveAttribute('aria-current', 'true');
  await expect(page.getByRole('button', { name: 'ترقية إلى الذهبية' })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'ترقية إلى الورش والشركات' })).toBeEnabled();
  await expect(active.getByText('الباقة الحالية')).toBeVisible();
  await expect(page.locator('article[aria-current="true"]')).toHaveCount(1);
  const theme = page.getByRole('button', { name: 'الوضع الداكن' });
  for (const dark of [false, true]) {
    if (dark) await theme.click();
    await expect(theme).toHaveAttribute('aria-pressed', String(dark));
    const background = await free.evaluate((el) => getComputedStyle(el).backgroundColor);
    await expect(active).not.toHaveCSS('background-color', background);
    await expectNoHorizontalPageOverflow(page);
  }
  await active.getByRole('button', { name: 'تجديد الفضية' }).click();
  await expect(page.getByText(/تبدأ السنة الجديدة بعد انتهاء/)).toBeVisible();
  await expect(page.getByText(/استخدم إيصالًا تجريبيًا/)).toBeVisible();
  await expectNoHorizontalPageOverflow(page);
});

test('Arabic ShamCash checkout submits a multipart receipt for manual review without ClamAV', async ({
  page,
}) => {
  await seedLanguage(page, 'ar');
  await stubApi(page, {
    me: { ...signedInAdmin(), id: 'provider-1', roles: ['provider'] },
    extra: {
      '/me/provider/annual-plans': {
        current,
        plans,
        shamCash,
        countryCode: 'SY',
        methods: [shamCashMethod],
      },
    },
  });
  let submitted = '';
  await page.route('**/v1/me/annual-plans/payments/receipt-1/receipt', (route) =>
    route.fulfill({ contentType: 'image/png', body: Buffer.from(image, 'base64') }),
  );
  await page.route('**/v1/me/annual-plans/payments', async (route) => {
    if (route.request().method() === 'POST') {
      submitted = route.request().postDataBuffer()?.toString() ?? '';
      return route.fulfill({
        status: 201,
        json: { id: pendingShamCash.id, status: pendingShamCash.status },
      });
    }
    return route.fulfill({
      json: {
        paymentMode: 'SANDBOX',
        current: null,
        next: null,
        scannerReady: false,
        manualReviewEnabled: true,
        proofs: submitted ? [{ ...pendingShamCash, manualReview: true }] : [],
      },
    });
  });
  await page.goto('/provider/annual-plans');
  const upgrade = page.getByRole('button', { name: 'ترقية إلى الفضية' });
  await expect(upgrade).toBeVisible();
  await expect(page.getByRole('button', { name: 'ترقية إلى الورش والشركات' })).toBeVisible();
  await expect(page.getByText('1,800,000 ليرة سورية', { exact: true })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expectNoHorizontalPageOverflow(page);
  await upgrade.click();
  await expect(page.getByText(/استخدم إيصالًا تجريبيًا/)).toBeVisible();
  await expect(page.getByText('مراجعة يدوية للإيصال')).toBeVisible();
  await expect(page.getByRole('img', { name: 'رمز التحويل عبر شام كاش' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'نسخ الكود' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'مشاركة الكود عبر واتساب' })).toHaveAttribute(
    'href',
    'https://wa.me/?text=' + shamCash.recipientLabel,
  );
  await expectNoHorizontalPageOverflow(page);
  await page.getByLabel('مرجع التحويل').fill(pendingShamCash.transactionRef);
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
  await expect(page.getByText('قيد المراجعة اليدوية').first()).toBeVisible();
  await expect(page.getByText(/استلمنا إيصالك للمراجعة اليدوية/)).toContainText('لا تدفع مرة أخرى');
  await expect(upgrade).toBeDisabled();
  expect(submitted).toContain(pendingShamCash.transactionRef);
  expect(submitted).toContain('name="methodId"\r\n\r\nshamcash');
  expect(submitted).toContain('filename="proof.png"');
  expect(submitted).not.toContain('amountSyp');
  await page.getByRole('button', { name: 'عرض الإيصال', exact: true }).click();
  await expect(page.getByRole('button', { name: 'تكبير الإيصال' })).toBeEnabled();
  await expect(page.getByText(pendingShamCash.transactionRef).first()).toBeVisible();
  await expectNoHorizontalPageOverflow(page);
});

test('Arabic ShamCash recovery retains the draft and checks availability without replaying payment', async ({
  page,
}) => {
  await seedLanguage(page, 'ar');
  await stubApi(page, {
    me: { ...signedInAdmin(), id: 'provider-1', roles: ['provider'] },
    extra: {
      '/me/provider/annual-plans': {
        current,
        plans,
        shamCash,
        countryCode: 'SY',
        methods: [shamCashMethod],
      },
    },
  });
  let blocked = true;
  let submissions = 0;
  await page.route('**/v1/me/annual-plans/payments', async (route) => {
    if (route.request().method() === 'POST') {
      submissions += 1;
      return route.fulfill({
        status: 503,
        json: { error: { details: { reason: 'SHAMCASH_REVIEW_UNAVAILABLE' } } },
      });
    }
    return route.fulfill({
      json: {
        paymentMode: 'SANDBOX',
        current: null,
        next: null,
        scannerReady: false,
        manualReviewEnabled: true,
        manualReviewBlocked: blocked,
        proofs: [],
      },
    });
  });
  await page.goto('/provider/annual-plans');
  const upgrade = page.getByRole('button', { name: 'ترقية إلى الذهبية' });
  const qr = page.getByRole('img', { name: 'رمز التحويل عبر شام كاش' });
  await expect(upgrade).toBeDisabled();
  await expect(qr).toHaveCount(0);
  blocked = false;
  await page.getByRole('button', { name: 'تحديث', exact: true }).click();
  await upgrade.click();
  await expect(qr).toBeVisible();
  await page.getByLabel(/صورة الإيصال/).setInputFiles({
    name: 'proof.png',
    mimeType: 'image/png',
    buffer: Buffer.from(image, 'base64'),
  });
  await expect(page.getByText(/أدخل مرجعًا صحيحًا، ثم حدّد خانة التأكيد/)).toBeVisible();
  await page.getByLabel('مرجع التحويل').fill('7000000123456');
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'إرسال الإيصال للمراجعة' }).click();
  await expect(page.getByRole('alert')).toContainText('استقبال إيصالات شام كاش متوقف');
  await expect(qr).toHaveCount(0);
  await expectNoHorizontalPageOverflow(page);
  await page.getByRole('button', { name: 'تحقّق من حالة الدفعة' }).click();
  await expect(page.getByLabel('مرجع التحويل')).toHaveValue('7000000123456');
  await expect(page.getByRole('checkbox')).not.toBeChecked();
  await expect(qr).toHaveCount(0);
  expect(submissions).toBe(1);
  await expectNoHorizontalPageOverflow(page);
});

test('Arabic Finance shows country purchases, enlarges the private receipt and verifies OCR suggestions', async ({
  page,
}) => {
  await seedLanguage(page, 'ar');
  const proof = {
    ...pendingShamCash,
    methodId: 'sy-qr',
    providerHeadline: 'خدمات التنظيف',
    providerProfileId: 'profile-1',
    providerCity: 'حلب',
    providerPhone: '+963000000000',
    providerVerified: true,
    providerEmail: 'long.email.address.for.mobile.layout@example.test',
    providerRating: 4.7,
    providerCompletedJobs: 10,
    methodNameAr: 'سيرياتل كاش',
    methodNameEn: 'Syriatel Cash',
    transactionRef: 'BROWSER-321',
    recipient: 'حساب التحصيل',
  };
  await stubApi(page, {
    me: signedInAdmin(),
    extra: {
      '/admin/financials/summary': financialsSummary,
      '/admin/annual-plans/payments/count': { count: 1 },
      '/admin/annual-plans/payments/receipt-1/analyze': {
        transactionRef: proof.transactionRef,
        amountSyp: 1_020_000,
      },
      '/admin/annual-plans/payments': { proofs: [proof] },
      '/admin/annual-plans': { paymentMode: 'SANDBOX', plans, shamCash, history: [] },
    },
  });
  await page.route('**/v1/admin/annual-plans/payments/receipt-1/receipt', (route) =>
    route.fulfill({ contentType: 'image/png', body: Buffer.from(image, 'base64') }),
  );
  let settlement: unknown;
  await page.route('**/v1/admin/annual-plans/payments/receipt-1/settlement', async (route) => {
    settlement = route.request().postDataJSON();
    await route.fulfill({ json: { settlementRecorded: true } });
  });
  await page.goto('/admin/financials');
  await expect(page.getByTestId('admin-annual-pending-count')).toHaveText('1');
  await page.getByRole('button', { name: 'عرض الإيصال ومراجعته' }).click();
  await expect(page.getByText(proof.providerHeadline)).toBeVisible();
  await expectNoHorizontalPageOverflow(page);
  await page.getByRole('button', { name: 'تكبير الإيصال' }).click();
  const viewer = page.getByRole('dialog', { name: 'إيصال الدفع عبر سيرياتل كاش' });
  await viewer.getByRole('button', { name: 'تكبير', exact: true }).click();
  await expect(viewer.getByText('200%')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(viewer).toBeHidden();
  await page.getByRole('button', { name: 'استخراج الأرقام من الإيصال' }).click();
  await expect(page.getByLabel('مرجع الدفعة الواردة')).toHaveValue(proof.transactionRef);
  const amount = page.getByLabel('المبلغ المستلم بالليرة السورية');
  await expect(amount).toHaveValue('1020000');
  const submit = page.getByRole('button', { name: 'تسجيل الدفعة المستلمة' });
  await expect(submit).toBeDisabled();
  await amount.fill('1000000');
  await expect(submit).toBeDisabled();
  await page.getByLabel(/راجعت الإيصال/).check();
  await expectNoHorizontalPageOverflow(page);
  await submit.click();
  await expect(page.getByText('تم تسجيل الإجراء.')).toBeVisible();
  expect(settlement).toEqual({ transactionRef: proof.transactionRef, amountSyp: 1_000_000 });
});

test('Arabic provider switches country payment methods and confirms the destination before leaving', async ({
  page,
}) => {
  await seedLanguage(page, 'ar');
  const qr = {
    ...shamCash,
    id: 'sy-qr',
    nameAr: 'سيرياتيل كاش',
    nameEn: 'Syriatel Cash',
    countryCode: 'SY',
    kind: 'QR',
    checkoutUrl: '',
    officeAddress: '',
    officePhotos: [],
  };
  const office = {
    ...qr,
    id: 'sy-office',
    nameAr: 'مكتب حلب',
    nameEn: 'Aleppo Office',
    kind: 'OFFICE',
    officeAddress: 'مكتب الاستقبال في الطابق الأول',
    officePhotos: ['https://example.test/office.png'],
    qrImageUrl: '',
    instructionsAr: 'احتفظ بالإيصال.',
  };
  const link = {
    ...qr,
    id: 'sy-link',
    nameAr: 'بايميرا',
    nameEn: 'Paymera',
    kind: 'LINK',
    checkoutUrl: 'https://payments.example.test/{plan}?amount={amountSyp}',
    qrImageUrl: '',
    instructionsAr: 'تحقق من مبلغ الدفع.',
  };
  await stubApi(page, {
    me: { ...signedInAdmin(), id: 'provider-1', roles: ['provider'] },
    extra: {
      '/me/provider/annual-plans': {
        countryCode: 'SY',
        current,
        plans,
        shamCash: { ...shamCash, enabled: false },
        methods: [qr, office, link],
      },
      '/me/annual-plans/payments': {
        paymentMode: 'SANDBOX',
        current: null,
        next: null,
        scannerReady: true,
        proofs: [],
      },
    },
  });
  await page.route(office.officePhotos[0], (route) =>
    route.fulfill({ contentType: 'image/png', body: Buffer.from(image, 'base64') }),
  );
  await page.goto('/provider/annual-plans');
  await page.getByRole('button', { name: 'ترقية إلى الذهبية' }).click();
  await expect(page.getByRole('radio')).toHaveCount(3);
  await page.getByRole('radio', { name: /سيرياتيل كاش/ }).check();
  await expect(page.getByRole('img', { name: 'رمز التحويل عبر سيرياتيل كاش' })).toBeVisible();
  await page.getByLabel('مرجع التحويل').fill('٠١٢٣');
  await expect(page.getByLabel('مرجع التحويل')).toHaveValue('0123');
  await expectNoHorizontalPageOverflow(page);
  await page.getByRole('radio', { name: /مكتب حلب/ }).check();
  await expect(page.getByLabel('رقم إيصال المكتب')).toHaveValue('');
  await expect(page.getByText(office.officeAddress)).toBeVisible();
  await expectNoHorizontalPageOverflow(page);
  await page.getByRole('button', { name: /تكبير الصورة/ }).click();
  await expect(page.getByRole('dialog', { name: 'صور المكتب' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('radio', { name: /بايميرا/ }).check();
  const destination = page.getByRole('link', { name: 'فتح صفحة الدفع' });
  await expect(destination).toHaveCount(0);
  await page.getByRole('checkbox', { name: /تحقّقت من أن هذا الرابط/ }).check();
  await expect(destination).toHaveAttribute(
    'href',
    'https://payments.example.test/pro_plus?amount=1500000',
  );
  await expect(page.getByRole('button', { name: 'إرسال الإيصال للمراجعة' })).toBeDisabled();
  await expectNoHorizontalPageOverflow(page);
});

test('Arabic Finance verifies ShamCash against the company statement before independent approval', async ({
  page,
}) => {
  await seedLanguage(page, 'ar');
  const proof = { ...pendingShamCash, manualApproval: true, manualReview: true };
  await stubApi(page, {
    me: signedInAdmin(),
    extra: {
      '/admin/financials/summary': financialsSummary,
      '/admin/annual-plans': {
        paymentMode: 'SANDBOX',
        manualReviewEnabled: true,
        manualFallbackAvailable: true,
        scannerReady: false,
        plans,
        shamCash,
        history: [],
      },
    },
  });
  const queue = '**/v1/admin/annual-plans/payments';
  const decisions: unknown[] = [];
  const settlements: unknown[] = [];
  await page.route(queue + '/count', (route) =>
    route.fulfill({ json: { count: decisions.length ? 0 : 1 } }),
  );
  await page.route(queue, (route) =>
    route.fulfill({ json: { proofs: decisions.length ? [] : [proof] } }),
  );
  const path = queue + '/' + proof.id + '/';
  await page.route(path + 'receipt', (route) =>
    route.fulfill({ contentType: 'image/png', body: Buffer.from(image, 'base64') }),
  );
  await page.route(path + 'settlement', async (route) => {
    settlements.push(route.request().postDataJSON());
    proof.settlementRecorded = true;
    await route.fulfill({ status: 201, json: { settlementRecorded: true } });
  });
  await page.route(path + 'decision', async (route) => {
    decisions.push(route.request().postDataJSON());
    await route.fulfill({ json: { status: 'approved' } });
  });
  await page.goto('/admin/financials');
  await expect(page.getByText('المهنيون بانتظار التفعيل')).toContainText('1');
  await expect(page.getByText('المراجعة اليدوية مفعّلة تلقائيًا')).toBeVisible();
  await expect(page.getByText('قيد المراجعة اليدوية')).toBeVisible();
  await page.getByRole('button', { name: 'عرض الإيصال ومراجعته' }).click();
  await page.getByLabel('مرجع الدفعة الواردة').fill(proof.transactionRef);
  await page.getByLabel('المبلغ المستلم بالليرة السورية').fill('1000000');
  const button = page.getByRole('button', { name: 'تسجيل الدفعة المستلمة' });
  await expect(button).toBeDisabled();
  const paidAt = '2026-11-30T12:23:54';
  await page.getByLabel(/تاريخ ووقت الدفع بتوقيت جهازك/).fill(paidAt);
  await expect(button).toBeDisabled();
  await page.getByLabel(/راجعت الإيصال وطابقت/).check();
  await expectNoHorizontalPageOverflow(page);
  await button.click();
  await expect(page.getByText(/تم تسجيل الدفعة. ينتظر تفعيل الاشتراك/)).toBeVisible();
  await expect(page.getByText('المهنيون بانتظار التفعيل')).toContainText('1');
  await page.getByRole('button', { name: 'عرض الإيصال ومراجعته' }).click();
  await expect(page.getByText(/يجب أن يعتمدها مسؤول آخر/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'اعتماد الدفعة وتفعيل الفترة' })).toHaveCount(0);
  expect(decisions).toEqual([]);
  expect(settlements).toEqual([
    {
      transactionRef: proof.transactionRef,
      amountSyp: proof.amountSyp,
      paidAt: await page.evaluate((value) => new Date(value).toISOString(), paidAt),
      companyAccountVerified: true,
    },
  ]);
  const reviewer = { ...signedInAdmin(), id: 'admin-2', email: 'reviewer@example.test' };
  await page.route('**/v1/auth/session', (route) => route.fulfill({ json: reviewer }));
  proof.canApprove = true;
  await page.reload();
  await page.getByRole('button', { name: 'عرض الإيصال ومراجعته' }).click();
  const confirm = page.getByRole('button', { name: 'اعتماد الدفعة وتفعيل الفترة' });
  await expect(confirm).toBeDisabled();
  await page.getByLabel(/راجعت الإيصال وتحقّقت/).check();
  await confirm.click();
  await expect(page.getByText(/تم تأكيد استلام الدفعة واعتماد الاشتراك/)).toBeVisible();
  await expect(page.getByText('المهنيون بانتظار التفعيل')).toContainText('0');
  await expect(page.getByRole('button', { name: 'عرض الإيصال ومراجعته' })).toHaveCount(0);
  expect(decisions).toEqual([{ decision: 'approve', adminNote: '' }]);
});
