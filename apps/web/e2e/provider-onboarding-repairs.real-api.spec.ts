import { expect, test, type APIResponse, type Page } from '@playwright/test';
import type {
  CurrentVerificationCaseResponse,
  ProviderOnboardingDraftView,
  ProviderOnboardingHubView,
  ProviderOnboardingReview,
  ProviderPortfolioItem,
  ProviderPortfolioListResponse,
} from '@homeservicemarketplace/contracts';

import { WORK_AREA_CITIES } from './work-area-city-fixtures';
import { seedLanguage } from './fixtures';
import { readLeafletTileZoom } from '../src/test-support/read-leaflet-tile-zoom';
import {
  addPortfolioPhoto,
  api,
  completeDraft,
  loginViaUi,
  REAL_API,
  registerProvider,
  type Account,
} from './real-api';
import {
  ALEPPO,
  chooseDarkTheme,
  draftOf,
  navigateWithinApp,
  recordRepairEvidence,
  signOutAndBackIn,
  useProviderSession,
  writeStep,
} from './provider-onboarding-repairs-real-api';

// Application responses are genuine. The delayed-lookup case gates delivery of
// one real LOCATION response without changing its request or result. Only the
// independent external geocoder's contents are simulated. Real OTP, refresh,
// guards, optimistic writes and Postgres reads are mandatory.
test.describe.configure({ timeout: 180_000 });
test.use({ hasTouch: true });

function responseGate() {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { pending, release };
}

// These edits share one genuine session and one logout/login below. This both
// proves the same UI-entered values survive together and respects the real
// login limiter instead of widening it for redundant fixture authentication.
async function applyCustomWorkingHours(page: Page, account: Account) {
  await writeStep(account, 'AVAILABILITY', { timezone: 'Asia/Damascus' });
  await page.goto('/provider/onboarding/WORKING_HOURS');
  await page.getByTestId('day-toggle-0').click();
  await page.getByTestId('day-toggle-2').click();
  await page.getByTestId('bulk-start').fill('10:30');
  await page.getByTestId('bulk-end').fill('18:45');
  const acknowledged = page.waitForResponse(
    (response) =>
      response.url() === `${REAL_API}/v1/me/provider/onboarding/steps/AVAILABILITY` &&
      response.request().method() === 'PATCH',
  );
  await page.getByTestId('apply-to-selected').click();
  expect((await acknowledged).status()).toBe(200);
  await expect(page.getByTestId('availability-apply-feedback')).toHaveAttribute(
    'data-state',
    'saved',
  );
  await expect(page.getByTestId('availability-apply-feedback')).toContainText(
    'Working hours applied and saved.',
  );
  const expected = [
    { dayOfWeek: 0, startMinute: 630, endMinute: 1125 },
    { dayOfWeek: 2, startMinute: 630, endMinute: 1125 },
  ];
  expect((await draftOf(account)).data.availability).toMatchObject(expected);
  await expect(page.getByTestId('availability-summary-day-0')).toContainText('10:30–18:45');
  await expect(page.getByTestId('availability-summary-day-2')).toContainText('10:30–18:45');
  await expect(page.getByTestId('availability-summary-day-1')).toContainText('Unavailable');
  await page.getByTestId('task-back-to-tasks').click();
  await expect(page.getByTestId('task-row-WORKING_HOURS')).toHaveAttribute(
    'data-status',
    'COMPLETE',
  );
  await page.goto('/provider/onboarding/WORKING_HOURS');
  await page.reload();
  await expect(page.getByTestId('bulk-start')).toHaveValue('10:30');
  await expect(page.getByTestId('bulk-end')).toHaveValue('18:45');
  await expect(page.getByTestId('availability-summary-day-2')).toContainText('10:30–18:45');
  expect((await draftOf(account)).data.availability).toMatchObject(expected);
}

test('Arabic mobile: a new provider saves an avatar and private identity before choosing a market', async ({
  page,
  context,
}) => {
  const account = await registerProvider();
  await useProviderSession(context, account);
  await seedLanguage(page, 'ar');
  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto('/provider/onboarding/BASICS_IDENTITY');

  // Use two synthetic files and verify that only the profile photo takes
  // the public presign path. A pending scan must never grant approval.
  const publicUploads: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url() === REAL_API + '/v1/media/presigned-url') {
      publicUploads.push(request.url());
    }
  });
  async function photo(name: string, color: string) {
    const png = await page.evaluate((fill) => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 256;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = fill;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/png').split(',')[1]!;
    }, color);
    return { name, mimeType: 'image/png', buffer: Buffer.from(png, 'base64') };
  }
  const avatar = page.waitForResponse(
    (response) =>
      response.url() === REAL_API + '/v1/me/provider/onboarding/avatar' &&
      response.request().method() === 'POST',
  );
  await page
    .getByTestId('avatar-input-gallery')
    .setInputFiles(await photo('avatar.png', '#1253ac'));
  expect((await avatar).status()).toBe(200);
  const savedPhoto = (await draftOf(account)).data.profileImageUrl;
  expect(savedPhoto).toBeTruthy();

  const evidence = page.waitForResponse(
    (response) =>
      response.url().startsWith(REAL_API + '/v1/me/provider/verification/evidence/') &&
      response.url().endsWith('/finalize') &&
      response.request().method() === 'POST',
  );
  await page
    .getByTestId('identity-input-gallery')
    .setInputFiles(await photo('identity.png', '#125e45'));
  expect((await evidence).status()).toBe(200);
  await page.reload();
  await expect(page.getByTestId('avatar-preview-image')).toBeVisible();
  expect((await draftOf(account)).data.profileImageUrl).toBe(savedPhoto);
  const result = await api<CurrentVerificationCaseResponse>(
    account.jar,
    '/v1/me/provider/verification/case',
  );
  expect(result.status).toBe(200);
  expect(result.body.case?.documents).toMatchObject([
    { kind: 'INDIVIDUAL_IDENTITY', superseded: false },
  ]);
  expect(publicUploads).toHaveLength(1);
});

test('Arabic: two consecutive portfolio uploads persist and a provider can submit while moderation is pending', async ({
  page,
  context,
}, testInfo) => {
  const account = await registerProvider();
  await completeDraft(account);
  const initialReview = await api<ProviderOnboardingReview>(
    account.jar,
    '/v1/me/provider/onboarding/review?locale=ar',
  );
  expect(initialReview.status, JSON.stringify(initialReview.body)).toBe(200);
  await useProviderSession(context, account);
  await seedLanguage(page, 'ar');
  await page.goto('/provider/onboarding/PORTFOLIO#portfolio');
  await expect(page.getByTestId('portfolio-section')).toBeVisible();

  // Real PNG bytes pass through the browser's presign, PUT and create calls.
  // Keep the same mounted screen for BOTH uploads: an API helper or a reload
  // between files would miss a stale in-flight latch/cache in the second save.
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==',
    'base64',
  );
  const ids: string[] = [];
  for (const name of ['first-completed-job.png', 'second-completed-job.png']) {
    await expect(page.getByTestId('portfolio-add-photo')).toBeEnabled();
    await page.getByTestId('portfolio-file-input').setInputFiles({
      name,
      mimeType: 'image/png',
      buffer: png,
    });
    const consent = page.getByTestId('portfolio-consent');
    await expect(consent).toBeVisible();
    await expect(page.getByTestId('portfolio-selected-preview')).toBeVisible();
    await consent.locator('input[type="checkbox"]').check();
    const created = page.waitForResponse(
      (response) =>
        response.url() === `${REAL_API}/v1/me/provider/portfolio` &&
        response.request().method() === 'POST',
    );
    await page.getByTestId('portfolio-consent-agree').click();
    const response = await created;
    expect(response.status(), await response.text()).toBe(200);
    const photo = (await response.json()) as ProviderPortfolioItem;
    expect(photo.id).toBeTruthy();
    expect(photo.moderationState).toBe('PENDING');
    // The browser leaves captions unset. Exercise the real null-bearing
    // response instead of a fixture that silently supplies invented strings.
    expect(photo.title).toBeNull();
    expect(photo.description).toBeNull();
    expect(ids).not.toContain(photo.id);
    ids.push(photo.id);
    await expect(page.getByTestId(`portfolio-item-${photo.id}`)).toBeVisible();
    await expect(page.getByTestId(`portfolio-item-${photo.id}`).locator('img')).toHaveAttribute(
      'src',
      /^blob:/,
    );
    await expect(consent).toHaveCount(0);
    await expect(page.getByTestId('portfolio-error')).toHaveCount(0);
  }

  const persisted = await api<ProviderPortfolioListResponse>(
    account.jar,
    '/v1/me/provider/portfolio',
  );
  expect(persisted.status).toBe(200);
  expect(persisted.body.items.map((item) => item.id)).toEqual(ids);
  expect(persisted.body.remainingSlots).toBe(persisted.body.maxItems - 2);

  await page.reload();
  for (const id of ids) {
    await expect(page.getByTestId(`portfolio-item-${id}`)).toHaveAttribute(
      'data-moderation',
      'PENDING',
    );
  }
  await expect(page.getByTestId('portfolio-moderation-notice')).toBeVisible();
  await testInfo.attach('arabic-two-portfolio-images.png', {
    body: await page.screenshot({ fullPage: true }),
    contentType: 'image/png',
  });
  await page.getByTestId('portfolio-save-and-return').click();
  await expect(page).toHaveURL(/\/provider\/onboarding$/);
  await page.getByTestId('task-row-REVIEW_SUBMISSION').click();
  await expect(page).toHaveURL(/\/provider\/onboarding\/REVIEW_SUBMISSION$/);
  await expect(page.getByTestId('review-screen')).toBeVisible();
  await expect(page.getByTestId('review-load-failed')).toHaveCount(0);

  // The screenshot's state: own input is complete, specialties and optional
  // photos await moderation. No admin helper approves either to unblock this.
  const review = await api<ProviderOnboardingReview>(
    account.jar,
    '/v1/me/provider/onboarding/review?locale=ar',
  );
  expect(review.status, JSON.stringify(review.body)).toBe(200);
  expect(review.body.terms).toMatchObject({ locale: 'ar', accepted: false, acceptedAt: null });
  expect(review.body.groups.find((group) => group.kind === 'WAITING')?.items).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ code: 'SPECIALTY_REVIEW', taskId: null }),
      expect.objectContaining({ code: 'PORTFOLIO_REVIEW', count: 2, taskId: null }),
    ]),
  );
  await page.getByTestId('review-continue-to-consent').click();
  await expect(page.getByTestId('terms-section')).toBeVisible();
  await expect(page.getByTestId('review-submit')).toBeDisabled();
  await page.getByTestId('terms-accept').click();
  await expect(page.getByTestId('terms-accept')).toBeChecked();
  await expect(page.getByTestId('review-submit')).toBeEnabled();

  const submitted = page.waitForResponse(
    (response) =>
      response.url() === `${REAL_API}/v1/me/provider/onboarding/submit` &&
      response.request().method() === 'POST',
  );
  await page.getByTestId('review-submit').click();
  const submission = await submitted;
  expect(submission.status(), await submission.text()).toBe(200);
  await expect
    .poll(async () => {
      const hub = await api<ProviderOnboardingHubView>(
        account.jar,
        '/v1/me/provider/onboarding/hub',
      );
      expect(hub.status).toBe(200);
      return hub.body.status;
    })
    .toBe('SUBMITTED');
  await page.goto('/provider/onboarding');
  await expect(page.getByTestId('hub-state-SUBMITTED')).toBeVisible();
  await testInfo.attach('arabic-application-submitted.png', {
    body: await page.screenshot({ fullPage: true }),
    contentType: 'image/png',
  });
  const submittedPhotos = await api<ProviderPortfolioListResponse>(
    account.jar,
    '/v1/me/provider/portfolio',
  );
  expect(submittedPhotos.status).toBe(200);
  expect(submittedPhotos.body.items.map((item) => item.id)).toEqual(ids);
  expect(submittedPhotos.body.items.every((item) => item.moderationState === 'PENDING')).toBe(true);
});

test('GPS, interactive red pin, applied hours and a short generated title survive a fresh login', async ({
  page,
  context,
}, testInfo) => {
  const account = await registerProvider();
  await completeDraft(account, { skip: ['LOCATION', 'AVAILABILITY', 'SPECIALTIES', 'PROFILE'] });
  // Reproduce V2's canonical country-code path, without the legacy display
  // country field that used to accidentally make the fixture complete.
  await writeStep(account, 'LOCATION', {
    serviceAreaCountryCode: 'SY',
    serviceAreaRadiusKm: 25,
  });
  await useProviderSession(context, account);
  await seedLanguage(page, 'en');
  await context.setGeolocation(ALEPPO);
  await context.grantPermissions(['geolocation']);
  let vendorCalls = 0;
  await page.route('https://nominatim.openstreetmap.org/reverse?*', async (route) => {
    vendorCalls += 1;
    const url = new URL(route.request().url());
    expect(Number(url.searchParams.get('lat'))).toBeCloseTo(ALEPPO.latitude, 5);
    expect(Number(url.searchParams.get('lon'))).toBeCloseTo(ALEPPO.longitude, 5);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        display_name: 'Aleppo, Syria',
        address: { city: 'Aleppo', country: 'Syria', country_code: 'sy' },
      }),
    });
  });
  await page.goto('/provider/onboarding/WORK_AREA');
  const map = page.getByTestId('service-area-map');
  await expect(map.locator('.leaflet-container')).toBeVisible();
  // Device permission was granted before navigation: this must automatically
  // select real GPS, without requiring the explicit locate button. The button
  // remains covered by tests for prompt/denied/unsupported permission.
  await expect(page.getByTestId('service-area-city')).toHaveValue(WORK_AREA_CITIES.Aleppo.id);
  await expect
    .poll(async () => {
      const { data } = await draftOf(account);
      return [
        data.serviceAreaLat,
        data.serviceAreaLng,
        data.serviceAreaCity,
        data.serviceAreaCityId,
      ];
    })
    .toEqual([ALEPPO.latitude, ALEPPO.longitude, 'Aleppo', WORK_AREA_CITIES.Aleppo.id]);
  expect(vendorCalls).toBe(1);
  const hub = await api<ProviderOnboardingHubView>(account.jar, '/v1/me/provider/onboarding/hub');
  expect(hub.body.tasks.find((task) => task.id === 'WORK_AREA')?.status).toBe('COMPLETE');
  await expect(map.locator('.pv-service-area-pin')).toBeVisible();

  // A selected map point, rather than a decorative circle, writes both
  // coordinates. Selecting a point does not silently overwrite the city.
  const surface = map.locator('.leaflet-container');
  const mapBox = await surface.boundingBox();
  expect(mapBox).not.toBeNull();
  await page.touchscreen.tap(mapBox!.x + 90, mapBox!.y + 90);
  await expect
    .poll(async () => (await draftOf(account)).data.serviceAreaLat)
    .not.toBe(ALEPPO.latitude);
  const tapped = (await draftOf(account)).data;
  expect(tapped.serviceAreaCity).toBe('Aleppo');
  expect(tapped.serviceAreaCityId).toBe(WORK_AREA_CITIES.Aleppo.id);
  const pin = map.locator('.pv-service-area-pin');
  const pinBox = await pin.boundingBox();
  expect(pinBox).not.toBeNull();
  await page.mouse.move(pinBox!.x + pinBox!.width / 2, pinBox!.y + pinBox!.height / 2);
  await page.mouse.down();
  await page.mouse.move(pinBox!.x + 65, pinBox!.y + 50, { steps: 8 });
  await page.mouse.up();
  await expect
    .poll(async () => (await draftOf(account)).data.serviceAreaLat)
    .not.toBe(tapped.serviceAreaLat);
  const dragged = (await draftOf(account)).data;
  // Chromium sends real multi-touch events to Leaflet. A static picture, a
  // disabled touchZoom handler, or a non-interactive overlay cannot pass.
  const session = await context.newCDPSession(page);
  const centreX = mapBox!.x + mapBox!.width / 2;
  const centreY = mapBox!.y + mapBox!.height / 2;
  const mapPane = surface.locator('.leaflet-map-pane');
  const beforePan = await mapPane.getAttribute('style');
  await session.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: centreX - 70, y: centreY + 30, id: 1 }],
  });
  for (const distance of [15, 30, 45, 60]) {
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: centreX - 70 - distance, y: centreY + 30, id: 1 }],
    });
    await page.evaluate(
      () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
    );
  }
  await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect.poll(() => mapPane.getAttribute('style')).not.toBe(beforePan);
  const tileZoom = () => surface.locator('img.leaflet-tile').evaluateAll(readLeafletTileZoom);
  await map.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await expect.poll(tileZoom).toBe(14);
  // New tiles can be created before the button's zoom animation finishes.
  // Leaflet refuses touchstart while that animation is running. Wait for the
  // real map pane to settle instead of sleeping or weakening the pinch check.
  await expect(mapPane).not.toHaveClass(/leaflet-zoom-anim/);
  await surface.scrollIntoViewIfNeeded();
  const pinchBox = await surface.boundingBox();
  expect(pinchBox).not.toBeNull();
  const pinchX = pinchBox!.x + pinchBox!.width / 2;
  const pinchY = pinchBox!.y + pinchBox!.height / 2;
  // Capture the exact passing sample. A separate read after a readiness poll
  // raced tile retirement in CI #224 and permanently captured NaN, although
  // the trace showed the real pinch reached zoom 16. No sleep or default zero.
  let beforePinch = Number.NaN;
  await expect.poll(async () => (beforePinch = await tileZoom())).toBe(14);
  const fingers = (spread: number) => [
    { x: pinchX - spread, y: pinchY, id: 1 },
    { x: pinchX + spread, y: pinchY, id: 2 },
  ];
  await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: fingers(20) });
  for (const spread of [30, 40, 55, 70, 90]) {
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: fingers(spread),
    });
    await page.evaluate(
      () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
    );
  }
  await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  let afterPinch = Number.NaN;
  await expect.poll(async () => (afterPinch = await tileZoom())).toBeGreaterThan(beforePinch);
  await testInfo.attach('pinch-zoom-observation.json', {
    contentType: 'application/json',
    body: JSON.stringify({ beforePinch, afterPinch, source: 'actual Leaflet tile DOM' }),
  });
  await session.detach();
  await page.reload();
  await expect(page.getByTestId('service-area-city')).toHaveValue(WORK_AREA_CITIES.Aleppo.id);
  await expect(page.getByTestId('service-area-point')).toBeVisible();
  expect((await draftOf(account)).data).toMatchObject({
    serviceAreaCityId: WORK_AREA_CITIES.Aleppo.id,
    serviceAreaLat: dragged.serviceAreaLat,
    serviceAreaLng: dragged.serviceAreaLng,
  });
  await applyCustomWorkingHours(page, account);
  const bio =
    'I provide careful home repairs, explain the work clearly, arrive on time and leave the customer with a clean finished result.';
  await enterServiceAndBio(page, account, 'plumbing', 'Plumber', bio);
  await signOutAndBackIn(page, account, '/provider/onboarding/WORK_AREA');
  await expect(page.getByTestId('service-area-city')).toHaveValue(WORK_AREA_CITIES.Aleppo.id);
  expect((await draftOf(account)).data).toMatchObject({
    serviceAreaCityId: WORK_AREA_CITIES.Aleppo.id,
    serviceAreaLat: dragged.serviceAreaLat,
    serviceAreaLng: dragged.serviceAreaLng,
    serviceAreaCountryCode: 'SY',
    serviceAreaCountry: 'Syria',
  });
  await page.goto('/provider/onboarding/WORKING_HOURS');
  await expect(page.getByTestId('bulk-start')).toHaveValue('10:30');
  await expect(page.getByTestId('bulk-end')).toHaveValue('18:45');
  await expect(page.getByTestId('availability-summary-day-2')).toContainText('10:30–18:45');
  await page.goto('/provider/onboarding/PORTFOLIO');
  await expect(page.getByTestId('bio-input')).toHaveValue(bio);
  expect((await draftOf(account)).data.headline).toBe('Plumber');
  await testInfo.attach('gps-vendor-scope.json', {
    contentType: 'application/json',
    body: Buffer.from(
      JSON.stringify({
        interceptedOrigin: 'https://nominatim.openstreetmap.org',
        purpose: 'deterministic city lookup; no application API or tile interception',
        calls: vendorCalls,
        coordinatesPersistedThrough: '/v1/me/provider/onboarding/steps/LOCATION',
      }),
    ),
  });
});

for (const priorCity of ['empty', 'different'] as const) {
  test(`delayed GPS city lookup preserves the saved point after an in-flight write with the ${priorCity} prior city`, async ({
    page,
    context,
  }, testInfo) => {
    const account = await registerProvider();
    await writeStep(account, 'LOCATION', {
      serviceAreaCountryCode: 'SY',
      serviceAreaCity: 'Damascus',
      serviceAreaCityId: WORK_AREA_CITIES.Damascus.id,
      serviceAreaRadiusKm: 25,
    });
    await useProviderSession(context, account);
    await seedLanguage(page, 'en');
    const gps = {
      latitude: WORK_AREA_CITIES.Damascus.lat,
      longitude: WORK_AREA_CITIES.Damascus.lng,
    };
    await context.setGeolocation(gps);
    // Permission is granted only after the manual city autosave starts, so the
    // explicit GPS action joins a real drain already in flight.
    await context.grantPermissions([]);
    const deliverFirst = responseGate();
    const finishLookup = responseGate();
    const locationUrl = `${REAL_API}/v1/me/provider/onboarding/steps/LOCATION`;
    let firstResponse: APIResponse | undefined;
    let gated = false;
    let lookupRequested = false;
    await page.route(locationUrl, async (route) => {
      if (gated || route.request().method() !== 'PATCH') {
        await route.continue();
        return;
      }
      gated = true;
      // The server executes the original authenticated request. Delay only
      // delivery of its unmodified response to enter the browser's drain race.
      firstResponse = await route.fetch();
      await deliverFirst.pending;
      await route.fulfill({ response: firstResponse });
    });
    await page.route('https://nominatim.openstreetmap.org/reverse?*', async (route) => {
      lookupRequested = true;
      await finishLookup.pending;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          display_name: 'Damascus, Syria',
          address: { city: 'Damascus', country: 'Syria', country_code: 'sy' },
        }),
      });
    });
    try {
      await page.goto('/provider/onboarding/WORK_AREA');
      await page
        .getByTestId('service-area-city')
        .selectOption(priorCity === 'empty' ? '' : WORK_AREA_CITIES.Aleppo.id);
      await expect
        .poll(() => firstResponse?.status(), {
          message: 'The manual city LOCATION write reaches and succeeds on the real API',
          timeout: 10_000,
        })
        .toBe(200);
      expect(firstResponse!.status(), await firstResponse!.text()).toBe(200);
      const firstSaved = (await firstResponse!.json()) as ProviderOnboardingDraftView;
      expect(firstSaved.data.serviceAreaRadiusKm).toBeGreaterThan(0);
      expect(firstSaved.data.serviceAreaLat).toBeNull();
      await context.grantPermissions(['geolocation']);
      await page.getByTestId('service-area-locate').click();
      await expect
        .poll(() => lookupRequested, {
          message: 'The explicit GPS selection starts the reverse city lookup',
          timeout: 10_000,
        })
        .toBe(true);
      const pointSaved = page.waitForResponse(
        (response) =>
          response.url() === locationUrl &&
          response.request().method() === 'PATCH' &&
          response.request().postDataJSON().serviceAreaLat === gps.latitude &&
          response.request().postDataJSON().serviceAreaCityId === undefined,
      );
      deliverFirst.release();
      const coordinates = await pointSaved;
      expect(coordinates.status(), await coordinates.text()).toBe(200);
      expect((await draftOf(account)).data).toMatchObject({
        serviceAreaCityId: priorCity === 'empty' ? null : WORK_AREA_CITIES.Aleppo.id,
        serviceAreaLat: gps.latitude,
        serviceAreaLng: gps.longitude,
      });
      const citySaved = page.waitForResponse(
        (response) =>
          response.url() === locationUrl &&
          response.request().method() === 'PATCH' &&
          response.request().postDataJSON().serviceAreaCityId === WORK_AREA_CITIES.Damascus.id,
      );
      finishLookup.release();
      const resolved = await citySaved;
      expect(resolved.status(), await resolved.text()).toBe(200);
      const expected = {
        serviceAreaCity: 'Damascus',
        serviceAreaCityId: WORK_AREA_CITIES.Damascus.id,
        serviceAreaCountryCode: 'SY',
        serviceAreaLat: gps.latitude,
        serviceAreaLng: gps.longitude,
        serviceAreaRadiusKm: firstSaved.data.serviceAreaRadiusKm,
      };
      expect(resolved.request().postDataJSON()).toMatchObject({
        serviceAreaCityId: expected.serviceAreaCityId,
        serviceAreaLat: expected.serviceAreaLat,
        serviceAreaLng: expected.serviceAreaLng,
      });
      expect((await draftOf(account)).data).toMatchObject(expected);
      await page.reload();
      await expect(page.getByTestId('service-area-city')).toHaveValue(WORK_AREA_CITIES.Damascus.id);
      await expect(page.getByTestId('service-area-point')).toBeVisible();
      expect((await draftOf(account)).data).toMatchObject(expected);
      await testInfo.attach('delayed-gps-city-and-point.json', {
        contentType: 'application/json',
        body: JSON.stringify({ priorCity, coordinateStatus: coordinates.status(), expected }),
      });
    } finally {
      deliverFirst.release();
      finishLookup.release();
    }
  });
}

test('denied location permission leaves manual city and touch map selection usable', async ({
  page,
  context,
}) => {
  const account = await registerProvider();
  await writeStep(account, 'LOCATION', { serviceAreaCountryCode: 'SY', serviceAreaRadiusKm: 25 });
  await useProviderSession(context, account);
  await seedLanguage(page, 'en');
  // A browser permission denial, not a replacement of navigator.geolocation.
  await context.grantPermissions([]);
  await page.goto('/provider/onboarding/WORK_AREA');
  await page.getByTestId('service-area-locate').click();
  await expect(page.getByTestId('service-area-location-feedback')).toContainText(
    /permission|allow|denied/i,
  );
  await page.getByTestId('service-area-city').selectOption(WORK_AREA_CITIES.Aleppo.id);
  await expect.poll(async () => (await draftOf(account)).data.serviceAreaCity).toBe('Aleppo');
  expect((await draftOf(account)).data.serviceAreaLat).toBeNull();
  const map = page.getByTestId('service-area-map').locator('.leaflet-container');
  const box = await map.boundingBox();
  expect(box).not.toBeNull();
  // Keep the first real touch without pre-focusing or scrolling the map.
  // Leaflet must not move this nested scrollport while converting the point.
  const acknowledged = page.waitForResponse(
    (response) =>
      response.url() === `${REAL_API}/v1/me/provider/onboarding/steps/LOCATION` &&
      response.request().method() === 'PATCH' &&
      typeof response.request().postDataJSON().serviceAreaLat === 'number' &&
      typeof response.request().postDataJSON().serviceAreaLng === 'number',
  );
  await page.touchscreen.tap(box!.x + box!.width / 2, box!.y + box!.height / 2);
  const saved = await acknowledged;
  expect(saved.status(), await saved.text()).toBe(200);
  await expect.poll(async () => (await draftOf(account)).data.serviceAreaLat).not.toBeNull();
  await expect(page.getByTestId('service-area-point')).toBeVisible();
  const selected = (await draftOf(account)).data;
  expect(selected.serviceAreaLng).not.toBeNull();
  expect(selected.serviceAreaCity).toBe('Aleppo');
  expect(selected.serviceAreaCityId).toBe(WORK_AREA_CITIES.Aleppo.id);
  expect(selected.serviceAreaCountryCode).toBe('SY');
  await page.reload();
  await expect(page.getByTestId('service-area-city')).toHaveValue(WORK_AREA_CITIES.Aleppo.id);
  expect((await draftOf(account)).data).toMatchObject({
    serviceAreaCityId: WORK_AREA_CITIES.Aleppo.id,
    serviceAreaLat: selected.serviceAreaLat,
    serviceAreaLng: selected.serviceAreaLng,
  });
});

async function enterServiceAndBio(
  page: Page,
  account: Account,
  slug: 'plumbing' | 'painting',
  expectedTitle: 'Plumber' | 'Painter',
  bio: string,
) {
  const catalog = await api<{ items: Array<{ id: string; slug: string; isLeaf: boolean }> }>(
    account.jar,
    '/v1/services',
  );
  const trade = catalog.body.items.find((item) => item.slug === slug && item.isLeaf);
  expect(trade, 'seeded trade must be selectable; do not substitute a longer title').toBeTruthy();
  await page.goto('/provider/onboarding/SERVICES_EXPERIENCE');
  await page.getByTestId(`specialty-choice-${trade!.id}`).click();
  await expect.poll(async () => (await draftOf(account)).data.headline).toBe(expectedTitle);
  const selected = await draftOf(account);
  expect(selected.data.primarySpecialtyId).toBe(trade!.id);
  // Generating a presentation title must not approve the chosen specialty.
  expect(selected.data.specialties?.find((item) => item.categoryId === trade!.id)?.state).toBe(
    'PENDING',
  );
  expect(selected.data.specialtyLeafIds).not.toContain(trade!.id);
  await page.getByTestId('task-back-to-tasks').click();
  await page.goto('/provider/onboarding/PORTFOLIO');
  await page.getByTestId('bio-input').fill(bio);
  await page.getByTestId('bio-input').blur();
  await expect.poll(async () => (await draftOf(account)).data.bio).toBe(bio);
  await page.goto('/provider/onboarding');
  await expect(page.getByTestId('task-row-PORTFOLIO')).toHaveAttribute('data-status', 'COMPLETE');
  const readyWithoutPhotos = await draftOf(account);
  expect(
    readyWithoutPhotos.missing.filter((issue) => ['headline', 'bio'].includes(issue.field)),
  ).toEqual([]);
  // A genuinely uploaded optional photo awaiting moderation must not turn
  // the provider's completed input back into a required task.
  await addPortfolioPhoto(account.jar, 'My completed repair');
  await page.reload();
  await expect(page.getByTestId('task-row-PORTFOLIO')).toHaveAttribute('data-status', 'COMPLETE');
  await page.goto('/provider/onboarding/PORTFOLIO');
  await expect(page.getByTestId('bio-input')).toHaveValue(bio);
  expect((await draftOf(account)).data.headline).toBe(expectedTitle);
}

test('Arabic: a selected service generates a short valid title and pending photos preserve completion', async ({
  page,
  context,
}) => {
  const account = await registerProvider();
  await completeDraft(account, { skip: ['SPECIALTIES', 'PROFILE'] });
  await useProviderSession(context, account);
  await seedLanguage(page, 'ar');
  await enterServiceAndBio(
    page,
    account,
    'painting',
    'Painter',
    'أعمل بعناية في تقديم الخدمات المنزلية وأشرح خطوات العمل بوضوح وأحافظ على نظافة المكان وجودة تنفيذ الأعمال المتفق عليها.',
  );
});

test('an incomplete provider stays in onboarding after fresh login, token refresh and every workspace deep link', async ({
  page,
  context,
}) => {
  const account = await registerProvider();
  await completeDraft(account, { skip: ['LOCATION', 'PROFILE'] });
  await seedLanguage(page, 'en');
  await page.goto('/provider/jobs');
  await expect(page).toHaveURL(/\/login/);
  await loginViaUi(page, account);
  await expect(page).toHaveURL(/\/provider\/onboarding$/);
  await expect(page.getByTestId('task-row-WORK_AREA')).toHaveAttribute('data-status', 'AVAILABLE');
  await expect(page.getByTestId('task-row-PORTFOLIO')).toHaveAttribute('data-status', 'AVAILABLE');
  for (const path of [
    '/provider',
    '/provider/jobs',
    '/provider/bids',
    '/provider/profile',
    '/provider/status',
  ]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/provider\/onboarding$/);
    await expect(page.getByTestId('hub-task-list')).toBeVisible();
    await expect(page.getByTestId('provider-bids-list')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Opportunities', exact: true })).toHaveCount(0);
  }
  for (const endpoint of ['/v1/provider/bids', '/v1/provider/available-requests']) {
    expect((await page.request.get(`${REAL_API}${endpoint}`)).status()).toBe(403);
  }
  // Expire the access credential without discarding its valid refresh cookie.
  // This uses Chromium's cookie store; no forged token or fake 401 response.
  await context.clearCookies({ name: 'hsm_at' });
  const refreshed = page.waitForResponse(
    (response) =>
      response.url() === `${REAL_API}/v1/auth/refresh` && response.request().method() === 'POST',
  );
  await page.reload();
  expect((await refreshed).status()).toBe(200);
  await expect(page.getByTestId('hub-task-list')).toBeVisible();
  await page.goto('/provider/onboarding/PORTFOLIO');
  await expect(page.getByTestId('bio-input')).toBeEditable();
  await expect(page).not.toHaveURL(/\/login/);
  expect((await page.request.get(`${REAL_API}/v1/provider/available-requests`)).status()).toBe(403);
});

for (const lang of ['en', 'ar'] as const) {
  for (const theme of ['light', 'dark'] as const) {
    test(`actual persisted map and weekly schedule — ${lang} ${theme}`, async ({
      page,
      context,
    }, testInfo) => {
      test.setTimeout(300_000);
      const account = await registerProvider();
      await completeDraft(account);
      await writeStep(account, 'LOCATION', {
        serviceAreaCity: WORK_AREA_CITIES.Aleppo.nameEn,
        serviceAreaCityId: WORK_AREA_CITIES.Aleppo.id,
        serviceAreaCountryCode: 'SY',
        serviceAreaLat: ALEPPO.latitude,
        serviceAreaLng: ALEPPO.longitude,
      });
      await writeStep(account, 'AVAILABILITY', {
        timezone: 'Asia/Damascus',
        availability: [
          { dayOfWeek: 0, startMinute: 540, endMinute: 780 },
          { dayOfWeek: 0, startMinute: 900, endMinute: 1080 },
          { dayOfWeek: 1, startMinute: 630, endMinute: 1125 },
          { dayOfWeek: 4, startMinute: 540, endMinute: 1020 },
        ],
      });
      await useProviderSession(context, account);
      await seedLanguage(page, lang);
      if (theme === 'dark') await chooseDarkTheme(page, lang);
      else await page.goto('/provider/onboarding');
      for (const width of [320, 390, 430, 768, 1024, 1440]) {
        await page.setViewportSize({ width, height: width < 640 ? 844 : 1024 });
        await navigateWithinApp(page, '/provider/onboarding/WORK_AREA');
        await expect(
          page.getByTestId('service-area-map').locator('.leaflet-container'),
        ).toBeVisible();
        await expect
          .poll(() => page.getByTestId('service-area-map').locator('.leaflet-tile-loaded').count())
          .toBeGreaterThan(0);
        await recordRepairEvidence(page, testInfo, `map-${lang}-${theme}-${width}`, account, {
          lang,
          theme,
        });
        await navigateWithinApp(page, '/provider/onboarding/WORKING_HOURS');
        await expect(page.getByTestId('availability-summary-day-0')).toContainText('09:00–13:00');
        await expect(page.getByTestId('availability-summary-day-0')).toContainText('15:00–18:00');
        // Capture at the bottom too: a fixed-height shell's fullPage PNG does
        // not expand its internal scroller. This makes the new table visible.
        await page.getByTestId('availability-week-summary').scrollIntoViewIfNeeded();
        await recordRepairEvidence(page, testInfo, `hours-${lang}-${theme}-${width}`, account, {
          lang,
          theme,
        });
      }
      // 200% text/content zoom supplements the width matrix; it is labeled as
      // CSS zoom in provenance, not claimed to emulate browser chrome zoom.
      if (theme === 'light') {
        await page.setViewportSize({ width: 1440, height: 1200 });
        await page.evaluate(() => {
          document.documentElement.style.zoom = '2';
        });
        for (const [task, name] of [
          ['WORK_AREA', 'map'],
          ['WORKING_HOURS', 'hours'],
        ] as const) {
          await navigateWithinApp(page, `/provider/onboarding/${task}`);
          await page
            .getByTestId(name === 'map' ? 'service-area-map' : 'availability-week-summary')
            .scrollIntoViewIfNeeded();
          await recordRepairEvidence(page, testInfo, `${name}-${lang}-${theme}-zoom200`, account, {
            lang,
            theme,
            zoom: 2,
          });
        }
      }
    });
  }
}
