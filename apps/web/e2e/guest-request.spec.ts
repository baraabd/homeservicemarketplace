import { expect, test, type Page } from '@playwright/test';
import { SYRIAN_REQUEST } from './provider-market-fixtures';
import { intakeCopy } from '../src/app/features/request-intake/copy';
import { expectNoHorizontalPageOverflow, seedLanguage, stubApi } from './fixtures';
import { chooseWorkType } from './request-intake-helpers';

const services = [
  {
    id: 'wood',
    slug: 'custom-furniture',
    labelEn: 'Custom furniture',
    labelAr: 'تفصيل أثاث',
    isLeaf: true,
  },
  { id: 'pipes', slug: 'plumbing', labelEn: 'Plumbing', labelAr: 'سباكة', isLeaf: true },
];

async function prepare(page: Page, channel: 'email' | 'whatsapp' = 'email') {
  const restricted: string[] = [];
  const posts: string[] = [];
  let verified = false;
  // Playwright runs the last registered route first. Keep HTTPS API fixtures reachable in CI.
  await page.route('https://**/*', (r) => r.abort());
  await stubApi(page, { extra: { '/v1/services': { items: services } } });
  await page.route('**/v1/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const json = (data: unknown, status = 200) => route.fulfill({ json: data, status });
    if (!verified && /^\/v1\/(me|media|admin|provider)\//.test(path)) restricted.push(path);
    if (path === '/v1/auth/config')
      return json({ otpChannel: channel, whatsappAvailable: channel === 'whatsapp' });
    if (path === '/v1/auth/login' || path === '/v1/auth/register')
      return json(
        {
          otpRequired: true,
          challengeId: 'guest-test',
          channel,
          expiresInSeconds: 120,
          codeLength: 6,
        },
        path === '/v1/auth/register' ? 202 : 200,
      );
    if (path === '/v1/auth/verify-otp') {
      if (req.postDataJSON().code !== '654321')
        return json({ error: { code: 'AUTH_OTP_INVALID' } }, 400);
      verified = true;
      return json({ success: true });
    }
    if (path === '/v1/auth/session' && verified)
      return json({
        id: 'local-seeker',
        firstName: 'Sam',
        lastName: 'Customer',
        roles: ['customer'],
        permissions: [],
        email: 'test@example.com',
      });
    if (path === '/v1/me/requests/job-1/bids') return json({ items: [] });
    if (path === '/v1/me/requests/job-1')
      return json({
        ...SYRIAN_REQUEST,
        id: 'job-1',
        status: 'OPEN_FOR_BIDS',
        scheduleType: 'ASAP',
        addressSnapshot: { ...SYRIAN_REQUEST.location, label: 'Home', line1: 'Building 5' },
        activeBookingId: null,
        mediaUrls: [],
        updatedAt: SYRIAN_REQUEST.createdAt,
      });
    if (path === '/v1/me/requests' && req.method() === 'POST') {
      posts.push(req.postData()!);
      return posts.length === 1 ? route.abort('failed') : json({ id: 'job-1' }, 201);
    }
    return route.fallback();
  });
  return { restricted, posts };
}

test('guest draft survives reload, returns from OTP, and replays a lost response only after confirmation', async ({
  page,
}) => {
  const { restricted, posts } = await prepare(page);
  await page.goto('/select');
  await page.getByTestId('app-card-seeker').click();
  await page.getByText('Custom furniture', { exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('textarea').fill('Shelves for the study');
  await dialog.getByRole('button', { name: /Next Step/i }).click();
  const input = dialog.getByTestId('job-wizard-media-input');
  await input.setInputFiles({
    name: 'shelf.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64',
    ),
  });
  await dialog.getByTestId('job-wizard-next-location').click();
  await dialog.getByRole('textbox').first().fill('Building 5, Aleppo, Syria');
  const next = dialog.getByRole('button', { name: 'Continue to verification' });
  await next.click();
  await expect(page.getByTestId('guest-checkout')).toBeVisible();
  expect(restricted).toEqual([]);
  await page.reload();
  await page.getByTestId('resume-guest-request').click();
  await expect(dialog.getByRole('textbox').first()).toHaveValue('Building 5, Aleppo, Syria');
  await dialog.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(dialog.locator('img[alt="shelf.png"]')).toBeVisible();
  await dialog.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(dialog.locator('textarea')).toHaveValue('Shelves for the study');
  await dialog.getByRole('button', { name: /Next Step/i }).click();
  await dialog.getByRole('button', { name: /remove/i }).click();
  await dialog.getByTestId('job-wizard-next-location').click();
  await next.click();
  await dialog.getByText('Back to request').click();
  await next.click();
  await dialog.locator('input[type=email]').fill('test@example.com');
  await dialog.getByRole('button', { name: 'Log In', exact: true }).click();
  await dialog.getByTestId('otp-input').fill('012345');
  await dialog.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(dialog.getByRole('alert').first()).toBeVisible();
  expect(restricted).toEqual([]);
  await dialog.getByTestId('otp-input').fill('654321');
  await dialog.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(dialog.getByTestId('request-publication-account')).toContainText('Sam');
  expect(posts).toHaveLength(0);
  await dialog.getByRole('button', { name: /Confirm Job/ }).click();
  await expect(dialog.getByText('Delivery is unconfirmed')).toBeVisible();
  await page.reload();
  await page.getByTestId('resume-guest-request').click();
  await dialog.getByRole('button', { name: 'Try again' }).click();
  await expect(dialog.getByRole('heading', { name: /job posted/i })).toBeVisible();
  await dialog.getByRole('button', { name: 'Track request' }).click();
  await expect(page).toHaveURL(/\/home\/requests\/job-1\/bids$/);
  await expect(page.getByText('No bids yet')).toBeVisible();
  expect(posts).toHaveLength(2);
  expect(posts[0]).toBe(posts[1]);
  expect(JSON.parse(posts[0])).toMatchObject({
    categoryId: 'wood',
    description: 'Shelves for the study',
    manualAddress: { city: 'Aleppo' },
  });
});

test('Arabic guest can navigate dependent questions without a private API request', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const { restricted } = await prepare(page);
  await seedLanguage(page, 'ar');
  await page.goto('/explore');
  await page.getByText('سباكة', { exact: true }).click();
  const dialog = page.getByRole('dialog');
  const copy = intakeCopy.ar;
  const sheet = dialog.getByTestId('job-wizard-sheet');
  const workTypes = sheet.getByRole('group', { name: copy.intakeWorkType, exact: true });
  await expect(workTypes.getByRole('radio')).toHaveCount(7);
  const clipped = await sheet.evaluate((node) => {
    const bounds = node.getBoundingClientRect();
    return Array.from(node.querySelectorAll('#intake-work-type label'))
      .filter((card) => {
        const { left, right } = card.getBoundingClientRect();
        return (
          left < bounds.left - 1 ||
          right > bounds.right + 1 ||
          card.scrollWidth > card.clientWidth + 1
        );
      })
      .map((card) => card.textContent);
  });
  expect(clipped).toEqual([]);
  const project = workTypes.getByRole('radio', { name: 'مشروع أو تجهيز كامل', exact: true });
  await project.press('Space');
  await expect(project).toBeChecked();
  await expectNoHorizontalPageOverflow(page);
  await chooseWorkType(page, 'repair');
  await expect(project).not.toBeChecked();
  await dialog.getByRole('button', { name: copy.intakeStart, exact: true }).click();
  const faucet = dialog.getByRole('checkbox', { name: 'حنفية أو خلاط', exact: true });
  const mixer = dialog.getByRole('radio', { name: 'خلاط مطبخ', exact: true });
  const back = dialog.getByRole('button', { name: copy.intakePrevious, exact: true });
  await expect(faucet).toBeInViewport();
  await expect(sheet.locator('[data-question-id]')).toHaveCount(1);
  await expect(sheet.locator('[data-question-id]')).toHaveCSS('animation-name', 'none');
  await expect(sheet.locator('#intake-description')).toBeHidden();
  await expect(sheet.locator('#intake-work-type')).toBeHidden();
  await expect
    .poll(() =>
      dialog.evaluate((node) => {
        const sheet = node.querySelector('[data-testid="job-wizard-sheet"]')!;
        return Math.abs(node.clientHeight - sheet.clientHeight);
      }),
    )
    .toBeLessThanOrEqual(1);
  await faucet.check();
  await dialog.getByRole('button', { name: copy.intakeNext, exact: true }).click();
  await mixer.click();
  await expect(dialog.locator('fieldset[data-question-id="quantity"]')).toBeVisible();
  await back.click();
  await expect(mixer).toBeChecked();
  await back.click();
  await expect(faucet).toBeChecked();
  expect(restricted).toEqual([]);
});

test('guest can leave inline signup, return to the same draft and delete it', async ({ page }) => {
  const { restricted, posts } = await prepare(page);
  const dialog = await startRegistration(page);
  await expect(dialog.getByText('Create Account', { exact: true }).first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog.getByRole('textbox').first()).toHaveValue('Building 5, Aleppo, Syria');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('resume-guest-request')).toBeVisible();
  await page.getByRole('button', { name: 'Delete draft' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete draft' }).click();
  await expect(page.getByTestId('resume-guest-request')).toHaveCount(0);
  await page.reload();
  await expect(page.getByText('Custom furniture', { exact: true })).toBeVisible();
  await expect(page.getByTestId('resume-guest-request')).toHaveCount(0);
  expect(posts).toHaveLength(0);
  expect(restricted).toEqual([]);
});

async function disableStorage(page: Page) {
  await page.addInitScript(() =>
    Object.defineProperty(window, 'indexedDB', {
      get() {
        throw new Error('Storage disabled');
      },
    }),
  );
}

test('with storage disabled the form stays usable and reports the limitation', async ({ page }) => {
  await prepare(page);
  await disableStorage(page);
  await page.goto('/explore');
  await page.getByText('Custom furniture', { exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText(/Device storage unavailable/)).toBeVisible();
  await dialog.locator('textarea').fill('A new desk');
  await page.keyboard.press('Escape');
  await page.getByTestId('resume-guest-request').click();
  await expect(dialog.locator('textarea')).toHaveValue('A new desk');
});

async function openGuestLocation(page: Page) {
  await page.goto('/explore');
  await page.getByText('Custom furniture', { exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('textarea').fill('Corner shelves');
  await dialog.getByRole('button', { name: /Next Step/i }).click();
  await dialog.getByTestId('job-wizard-next-location').click();
  return dialog;
}

const mapChunk = '**/assets/JobLocationMap-*.js';
const verificationChunk = '**/assets/GuestCheckout-*.js';
const reverseLookup = 'https://nominatim.openstreetmap.org/reverse?**';

// Hold the request until the user can interact with the loading UI. On
// release, serve the unmodified production JS or the geocoder fixture.
async function holdRequest(page: Page, pattern: string) {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  let requested = false;
  await page.route(pattern, async (route) => {
    requested = true;
    await pending;
    await route.fallback();
  });
  return { release, requested: () => requested };
}

async function prepareGuestGPS(page: Page) {
  const state = await prepare(page);
  const context = page.context();
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: 36.2, longitude: 37.16 });
  await page.route(reverseLookup, (route) =>
    route.fulfill({
      json: {
        display_name: '12 Fixture Street, Aleppo, Syria',
        address: { city: 'Aleppo', country: 'Syria' },
      },
    }),
  );
  return state;
}

test('guest retains GPS and can go back while the map and verification load slowly', async ({
  page,
}) => {
  const { restricted, posts } = await prepareGuestGPS(page);
  await page.setViewportSize({ width: 393, height: 647 });
  const map = await holdRequest(page, mapChunk);
  const lookup = await holdRequest(page, reverseLookup);
  const verification = await holdRequest(page, verificationChunk);
  try {
    const dialog = await openGuestLocation(page);
    const locate = dialog.getByTestId('job-wizard-locate-me');
    const address = dialog.getByRole('textbox', { name: 'Address', exact: true });
    const next = dialog.getByRole('button', { name: 'Continue to verification' });
    await expect.poll(map.requested).toBe(true);
    await address.fill('Previous address, Damascus, Syria');
    await locate.click();
    await expect.poll(lookup.requested).toBe(true);
    await expect(address).toHaveValue('');
    await expect(next).toBeDisabled();
    lookup.release();
    await expect(address).toHaveValue(/Fixture Street/);
    map.release();
    await expect(dialog.locator('.job-wizard-pin')).toBeVisible();
    await next.click();
    await expect.poll(verification.requested).toBe(true);
    await expect(dialog.getByText('Loading the page…')).toHaveCount(0);
    const back = dialog.getByRole('button', { name: 'Back to request', exact: true });
    await expect(back).toBeInViewport();
    await back.click();
    await expect(address).toHaveValue(/Fixture Street/);
    await expect(locate).toHaveAccessibleName('Location captured');
    verification.release();
    await next.click();
    await expect(page.getByTestId('guest-checkout')).toBeVisible();
    expect(posts).toEqual([]);
    expect(restricted).toEqual([]);
  } finally {
    map.release();
    lookup.release();
    verification.release();
  }
});

test('a failed map download still allows GPS and manual address entry', async ({ page }) => {
  const { restricted, posts } = await prepareGuestGPS(page);
  await page.route(mapChunk, (route) => route.abort('failed'), { times: 1 });
  const dialog = await openGuestLocation(page);
  await expect(dialog.getByRole('alert')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Try again' })).toBeEnabled();
  await dialog.getByTestId('job-wizard-locate-me').click();
  const address = dialog.getByRole('textbox', { name: 'Address', exact: true });
  await expect(address).toHaveValue(/Fixture Street/);
  // The geocoded label expands to its full editable value on focus.
  await address.focus();
  await expect(address).toHaveValue('12 Fixture Street, Aleppo, Syria');
  await address.fill('Building 5, Aleppo, Syria');
  await dialog.getByRole('button', { name: 'Try again' }).click();
  await expect(dialog.locator('.job-wizard-pin')).toBeVisible();
  await address.focus();
  await expect(address).toHaveValue('Building 5, Aleppo, Syria');
  await dialog.getByRole('button', { name: 'Continue to verification' }).click();
  await expect(page.getByTestId('guest-checkout')).toBeVisible();
  expect(posts).toEqual([]);
  expect(restricted).toEqual([]);
});

test('a failed verification download leaves a way back to the guest address', async ({ page }) => {
  const { restricted, posts } = await prepare(page);
  await page.route(verificationChunk, (route) => route.abort('failed'), { times: 1 });
  const dialog = await openGuestLocation(page);
  const address = dialog.getByRole('textbox', { name: 'Address', exact: true });
  await address.fill('Building 5, Aleppo, Syria');
  await dialog.getByRole('button', { name: 'Continue to verification' }).click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await dialog.getByRole('button', { name: 'Back to request', exact: true }).click();
  await expect(address).toHaveValue('Building 5, Aleppo, Syria');
  await dialog.getByRole('button', { name: 'Continue to verification' }).click();
  // Some engines cache a failed import until the document is reloaded.
  const retry = dialog.getByRole('button', { name: 'Try again' });
  const checkout = page.getByTestId('guest-checkout');
  await expect(retry.or(checkout)).toBeVisible();
  if (await retry.isVisible()) await retry.click();
  await expect(checkout).toBeVisible();
  expect(posts).toEqual([]);
  expect(restricted).toEqual([]);
});

test('after two failed verification downloads a reload restores the saved pin and address', async ({
  page,
}) => {
  const { restricted, posts } = await prepareGuestGPS(page);
  await page.route(verificationChunk, (route) => route.abort('failed'), { times: 2 });
  const dialog = await openGuestLocation(page);
  const address = dialog.getByRole('textbox', { name: 'Address', exact: true });
  const next = dialog.getByRole('button', { name: 'Continue to verification' });
  await dialog.getByTestId('job-wizard-locate-me').click();
  await expect(address).toHaveValue(/Fixture Street/);
  await next.click();
  const retry = dialog.getByRole('button', { name: 'Try again' });
  await retry.click();
  const reload = dialog.getByRole('button', { name: 'Save draft and reload' });
  await expect(reload).toBeVisible();
  await expect(retry).toHaveCount(0);
  await reload.click();
  await page.getByTestId('resume-guest-request').click();
  await expect(address).toHaveValue(/Fixture Street/);
  await expect(dialog.getByTestId('job-wizard-locate-me')).toHaveAccessibleName(
    'Location captured',
  );
  await next.click();
  await expect(page.getByTestId('guest-checkout')).toBeVisible();
  expect(posts).toEqual([]);
  expect(restricted).toEqual([]);
});

test('failed signup retries cannot reload an unsaved guest request', async ({ page }) => {
  const { restricted, posts } = await prepare(page);
  await disableStorage(page);
  await page.route('**/assets/SignUpFlow-*.js', (route) => route.abort('failed'), { times: 2 });
  const dialog = await startRegistration(page);
  await dialog.getByRole('button', { name: 'Try again' }).click();
  await dialog.getByRole('button', { name: 'Save draft and reload' }).click();
  await expect(dialog.getByText(/Could not save your draft/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Back to sign in' }).click();
  await dialog.getByRole('button', { name: 'Back to request', exact: true }).click();
  await expect(dialog.getByRole('textbox').first()).toHaveValue('Building 5, Aleppo, Syria');
  expect(posts).toEqual([]);
  expect(restricted).toEqual([]);
});

async function startRegistration(page: Page) {
  const dialog = await openGuestLocation(page);
  await dialog.getByRole('textbox').first().fill('Building 5, Aleppo, Syria');
  await dialog.getByRole('button', { name: 'Continue to verification' }).click();
  await dialog.getByRole('button', { name: /New to BAmrak/ }).click();
  return dialog;
}

test('guest signup rechecks available methods after a WhatsApp login challenge', async ({
  page,
}) => {
  const { posts, restricted } = await prepare(page, 'whatsapp');
  const dialog = await openGuestLocation(page);
  await dialog.getByRole('textbox').first().fill('Building 5, Aleppo, Syria');
  await dialog.getByRole('button', { name: 'Continue to verification' }).click();
  await dialog.locator('input[type=tel]').fill('+963944123456');
  await dialog.getByRole('button', { name: 'Send verification code', exact: true }).click();
  await expect(dialog.getByTestId('otp-input')).toBeVisible();
  await page.route('**/v1/auth/config', (route) =>
    route.fulfill({ json: { loginMode: 'both', otpChannel: 'email', whatsappAvailable: false } }),
  );
  await dialog.getByRole('button', { name: /New to BAmrak/ }).click();
  await expect(dialog.getByTestId('auth-channel-email')).toBeVisible();
  await expect(dialog.locator('input[type=tel]')).toHaveCount(0);
  await expect(dialog.getByTestId('change-otp-channel')).toHaveCount(0);
  await dialog.getByRole('textbox', { name: 'Full Name' }).fill('Sam Customer');
  await dialog.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(dialog.locator('input[type=email]')).toBeVisible();
  expect(posts).toEqual([]);
  expect(restricted).toEqual([]);
});

test('WhatsApp registration returns to confirmation and keeps the draft private to the verified account', async ({
  page,
}) => {
  const { posts, restricted } = await prepare(page, 'whatsapp');
  const dialog = await startRegistration(page);
  await dialog.locator('input[type=text]').first().fill('Sam Customer');
  await dialog.locator('input[type=tel]').fill('+963944123456');
  await dialog.getByRole('button', { name: 'Next', exact: true }).click();
  const create = dialog.getByRole('button', { name: 'Create Account', exact: true });
  await expect(create).toBeDisabled();
  await dialog.getByRole('checkbox').check();
  await create.click();
  await dialog.getByTestId('otp-input').fill('654321');
  await dialog.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(dialog.getByTestId('request-publication-account')).toContainText('Sam');
  await expect(dialog.getByRole('textbox').first()).toHaveValue('Building 5, Aleppo, Syria');
  expect(restricted).toEqual([]);
  expect(posts).toHaveLength(0);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('resume-guest-request')).toBeVisible();
  await page.route('**/v1/auth/session', (route) =>
    route.fulfill({ json: { id: 'another-account', roles: ['customer'], permissions: [] } }),
  );
  await page.reload();
  await expect(page).toHaveURL(/\/home$/);
  await expect(page.getByTestId('resume-guest-request')).toHaveCount(0);
  await expect(page.getByText('Corner shelves')).toHaveCount(0);
});
