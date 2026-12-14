import { expect, test, type Page, type TestInfo } from '@playwright/test';
import type { MyBidSummary, ServiceRequestSummary } from '@homeservicemarketplace/contracts';
import { expectNoHorizontalPageOverflow, seedLanguage, stubApi } from './fixtures';
import { assertFontsReady, serveVendoredAssets } from './prototype-assets';
import { installProviderMarketWorkspace, SYRIAN_REQUEST } from './provider-market-fixtures';
import { verifiedWorkArea, WORK_AREA_CITIES } from './work-area-city-fixtures';

// Exercise the published, line-delimited summary on both sides of the same job.
// The unbroken reference must wrap even inside a narrow, scrollable sheet.
const title = 'إصلاح عطل — التمديدات الصحية';
const assessment = 'يلزم تأكيد التفاصيل بمعاينة المهني قبل اعتماد التنفيذ أو السعر.';
const observations = [
  ['ما نوع المكان؟', 'شقة'],
  ['أين سيجري العمل داخل المكان؟', 'المطبخ'],
  ['حدد الغرفة أو الموضع لتسهيل وصول المهني', 'تحت المجلى'],
  ['ما الذي تريد إصلاحه؟', 'أنابيب أو شبكة تمديدات'],
  ['كم عدد القطع أو النقاط التي تحتاج إلى إصلاح؟', '2'],
  ['من سيؤمن قطع الإصلاح بعد تحديدها؟', 'المهني بعد موافقتي على التكلفة'],
  ['متى تحتاج الخدمة؟', 'مستعجلة حسب توفر المهنيين'],
];
const tail = 'يرجى الاتصال قبل الزيارة.';
const description = [
  title,
  assessment,
  ...observations.map(([question, answer]) => `${question} ${answer}`),
  'وصف العميل: يتسرب الماء عند فتح الصنبور.',
  `رقم القطعة: ${'AB1234'.repeat(12)}`,
  tail,
].join('\n');

async function expectReadableNotes(page: Page, testInfo: TestInfo, surface: string) {
  const notes = page.getByTestId('request-notes');
  await expect(notes).toBeVisible();
  await assertFontsReady(page);
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(notes).toContainText(assessment);
  await expect(notes.locator('dt')).toHaveText(observations.map(([question]) => question));
  await expect(notes.locator('dd')).toHaveText(observations.map(([, answer]) => answer));
  await expect(notes).toContainText('يتسرب الماء عند فتح الصنبور.');
  await expect(notes).toContainText(tail);
  await expectNoHorizontalPageOverflow(page);
  expect(await notes.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);

  await notes.evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await expect(notes.getByText(title, { exact: true })).toBeInViewport();
  await testInfo.attach(`request-notes-${surface}`, {
    body: await page.screenshot({ animations: 'disabled' }),
    contentType: 'image/png',
  });
}

for (const status of ['OPEN_FOR_BIDS', 'CANCELLED'] as const) {
  test(`Arabic customer request notes stay readable in ${status}`, async ({ page }, testInfo) => {
    const assets = await serveVendoredAssets(page);
    await seedLanguage(page, 'ar');
    const request = {
      ...SYRIAN_REQUEST,
      status,
      scheduleType: 'ASAP',
      description,
      addressSnapshot: { ...SYRIAN_REQUEST.location, label: 'المنزل', line1: 'حلب الجديدة' },
      activeBookingId: null,
      activeBookingStatus: null,
      activeBookingUpdatedAt: null,
      mediaUrls: [],
      updatedAt: SYRIAN_REQUEST.createdAt,
    } satisfies ServiceRequestSummary;
    const path = `/v1/me/requests/${request.id}`;
    await stubApi(page, {
      me: {
        id: 'notes-customer',
        firstName: 'سارة',
        lastName: 'أحمد',
        email: 'notes@example.test',
        status: 'ACTIVE',
        roles: ['customer'],
        emailVerifiedAt: request.createdAt,
        mfaEnabled: false,
      },
      extra: {
        [`${path}/timeline`]: { items: [] },
        [`${path}/bids`]: { items: [] },
        [path]: request,
        '/v1/me/requests': { items: [request], nextCursor: null },
      },
    });
    await page.goto('/home');
    await page.getByTestId('view-all-requests').click();
    await page.getByTestId(`request-row-${request.id}`).click();
    if (status === 'OPEN_FOR_BIDS') {
      const toggle = page.getByTestId('request-notes-toggle');
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      await toggle.press('Enter');
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    }
    await expectReadableNotes(page, testInfo, `customer-${status}`);
    const lastLine = page.getByTestId('request-notes').locator('dd').last();
    await lastLine.scrollIntoViewIfNeeded();
    await expect(lastLine).toBeInViewport({ ratio: 0.99 });
    expect(assets.missing).toEqual([]);
  });
}

function installJobWithNotes(page: Page, lang: 'ar' | 'en') {
  return installProviderMarketWorkspace(page, lang, {
    profile: {
      ...verifiedWorkArea(WORK_AREA_CITIES.Aleppo),
      serviceAreaCountry: 'Syria',
      serviceAreaLat: 36.21,
      serviceAreaLng: 37.16,
    },
    requests: [
      {
        ...SYRIAN_REQUEST,
        description,
        distanceKm: 1.1,
        seeker: { publicLabel: 'سارة أ.', rating: null },
      },
    ],
  });
}

test('narrow screens keep the popup close button and note controls reachable', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await installJobWithNotes(page, 'en');
  await page.goto('/provider/jobs');
  const pin = page.locator('.job-pin-icon button');
  await pin.click();
  await page.locator('.leaflet-popup-close-button').click();
  await expect(page.getByRole('button', { name: 'Zoom in', exact: true })).toBeVisible();
  await pin.click();
  await page.locator('.leaflet-popup-content').getByRole('button').click();
  const body = page.getByTestId('job-detail-body');
  await expect(page.getByTestId('job-detail-place-bid')).toBeInViewport({ ratio: 0.99 });
  await body.locator('dd').last().scrollIntoViewIfNeeded();
  await expect(body.locator('dd').last()).toBeInViewport({ ratio: 0.99 });
  await expect(page.getByTestId('job-detail-close')).toBeInViewport({ ratio: 0.99 });
  await expect(page.getByTestId('job-detail-place-bid')).toBeInViewport({ ratio: 0.99 });
  await expectNoHorizontalPageOverflow(page);
});

test('Arabic provider can scroll long notes and still reach both actions', async ({
  page,
}, testInfo) => {
  const fixture = await installJobWithNotes(page, 'ar');
  await page.goto('/provider/jobs');
  await page.getByTestId('pull-up-control').press('Enter');
  await page.getByTestId(`job-card-${SYRIAN_REQUEST.id}`).press('Enter');
  const dialog = page.getByTestId('job-detail-overlay');
  const bid = dialog.getByTestId('job-detail-place-bid');
  const close = dialog.getByTestId('job-detail-close');
  await expect(bid).toBeInViewport({ ratio: 0.99 });
  await expectReadableNotes(page, testInfo, 'provider');
  const body = dialog.getByTestId('job-detail-body');
  await body.press('End');
  await expect(body.locator('dd').last()).toBeInViewport({ ratio: 0.99 });
  await expect(close).toBeInViewport({ ratio: 0.99 });
  await expect(bid).toBeInViewport({ ratio: 0.99 });
  await testInfo.attach('request-notes-provider-end', {
    body: await page.screenshot({ animations: 'disabled' }),
    contentType: 'image/png',
  });
  await page.keyboard.press('Tab');
  const plans = dialog.getByTestId('job-inquiry-locked').getByRole('link');
  await expect(plans).toBeFocused();
  await expect(plans).toHaveAttribute('href', '/provider/annual-plans');
  await page.keyboard.press('Tab');
  await expect(bid).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#bid-price-input')).toBeVisible();
  expect(fixture.missing).toEqual([]);
});

test('My Bids separates the professional’s message, customer answers and estimated distance', async ({
  page,
}, testInfo) => {
  await installProviderMarketWorkspace(page, 'ar', {
    profile: {
      ...verifiedWorkArea(WORK_AREA_CITIES.Aleppo),
      serviceAreaCountry: 'Syria',
      serviceAreaLat: null,
      serviceAreaLng: null,
    },
  });
  const note = 'متاح صباح الغد\nسأؤكد تكلفة القطعة بعد المعاينة.';
  const bid: MyBidSummary = {
    id: 'submitted',
    amount: 15000,
    currency: 'SYP',
    amountScale: 2,
    pricingType: 'FIXED',
    note,
    status: 'PENDING',
    responseTimeMinutes: 60,
    submittedAt: SYRIAN_REQUEST.createdAt,
    booking: null,
    request: {
      id: SYRIAN_REQUEST.id,
      category: SYRIAN_REQUEST.category,
      customServiceText: null,
      description,
      city: 'حلب',
      country: 'SY',
      distanceKm: null,
      estimatedDistanceKm: 1.6,
    },
  };
  await page.route('**/v1/provider/bids*', (route) =>
    route.fulfill({ json: { items: [bid], nextCursor: null } }),
  );
  await page.goto('/provider/bids');
  const card = page.getByTestId('provider-bid-submitted');
  await expect(card).toContainText('1.6 كم');
  await expect(card).toContainText('تقديريًا من وسط مدينة العمل');
  await expect(card.getByText('ملاحظتك على العرض')).toBeVisible();
  await expect(card.getByText(note)).toBeVisible();
  await expect(card).toHaveCSS('opacity', '1');
  await testInfo.attach('submitted-bid-ar', {
    body: await page.screenshot(),
    contentType: 'image/png',
  });
  await card.getByTestId('request-notes-toggle').click();
  await expectReadableNotes(page, testInfo, 'my-bids');
  await expect(card.getByTestId('request-notes')).not.toContainText(note);
});
