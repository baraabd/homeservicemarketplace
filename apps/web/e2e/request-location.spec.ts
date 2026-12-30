import { expectStreetMap } from './street-map';
import { expect, test, type Page } from '@playwright/test';
import { seedLanguage, stubApi, expectNoHorizontalPageOverflow } from './fixtures';
import { serveVendoredAssets } from './prototype-assets';
import { completeMediaStep } from './request-intake-helpers';
import { intakeCopy } from '../src/app/features/request-intake/copy';
import { INTAKE_TEST_CATALOG } from '../src/app/features/request-intake/testFixtures';

const TILE = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==',
  'base64',
);

async function openMediaStep(page: Page) {
  const assets = await serveVendoredAssets(page);
  await seedLanguage(page, 'ar');
  await stubApi(page, {
    me: {
      id: 'location-customer',
      firstName: 'Location',
      lastName: 'Customer',
      email: 'location@example.test',
      status: 'ACTIVE',
      roles: ['customer'],
      emailVerifiedAt: '2026-12-01T10:00:00.000Z',
      mfaEnabled: false,
    },
    extra: {
      '/v1/services': {
        items: [
          {
            id: 'location-service',
            slug: 'location-fixture',
            labelEn: 'Location fixture',
            labelAr: 'خدمة اختبار الموقع',
            icon: '',
            sortOrder: 1,
            parentId: null,
            isLeaf: true,
          },
        ],
      },
      // This UI scenario isolates location. The intake API's real templates,
      // permissions and persistence are covered in request-intake.real-api.
      '/me/request-intakes/templates': { ...INTAKE_TEST_CATALOG, templates: [] },
      '/me/addresses': { items: [] },
    },
  });
  await page.route('https://tile.openstreetmap.org/**', (route) =>
    route.fulfill({ contentType: 'image/png', body: TILE }),
  );
  await page.route('https://nominatim.openstreetmap.org/reverse?**', (route) => {
    const lat = Number(new URL(route.request().url()).searchParams.get('lat'));
    const city = lat > 59 ? 'Stockholm' : 'Gothenburg';
    return route.fulfill({
      json: {
        display_name: `10 Fixture Street, ${city}, Sweden`,
        address: {
          house_number: '10',
          road: 'Fixture Street',
          city,
          country: 'Sweden',
          country_code: 'se',
        },
      },
    });
  });
  await page.goto('/home');
  await page
    .getByTestId('service-categories-grid')
    .getByRole('button', { name: 'خدمة اختبار الموقع' })
    .click();
  await page.locator('textarea').fill('أحتاج خدمة في العنوان الذي أحدده على الخريطة.');
  await page.getByRole('button', { name: intakeCopy.ar.wizardNextPhotos, exact: true }).click();
  await expect(page.getByTestId('job-wizard-next-location')).toHaveAccessibleName(
    intakeCopy.ar.wizardLocationSkip,
  );
  expect(assets.missing).toEqual([]);
}

test('Arabic camera and gallery open their own pickers and retain previews after returning from location', async ({
  page,
}, testInfo) => {
  await openMediaStep(page);
  const copy = intakeCopy.ar;
  const dialog = page.getByRole('dialog');
  await expectNoHorizontalPageOverflow(page);
  await page.screenshot({
    path: testInfo.outputPath('arabic-optional-photos.png'),
    animations: 'disabled',
  });
  const photo = (name: string) => ({ name, mimeType: 'image/png', buffer: TILE });
  const capture = page.waitForEvent('filechooser');
  await dialog.getByRole('button', { name: copy.wizardCamera, exact: true }).click();
  const camera = await capture;
  expect(camera.isMultiple()).toBe(false);
  expect(await camera.element().getAttribute('capture')).toBe('environment');
  await camera.setFiles(photo('camera.png'));

  const browse = page.waitForEvent('filechooser');
  await dialog.getByRole('button', { name: copy.wizardGallery, exact: true }).click();
  const gallery = await browse;
  expect(gallery.isMultiple()).toBe(true);
  expect(await gallery.element().getAttribute('capture')).toBeNull();
  await gallery.setFiles([photo('first.png'), photo('second.png')]);
  const previews = dialog.getByRole('img', { name: /\.png$/ });
  await expect(previews).toHaveCount(3);
  await expectNoHorizontalPageOverflow(page);
  await dialog.getByRole('button', { name: copy.wizardLocationNext, exact: true }).click();
  await expect(page.locator('.leaflet-container')).toBeVisible();
  await dialog.getByRole('button', { name: 'رجوع', exact: true }).click();
  for (const name of ['camera.png', 'first.png', 'second.png']) {
    await expect(dialog.getByAltText(name, { exact: true })).toBeVisible();
  }
});

async function expectCenteredPin(page: Page) {
  await expect
    .poll(() =>
      page.locator('.leaflet-container').evaluate((element) => {
        const pin = element.querySelector('.job-wizard-pin');
        if (!pin) return Infinity;
        const map = element.getBoundingClientRect();
        const marker = pin.getBoundingClientRect();
        return Math.hypot(
          marker.x + marker.width / 2 - map.x - map.width / 2,
          marker.y + marker.height / 2 - map.y - map.height / 2,
        );
      }),
    )
    .toBeLessThan(3);
}

/** Record actual rendered positions; no Leaflet methods or React state are
 * replaced. The old immutable viewport leaves the pin clipped offscreen. */
function observeFlight(page: Page) {
  return page.locator('.leaflet-container').evaluate(async (element) => {
    const samples: number[] = [];
    const end = performance.now() + 1600;
    do {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      const map = element.getBoundingClientRect();
      const marker = element.querySelector('.job-wizard-pin')!.getBoundingClientRect();
      samples.push(
        Math.round(
          Math.hypot(
            marker.x + marker.width / 2 - map.x - map.width / 2,
            marker.y + marker.height / 2 - map.y - map.height / 2,
          ),
        ),
      );
    } while (performance.now() < end);
    return samples;
  });
}

for (const reducedMotion of ['no-preference', 'reduce'] as const) {
  test(`GPS reveals the actual Leaflet pin on initial and repeat capture (${reducedMotion})`, async ({
    page,
    context,
  }, testInfo) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.emulateMedia({ reducedMotion });
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation({ latitude: 57.7089, longitude: 11.9746 });
    await openMediaStep(page);
    await completeMediaStep(page);
    await expectStreetMap(page.locator('.leaflet-container'));
    await expectCenteredPin(page);
    const zoom = await page.locator('.leaflet-control-zoom').boundingBox();
    const locate = await page.getByTestId('job-wizard-locate-me').boundingBox();
    if (!zoom || !locate) throw new Error('Expected both map controls to be visible');
    expect(zoom.x + zoom.width).toBeLessThanOrEqual(locate.x);

    const first = observeFlight(page);
    await page.getByTestId('job-wizard-locate-me').click();
    const firstSamples = await first;
    await expectCenteredPin(page);
    await page.getByRole('textbox', { name: 'العنوان', exact: true }).focus();
    await expect(page.getByRole('textbox', { name: 'العنوان', exact: true })).toHaveValue(
      /Gothenburg/,
    );
    if (reducedMotion === 'no-preference')
      expect(new Set(firstSamples.filter((offset) => offset > 3)).size).toBeGreaterThan(3);
    else expect(firstSamples.filter((offset) => offset > 3).length).toBeLessThanOrEqual(2);

    // A real user pan must remain in place until the next explicit capture.
    // GPS may return the same coordinates on that capture; it must still
    // reveal the pin instead of leaving it outside the visible viewport.
    const bounds = await page.locator('.leaflet-container').boundingBox();
    if (!bounds) throw new Error('The rendered map needs a measurable viewport');
    await page.mouse.move(bounds.x + 80, bounds.y + 80);
    await page.mouse.down();
    await page.mouse.move(bounds.x + 170, bounds.y + 100, { steps: 8 });
    await page.mouse.up();
    await expect
      .poll(() =>
        page.locator('.leaflet-container').evaluate((element) => {
          const map = element.getBoundingClientRect();
          const marker = element.querySelector('.job-wizard-pin')!.getBoundingClientRect();
          return Math.hypot(
            marker.x + marker.width / 2 - map.x - map.width / 2,
            marker.y + marker.height / 2 - map.y - map.height / 2,
          );
        }),
      )
      .toBeGreaterThan(50);
    await page.getByTestId('job-wizard-locate-me').click();
    await expectCenteredPin(page);

    await context.setGeolocation({ latitude: 59.3293, longitude: 18.0686 });
    const second = observeFlight(page);
    await page.getByTestId('job-wizard-locate-me').click();
    const secondSamples = await second;
    await expectCenteredPin(page);
    await page.getByRole('textbox', { name: 'العنوان', exact: true }).focus();
    await expect(page.getByRole('textbox', { name: 'العنوان', exact: true })).toHaveValue(
      /Stockholm/,
    );
    if (reducedMotion === 'no-preference')
      expect(new Set(secondSamples.filter((offset) => offset > 3)).size).toBeGreaterThan(3);
    else expect(secondSamples.filter((offset) => offset > 3).length).toBeLessThanOrEqual(2);
    expect(errors).toEqual([]);
    await testInfo.attach('map-motion-observations', {
      body: JSON.stringify({ reducedMotion, firstSamples, secondSamples }),
      contentType: 'application/json',
    });
    await testInfo.attach('captured-location', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    await page.getByRole('button', { name: 'إلغاء', exact: true }).click();
    await expect(page.locator('.leaflet-container')).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}
