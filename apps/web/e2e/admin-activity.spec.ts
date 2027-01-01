import { expect, test } from '@playwright/test';
import type {
  ActivityBid,
  ActivityCase,
  ActivityCaseReview,
  ActivityChat,
  ActivityRequest,
  ActivitySummary,
  ActivityUser,
} from '@homeservicemarketplace/contracts';
import {
  ADMIN_USER_ROWS,
  expectNoHorizontalPageOverflow,
  seedLanguage,
  signedInAdmin,
  stubApi,
} from './fixtures';

// The journey runs against the same stubbed admin shell as admin-rtl.spec.ts.
// Do not persist message contents in test screenshots, traces, or video.
test.use({
  video: 'off',
  screenshot: 'off',
  trace: 'off',
  ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
    ? { launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } }
    : {}),
});

const instant = '2026-03-01T10:00:00Z';
const summary: ActivitySummary = {
  users: 2,
  requests: 1,
  drafts: 0,
  accepted: 1,
  openCases: null,
  withoutBids: 0,
  cities: [],
  services: [],
  canReadCases: false,
  canReadDrafts: false,
  canReadMessages: true,
  canReadAudit: false,
};
const customer: ActivityUser = {
  id: 'customer-1',
  publicCode: 'U274M9K2X',
  name: 'ليلى محمود',
  email: 'activity@example.com',
  phoneNumber: null,
  city: 'حلب',
  status: 'ACTIVE',
  roles: ['customer'],
  createdAt: instant,
  lastActiveAt: instant,
  providerId: null,
  adminAccessRequestStatus: null,
  counts: { requests: 1, drafts: 0, bids: 0, accepted: 0, chats: 1, cases: null },
};
const provider = {
  id: 'worker-1',
  publicCode: 'U277N2D5Q',
  providerId: 'provider-1',
  providerCode: 'P277N2D5Q',
  name: 'أحمد حسن',
};
const request = {
  id: 'repair-1',
  publicCode: 'R278K4M2P',
  client: { id: customer.id, name: customer.name, publicCode: customer.publicCode },
  service: 'إصلاح المكيف',
  city: customer.city,
};
const bid: ActivityBid = {
  id: 'bid-1',
  publicCode: 'B278K4M2P',
  request,
  provider,
  amount: 250000,
  amountScale: 2,
  currency: 'SYP',
  pricingType: 'FIXED',
  status: 'ACCEPTED',
  note: 'أجور الفحص فقط',
  createdAt: instant,
  booking: {
    id: 'booking-1',
    publicCode: 'K278K4M2P',
    bidId: 'bid-1',
    status: 'IN_PROGRESS',
    createdAt: instant,
  },
};
const job: ActivityRequest = {
  ...request,
  status: 'IN_PROGRESS',
  description: 'توقف التبريد',
  createdAt: instant,
  invited: null,
  winner: bid,
  bidCount: 1,
  events: [],
};
const room: ActivityChat = {
  id: 'thread-1',
  publicCode: 'C278K4M2P',
  request,
  provider,
  bookingId: 'booking-1',
  association: 'ACCEPTED',
  createdAt: instant,
  lastMessageAt: instant,
  messageCount: 1,
};
const pageOf = (item: unknown) => ({ items: [item], page: 1, total: 1, limit: 20 });

test('Arabic admin follows a customer, request, accepted bid and a time-limited conversation', async ({
  page,
}) => {
  const privateText = 'Synthetic-only private review text 893102';
  const grantId = 'e2e-grant-893102';
  const calls: { path: string; payload: unknown }[] = [];
  await seedLanguage(page, 'ar');
  await stubApi(page, {
    me: signedInAdmin(),
    extra: {
      '/activity/summary': summary,
      ['/activity/users/' + customer.publicCode]: customer,
      '/admin/users?': pageOf(customer),
      ['/activity/requests/' + job.publicCode]: job,
      '/activity/requests': pageOf(job),
      ['/activity/bids/' + bid.publicCode]: bid,
      '/activity/bids': pageOf(bid),
      ['/activity/chats/' + room.publicCode]: room,
      '/activity/chats': pageOf(room),
    },
  });
  await page.route('**/v1/admin/activity/access/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (req.method() !== 'POST') return route.fulfill({ status: 405 });
    calls.push({ path, payload: req.postDataJSON() });
    if (path.endsWith('/close')) return route.fulfill({ json: { closed: true } });
    return route.fulfill({
      headers: { 'Cache-Control': 'private, no-store' },
      json: {
        grantId,
        expiresAt: new Date(Date.now() + 600000).toISOString(),
        nextCursor: null,
        items: [
          {
            id: 'one',
            senderRole: 'SEEKER',
            createdAt: instant,
            body: privateText,
            hasPhoto: false,
          },
        ],
      },
    });
  });
  await page.goto('/admin/users');
  const button = (name: string | RegExp) =>
    page.getByRole('button', { name, exact: typeof name === 'string' });
  const account = button(customer.name);
  await expect(account).toBeVisible({ timeout: 90000 });
  await expectNoHorizontalPageOverflow(page);
  const profileRequests = page.waitForRequest((req) =>
    new URL(req.url()).pathname.endsWith('/activity/requests'),
  );
  await account.press('Enter');
  expect(new URL((await profileRequests).url()).searchParams.get('userId')).toBe(
    customer.publicCode,
  );
  await expect(page.getByRole('heading', { name: customer.name })).toBeVisible();
  await expectNoHorizontalPageOverflow(page);
  await button(/إصلاح المكيف.*R278K4M2P/).press('Space');
  await expect(page).toHaveURL(/record=R278K4M2P/);
  await expect(page.getByText(/اختار العميل عرض/)).toContainText(provider.name);
  await expect(page.getByText(/اختار العميل عرض/)).toContainText('2,500 ل.س');
  await expectNoHorizontalPageOverflow(page);
  const tabs = page.getByRole('tablist', { name: 'سجلات الطلب' });
  await tabs.getByRole('tab', { name: /العروض/ }).press('End');
  await expect(tabs.getByRole('tab', { name: 'التسلسل الزمني' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByText('إنشاء الحجز')).toBeVisible();
  await button('خريطة الطلب').click();
  await expect(page.getByText('اختاره العميل')).toBeVisible();
  await expectNoHorizontalPageOverflow(page);
  await button('رجوع').click();
  await expect(tabs.getByRole('tab', { name: 'التسلسل الزمني' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await button('تفاصيل العرض').click();
  await expect(page).toHaveURL(/record=B278K4M2P/);
  await expect(page.getByText(bid.note!)).toBeVisible();
  await button(/ليلى محمود.*C278K4M2P/).click();
  await expect(page).toHaveURL(/record=C278K4M2P/);
  await expect(page.getByText('الرسائل محمية')).toBeVisible();
  await expectNoHorizontalPageOverflow(page);
  expect(calls).toEqual([]);
  await button('تحديد سبب الاطلاع').press('Enter');
  const dialog = page.getByRole('dialog', { name: 'تسجيل سبب الاطلاع' });
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(button('تحديد سبب الاطلاع')).toBeFocused();
  expect(calls).toEqual([]);
  await button('تحديد سبب الاطلاع').press('Space');
  await expect(button('فتح للقراءة')).toBeDisabled();
  await page.getByRole('combobox', { name: 'سبب الاطلاع' }).selectOption('SUPPORT');
  await page.getByRole('textbox', { name: 'رقم تذكرة الدعم' }).fill('٢٥٩');
  await button('فتح للقراءة').click();
  await expect(page.getByText(privateText)).toBeVisible();
  await expectNoHorizontalPageOverflow(page);
  await button('إخفاء الرسائل').click();
  await expect(page.getByText(privateText)).toHaveCount(0);
  await expect
    .poll(() => calls)
    .toEqual([
      {
        path: '/v1/admin/activity/access/chats/thread-1',
        payload: { reason: 'SUPPORT', reference: '259' },
      },
      { path: '/v1/admin/activity/access/close', payload: { grantId } },
    ]);
  const persisted = await page.evaluate(() =>
    JSON.stringify([location.href, history.state, localStorage, sessionStorage]),
  );
  for (const key of [customer.id, job.id, bid.id, room.id]) expect(page.url()).not.toContain(key);
  expect(persisted).not.toContain(privateText);
  expect(persisted).not.toContain(grantId);
  await page.reload();
  await expect(page.getByText('الرسائل محمية')).toBeVisible({ timeout: 45000 });
  await expect(page.getByText(privateText)).toHaveCount(0);
  expect(calls).toHaveLength(2);
});

test('a narrow keyboard session can find an account and open its permission-aware drawer', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await seedLanguage(page, 'ar');
  const user = { ...customer, adminAccessRequestStatus: 'PENDING' };
  await stubApi(page, {
    me: { ...signedInAdmin(), isPrimaryAdmin: false },
    users: [
      {
        ...ADMIN_USER_ROWS[0],
        id: customer.id,
        firstName: 'ليلى',
        lastName: 'محمود',
        email: customer.email,
      },
    ],
    extra: {
      '/activity/summary': summary,
      '/admin/users?': pageOf(user),
    },
  });
  await page.goto('/admin/users');
  const search = page.getByPlaceholder('ابحث بالاسم، رقم الهاتف، البريد أو المعرّف');
  await expect(search).toBeVisible({ timeout: 90000 });
  await page.keyboard.press('Control+k');
  const lookup = page.getByRole('dialog', { name: 'بحث برقم الطلب' });
  await expect(lookup).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(lookup).toHaveCount(0);
  const response = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname === '/v1/admin/users' && url.searchParams.get('query') === customer.name;
  });
  await search.fill(customer.name);
  await search.press('Enter');
  expect((await response).status()).toBe(200);
  const row = page.locator('tbody tr').filter({ hasText: customer.name });
  await expect(row.getByTestId('cell-roles')).toContainText('عميل');
  await expect(row.getByTestId('cell-account-status')).toContainText('نشط');
  await expect(row.getByTestId('cell-admin-access')).toContainText('قيد المراجعة');
  await expectNoHorizontalPageOverflow(page);
  await row.getByTestId('cell-roles').press('Enter');
  const drawer = page.getByRole('dialog');
  await expect(drawer.getByText(/الأدوار للعرض فقط/)).toBeVisible();
  await expect(drawer.getByRole('button', { name: 'إضافة دور مهني' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);
  await expect(search).toHaveValue(customer.name);
  await row.getByTestId('cell-account-status').press('Space');
  await expect(drawer.getByRole('button', { name: 'تعليق', exact: true })).toBeVisible();
  await expectNoHorizontalPageOverflow(page);
});

test('a pinned message is a reference and cannot bypass a fresh dispute check', async ({
  page,
}) => {
  const dispute: ActivityCase = {
    id: 'case-1',
    publicCode: 'N278K4M2P',
    request,
    provider,
    booking: bid.booking!,
    status: 'OPEN',
    priority: 'HIGH',
    createdAt: instant,
    reason: 'تكلفة قطعة إضافية',
    description: null,
  };
  const review: ActivityCaseReview = {
    canWrite: false,
    notesAvailable: true,
    notes: [],
    pins: [
      {
        messageId: 'external-1',
        conversationId: room.id,
        conversationCode: room.publicCode,
        authorName: 'المراجع',
        createdAt: instant,
      },
    ],
  };
  await seedLanguage(page, 'ar');
  await stubApi(page, {
    me: signedInAdmin(),
    extra: {
      '/activity/summary': { ...summary, canReadCases: true, openCases: 1 },
      ['/activity/cases/' + dispute.publicCode]: dispute,
      '/activity/cases': pageOf(dispute),
      ['/activity/access/cases/' + dispute.id]: review,
      ['/activity/chats/' + room.publicCode]: room,
      '/activity/chats': pageOf(room),
      ['/activity/bids/' + bid.id]: bid,
      '/activity/bids': pageOf(bid),
    },
  });
  const received: unknown[] = [];
  const rawError = 'Synthetic private denial 1327';
  await page.route('**/v1/admin/activity/access/chats/' + room.id, async (route) => {
    received.push(route.request().postDataJSON());
    await route.fulfill({ status: 403, json: { message: rawError } });
  });
  await page.goto('/admin/users?view=cases&record=' + dispute.publicCode);
  await expect(page.getByText(dispute.reason)).toBeVisible();
  await expect(page.getByText(bid.note!)).toBeVisible();
  await expectNoHorizontalPageOverflow(page);
  await page.getByRole('button', { name: /مرجع محمي/ }).press('Enter');
  await expect(page.getByText('الرسائل محمية')).toBeVisible();
  expect(received).toEqual([]);
  await page.getByRole('button', { name: 'تحديد سبب الاطلاع' }).click();
  const dialog = page.getByRole('dialog', { name: 'تسجيل سبب الاطلاع' });
  await dialog.getByRole('combobox', { name: 'سبب الاطلاع' }).selectOption('DISPUTE');
  await expect(dialog.getByRole('textbox', { name: 'النزاع المرتبط بالحجز' })).toHaveValue(
    dispute.publicCode!,
  );
  await dialog.getByRole('button', { name: 'فتح للقراءة' }).click();
  await expect(dialog.getByRole('alert')).toContainText('تعذّر منح الإذن');
  await expect(page.getByText(rawError)).toHaveCount(0);
  expect(received).toEqual([{ reason: 'DISPUTE', reference: dispute.publicCode }]);
  await page.keyboard.press('Escape');
  await expect(page.getByText('الرسائل محمية')).toBeVisible();
  await expectNoHorizontalPageOverflow(page);
});

test('dashboard and session controls are keyboard reachable in the live directory layout', async ({
  page,
}) => {
  await seedLanguage(page, 'en');
  await stubApi(page, {
    me: signedInAdmin(),
    extra: { '/activity/summary': summary, '/admin/users?': pageOf(customer) },
  });
  await page.goto('/admin/users');
  await expect(page.getByTestId('badge-account-status').first()).toBeVisible();
  if ((page.viewportSize()?.width ?? 1440) < 1024) {
    await page.getByRole('button', { name: 'Open navigation', exact: true }).press('Enter');
  }
  await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Dashboard', exact: true }).press('Enter');
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByTestId('admin-approval-center')).toBeVisible();
});
