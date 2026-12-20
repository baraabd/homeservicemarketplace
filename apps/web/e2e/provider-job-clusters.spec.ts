import { expect, test, type Page } from '@playwright/test';
import { readLeafletTileZoom } from '../src/test-support/read-leaflet-tile-zoom';
import { expectNoHorizontalPageOverflow } from './fixtures';
import { installProviderMarketWorkspace, SYRIAN_REQUEST } from './provider-market-fixtures';
import { verifiedWorkArea, WORK_AREA_CITIES } from './work-area-city-fixtures';

const profile = {
  ...verifiedWorkArea(WORK_AREA_CITIES.Aleppo),
  serviceAreaCountry: 'Syria',
  serviceAreaLat: 36.2,
  serviceAreaLng: 37.16,
};

function job(id: number, offset: number) {
  return {
    ...SYRIAN_REQUEST,
    id: 'job-' + id,
    bidsCount: id === 1 ? 2 : 0,
    location: { ...SYRIAN_REQUEST.location, lat: 36.2 + offset },
    distanceKm: Math.round(offset * 1110) / 10,
    seeker: { publicLabel: 'Customer', rating: null },
  };
}

function zoom(page: Page) {
  return page.locator('.leaflet-tile-loaded').evaluateAll(readLeafletTileZoom);
}

for (const lang of ['en', 'ar'] as const) {
  test(`numbered jobs zoom into actionable pins and respect the saved grouping distance (${lang})`, async ({
    page,
  }, testInfo) => {
    const ar = lang === 'ar';
    const fixture = await installProviderMarketWorkspace(page, lang, {
      profile,
      requests: [
        job(0, 0),
        job(1, 0.003),
        job(2, 0.006),
        job(3, 0.03),
        {
          ...job(4, 0),
          location: { ...SYRIAN_REQUEST.location, lat: null, lng: null },
          distanceKm: null,
        },
      ],
    });
    await page.goto('/provider/jobs');
    const group = page.locator('.job-cluster-icon button');
    const pins = page.locator('.job-pin-icon button');
    await expect(group).toHaveText('3');
    await expect(group).toHaveAccessibleName(/3/);
    await expect(pins).toHaveCount(1);
    await expect(page.getByTestId('job-count-badge')).toHaveText('5');
    await expect.poll(() => zoom(page)).toBeGreaterThan(0);
    const initialZoom = await zoom(page);
    await testInfo.attach('map-overview-' + lang, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    if (ar) await group.click();
    else await group.press('Enter');
    await expect.poll(() => zoom(page)).toBeGreaterThan(initialZoom);
    await expect(group).toHaveCount(0);
    await expect(pins).toHaveCount(3);
    await pins.nth(1).click();
    const popup = page.locator('.leaflet-popup-content');
    await expect(popup).toContainText(ar ? '300 م' : '300 m');
    await expect(page.locator('.leaflet-popup')).toHaveCSS('opacity', '1');
    await testInfo.attach('map-expanded-' + lang, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    await popup.getByRole('button').click();
    await expect(page.getByTestId('job-detail-overlay')).toContainText(ar ? '300 م' : '300 m');
    await page.getByTestId('job-detail-close').click();
    await page.locator('.leaflet-popup-close-button').click();
    await page
      .getByRole('button', {
        name: ar ? 'عرض كل المواقع على الخريطة' : 'Fit all locations on the map',
      })
      .click();
    await expect(group).toHaveText('3');
    await expect.poll(() => zoom(page)).toBe(initialZoom);

    await page.getByRole('button', { name: ar ? 'تكبير الخريطة' : 'Zoom in', exact: true }).click();
    await expect.poll(() => zoom(page)).toBe(initialZoom + 1);
    await page
      .getByRole('button', { name: ar ? 'تصغير الخريطة' : 'Zoom out', exact: true })
      .click();
    await expect.poll(() => zoom(page)).toBe(initialZoom);
    await expect(group).toHaveText('3');
    const preference = page.getByRole('combobox', {
      name: ar ? 'مسافة تجميع الطلبات' : 'Request grouping distance',
    });
    await preference.selectOption('0.25');
    await expect(group).toHaveCount(0);
    await expect(pins).toHaveCount(4);
    await page.reload();
    await expect(preference).toHaveValue('0.25');
    await expect(pins).toHaveCount(4);
    await preference.selectOption('1');
    await page.getByTestId('pull-up-control').press('Enter');
    await expect(page.getByTestId('job-card-job-0')).toContainText(ar ? '0 كم' : '0 km');
    await expect(page.getByTestId('job-card-job-4')).toContainText(
      ar ? 'المسافة غير متاحة' : 'Distance unavailable',
    );
    await page.getByRole('button', { name: ar ? 'عروض' : 'Bidding', exact: true }).click();
    await page.getByRole('button', { name: ar ? 'العودة إلى الخريطة' : 'Back to map' }).click();
    await expect(group).toHaveCount(0);
    await expect(pins).toHaveCount(1);
    await expect(page.getByTestId('job-count-badge')).toHaveText('1');
    await expectNoHorizontalPageOverflow(page);
    expect(fixture.writes).toEqual([]);
  });
}

test('100 co-located jobs across cursor pages keep one marker and every job remains reachable', async ({
  page,
}, testInfo) => {
  await installProviderMarketWorkspace(page, 'ar', { profile });
  const requests = Array.from({ length: 100 }, (_, i) => job(i, 0));
  await page.route('**/v1/provider/available-requests*', (route) => {
    const start = Number(new URL(route.request().url()).searchParams.get('cursor') ?? 0);
    const end = start + 20;
    return route.fulfill({
      json: { items: requests.slice(start, end), nextCursor: end < 100 ? String(end) : null },
    });
  });
  await page.goto('/provider/jobs');
  const group = page.locator('.job-cluster-icon button');
  for (let count = 20; count <= 100; count += 20) {
    await expect(group).toHaveText(String(count));
    await expect(page.locator('.job-pin-icon')).toHaveCount(0);
    if (count < 100) await page.getByRole('button', { name: 'عرض المزيد', exact: true }).click();
  }
  await testInfo.attach('map-100', { body: await page.screenshot(), contentType: 'image/png' });
  await group.press('Space');
  await expect(page.getByRole('heading', { name: /طلبات في هذا الموقع/ })).toBeVisible();
  await expect(page.locator('[data-testid^="job-card-job-"]')).toHaveCount(100);
  await page.getByTestId('job-card-job-99').click();
  await expect(page.getByTestId('job-detail-overlay')).toContainText(
    'Pipe leak under kitchen sink',
  );
  await expectNoHorizontalPageOverflow(page);
});

test('500 spread jobs have reachable marker centres and a scrollable window of cards', async ({
  page,
}) => {
  await installProviderMarketWorkspace(page, 'ar', { profile });
  const requests = Array.from({ length: 500 }, (_, i) => {
    const row = job(i, ((i % 25) - 12) * 0.011);
    return {
      ...row,
      location: { ...row.location, lng: 37.16 + (Math.floor(i / 25) - 10) * 0.014 },
    };
  });
  const starts: number[] = [];
  await page.route('**/v1/provider/available-requests*', (route) => {
    const params = new URL(route.request().url()).searchParams;
    const start = Number(params.get('cursor') ?? 0);
    const end = start + Number(params.get('limit') ?? 20);
    starts.push(start);
    return route.fulfill({
      json: {
        items: requests.slice(start, end),
        nextCursor: end < requests.length ? String(end) : null,
      },
    });
  });
  await page.goto('/provider/jobs');
  const more = page.getByRole('button', { name: 'عرض المزيد', exact: true });
  for (const count of [20, 120, 220, 320, 420]) {
    await expect(page.getByTestId('job-count-badge')).toHaveText(count + '+');
    await more.click();
  }
  await expect(page.getByTestId('job-count-badge')).toHaveText('500');
  expect(starts).toEqual([0, 20, 120, 220, 320, 420]);
  const markers = page.locator('.job-pin-icon button,.job-cluster-icon button');
  await expect
    .poll(() =>
      markers.evaluateAll((buttons) =>
        buttons.reduce((count, button) => {
          const rect = button.getBoundingClientRect();
          const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
          return count + (button.contains(hit) ? Number(button.textContent) || 1 : 0);
        }, 0),
      ),
    )
    .toBe(500);
  await page.getByTestId('pull-up-control').click();
  const first = page.getByTestId('job-card-job-0');
  await expect(first).toBeVisible();
  expect(await page.locator('[data-testid^="job-card-job-"]').count()).toBeLessThan(100);
  await page.getByRole('button', { name: 'آخر طلب محمّل' }).click();
  const last = page.getByTestId('job-card-job-499');
  await expect(last).toBeFocused();
  await last.press('Enter');
  await expect(page.getByTestId('job-detail-overlay')).toContainText(
    'Pipe leak under kitchen sink',
  );
  await page.getByTestId('job-detail-close').click();
  await page.getByRole('button', { name: 'أول طلب' }).click();
  await expect(first).toBeFocused();
  await first.evaluate((node) => {
    const scroll = node.closest('[data-testid="provider-jobs-scroll"]')!;
    scroll.scrollTop = scroll.scrollHeight / 2;
  });
  await expect(page.getByTestId('job-card-job-250')).toBeAttached();
  await expectNoHorizontalPageOverflow(page);
});
