import { expect, test, type Page } from '@playwright/test';
import type { ConversationSummary, MessageSummary } from '@homeservicemarketplace/contracts';
import { expectNoHorizontalPageOverflow } from './fixtures';
import { installProviderMarketWorkspace, SYRIAN_REQUEST } from './provider-market-fixtures';
import { verifiedWorkArea, WORK_AREA_CITIES } from './work-area-city-fixtures';

const photos = ['red', 'blue', 'green'].map((color) => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="800"><rect width="100%" height="100%" fill="${color}"/></svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
});
const job = { ...SYRIAN_REQUEST, media: photos };
const chats = '/v1/provider/conversations';

async function openFeed(
  page: Page,
  lang: 'ar' | 'en',
  canInquireBeforeBid: boolean,
  inquiryRequiresNewBid = false,
) {
  const fixture = await installProviderMarketWorkspace(page, lang, {
    profile: {
      ...verifiedWorkArea(WORK_AREA_CITIES.Aleppo),
      serviceAreaCountry: 'Syria',
      serviceAreaLat: 36.21,
      serviceAreaLng: 37.16,
    },
  });
  await page.route('**/v1/provider/available-requests*', (route) =>
    route.fulfill({
      json: { items: [{ ...job, inquiryRequiresNewBid }], nextCursor: null, canInquireBeforeBid },
    }),
  );
  await page.goto('/provider/jobs');
  await page.getByTestId('pull-up-control').press('Enter');
  return fixture;
}

async function stubInquiry(page: Page) {
  const conversation: ConversationSummary = {
    id: 'inquiry',
    requestId: job.id,
    bookingId: null,
    otherParticipant: { displayName: 'سارة أ.', initials: 'س', avatarUrl: null },
    lastMessageBody: null,
    lastMessageAt: null,
    unreadCount: 0,
    createdAt: job.createdAt,
    updatedAt: job.createdAt,
  };
  const inquiry = {
    canReply: true,
    serviceName: job.category.labelEn,
    serviceNameAr: job.category.labelAr,
  };
  const messages: MessageSummary[] = [];
  await page.route(`**${chats}/requests/${job.id}`, (route) =>
    route.fulfill({ json: { conversation } }),
  );
  await page.route(`**${chats}/${conversation.id}/messages*`, (route) => {
    if (route.request().method() === 'GET') {
      return route.fulfill({ json: { items: messages, nextCursor: null, inquiry } });
    }
    const message: MessageSummary = {
      id: 'question',
      body: route.request().postDataJSON().body,
      senderRole: 'PROVIDER',
      sentByMe: true,
      createdAt: job.createdAt,
    };
    messages.push(message);
    return route.fulfill({ status: 201, json: { message } });
  });
  return messages;
}

test('Arabic mobile provider inspects photos, asks a question and returns to quote', async ({
  page,
}) => {
  await page.setViewportSize({ width: 338, height: 650 });
  const fixture = await openFeed(page, 'ar', true);
  const messages = await stubInquiry(page);
  await page.getByTestId(`job-card-${job.id}`).press('Enter');
  const detail = page.getByTestId('job-detail-overlay');
  const thumbnail = detail.getByTestId('job-detail-media').getByRole('button').nth(1);
  await thumbnail.click();
  const viewer = page.getByRole('dialog', { name: 'صور الطلب' });
  const photo = viewer.getByRole('img');
  await expect(photo).toHaveAttribute('src', photos[1]);
  await expect(photo).toBeInViewport({ ratio: 0.99 });
  const width = () => photo.evaluate((img) => img.clientWidth);
  const fitted = await width();
  await viewer.getByRole('button', { name: 'تكبير' }).click();
  await expect.poll(width).toBeGreaterThan(fitted * 1.9);
  await viewer.getByRole('button', { name: 'الصورة التالية' }).click();
  await expect(photo).toHaveAttribute('src', photos[2]);
  await expect(photo).toBeInViewport({ ratio: 0.99 });
  await viewer.getByRole('button', { name: 'الصورة السابقة' }).click();
  await expect(photo).toHaveAttribute('src', photos[1]);
  await viewer.getByRole('button', { name: 'إغلاق' }).click();
  await expect(thumbnail).toBeFocused();

  await detail.getByTestId('job-inquiry-open').click();
  await expect(
    page.getByRole('dialog').getByText(job.category.labelAr, { exact: true }),
  ).toBeVisible();
  const question = 'هل يتسرّب الماء عند فتح الصنبور فقط؟';
  await page.getByRole('textbox').fill(question);
  await page.getByRole('button', { name: 'إرسال', exact: true }).click();
  await expect(page.getByTestId('chat-message')).toContainText(question);
  expect(messages).toHaveLength(1);
  await expectNoHorizontalPageOverflow(page);
  await page.getByTestId('job-inquiry-back').click();
  await detail.getByTestId('job-detail-place-bid').click();
  await expect(page.locator('#bid-price-input')).toBeInViewport({ ratio: 0.99 });
  expect(fixture.writes.some(({ path }) => path === '/v1/provider/bids')).toBe(false);
});

test('free providers keep photo and bid access but see a plan link instead of chat', async ({
  page,
}) => {
  const fixture = await openFeed(page, 'en', false);
  const thumbnail = page.getByTestId(`job-preview-media-${job.id}`).getByRole('button').first();
  await thumbnail.click();
  const viewer = page.getByRole('dialog', { name: 'Request photos' });
  // The src is set before the image has dimensions and the dialog owns keyboard focus.
  const photo = viewer.getByRole('img');
  await expect(photo).toHaveAttribute('src', photos[0]);
  await expect(photo).toBeInViewport({ ratio: 0.99 });
  await expect(viewer.getByRole('button', { name: 'Close', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(viewer).toBeHidden();
  await expect(thumbnail).toBeFocused();
  await expect(page.getByTestId('job-detail-overlay')).toHaveCount(0);

  await page.getByTestId(`job-card-${job.id}`).press('Enter');
  const detail = page.getByTestId('job-detail-overlay');
  const locked = detail.getByTestId('job-inquiry-locked');
  await expect(locked).toContainText('paid plans only');
  await expect(locked.getByRole('link')).toHaveAttribute('href', '/provider/annual-plans');
  await expect(detail.getByTestId('job-inquiry-open')).toHaveCount(0);
  await detail.getByTestId('job-detail-place-bid').click();
  await expect(page.locator('#bid-price-input')).toBeVisible();
  expect(fixture.writes.some(({ path }) => path.startsWith(chats))).toBe(false);
  await expectNoHorizontalPageOverflow(page);
});

test('a withdrawn offer requires a new bid even on a paid plan', async ({ page }) => {
  await openFeed(page, 'ar', true, true);
  await page.getByTestId(`job-card-${job.id}`).press('Enter');
  const detail = page.getByTestId('job-detail-overlay');
  await expect(detail).toContainText('أُغلقت المحادثة السابقة');
  await expect(detail.getByTestId('job-inquiry-open')).toHaveCount(0);
  await expect(detail.getByTestId('job-inquiry-locked')).toHaveCount(0);
  await detail.getByTestId('job-detail-place-bid').click();
  await expect(page.locator('#bid-price-input')).toBeVisible();
});
