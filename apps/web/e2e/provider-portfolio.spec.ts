import { verifiedWorkArea, WORK_AREA_CITIES } from './work-area-city-fixtures';
import { expect, test, type Page, type Route, type TestInfo } from '@playwright/test';

import { WORKING_CAPABILITIES } from '../src/test-support/provider-capability-fixtures';
import { assertFontsReady, serveVendoredAssets } from './prototype-assets';

import {
  expectContainedInParent,
  expectLegible,
  expectNoHorizontalPageOverflow,
  htmlLangDir,
  seedLanguage,
} from './fixtures';

// Sprint 9B.10 — the provider portfolio in a real browser, EN and AR.
//
// What this pins beyond "it renders":
//
//   1. The reorder controls mean the same thing in both directions. "Move
//      earlier" moves an item towards the START of the reading order, which is
//      the RIGHT-hand side in Arabic. A unit test can assert the request body;
//      only a browser can show the glyph actually flipped and the layout
//      actually mirrored.
//
//   2. The gallery does not overflow a phone. It is a grid of images inside a
//      column that already has padding, and grids are where horizontal
//      overflow appears first.
//
//   3. The destructive action is confirmed, in both languages, with real
//      focus and real dialog semantics rather than a window.confirm.

const PROVIDER_ME = {
  id: 'u-provider',
  email: 'provider@example.com',
  firstName: 'Pat',
  lastName: 'Provider',
  status: 'ACTIVE',
  emailVerifiedAt: '2026-08-01T00:00:00.000Z',
  mfaEnabled: false,
  roles: ['customer', 'provider'],
};

const PROFILE = {
  profile: {
    id: 'pp-1',
    displayName: 'Pat Provider',
    initials: 'PP',
    avatarUrl: null,
    bio: null,
    headline: null,
    phoneNumber: null,
    ratingAvg: 0,
    reviewCount: 0,
    completedJobs: 0,
    verified: false,
    topPro: false,
    availability: 'OFFLINE',
    status: 'ACTIVE',
    ...verifiedWorkArea(WORK_AREA_CITIES.Aleppo),
    serviceAreaCountry: 'SY',
    serviceAreaLat: null,
    serviceAreaLng: null,
    serviceAreaRadiusKm: null,
    serviceCategories: [],
    createdAt: '2026-08-01T00:00:00.000Z',
  },
};

/** A 1×1 transparent GIF, so the grid renders real images without a network
 *  fetch that Playwright would have to wait on. */
const PIXEL = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

function portfolioItem(id: string, title: string, position: number, state = 'APPROVED') {
  return {
    id,
    media: { url: PIXEL, contentType: 'image/jpeg' },
    title,
    description: null,
    serviceCategoryId: null,
    position,
    moderationState: state,
    moderationReason: state === 'REJECTED' ? 'FACE_VISIBLE' : null,
    createdAt: '2026-08-01T00:00:00.000Z',
  };
}

const COPY = {
  en: {
    section: 'Your work',
    empty: 'No photos yet',
    add: 'Add photo',
    earlier: 'Move earlier',
    later: 'Move later',
    remove: 'Remove',
    confirmTitle: 'Remove this photo?',
    keep: 'Keep it',
    pending: 'Being checked',
    rejected: 'Not published',
    unavailable: 'Photo unavailable. Try loading it again or upload a replacement.',
    reload: 'Reload photos',
    retry: 'Try again',
    file: 'Choose a photo file',
    storageError: 'Photo storage is temporarily unavailable. Please try again.',
    networkError: 'The upload did not finish. Check your connection and try again.',
  },
  ar: {
    section: 'أعمالك',
    empty: 'لا توجد صور بعد',
    add: 'إضافة صورة',
    earlier: 'تقديم',
    later: 'تأخير',
    remove: 'إزالة',
    confirmTitle: 'إزالة هذه الصورة؟',
    keep: 'الاحتفاظ بها',
    pending: 'قيد المراجعة',
    rejected: 'غير منشورة',
    unavailable: 'الصورة غير متاحة. أعد تحميلها أو ارفع صورة بديلة.',
    reload: 'إعادة تحميل الصور',
    retry: 'أعد المحاولة',
    file: 'اختر ملف صورة',
    storageError: 'خدمة حفظ الصور غير متاحة مؤقتًا. أعد المحاولة.',
    networkError: 'لم يكتمل الرفع. تحقق من اتصالك وأعد المحاولة.',
  },
} as const;

interface Options {
  items?: ReturnType<typeof portfolioItem>[];
  remainingSlots?: number;
  onReorder?: (ids: string[]) => void;
  onDelete?: (id: string) => void;
  onImageRead?: (route: Route) => Promise<void>;
}

async function openPortfolio(
  page: Page,
  lang: 'en' | 'ar' = 'en',
  options: Options = {},
): Promise<void> {
  const items = options.items ?? [];
  const assets = await serveVendoredAssets(page);
  await seedLanguage(page, lang);
  await page.route('**/v1/**', async (route) => {
    const url = route.request().url();
    const json = (body: unknown, s = 200) =>
      route.fulfill({ status: s, contentType: 'application/json', body: JSON.stringify(body) });

    if (['/v1/auth/me', '/v1/auth/session'].includes(new URL(url).pathname))
      return json(PROVIDER_ME);
    if (url.includes('/me/provider/capabilities')) return json(WORKING_CAPABILITIES);
    if (url.includes('/me/provider/portfolio/reorder')) {
      options.onReorder?.(JSON.parse(route.request().postData() ?? '{}').itemIds ?? []);
      return json({ items, remainingSlots: options.remainingSlots ?? 11, maxItems: 12 });
    }
    if (/\/me\/provider\/portfolio\/[^/]+\/media$/.test(new URL(url).pathname)) {
      if (options.onImageRead) return options.onImageRead(route);
      return route.fulfill({
        contentType: 'image/gif',
        body: Buffer.from(PIXEL.split(',')[1], 'base64'),
      });
    }
    if (url.includes('/me/provider/portfolio')) {
      if (route.request().method() === 'DELETE') {
        options.onDelete?.(url.split('/').pop() ?? '');
        return route.fulfill({ status: 204, body: '' });
      }
      return json({ items, remainingSlots: options.remainingSlots ?? 11, maxItems: 12 });
    }
    if (url.includes('/me/provider/profile')) return json(PROFILE);
    return json({ items: [], nextCursor: null });
  });
  await page.goto('/provider');

  // The portfolio lives on the profile tab. The bottom-nav label is
  // "Profile" / "ملفي" — matched exactly rather than by a loose regex, so this
  // does not silently start clicking some other control if the nav changes.
  await page.getByRole('link', { name: lang === 'ar' ? 'ملفي' : 'Profile' }).click();
  await expect(page.getByRole('region', { name: COPY[lang].section })).toBeVisible();
  expect(assets.missing).toEqual([]);
}

/** Mocked UI evidence; real API/storage behavior has separate integration coverage. */
async function capturePortfolioRecovery(
  page: Page,
  testInfo: TestInfo,
  lang: 'en' | 'ar',
  state: string,
  widths: readonly number[],
) {
  await assertFontsReady(page);
  for (const width of widths) {
    await page.setViewportSize({ width, height: 844 });
    await expectNoHorizontalPageOverflow(page);
    await expect(page.getByRole('region', { name: COPY[lang].section })).toBeVisible();
    // The provider shell scrolls inside the page; fullPage alone can capture
    // the profile header while the gallery under review is below the fold.
    const subject = page.getByTestId(
      state.includes('error') ? 'portfolio-error' : 'portfolio-grid',
    );
    await subject.scrollIntoViewIfNeeded();
    await expect(subject).toBeInViewport();
    await page.screenshot({
      path: testInfo.outputPath(`portfolio-${state}-${lang}-${width}.png`),
      fullPage: true,
    });
  }
}

for (const lang of ['en', 'ar'] as const) {
  const c = COPY[lang];

  test.describe(`provider portfolio (${lang})`, () => {
    test('shows the empty state with a way out of it', async ({ page }) => {
      await openPortfolio(page, lang, { items: [], remainingSlots: 12 });

      await expect(page.getByTestId('portfolio-empty')).toContainText(c.empty);
      // An empty state with no next step is a dead end.
      await expect(page.getByRole('button', { name: c.add })).toBeVisible();
      await expectNoHorizontalPageOverflow(page);
    });

    test('renders the gallery and its moderation states', async ({ page }) => {
      await openPortfolio(page, lang, {
        items: [
          portfolioItem('a', 'Kitchen', 0, 'APPROVED'),
          portfolioItem('b', 'Bathroom', 1, 'PENDING'),
          portfolioItem('c', 'Roof', 2, 'REJECTED'),
        ],
      });

      await expect(page.getByTestId('portfolio-item')).toHaveCount(3);
      await expect(page.getByText(c.pending)).toBeVisible();
      await expect(page.getByText(c.rejected)).toBeVisible();
      await expectNoHorizontalPageOverflow(page);
    });

    test('recovers a protected image after a visible 404 and explicit reload', async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width: 390, height: 844 });
      let restored = false;
      let reads = 0;
      const item = portfolioItem('missing', 'Kitchen', 0);
      item.media = { url: '/v1/me/provider/portfolio/missing/media', contentType: 'image/gif' };
      await openPortfolio(page, lang, {
        items: [item],
        onImageRead: async (route) => {
          reads += 1;
          if (!restored) {
            await route.fulfill({
              status: 404,
              contentType: 'application/json',
              body: JSON.stringify({ error: { code: 'NOT_FOUND' } }),
            });
          } else {
            await route.fulfill({
              status: 200,
              contentType: 'image/gif',
              body: Buffer.from(PIXEL.split(',')[1], 'base64'),
            });
          }
        },
      });
      await expect(page.getByText(c.unavailable)).toBeVisible();
      await expect(page.getByRole('button', { name: c.reload })).toBeVisible();
      await expectContainedInParent(
        page.getByTestId('portfolio-grid'),
        'unavailable portfolio grid',
      );
      await expectNoHorizontalPageOverflow(page);
      await capturePortfolioRecovery(
        page,
        testInfo,
        lang,
        'missing',
        [320, 390, 430, 768, 1024, 1440],
      );
      await page.setViewportSize({ width: 390, height: 844 });
      const missingReads = reads;
      restored = true;
      await page.getByRole('button', { name: c.reload }).focus();
      await page.getByRole('button', { name: c.reload }).press('Enter');
      const photo = page.getByAltText('Kitchen', { exact: true });
      await expect(photo).toBeVisible();
      await expect
        .poll(() => photo.evaluate((node) => (node as HTMLImageElement).naturalWidth))
        .toBeGreaterThan(0);
      expect(reads).toBe(missingReads + 1);
      await expect(page.getByText(c.unavailable)).toBeHidden();
      await capturePortfolioRecovery(page, testInfo, lang, 'restored', [390, 1440]);
    });

    test('distinguishes mocked storage and network PUT failures before a successful retry', async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await openPortfolio(page, lang, { items: [], remainingSlots: 12 });
      const reports: Array<Record<string, unknown>> = [];
      await page.route('**/v1/technical/incidents/report', (route) => {
        reports.push(route.request().postDataJSON());
        return route.fulfill({ status: 202, json: { id: 'incident-profile' } });
      });
      let reserved = 0;
      let puts = 0;
      const keys: string[] = [];
      const attached: ReturnType<typeof portfolioItem>[] = [];
      const writePreconditions: Array<string | undefined> = [];
      await page.route('**/v1/media/presigned-url', async (route) => {
        reserved += 1;
        const key = `portfolio-staging/test/photo-${reserved}.png`;
        await route.fulfill({
          contentType: 'application/json',
          body: JSON.stringify({
            items: [
              {
                uploadUrl: new URL(`/v1/media/uploads/${key}`, page.url()).href,
                fileUrl: new URL(`/v1/media/files/${key}`, page.url()).href,
                expiresAt: new Date(Date.now() + 300_000).toISOString(),
              },
            ],
          }),
        });
      });
      await page.route('**/v1/media/uploads/**', async (route) => {
        puts += 1;
        writePreconditions.push(route.request().headers()['if-none-match']);
        if (puts === 1) {
          await route.fulfill({
            status: 503,
            contentType: 'application/json',
            body: JSON.stringify({ error: { code: 'DEPENDENCY_UNAVAILABLE' } }),
          });
        } else if (puts === 2) await route.abort('connectionfailed');
        else await route.fulfill({ status: 204, body: '' });
      });
      await page.route('**/v1/me/provider/portfolio', async (route) => {
        if (route.request().method() === 'POST') {
          keys.push(route.request().postDataJSON().storageKey);
          if (!attached.length) {
            // The attachment committed, but the reply did not reach the provider.
            attached.push(portfolioItem('new-photo', 'New photo', 0, 'PENDING'));
            return route.abort('connectionfailed');
          }
          await route.fulfill({
            contentType: 'application/json',
            body: JSON.stringify(attached[0]),
          });
        } else
          await route.fulfill({
            contentType: 'application/json',
            body: JSON.stringify({
              items: attached,
              remainingSlots: 12 - attached.length,
              maxItems: 12,
            }),
          });
      });
      await page.getByLabel(c.file, { exact: true }).setInputFiles({
        name: 'work.png',
        mimeType: 'image/png',
        buffer: Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
          'base64',
        ),
      });
      await page.getByTestId('portfolio-consent').getByRole('checkbox').check();
      await page
        .getByTestId('portfolio-consent')
        .getByRole('button', { name: c.add, exact: true })
        .click();
      await expect(page.getByTestId('portfolio-error')).toHaveText(c.storageError);
      expect(attached).toHaveLength(0);
      await capturePortfolioRecovery(
        page,
        testInfo,
        lang,
        'storage-error',
        [320, 390, 430, 768, 1024, 1440],
      );
      await page.setViewportSize({ width: 390, height: 844 });
      // The profile gallery retries through the same retained consent action.
      const uploadAction = page
        .getByTestId('portfolio-consent')
        .getByRole('button', { name: c.retry, exact: true });
      await uploadAction.focus();
      await uploadAction.press('Enter');
      await expect(page.getByTestId('portfolio-error')).toHaveText(c.networkError);
      expect(attached).toHaveLength(0);
      await capturePortfolioRecovery(page, testInfo, lang, 'network-error', [390]);
      await uploadAction.press('Enter');
      await expect.poll(() => keys.length).toBe(1);
      await expect(uploadAction).toBeEnabled();
      await uploadAction.press('Enter');
      await expect(page.getByTestId('portfolio-item')).toHaveCount(1);
      expect(keys).toEqual([
        'portfolio-staging/test/photo-3.png',
        'portfolio-staging/test/photo-3.png',
      ]);
      await expect(page.getByTestId('portfolio-error')).toBeHidden();
      await expect(page.getByTestId('portfolio-consent')).toBeHidden();
      expect(attached).toHaveLength(1);
      expect(puts).toBe(3);
      await expect.poll(() => reports.length).toBe(3);
      expect(reports.map((report) => report.code)).toEqual([
        'DEPENDENCY_UNAVAILABLE',
        'UPLOAD_NETWORK_ERROR',
        'NETWORK_ERROR',
      ]);
      expect(reports[2]).toMatchObject({
        operation: 'portfolio_save',
        route: '/v1/me/provider/portfolio',
      });
      for (const report of reports.slice(0, 2)) {
        expect(report).toMatchObject({
          application: 'PROVIDER',
          operation: 'portfolio_upload',
          route: '/v1/media/uploads/portfolio',
          diagnostics: { page: '/provider/profile', method: 'PUT' },
        });
        expect(JSON.stringify(report)).not.toContain('portfolio-staging');
      }
      expect(writePreconditions).toEqual(['*', '*', '*']);
      await capturePortfolioRecovery(page, testInfo, lang, 'upload-recovered', [390, 1440]);
    });

    test('the document direction matches the language', async ({ page }) => {
      await openPortfolio(page, lang, { items: [portfolioItem('a', 'Kitchen', 0)] });

      const { dir } = await htmlLangDir(page);
      expect(dir).toBe(lang === 'ar' ? 'rtl' : 'ltr');
    });

    test('reorder controls are labelled by intent and send the full order', async ({ page }) => {
      const sent: string[][] = [];
      await openPortfolio(page, lang, {
        items: [portfolioItem('a', 'Kitchen', 0), portfolioItem('b', 'Bathroom', 1)],
        onReorder: (ids) => sent.push(ids),
      });

      const earlier = page.getByRole('button', { name: c.earlier });
      await expect(earlier).toHaveCount(2);
      // First item cannot move earlier; second can.
      await expect(earlier.nth(0)).toBeDisabled();
      await expect(earlier.nth(1)).toBeEnabled();

      await earlier.nth(1).click();
      // Identical in both languages: direction changes how it LOOKS, never
      // what it MEANS.
      await expect.poll(() => sent[0]).toEqual(['b', 'a']);
    });

    test('the earlier arrow points towards the start of the reading order', async ({ page }) => {
      await openPortfolio(page, lang, {
        items: [portfolioItem('a', 'Kitchen', 0), portfolioItem('b', 'Bathroom', 1)],
      });

      const glyph = await page.getByRole('button', { name: c.earlier }).nth(1).innerText();
      // Right in Arabic, left in English. A hard-coded arrow is wrong in one
      // of the two languages whichever way it is written.
      expect(glyph.trim()).toBe(lang === 'ar' ? '→' : '←');
    });

    test('removal is confirmed, and backing out does nothing', async ({ page }) => {
      const deleted: string[] = [];
      await openPortfolio(page, lang, {
        items: [portfolioItem('a', 'Kitchen', 0)],
        onDelete: (id) => deleted.push(id),
      });

      await page.getByRole('button', { name: c.remove }).first().click();

      const dialog = page.getByRole('alertdialog');
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText(c.confirmTitle);
      await expectLegible(dialog, 'delete confirmation');

      await dialog.getByRole('button', { name: c.keep }).click();
      await expect(dialog).toBeHidden();
      expect(deleted).toEqual([]);
    });

    test('confirming actually removes it', async ({ page }) => {
      const deleted: string[] = [];
      await openPortfolio(page, lang, {
        items: [portfolioItem('a', 'Kitchen', 0)],
        onDelete: (id) => deleted.push(id),
      });

      await page.getByRole('button', { name: c.remove }).first().click();
      await page.getByRole('alertdialog').getByRole('button', { name: c.remove }).click();

      await expect.poll(() => deleted).toEqual(['a']);
    });

    test('survives a phone viewport without horizontal overflow', async ({ page }) => {
      await page.setViewportSize({ width: 360, height: 740 });
      await openPortfolio(page, lang, {
        items: [
          portfolioItem('a', 'Kitchen', 0),
          portfolioItem('b', 'Bathroom', 1),
          portfolioItem('c', 'Roof', 2),
          portfolioItem('d', 'Garden', 3),
        ],
      });

      await expectNoHorizontalPageOverflow(page);
      await expectContainedInParent(page.getByTestId('portfolio-grid'), 'portfolio grid');
    });
  });
}
