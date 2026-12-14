import { expect, test, type Page } from '@playwright/test';
import type { ProviderOnboardingDraftView } from '@homeservicemarketplace/contracts';

import { installPrecondition, PRECONDITIONS } from './phase5-app-states';
import { stateById } from './phase5-visual-states';
import { assertFontsReady, serveVendoredAssets } from './prototype-assets';
import { WORK_AREA_CITIES, workAreaCityCatalog } from './work-area-city-fixtures';

// Reproduce the real-service failure at its actual viewport. This uses the
// shipped Leaflet surface and real touch/keyboard input; API writes here are
// observed fixtures, while provider-onboarding-repairs.real-api.spec.ts keeps
// the same first tap and independently verifies its database persistence.
test.use({ hasTouch: true, viewport: { width: 1440, height: 900 } });

async function openWorkMap(page: Page, lang: 'en' | 'ar') {
  await page.context().grantPermissions([]);
  const { missing } = await serveVendoredAssets(page);
  await installPrecondition(page, stateById(6), lang);
  await page.route('https://tile.openstreetmap.org/**', (route) => route.abort());

  const original = PRECONDITIONS['draft-partial'].draft as unknown as ProviderOnboardingDraftView;
  let draft: ProviderOnboardingDraftView = {
    ...structuredClone(original),
    data: {
      ...structuredClone(original.data),
      serviceAreaCity: null,
      serviceAreaCityId: null,
      serviceAreaCountry: null,
      serviceAreaCountryCode: 'SY',
      serviceAreaLat: null,
      serviceAreaLng: null,
      serviceAreaRadiusKm: 25,
    },
  };
  const pointWrites: Array<{ lat: number; lng: number }> = [];
  await page.route('**/v1/me/provider/onboarding/draft', (route) => route.fulfill({ json: draft }));
  await page.route('**/v1/me/provider/onboarding/markets', (route) =>
    route.fulfill({
      json: {
        markets: [
          {
            countryCode: 'SY',
            displayNameKey: 'market.SY',
            radius: { minKm: 1, maxKm: 100, defaultKm: 3 },
            timezone: { kind: 'RESOLVED', id: 'Asia/Damascus' },
            bounds: { south: 32.3, west: 35.6, north: 37.4, east: 42.4 },
          },
          {
            countryCode: 'SA',
            displayNameKey: 'market.SA',
            radius: { minKm: 1, maxKm: 100, defaultKm: 3 },
            timezone: { kind: 'RESOLVED', id: 'Asia/Riyadh' },
            // Regression: older local settings do not include country bounds.
          },
        ],
        selectedCountryCode: draft.data.serviceAreaCountryCode,
        locationSuggestionAvailable: false,
      },
    }),
  );
  await page.route('**/v1/me/provider/work-area-cities?*', (route) =>
    route.fulfill({
      json: workAreaCityCatalog(new URL(route.request().url()).searchParams.get('countryCode')),
    }),
  );
  await page.route('**/v1/me/provider/onboarding/steps/LOCATION', async (route) => {
    const { version, ...data } = route.request().postDataJSON();
    if (typeof data.serviceAreaLat === 'number' && typeof data.serviceAreaLng === 'number') {
      pointWrites.push({ lat: data.serviceAreaLat, lng: data.serviceAreaLng });
    }
    draft = { ...draft, version: version + 1, data: { ...draft.data, ...data } };
    await route.fulfill({ json: draft });
  });

  await page.goto('/provider/onboarding/WORK_AREA');
  await assertFontsReady(page);
  const map = page.getByTestId('service-area-map').locator('.leaflet-container');
  await expect(map).toBeVisible();
  return { map, pointWrites, missing, readDraft: () => draft.data };
}

test('a first tap on a partly visible work map keeps the intended coordinates and keyboard controls', async ({
  page,
}) => {
  const { map, pointWrites, missing, readDraft } = await openWorkMap(page, 'en');
  await expect(page.getByRole('option', { name: 'Syria', exact: true })).toHaveAttribute(
    'value',
    'SY',
  );
  await page.getByTestId('service-area-locate').click();
  await expect(page.getByTestId('service-area-location-feedback')).toContainText(
    /permission|allow|denied/i,
  );
  await page.getByTestId('service-area-city').selectOption(WORK_AREA_CITIES.Aleppo.id);
  await page.getByTestId('service-area-city').blur();
  await expect.poll(() => readDraft().serviceAreaCity).toBe('Aleppo');
  expect(readDraft().serviceAreaCityId).toBe(WORK_AREA_CITIES.Aleppo.id);
  expect(readDraft().serviceAreaLat).toBeNull();

  await expect(map).toHaveAttribute('aria-busy', 'false');
  const scrollport = page.locator('main');
  const [box, visible] = await Promise.all([map.boundingBox(), scrollport.boundingBox()]);
  expect(box).not.toBeNull();
  expect(visible).not.toBeNull();
  const x = box!.x + box!.width / 2;
  const y = box!.y + box!.height / 2;
  expect(y).toBeGreaterThan(visible!.y);
  expect(y).toBeLessThan(visible!.y + visible!.height);
  expect(box!.y + box!.height).toBeGreaterThan(visible!.y + visible!.height);
  expect(
    await map.evaluate(
      (element, point) => element.contains(document.elementFromPoint(point.x, point.y)),
      {
        x,
        y,
      },
    ),
  ).toBe(true);
  const scrollBefore = await scrollport.evaluate((element) => element.scrollTop);

  // Deliberately do not focus, pre-scroll or use locator.tap here: those would
  // hide Leaflet's first-mousedown focus moving the nested scrollport before
  // it converts the user's client coordinates into a geographic point.
  await page.touchscreen.tap(x, y);
  await expect.poll(() => pointWrites.length).toBe(1);
  expect(await scrollport.evaluate((element) => element.scrollTop)).toBe(scrollBefore);
  expect(pointWrites[0].lat).toBeCloseTo(WORK_AREA_CITIES.Aleppo.lat, 2);
  expect(pointWrites[0].lng).toBeCloseTo(WORK_AREA_CITIES.Aleppo.lng, 2);
  expect(pointWrites[0].lat).toBeGreaterThanOrEqual(32.3);
  expect(pointWrites[0].lat).toBeLessThanOrEqual(37.4);
  expect(pointWrites[0].lng).toBeGreaterThanOrEqual(35.6);
  expect(pointWrites[0].lng).toBeLessThanOrEqual(42.4);
  expect(readDraft().serviceAreaCity).toBe('Aleppo');
  await expect(page.getByTestId('service-area-point')).toBeVisible();
  await expect(map).toBeFocused();

  const zoom = page.getByRole('button', { name: 'Zoom in', exact: true });
  await zoom.click();
  await expect(zoom).toBeFocused();
  expect(pointWrites).toHaveLength(1);

  // Surface focus still enables Leaflet's arrow-key pan. Native map controls
  // retain their own focus and choosing the new centre remains explicit.
  await map.focus();
  const pane = map.locator('.leaflet-map-pane');
  await expect(pane).not.toHaveClass(/leaflet-zoom-anim/);
  const beforePan = await pane.getAttribute('style');
  await map.press('ArrowRight');
  await expect.poll(() => pane.getAttribute('style')).not.toBe(beforePan);
  const centre = page.getByTestId('service-area-use-centre');
  await centre.click();
  await expect(centre).toBeFocused();
  await expect.poll(() => pointWrites.length).toBe(2);
  expect(pointWrites[1].lng).toBeGreaterThan(pointWrites[0].lng);
  expect(readDraft().serviceAreaCity).toBe('Aleppo');
  expect(missing).toEqual([]);
});

test('Arabic work map follows country then the latest city without writing a pin during flight', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const { map, pointWrites, readDraft } = await openWorkMap(page, 'ar');
  const label = page.getByTestId('service-area-focus');
  const city = page.getByTestId('service-area-city');
  const centre = page.getByTestId('service-area-use-centre');
  await expect(label).toHaveText('سوريا');
  await expect(map).toHaveAttribute('aria-busy', 'false');
  await page.getByTestId('market-select').selectOption('SA');
  await expect(label).toHaveText('المملكة العربية السعودية');
  await expect(city).toBeEnabled();
  await expect(map).toHaveAttribute('aria-busy', 'false');
  await centre.click();
  await expect.poll(() => pointWrites.length).toBe(1);
  // Missing country bounds were inferred from the current country's catalog.
  expect(pointWrites[0].lat).toBeGreaterThan(WORK_AREA_CITIES.Jeddah.lat);
  expect(pointWrites[0].lat).toBeLessThan(WORK_AREA_CITIES.Riyadh.lat);
  expect(pointWrites[0].lng).toBeGreaterThan(WORK_AREA_CITIES.Jeddah.lng);
  expect(pointWrites[0].lng).toBeLessThan(WORK_AREA_CITIES.Riyadh.lng);
  await city.selectOption(WORK_AREA_CITIES.Jeddah.id);
  await expect(map).toHaveAttribute('aria-busy', 'true');
  await expect(centre).toBeDisabled();
  await city.selectOption(WORK_AREA_CITIES.Riyadh.id);
  await expect(label).toHaveText('الرياض، المملكة العربية السعودية');
  await expect(map).toHaveAttribute('aria-busy', 'false');
  await expect.poll(() => readDraft().serviceAreaCityId).toBe(WORK_AREA_CITIES.Riyadh.id);
  expect(readDraft().serviceAreaLat).toBeNull();
  expect(pointWrites).toHaveLength(1);
  await expect(map.locator('.pv-service-area-pin')).toHaveCount(0);
  await centre.click();
  await expect.poll(() => pointWrites.length).toBe(2);
  expect(pointWrites[1].lat).toBeCloseTo(WORK_AREA_CITIES.Riyadh.lat, 3);
  expect(pointWrites[1].lng).toBeCloseTo(WORK_AREA_CITIES.Riyadh.lng, 3);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await city.selectOption(WORK_AREA_CITIES.Jeddah.id);
  await expect(label).toContainText('Jeddah');
  expect(await map.getAttribute('aria-busy')).toBe('false');
  await centre.click();
  await expect.poll(() => pointWrites.length).toBe(3);
  expect(pointWrites[2].lat).toBeCloseTo(WORK_AREA_CITIES.Jeddah.lat, 3);
  expect(pointWrites[2].lng).toBeCloseTo(WORK_AREA_CITIES.Jeddah.lng, 3);
});
