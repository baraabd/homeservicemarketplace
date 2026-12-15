import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import type {
  BidProviderResponse,
  BidSummary,
  ServiceRequestSummary,
} from '@homeservicemarketplace/contracts';
import {
  expectNoHorizontalPageOverflow,
  expectVisibleFocusIndicator,
  seedLanguage,
  stubApi,
} from './fixtures';
import { customerOffers } from './offer-profile';
import { serveVendoredAssets } from './prototype-assets';
import { SYRIAN_REQUEST } from './provider-market-fixtures';

// Profile navigation, responsive rendering and pagination. The real-service R12
// journey separately verifies customer ownership, stored reviews and free replies.
const request = {
  ...SYRIAN_REQUEST,
  status: 'OPEN_FOR_BIDS',
  scheduleType: 'ASAP',
  bidsCount: 1,
  category: { id: 'electrical', slug: 'electrical', labelEn: 'Electrical', labelAr: 'الكهرباء' },
  description: 'تركيب إنارة في غرفة المعيشة',
  addressSnapshot: { ...SYRIAN_REQUEST.location, label: 'Home', line1: 'Aleppo' },
  activeBookingId: null,
  activeBookingStatus: null,
  activeBookingUpdatedAt: null,
  mediaUrls: [],
  updatedAt: SYRIAN_REQUEST.createdAt,
} satisfies ServiceRequestSummary;

const recent = 'أتم تركيب الإنارة في الموعد المحدد.';
const older = 'The work area was left tidy.';

async function fixture(page: Page, lang: 'ar' | 'en', empty = false) {
  const standing = {
    ratingAvg: empty ? 0 : 4.5,
    reviewCount: empty ? 0 : 2,
    completedJobs: empty ? 0 : 9,
    verified: true,
  };
  // Only synthetic electrician fixtures. No third-party image service or private evidence.
  const media = (name: string) =>
    new URL(`/test-portfolio/${name}.jpg`, test.info().project.use.baseURL).href;
  for (const name of ['avatar', '1', '2', '3']) {
    await page.route(media(name), (route) =>
      route.fulfill({
        path: fileURLToPath(new URL(`../../../scripts/dev/bot-media/${name}.jpg`, import.meta.url)),
        contentType: 'image/jpeg',
      }),
    );
  }
  const person = {
    displayName: 'S. Seba',
    initials: 'SS',
    avatarUrl: empty ? null : media('avatar'),
  };
  const bid: BidSummary = {
    id: 'offer-afternoon',
    requestId: request.id,
    amount: 25_000,
    currency: request.currency,
    amountScale: 2,
    pricingType: 'FIXED',
    note: null,
    status: 'PENDING',
    canMessage: true,
    canViewProvider: true,
    responseTimeMinutes: 30,
    badge: null,
    submittedAt: request.createdAt,
    provider: { ...person, ...standing, id: 'bidder', topPro: false },
  };
  const path = `/v1/me/requests/${request.id}`;
  await serveVendoredAssets(page);
  await seedLanguage(page, lang);
  await stubApi(page, {
    me: {
      id: 'customer',
      firstName: 'Sara',
      lastName: 'Ahmed',
      email: 'customer@example.test',
      status: 'ACTIVE',
      roles: ['customer'],
      emailVerifiedAt: request.createdAt,
      mfaEnabled: false,
    },
    extra: {
      [`${path}/timeline`]: { items: [] },
      [`${path}/bids`]: { items: [bid], nextCursor: null },
      [path]: request,
      '/v1/me/requests': { items: [request], nextCursor: null },
    },
  });
  const reads: (string | null)[] = [];
  await page.route(
    (url) => url.pathname === `${path}/bids/${bid.id}/provider`,
    (route) => {
      const query = new URL(route.request().url()).searchParams;
      expect(query.get('locale')).toBe(lang);
      const cursor = query.get('cursor');
      reads.push(cursor);
      const json: BidProviderResponse = {
        profile: {
          ...person,
          standing,
          area: { city: 'Aleppo', country: 'Syria' },
          about: {
            headline: lang === 'ar' ? 'فنّي كهرباء' : 'Electrician',
            bio:
              lang === 'ar'
                ? 'أعمل على تمديدات الكهرباء وتركيب الإضاءة المنزلية.'
                : 'I install wiring and lighting for homes.',
          },
          services: [
            lang === 'ar'
              ? 'التمديدات الكهربائية المنزلية'
              : 'Residential electrical installations',
          ],
          portfolio: empty
            ? []
            : ['1', '2', '3'].map((name) => ({ title: null, description: null, url: media(name) })),
        },
        yearsOfExperience: 5,
        lastCompletedAt: empty ? null : '2026-07-12T12:00:00.000Z',
        reviews: empty
          ? []
          : [
              {
                rating: cursor ? 4 : 5,
                comment: cursor ? older : recent,
                createdAt: cursor ? '2026-06-08T10:00:00.000Z' : '2026-07-13T04:30:00.000Z',
              },
            ],
        nextCursor: empty || cursor ? null : 'older-page',
      };
      return route.fulfill({ json });
    },
  );
  const offers = await customerOffers(page, request.id, lang);
  expect(reads).toEqual([]);
  await page.keyboard.press('Tab');
  await expectVisibleFocusIndicator(offers.trigger, 'offer profile');
  await offers.trigger.press('Enter');
  await expect(offers.dialog).toBeVisible();
  await expect(offers.dialog.getByRole('heading', { name: /S. Seba/ })).toBeVisible();
  return { ...offers, reads };
}

for (const lang of ['en', 'ar'] as const) {
  test(`${lang}: inspect the offer, zoom a photo, page through reviews and return by keyboard`, async ({
    page,
  }) => {
    const { trigger, dialog, portfolio, reviews, more, message, reads } = await fixture(page, lang);
    await expect(page.locator('html')).toHaveAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
    await expect(dialog.getByTestId('provider-rating')).toHaveAttribute('data-review-count', '2');
    await expect(dialog.getByTestId('provider-rating')).toContainText('4.5');
    await expect(dialog.getByRole('definition').filter({ hasText: /2026|٢٠٢٦/ })).toBeVisible();
    await portfolio.click();
    const imageButton = dialog.getByRole('button', {
      name: lang === 'ar' ? 'تكبير الصورة 1 من 3' : 'Open photo 1 of 3',
    });
    await imageButton.press('Enter');
    await expect(
      page.getByRole('img', { name: lang === 'ar' ? 'الصورة 1 من 3' : 'Photo 1 of 3' }),
    ).toBeVisible();
    await page
      .getByRole('button', { name: lang === 'ar' ? 'تكبير' : 'Zoom in', exact: true })
      .press('Enter');
    await expect(page.getByText('200%')).toBeVisible();
    await page.keyboard.press(lang === 'ar' ? 'ArrowLeft' : 'ArrowRight');
    await expect(
      page.getByRole('img', { name: lang === 'ar' ? 'الصورة 2 من 3' : 'Photo 2 of 3' }),
    ).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(imageButton).toBeFocused();
    await reviews.click();
    await expect(dialog.getByText(recent)).toBeVisible();
    await more.press('Enter');
    await expect(dialog.getByText(older)).toBeVisible();
    await expect(dialog.getByText(recent)).toHaveCount(1);
    await expect(more).toHaveCount(0);
    expect(reads).toEqual([null, 'older-page']);
    await expect(
      dialog.locator('a[href^="tel:"], a[href*="whatsapp"], a[href*="wa.me"]'),
    ).toHaveCount(0);
    for (const width of [320, 390, 430, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      await expectNoHorizontalPageOverflow(page);
      await expect(message).toBeInViewport({ ratio: 0.99 });
      expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    }
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  test(`${lang}: no review history is not a zero-star rating`, async ({ page }) => {
    const { dialog, message, more, reviews } = await fixture(page, lang, true);
    await expect(dialog.getByRole('tabpanel')).toContainText(
      lang === 'ar' ? 'لم تُنشر صور أعمال بعد' : 'No portfolio photos published yet',
    );
    await reviews.click();
    await expect(dialog.getByRole('tabpanel')).toContainText(
      lang === 'ar' ? 'لا توجد تقييمات' : 'No reviews',
    );
    await expect(dialog).not.toContainText('0.0');
    await expect(dialog).toContainText(lang === 'ar' ? 'لا يوجد تاريخ مسجّل' : 'No date recorded');
    await expect(more).toHaveCount(0);
    await expect(message).toBeEnabled();
  });
}
