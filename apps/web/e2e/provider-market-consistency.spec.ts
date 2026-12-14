import { expect, test, type Page } from '@playwright/test';
import { expectNoHorizontalPageOverflow } from './fixtures';
import { installProviderMarketWorkspace, SYRIAN_REQUEST } from './provider-market-fixtures';
import { verifiedWorkArea, WORK_AREA_CITIES } from './work-area-city-fixtures';

const browserErrors = new WeakMap<Page, string[]>();
test.beforeEach(({ page }) => {
  const errors: string[] = [];
  browserErrors.set(page, errors);
  page.on('pageerror', (error) => errors.push(error.message));
});
test.afterEach(({ page }) => {
  expect(browserErrors.get(page), 'No uncaught application errors during the user journey').toEqual(
    [],
  );
});

const SY_PROFILE = {
  ...verifiedWorkArea(WORK_AREA_CITIES.Aleppo),
  serviceAreaCountry: 'Syria',
  serviceAreaLat: null,
  serviceAreaLng: null,
};

async function openQuote(page: Page) {
  await page.goto('/provider/jobs');
  const pull = page.getByTestId('pull-up-control');
  await pull.focus();
  await page.keyboard.press('Enter');
  await page.getByTestId('job-card-request-sy').click();
  await page.getByTestId('job-detail-place-bid').click();
}

for (const lang of ['en', 'ar'] as const) {
  test(`country-scoped city selection creates a pending review without replacing the approved area (${lang})`, async ({
    page,
  }) => {
    const state = await installProviderMarketWorkspace(page, lang);
    await page.goto('/provider/profile/work-area');
    const country = page.getByRole('combobox', {
      name: lang === 'ar' ? 'دولة العمل' : 'Country of work',
    });
    const city = page.getByRole('combobox', {
      name: lang === 'ar' ? 'مدينة العمل' : 'City of work',
    });
    await expect(country).toHaveValue('SA');
    await expect(city).toHaveValue(WORK_AREA_CITIES.Jeddah.id);
    await expect(city.getByRole('option', { name: /Aleppo|حلب/ })).toHaveCount(0);
    await country.selectOption('SY');
    await expect(city).toHaveValue('');
    await expect(city).toBeEnabled();
    await expect(city.getByRole('option', { name: /Jeddah/ })).toHaveCount(0);
    await expect(
      city.getByRole('option', { name: lang === 'ar' ? 'حلب' : 'Aleppo', exact: true }),
    ).toHaveAttribute('value', WORK_AREA_CITIES.Aleppo.id);
    expect(state.writes).toEqual([]);
    await city.selectOption(WORK_AREA_CITIES.Aleppo.id);
    await page
      .getByRole('textbox', {
        name: lang === 'ar' ? 'سبب طلب تغيير منطقة العمل' : 'Reason for changing the work area',
      })
      .fill('Relocating my workshop to Aleppo');
    await page
      .getByRole('button', {
        name: lang === 'ar' ? 'طلب موافقة الأدمن' : 'Request administrator approval',
        exact: true,
      })
      .click();
    await expect(
      page.getByRole('heading', {
        name: lang === 'ar' ? 'بانتظار موافقة الأدمن' : 'Awaiting administrator approval',
      }),
    ).toBeVisible();
    await expect(page.getByTestId('approved-work-area')).toContainText('Jeddah');
    expect(state.profile.serviceAreaCountryCode).toBe('SA');
    expect(state.writes).toEqual([
      {
        path: '/v1/me/provider/work-area-change',
        body: {
          expectedRevision: 3,
          countryCode: 'SY',
          cityId: WORK_AREA_CITIES.Aleppo.id,
          city: 'Aleppo',
          lat: null,
          lng: null,
          radiusKm: 25,
          timezone: 'Asia/Damascus',
          reason: 'Relocating my workshop to Aleppo',
        },
      },
    ]);
    await expectNoHorizontalPageOverflow(page);
    await page.reload();
    await expect(page.getByTestId('approved-work-area')).toContainText('Jeddah');
    await expect(
      page.getByRole('heading', {
        name: lang === 'ar' ? 'بانتظار موافقة الأدمن' : 'Awaiting administrator approval',
      }),
    ).toBeVisible();
  });
}

for (const lang of ['en', 'ar'] as const) {
  test(`provider identity and photo stay above the availability control (${lang})`, async ({
    page,
  }) => {
    const ar = lang === 'ar';
    await page.setViewportSize(ar ? { width: 320, height: 740 } : { width: 414, height: 920 });
    const displayName = ar ? 'نور علي' : 'Noor Ali';
    const headline = ar ? 'كهربائي' : 'Electrician';
    await installProviderMarketWorkspace(page, lang, {
      profile: {
        displayName,
        headline,
        availability: 'ONLINE',
        avatarUrl: '/v1/media/files/avatars/current.png',
      },
    });
    await page.route('**/v1/media/files/avatars/current.png', (route) =>
      route.fulfill({
        contentType: 'image/png',
        body: Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0c0AAAAASUVORK5CYII=',
          'base64',
        ),
      }),
    );
    await page.goto('/provider/profile');
    const header = page.getByTestId('provider-profile-header');
    await expect(header.getByRole('heading', { name: displayName })).toBeVisible();
    await expect(header).toContainText(headline);
    const avatar = header.locator('img');
    await expect(avatar).toBeInViewport({ ratio: 1 });
    await expect
      .poll(() => avatar.evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBeGreaterThan(0);
    const toggle = page.getByRole('button', {
      name: ar ? 'متاح للعمل' : 'Available for work',
      exact: true,
    });
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    const photo = (await avatar.boundingBox())!;
    expect(photo.y + photo.height).toBeLessThan((await toggle.boundingBox())!.y);
    await expectNoHorizontalPageOverflow(page);
  });
}

test('ordinary provider profile editing cannot write work country, city or GPS', async ({
  page,
}) => {
  const state = await installProviderMarketWorkspace(page, 'en');
  await page.goto('/provider/profile');
  await page.getByTestId('provider-menu-edit-profile').click();
  await expect(page.getByTestId('edit-profile-approved-work-area')).toHaveText(
    'Jeddah, Saudi Arabia',
  );
  await expect(page.getByRole('textbox', { name: 'City', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /detect.*location|use.*location/i })).toHaveCount(
    0,
  );
  await page.getByRole('textbox', { name: 'Full Name', exact: true }).fill('Updated Provider');
  await page.getByRole('button', { name: 'Save Changes', exact: true }).click();
  await expect(page.getByText('Saved successfully ✓', { exact: true })).toBeVisible();
  const ownWrite = state.writes.find((write) => write.path === '/v1/me/profile');
  const providerWrite = state.writes.find((write) => write.path === '/v1/me/provider/profile');
  expect(ownWrite?.body).toMatchObject({ firstName: 'Updated', lastName: 'Provider' });
  expect(ownWrite?.body).not.toHaveProperty('city');
  expect(providerWrite?.body).toEqual({ categoryIds: [] });
  await page.getByRole('link', { name: 'Request a work area change', exact: true }).click();
  await expect(page).toHaveURL(/\/provider\/profile\/work-area$/);
  await expect(page.getByTestId('approved-work-area')).toContainText('Jeddah');
});

test('a missing work-area API stays visible without a request storm across routes or focus', async ({
  page,
}) => {
  const state = await installProviderMarketWorkspace(page, 'en', { missingReview: true });
  await page.goto('/provider/jobs');
  await expect(
    page.getByText('Work area review is currently unavailable.', { exact: false }),
  ).toBeVisible();
  const reads = () => state.reads.filter((path) => path === '/v1/me/provider/work-area-change');
  await expect.poll(() => reads().length).toBe(1);
  await page.getByRole('link', { name: 'Profile', exact: true }).click();
  await page.getByTestId('provider-menu-work-area').click();
  await expect(page.getByRole('alert')).toContainText(
    'Work area review is temporarily unavailable',
  );
  await page.getByRole('button', { name: 'Back to profile', exact: true }).click();
  await page.getByRole('link', { name: 'Wallet', exact: true }).click();
  await expect(page.getByTestId('wallet-headline-card')).toBeVisible();
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  expect(reads()).toHaveLength(1);
  expect(state.writes).toHaveLength(0);
  await page.getByRole('link', { name: 'Profile', exact: true }).click();
  await page.getByTestId('provider-menu-work-area').click();
  state.missingReview = false;
  await page.getByRole('button', { name: 'Refresh status', exact: true }).click();
  await expect(page.getByTestId('approved-work-area')).toContainText('Jeddah');
  expect(reads()).toHaveLength(2);
});

for (const currency of ['SYP', 'SAR'] as const) {
  test(`quotes use the request's recorded ${currency} currency even under a Syrian approved profile`, async ({
    page,
  }) => {
    const state = await installProviderMarketWorkspace(page, 'en', {
      profile: SY_PROFILE,
      requests: [{ ...SYRIAN_REQUEST, currency }],
    });
    await openQuote(page);
    await page
      .getByRole('textbox', { name: `Your total price for the job (${currency})`, exact: true })
      .fill('150.50');
    await page.getByRole('button', { name: '30 min', exact: true }).click();
    await page.getByRole('button', { name: 'Send Offer', exact: true }).click();
    await expect
      .poll(() => state.writes.filter((write) => write.path === '/v1/provider/bids').length)
      .toBe(1);
    expect(state.writes.find((write) => write.path === '/v1/provider/bids')?.body).toMatchObject({
      requestId: 'request-sy',
      amountDecimal: '150.50',
      pricingType: 'FIXED',
      currency,
    });
  });
}

test('a request from an older API cannot silently fall back to SAR pricing', async ({ page }) => {
  const state = await installProviderMarketWorkspace(page, 'en', {
    profile: SY_PROFILE,
    requests: [{ ...SYRIAN_REQUEST, currency: undefined, amountScale: undefined }],
  });
  await openQuote(page);
  await expect(
    page.getByText('Quote currency is unavailable for this request.', { exact: false }),
  ).toBeVisible();
  await expect(page.getByRole('textbox', { name: /Your total price/ })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Send Offer', exact: true })).toBeDisabled();
  expect(state.writes).toHaveLength(0);
});

test('verified city centres render without a geocoder and tile failures have an explicit recovery', async ({
  page,
}) => {
  const geocoding: string[] = [];
  await page.route('**nominatim**', (route) => {
    geocoding.push(route.request().url());
    return route.abort();
  });
  const state = await installProviderMarketWorkspace(page, 'en', {
    profile: SY_PROFILE,
    tileFailure: true,
  });
  await page.goto('/provider/jobs');
  await expect(page.getByTestId('provider-map-work-area')).toHaveText('Aleppo, Syria');
  await expect(page.locator('.leaflet-container')).toBeVisible();
  await expect(
    page.getByText('Map imagery could not be loaded. The request list is still available.'),
  ).toBeVisible();
  const failedTiles = state.tileRequests.length;
  state.tileFailure = false;
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(page.locator('.leaflet-tile-loaded').first()).toBeVisible();
  await expect(
    page.getByText('Map imagery could not be loaded. The request list is still available.'),
  ).toHaveCount(0);
  expect(state.tileRequests.length).toBeGreaterThan(failedTiles);
  expect(geocoding).toEqual([]);
  await page.getByTestId('pull-up-control').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByText('No jobs right now', { exact: true })).toBeVisible();
});

test('an Arabic provider can open a card and quote when the map cannot load', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installProviderMarketWorkspace(page, 'ar', {
    profile: SY_PROFILE,
    tileFailure: true,
    requests: [SYRIAN_REQUEST],
  });
  await page.goto('/provider/jobs');
  const retry = page.getByTestId('provider-jobs-map-area').getByRole('button', {
    name: 'إعادة المحاولة',
  });
  await expect(retry).toBeVisible();
  await page.getByTestId('pull-up-control').press('Enter');
  await expect(retry).toHaveCount(0);
  await page.getByTestId('job-card-request-sy').click();
  await page.getByTestId('job-detail-place-bid').click();
  await expect(page.getByText('تقديم عرض', { exact: true })).toBeVisible();
  await expect(retry).toHaveCount(0);
});

test('contradictory legacy country/city or an outside-country pin cannot render a misleading map', async ({
  page,
}) => {
  const state = await installProviderMarketWorkspace(page, 'en', {
    profile: {
      serviceAreaCity: 'Aleppo',
      serviceAreaValidation: 'REVIEW_REQUIRED',
      serviceAreaCityId: null,
      pricing: { status: 'UNAVAILABLE', reason: 'WORK_AREA_REVIEW_REQUIRED' },
    },
  });
  await page.goto('/provider/jobs');
  await expect(page.getByTestId('provider-map-work-area')).toHaveText('Work area needs review');
  await expect(page.getByTestId('provider-map-location-status')).toContainText(
    'Your saved work country, city or point needs review.',
  );
  await expect(page.locator('.leaflet-container')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Review work area', exact: true })).toHaveAttribute(
    'href',
    '/provider/profile/work-area',
  );
  await page.getByRole('link', { name: 'Profile', exact: true }).click();
  await page.getByTestId('provider-menu-edit-profile').click();
  await expect(page.getByRole('heading', { name: 'Saved work area needs review' })).toBeVisible();
  await expect(page.getByTestId('edit-profile-work-area-review')).toContainText(
    'could not be verified together',
  );
  await expect(page.getByTestId('edit-profile-approved-work-area')).toHaveCount(0);
  await expect(page.getByText('Aleppo, Saudi Arabia', { exact: true })).toHaveCount(0);
  await page.getByRole('link', { name: 'Request a work area change', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Saved work area needs review' })).toBeVisible();
  await expect(page.getByTestId('saved-work-area-verification')).toContainText(
    'could not be verified together',
  );
  await expect(page.getByTestId('approved-work-area')).toHaveCount(0);
  await expect(page.getByText('Aleppo, Saudi Arabia', { exact: true })).toHaveCount(0);
  // Keep this immediate second navigation: the bottom navigation is usable
  // during the route fade, and must not strand an exiting Edit Profile page.
  await page.getByRole('link', { name: 'Live Jobs', exact: true }).click();
  await expect(page).toHaveURL(/\/provider\/jobs$/);
  await expect(page.getByTestId('provider-map-location-status')).toBeVisible();
  await expect(page.getByTestId('edit-profile-work-area-review')).toHaveCount(0);
  await expect(page.getByTestId('saved-work-area-verification')).toHaveCount(0);
  state.profile = { ...state.profile, ...SY_PROFILE, serviceAreaLat: 0, serviceAreaLng: 0 };
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(page.getByTestId('provider-map-work-area')).toHaveText('Aleppo, Syria');
  await expect(page.getByTestId('provider-map-location-status')).toContainText(
    'Your saved work country, city or point needs review.',
  );
  await expect(page.locator('.leaflet-container')).toHaveCount(0);
});

test('an empty Syrian wallet uses SYP while unavailable billing features do not issue forbidden reads', async ({
  page,
}) => {
  const state = await installProviderMarketWorkspace(page, 'en', { profile: SY_PROFILE });
  await page.goto('/provider/wallet');
  await expect(page.getByTestId('wallet-headline-card')).toContainText('SYP');
  await expect(page.getByTestId('wallet-headline-card')).not.toContainText('SAR');
  await expect(page.getByRole('combobox', { name: 'Chart currency' })).toHaveValue('SYP');
  await expect
    .poll(() =>
      state.reads.some(
        (path) => path.startsWith('/v1/provider/earnings/chart?') && path.includes('currency=SYP'),
      ),
    )
    .toBe(true);
  await expect(page.getByRole('link', { name: 'Subscription payment history' })).toHaveCount(0);
  await page.goto('/provider/my-plan');
  await expect(
    page.getByText('Plan details are not available for this account.', { exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Refresh details', exact: true }).click();
  await page.goto('/provider/financial-history');
  await expect(
    page.getByText('You do not have permission to read these financial records.', { exact: true }),
  ).toBeVisible();
  expect(
    state.reads.filter((path) => path.startsWith('/v1/money/') && path !== '/v1/money/access'),
  ).toEqual([]);
});
