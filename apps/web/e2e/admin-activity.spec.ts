import { expect, test } from '@playwright/test';
import type {
  ActivityBid,
  ActivityChat,
  ActivityRequest,
  ActivitySummary,
  ActivityUser,
} from '@homeservicemarketplace/contracts';
import { expectNoHorizontalPageOverflow, seedLanguage, signedInAdmin, stubApi } from './fixtures';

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
const provider = { id: 'worker-1', providerId: 'provider-1', name: 'أحمد حسن' };
const request = {
  id: 'repair-1',
  publicCode: 'R278K4M2P',
  client: { id: customer.id, name: customer.name },
  service: 'إصلاح المكيف',
  city: customer.city,
};
const bid: ActivityBid = {
  id: 'bid-1',
  request,
  provider,
  amount: 250000,
  amountScale: 2,
  currency: 'SYP',
  pricingType: 'FIXED',
  status: 'ACCEPTED',
  note: 'أجور الفحص فقط',
  createdAt: instant,
  booking: { id: 'booking-1', bidId: 'bid-1', status: 'IN_PROGRESS', createdAt: instant },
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
      '/activity/users/customer-1': customer,
      '/admin/users?': pageOf(customer),
      [`/activity/requests/${request.publicCode}`]: job,
      '/activity/requests': pageOf(job),
      '/activity/bids/bid-1': bid,
      '/activity/bids': pageOf(bid),
      '/activity/chats/thread-1': room,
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
  await account.click();
  expect(new URL((await profileRequests).url()).searchParams.get('userId')).toBe(customer.id);
  const publicRequest = button(/إصلاح المكيف.*R278K4M2P/);
  await expect(publicRequest).toBeVisible();
  await expect(page.getByText(request.id, { exact: false })).toHaveCount(0);
  await publicRequest.click();
  await expect(page).not.toHaveURL(/repair-1/);
  await expect(page.getByText(/اختار العميل عرض/)).toContainText(provider.name);
  await expectNoHorizontalPageOverflow(page);
  await button('تفاصيل العرض').click();
  await expect(page.getByText(bid.note!)).toBeVisible();
  await button(/أحمد حسن.*رسائل/).click();
  await expect(page.getByText('الرسائل محمية')).toBeVisible();
  await expectNoHorizontalPageOverflow(page);
  expect(calls).toEqual([]);
  await expect(button('فتح للقراءة')).toBeDisabled();
  await page.getByRole('combobox', { name: 'سبب الاطلاع' }).selectOption('SUPPORT');
  await page.getByRole('textbox', { name: 'رقم تذكرة الدعم' }).fill('٢٥٩');
  await button('فتح للقراءة').click();
  await expect(page.getByText(privateText)).toBeVisible();
  await expectNoHorizontalPageOverflow(page);
  await button('إخفاء المحتوى').click();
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
  expect(persisted).not.toContain(privateText);
  expect(persisted).not.toContain(grantId);
  await page.reload();
  await expect(page.getByText('الرسائل محمية')).toBeVisible({ timeout: 45000 });
  await expect(page.getByText(privateText)).toHaveCount(0);
  expect(calls).toHaveLength(2);
});
