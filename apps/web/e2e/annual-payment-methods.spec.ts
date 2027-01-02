import { expect, test } from '@playwright/test';
import type { AnnualCatalog, AnnualPaymentMethod } from '@homeservicemarketplace/contracts';
import { expectNoHorizontalPageOverflow, seedLanguage, signedInAdmin, stubApi } from './fixtures';

test('Arabic Finance configures and pauses an approved Saudi checkout link', async ({ page }) => {
  const catalog: AnnualCatalog = {
    paymentMode: 'SANDBOX',
    scannerReady: false,
    manualFallbackAvailable: true,
    plans: [],
    methods: [],
    history: [],
    shamCash: {
      enabled: false,
      version: 1,
      qrImageUrl: '',
      recipientLabel: '',
      instructionsAr: '',
      instructionsEn: '',
    },
  };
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
      '/admin/annual-plans/payments/count': { count: 0 },
      '/admin/annual-plans/payments': { proofs: [] },
      '/admin/annual-plans': catalog,
    },
  });
  const updates: AnnualPaymentMethod[] = [];
  await page.route('**/v1/admin/annual-plans/methods', async (route) => {
    const { method } = route.request().postDataJSON() as { method: AnnualPaymentMethod };
    updates.push(method);
    const saved = {
      ...method,
      id: 'a61c9408-afb4-40ed-bff8-9905741fc877',
      version: method.version + 1,
    };
    catalog.methods = [saved];
    await route.fulfill({ json: saved });
  });
  await page.goto('/admin/financials');
  const action = (name: string) => page.getByRole('button', { name, exact: true });
  await action('وسائل الدفع').click();
  await expect(action('تعديل شام كاش')).toBeVisible();
  await page.getByLabel('بلد المهني').selectOption('SA');
  await expect(page.getByText('المراجعة اليدوية مفعّلة تلقائيًا')).toBeVisible();
  await expect(action('مراجعة طلبات الشراء')).toBeVisible();
  await expect(action('تعديل شام كاش')).toHaveCount(0);
  await expectNoHorizontalPageOverflow(page);
  catalog.scannerReady = true;
  await action('تحديث بيانات الاشتراك').click();
  await expect(page.getByText('المراجعة اليدوية مفعّلة تلقائيًا')).toHaveCount(0);
  await action('مدى').click();
  const url = 'https://test.example.org/{plan}?syp={amountSyp}';
  await page.getByLabel('رابط الدفع المعتمد').fill(url);
  await page.getByLabel('اسم أو رقم حساب المستلم').fill('حساب اختبار');
  await page.getByLabel('تفعيل الوسيلة في هذا البلد').check();
  await page.getByLabel('سبب التعديل').fill('بيئة اختبار');
  await expectNoHorizontalPageOverflow(page);
  await action('حفظ التغييرات').click();
  await expect(action('تعديل مدى')).toBeVisible();
  await expect(page.getByLabel('بلد المهني')).toHaveValue('SA');
  await action('تعديل مدى').click();
  await page.getByLabel('تفعيل الوسيلة في هذا البلد').uncheck();
  await page.getByLabel('سبب التعديل').fill('إيقاف مؤقت');
  await action('حفظ التغييرات').click();
  await expect(page.getByText('لا يمكن شراء باقة هنا حتى تفعيل وسيلة دفع.')).toBeVisible();
  expect(updates).toMatchObject([
    { countryCode: 'SA', kind: 'LINK', version: 0, id: '', enabled: true, checkoutUrl: url },
    {
      countryCode: 'SA',
      kind: 'LINK',
      version: 1,
      id: 'a61c9408-afb4-40ed-bff8-9905741fc877',
      enabled: false,
    },
  ]);
});

test('Hosted Arabic payments offer only Syrian settings and reject a foreign link', async ({
  page,
  baseURL,
}) => {
  // Serve the same locally built files under a reserved, non-loopback origin.
  // This exercises the hosted policy even when local multi-market fixtures are enabled.
  const origin = 'http://bamrak.test';
  await page.route(origin + '/**', async (route) => {
    const url = new URL(route.request().url());
    const response = await route.fetch({ url: new URL(url.pathname + url.search, baseURL).href });
    return route.fulfill({ response });
  });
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
      '/admin/annual-plans/payments/count': { count: 0 },
      '/admin/annual-plans/payments': { proofs: [] },
      '/admin/annual-plans': {
        paymentMode: 'LIVE',
        scannerReady: true,
        plans: [],
        methods: [],
        history: [],
        shamCash: {
          enabled: false,
          version: 1,
          qrImageUrl: '',
          recipientLabel: '',
          instructionsAr: '',
          instructionsEn: '',
        },
      } satisfies AnnualCatalog,
    },
  });
  await page.goto(origin + '/admin/financials');
  const action = (name: string) => page.getByRole('button', { name, exact: true });
  await action('وسائل الدفع').click();
  await expect(page.getByRole('heading', { name: 'وسائل الدفع في سوريا' })).toBeVisible();
  await expect(page.getByText(/يدفع المهني اشتراكه بالليرة السورية/)).toBeVisible();
  await expect(page.getByLabel('بلد المهني')).toHaveCount(0);
  await expect(action('مدى')).toHaveCount(0);
  await expect(action('تعديل شام كاش')).toBeVisible();
  await expectNoHorizontalPageOverflow(page);
  await action('بايميرا').click();
  await page.getByLabel('اسم أو رقم حساب المستلم').fill('حساب اختبار');
  await page.getByLabel('تفعيل الوسيلة في هذا البلد').check();
  await page.getByLabel('سبب التعديل').fill('اختبار الأسعار');
  const checkout = page.getByLabel('رابط الدفع المعتمد');
  await checkout.fill('https://payments.example.test/{plan}?currency=SAR');
  await expect(checkout).toHaveAttribute('aria-invalid', 'true');
  await expect(action('حفظ التغييرات')).toBeDisabled();
  await expectNoHorizontalPageOverflow(page);
  await checkout.fill('https://payments.example.test/{plan}?currency=SYP&amount={amountSyp}');
  await expect(action('حفظ التغييرات')).toBeEnabled();
});
