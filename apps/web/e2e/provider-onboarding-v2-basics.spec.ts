import type { ProviderVerificationCase } from '@homeservicemarketplace/contracts';
import { expect, test, type Page } from '@playwright/test';
import { assertFontsReady, serveVendoredAssets } from './prototype-assets';

import {
  expectNoHorizontalPageOverflow,
  expectVisibleFocusIndicator,
  htmlLangDir,
  seedLanguage,
  stubApi,
} from './fixtures';

// Sprint 9B.17 — V2 Task 1 in a real browser.
//
// The component suite covers behaviour against a DOM shim. This layer exists
// for the two things that shim cannot do:
//
//   1. RUN THE CANVAS. The image pipeline decodes, rotates, crops and
//      re-encodes through a real 2D context. happy-dom has no encoder, so
//      outside a browser that code is only ever mocked — and an avatar
//      pipeline nobody has actually executed is not one you can ship.
//   2. MEASURE. Overflow at 320px, 44x44 targets and focus visibility are
//      properties of a layout engine.

const FLAG_KEY = 'hsm.ff.providerOnboardingV2';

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

const HUB = {
  tasks: [
    {
      id: 'BASICS_IDENTITY',
      group: 'BASICS',
      status: 'AVAILABLE',
      title: 'البيانات الأساسية',
      description: 'الاسم، رقم الهاتف، والصورة الشخصية',
    },
  ],
  progress: { complete: 0, total: 6 },
  nextAction: { kind: 'COMPLETE_TASK', taskId: 'BASICS_IDENTITY' },
  status: 'DRAFT',
};

const draft = (over: Record<string, unknown> = {}) => ({
  state: 'DRAFT',
  currentStep: 'PROVIDER_TYPE',
  steps: [],
  completedSteps: [],
  percentComplete: 0,
  nextAction: { kind: 'COMPLETE_STEP', step: 'PROVIDER_TYPE' },
  complete: false,
  missing: [],
  version: 3,
  policyVersion: 'sprint-08',
  lastSavedAt: null,
  editable: true,
  data: {
    providerType: null,
    legalBusinessName: null,
    displayName: 'Pat Provider',
    profileImageUrl: null,
    phoneNumber: null,
    ...((over.data as Record<string, unknown>) ?? {}),
  },
  ...over,
});

/** A real 1x1 PNG. Playwright hands it to the file input as actual bytes, so
 *  the canvas pipeline decodes and re-encodes something genuine. */
const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

interface Recorded {
  presigns: Array<Record<string, unknown>>;
  puts: number;
  finalizes: Array<Record<string, unknown>>;
  removes: number;
  patches: Array<{ url: string; body: Record<string, unknown> }>;
}

async function openTask(
  page: Page,
  options: {
    lang?: 'en' | 'ar';
    draftOver?: Record<string, unknown>;
    reviewField?: 'phoneNumber';
    waitForForm?: boolean;
  } = {},
): Promise<Recorded> {
  const recorded: Recorded = { presigns: [], puts: 0, finalizes: [], removes: 0, patches: [] };
  const assets = await serveVendoredAssets(page);

  await page.addInitScript(
    ([key, value]) => window.localStorage.setItem(key as string, value as string),
    [FLAG_KEY, 'true'],
  );
  await seedLanguage(page, options.lang ?? 'en');

  await stubApi(page, {
    me: PROVIDER_ME,
    extra: {
      '/me/provider/onboarding/hub': HUB,
      '/me/provider/capabilities': {
        allowed: ['MANAGE_VERIFICATION', 'COMPLETE_ONBOARDING'],
        primaryReason: 'ONBOARDING_INCOMPLETE',
      },
      '/me/provider/verification/case': { case: null },
    },
  });

  // Routed BEFORE the catch-all stub's patterns are consulted, because
  // page.route matches most-recently-added first.
  await page.route('**/v1/me/provider/onboarding/**', async (route) => {
    const url = route.request().url();
    const method = route.request().method();
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

    // The hub lives under the same prefix, and this handler is registered
    // AFTER stubApi so it wins the match. Answering it with a draft would
    // leave the hub with no tasks, the task route with nothing to render, and
    // a failure that looks like the form is broken.
    if (url.includes('/onboarding/hub')) return json(HUB);
    if (url.includes('/avatar/remove')) {
      recorded.removes += 1;
      return json(draft({ ...options.draftOver, data: { profileImageUrl: null } }));
    }
    if (url.includes('/onboarding/avatar')) {
      recorded.finalizes.push(JSON.parse(route.request().postData() ?? '{}'));
      return json(
        draft({
          ...options.draftOver,
          data: { profileImageUrl: 'https://cdn.test/avatars/ref/new.jpg' },
        }),
      );
    }
    if (url.includes('/onboarding/steps/')) {
      recorded.patches.push({ url, body: JSON.parse(route.request().postData() ?? '{}') });
      return json(draft(options.draftOver));
    }
    if (url.includes('/onboarding/draft') && method === 'GET') {
      return json(draft(options.draftOver));
    }
    return json(draft(options.draftOver));
  });

  await page.route('**/v1/media/presigned-url', async (route) => {
    // Keep the synthetic storage endpoint on the API origin in the served
    // production bundle, including its enforced CSP and custom local builds.
    const apiOrigin = new URL(route.request().url()).origin;
    recorded.presigns.push(JSON.parse(route.request().postData() ?? '{}'));
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        items: [
          {
            uploadUrl: `${apiOrigin}/v1/media/uploads/avatars/ref/new.jpg?sig=x`,
            fileUrl: `${apiOrigin}/v1/media/files/avatars/ref/new.jpg`,
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
          },
        ],
      }),
    });
  });

  await page.route('**/v1/media/uploads/**', async (route) => {
    recorded.puts += 1;
    return route.fulfill({ status: 204, body: '' });
  });

  await page.goto(
    `/provider/onboarding/BASICS_IDENTITY${options.reviewField ? `?reviewField=${options.reviewField}` : ''}`,
    { waitUntil: 'domcontentloaded' },
  );
  await expect(page.getByTestId('task-screen-BASICS_IDENTITY')).toBeVisible();
  if (options.waitForForm !== false) {
    await expect(page.getByTestId('basics-task')).toBeVisible();
  }
  await assertFontsReady(page);
  expect(assets.missing).toEqual([]);
  return recorded;
}

test.describe('task 1 — deferred form loading', () => {
  for (const lang of ['en', 'ar'] as const) {
    test(`${lang}: the shell stays usable while the form loads, then a phone correction receives focus`, async ({
      page,
    }) => {
      let releaseForm!: () => void;
      const formReady = new Promise<void>((resolve) => {
        releaseForm = resolve;
      });
      let formRequested = false;
      await page.route('**/assets/BasicsTaskScreen-*.js', async (route) => {
        formRequested = true;
        await formReady;
        await route.continue();
      });

      try {
        const rec = await openTask(page, {
          lang,
          reviewField: 'phoneNumber',
          waitForForm: false,
        });
        await expect
          .poll(() => formRequested, { message: 'the task must be a deferred module' })
          .toBe(true);
        await expect(
          page.getByText(lang === 'ar' ? 'جارٍ تحميل بياناتك…' : 'Loading your details…'),
        ).toBeAttached();
        await expect(page.getByTestId('task-back-to-tasks')).toBeEnabled();
        await expect(page.getByTestId('field-phoneNumber')).toHaveCount(0);
        await expectNoHorizontalPageOverflow(page);

        releaseForm();
        await expect(page.getByTestId('field-phoneNumber')).toBeFocused();
        await expect(page.getByTestId('field-phoneNumber')).toHaveValue('');
        expect(rec.patches).toEqual([]);
        await expectVisibleFocusIndicator(page.getByTestId('field-phoneNumber'), 'phone');
      } finally {
        releaseForm();
      }
    });

    test(`${lang}: a failed form chunk offers reload and keeps the task exit available`, async ({
      page,
    }) => {
      await page.route('**/assets/BasicsTaskScreen-*.js', (route) => route.abort('failed'));
      const rec = await openTask(page, { lang, waitForForm: false });
      await expect(
        page.getByRole('button', {
          name: lang === 'ar' ? 'إعادة تحميل الصفحة' : 'Reload page',
          exact: true,
        }),
      ).toBeVisible();
      await expect(page.getByTestId('basics-task')).toHaveCount(0);
      await expect(page.getByTestId('task-back-to-tasks')).toBeEnabled();
      await expectNoHorizontalPageOverflow(page);
      expect(rec.patches).toEqual([]);

      await page.getByTestId('task-back-to-tasks').click();
      await expect(page).toHaveURL(/\/provider\/onboarding$/);
    });
  }
});

test.describe('task 1 — what it must not ask', () => {
  test('has no image URL input, and shows no URL to paste into', async ({ page }) => {
    await openTask(page);

    await expect(page.locator('input[type="url"]')).toHaveCount(0);
    const body = (await page.getByTestId('basics-task').textContent()) ?? '';
    expect(body).not.toMatch(/https?:\/\//);
  });

  test('asks for no address of any kind', async ({ page }) => {
    await openTask(page);
    const body = (await page.getByTestId('basics-task').textContent()) ?? '';
    for (const word of [/street/i, /address/i, /postcode/i, /zip/i]) {
      expect(body).not.toMatch(word);
    }
  });

  test('does not demand phone verification, and offers no way to fake it', async ({ page }) => {
    await openTask(page);

    // Sprint 09B.29 Phase 5A — the sentence is the phone field's HINT now
    // rather than a paragraph beside it, which is where the approved screen
    // puts it. The assertion is STRONGER than the test id it replaces: the
    // sentence must be on screen AND programmatically attached to the input it
    // qualifies, so a screen-reader user hears it on reaching the field
    // instead of it being prose that merely sits nearby.
    const note = page.getByText(/The calling code is added for you/);
    await expect(note).toBeVisible();

    const noteId = await note.getAttribute('id');
    expect(noteId, 'the hint needs an id to be referenced by').toBeTruthy();
    await expect(page.getByTestId('field-phoneNumber')).toHaveAttribute(
      'aria-describedby',
      new RegExp(noteId!),
    );

    await expect(page.getByRole('button', { name: /verify/i })).toHaveCount(0);
  });
});

test.describe('task 1 — the questions ruling C1 removed', () => {
  // SUPERSEDED CONTRACT, recorded rather than deleted.
  //
  // These two tests asserted that the screen asked for a provider type, warned
  // before changing it, and asked a business for a registered name. They were
  // correct for the Sprint 9B.17 design.
  //
  // Ruling C1 supersedes them: providerType is a SERVER-side default, and the
  // business path belongs to a later approved surface.
  //
  // What replaces them is stricter: the old tests proved the controls worked
  // when shown, these prove they cannot be reached at all, for either stored
  // provider type, on the real route.
  test('offers no provider-type control and no business name, whatever the stored type is', async ({
    page,
  }) => {
    await openTask(page, { draftOver: { data: { providerType: 'INDIVIDUAL' } } });
    await expect(page.getByTestId('field-legalBusinessName')).toHaveCount(0);
    await expect(page.getByTestId('provider-type-INDIVIDUAL')).toHaveCount(0);
    await expect(page.getByTestId('provider-type-BUSINESS')).toHaveCount(0);
    await expect(page.getByTestId('provider-type-change-dialog')).toHaveCount(0);

    // A provider already stored as BUSINESS keeps that value server-side; the
    // screen simply stops asking. Nothing is deleted and nothing is re-asked.
    await openTask(page, {
      draftOver: { data: { providerType: 'BUSINESS', legalBusinessName: 'ACME' } },
    });
    await expect(page.getByTestId('field-legalBusinessName')).toHaveCount(0);
    await expect(page.getByTestId('provider-type-BUSINESS')).toHaveCount(0);
  });

  test('writes nothing to the PROVIDER_TYPE step from this screen', async ({ page }) => {
    const rec = await openTask(page, { draftOver: { data: { providerType: 'INDIVIDUAL' } } });

    await page.getByTestId('field-displayName').fill('Ahmad Fatal');
    await page.getByTestId('field-displayName').blur();
    await expect.poll(() => rec.patches.length).toBeGreaterThan(0);

    // Every write from task 1 belongs to IDENTITY now that the type question
    // has moved server-side.
    expect(rec.patches.every((patch) => patch.url.includes('/steps/IDENTITY'))).toBe(true);
    expect(rec.patches.some((patch) => patch.url.includes('/steps/PROVIDER_TYPE'))).toBe(false);
  });
});

test.describe('task 1 — the photo, through a real canvas', () => {
  test('processes, uploads and FINALIZES a genuine PNG', async ({ page }) => {
    const rec = await openTask(page);

    await page.getByTestId('avatar-input-gallery').setInputFiles({
      name: 'me.png',
      mimeType: 'image/png',
      buffer: PNG_BYTES,
    });

    await expect.poll(() => rec.finalizes.length, { timeout: 15_000 }).toBe(1);

    // Presigned for the AVATAR purpose, and re-encoded to JPEG by the canvas
    // before upload — so what lands is one predictable format regardless of
    // what the phone produced.
    expect(rec.presigns[0].purpose).toBe('avatar');
    const item = (rec.presigns[0].items as Array<{ contentType: string }>)[0];
    expect(item.contentType).toBe('image/jpeg');

    expect(rec.puts).toBe(1);
    // A KEY, never a URL, and carrying the version handshake.
    expect(rec.finalizes[0].key).toBe('avatars/ref/new.jpg');
    expect(rec.finalizes[0].version).toBe(3);

    await expect(page.getByTestId('avatar-preview-image')).toBeVisible();
  });

  test('offers rotate once a photo is picked, and re-uploads the turned image', async ({
    page,
  }) => {
    const rec = await openTask(page);

    await page.getByTestId('avatar-input-gallery').setInputFiles({
      name: 'me.png',
      mimeType: 'image/png',
      buffer: PNG_BYTES,
    });
    await expect.poll(() => rec.finalizes.length, { timeout: 15_000 }).toBe(1);

    await page.getByTestId('avatar-rotate').click();
    await expect.poll(() => rec.finalizes.length, { timeout: 15_000 }).toBe(2);
    // Re-presigned rather than re-using an expiring URL.
    expect(rec.presigns).toHaveLength(2);
  });

  test('removes a stored photo through the versioned endpoint', async ({ page }) => {
    const rec = await openTask(page, {
      draftOver: { data: { profileImageUrl: 'https://cdn.test/avatars/ref/old.jpg' } },
    });

    await page.getByTestId('avatar-remove').click();
    await expect.poll(() => rec.removes).toBe(1);
  });
});

async function stubIdentityStorageOutage(page: Page) {
  const slot = { kind: 'INDIVIDUAL_IDENTITY', serviceCategoryId: null } as const;
  const now = new Date().toISOString();
  const current: ProviderVerificationCase = {
    id: 'case-1',
    state: 'DRAFT',
    policyVersion: 'v1',
    createdAt: now,
    updatedAt: now,
    submittedAt: null,
    verificationRequired: true,
    requirements: [slot],
    documents: [],
    latestDecision: null,
    availableActions: ['submit'],
  };
  const assetId = 'private-1';
  const base = '**/v1/me/provider/verification/evidence';
  const attempts: Array<Buffer | null> = [];
  await page.route('**/v1/me/provider/verification/case', (route) =>
    route.fulfill({ json: { case: current } }),
  );
  await page.route(`${base}/prepare`, (route) => {
    expect(route.request().postDataJSON()).toMatchObject({
      ...slot,
      declaredMimeType: 'image/png',
    });
    return route.fulfill({
      json: {
        assetId,
        maxBytes: 10485760,
        expiresAt: '2099-01-01T00:00:00Z',
        created: !attempts.length,
      },
    });
  });
  await page.route(`${base}/${assetId}/content`, (route) => {
    expect(route.request().method()).toBe('PUT');
    attempts.push(route.request().postDataBuffer());
    if (attempts.length === 1) {
      return route.fulfill({
        status: 503,
        json: {
          error: {
            code: 'DEPENDENCY_UNAVAILABLE',
            details: { reason: 'MEDIA_STORAGE_UNAVAILABLE' },
          },
        },
      });
    }
    return route.fulfill({
      json: { assetId, sizeBytes: PNG_BYTES.length, detectedMimeType: 'image/png' },
    });
  });
  await page.route(`${base}/${assetId}/finalize`, (route) => {
    current.documents.push({
      ...slot,
      id: 'id-1',
      scanState: 'PENDING',
      uploadedAt: now,
      superseded: false,
    });
    return route.fulfill({
      json: { ...slot, assetId, documentId: 'id-1', scanState: 'PENDING', created: true },
    });
  });
  return { current, attempts };
}

// Both entry points must recover from a failed private PUT without requiring
// another file selection. The same case survives navigation and a full reload.
for (const source of ['basics', 'verification'] as const) {
  test(`Arabic identity upload from ${source} retries a 503 once and stays attached`, async ({
    page,
  }) => {
    const pageErrors: Error[] = [];
    page.on('pageerror', (error) => pageErrors.push(error));
    const recorded = await openTask(page, { lang: 'ar' });
    await expect(page.getByTestId('identity-choose-file')).toBeVisible();

    const { current, attempts } = await stubIdentityStorageOutage(page);

    if (source === 'verification') await page.goto('/provider/verification');
    const choose =
      source === 'basics'
        ? page.getByTestId('identity-choose-file')
        : page.getByRole('button', { name: 'إضافة مستند' });
    const [picker] = await Promise.all([page.waitForEvent('filechooser'), choose.click()]);
    await picker.setFiles({ name: 'test.png', mimeType: 'image/png', buffer: PNG_BYTES });
    const error = page.getByTestId('verification-error');
    await expect(error).toContainText('خدمة رفع المستندات غير متاحة');
    await expectNoHorizontalPageOverflow(page);
    expect(attempts).toHaveLength(1);
    expect(current.documents).toHaveLength(0);

    const retry = error.getByRole('button', { name: 'أعد المحاولة' });
    await expect(retry).toBeEnabled();
    expect((await retry.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await retry.click();
    await expect(error).toHaveCount(0);
    if (source === 'basics') {
      await expect(page.getByTestId('identity-status')).toContainText('بانتظار الفحص الأمني');
      await expect(page.locator('[data-status="upload-failed"]')).toHaveCount(0);
      await page.goto('/provider/verification');
    }
    await expect(page.getByTestId('verification-SCANNING')).toBeVisible();
    await expect(page.getByTestId('document-id-1')).toHaveAttribute('data-scan', 'PENDING');
    await expect(page.getByTestId('verification-requirements')).toHaveCount(0);
    await expect(page.locator('input[type="file"]')).toHaveCount(0);
    await expectNoHorizontalPageOverflow(page);

    current.documents[0].scanState = 'CLEAN';
    await page.reload();
    await expect(page.getByTestId('verification-READY_TO_SUBMIT')).toBeVisible();
    await expect(page.getByRole('button', { name: 'إرسال للمراجعة' })).toBeEnabled();
    await expect(page.getByRole('button', { name: 'إضافة مستند' })).toHaveCount(0);
    await page.goto('/provider/onboarding/BASICS_IDENTITY');
    await expect(page.getByTestId('identity-status')).toContainText('اجتازت الفحص الأمني');
    await expect(page.getByTestId('identity-choose-file')).toHaveCount(0);
    await expect(page.getByTestId('identity-replace')).toBeEnabled();
    await expectNoHorizontalPageOverflow(page);

    expect(attempts).toEqual([PNG_BYTES, PNG_BYTES]);
    expect(current.documents).toHaveLength(1);
    expect(recorded.presigns).toHaveLength(0);
    expect(recorded.puts).toBe(0);
    expect(pageErrors).toEqual([]);
  });
}

test.describe('task 1 — geometry and keyboard', () => {
  test('Arabic country selection adds its calling code and saves localized national digits', async ({
    page,
  }) => {
    const rec = await openTask(page, { lang: 'ar' });
    const country = page.getByTestId('dial-code-select');
    await country.selectOption('SY');
    await expect(country).toHaveValue('SY');
    await expect(page.getByTestId('selected-country-flag')).toHaveAttribute('data-country', 'SY');
    const number = page.getByTestId('field-phoneNumber');
    await expect(number.locator('..')).toContainText('+963');
    await number.fill('٠٩١٢٣٤٥٦٧٨');
    await number.blur();
    await expect.poll(() => rec.patches.at(-1)?.body.phoneNumber).toBe('+963912345678');
    await expectNoHorizontalPageOverflow(page);
  });

  test('a verified sign-in phone remains read-only in a different work country', async ({
    page,
  }) => {
    const rec = await openTask(page, {
      lang: 'ar',
      draftOver: {
        data: { phoneNumber: '+46701234567', phoneVerified: true, serviceAreaCountryCode: 'SY' },
      },
    });
    await expect(page.getByTestId('field-phoneNumber')).toHaveValue('+46701234567');
    await expect(page.getByTestId('field-phoneNumber')).toHaveAttribute('readonly');
    await expect(page.getByTestId('selected-country-flag')).toHaveAttribute('data-country', 'SE');
    await expect(page.getByTestId('dial-code-select')).toHaveCount(0);
    expect(rec.patches).toEqual([]);
  });

  for (const width of [320, 430]) {
    test(`${width}px: no horizontal overflow and 44x44 controls`, async ({ page }) => {
      await page.setViewportSize({ width, height: 780 });
      await openTask(page);

      await expectNoHorizontalPageOverflow(page);

      // Camera and gallery are both direct actions, including before the first upload.
      for (const testId of [
        'field-displayName',
        'dial-code-select',
        'field-phoneNumber',
        'avatar-take-photo',
        'avatar-choose-file',
        'identity-take-photo',
        'identity-choose-file',
      ]) {
        await expect(page.getByTestId(testId)).toBeVisible();
        const box = (await page.getByTestId(testId).boundingBox())!;
        expect(box.height, `${testId} is too short`).toBeGreaterThanOrEqual(44);
      }
    });
  }

  test('every input is reachable and shows focus', async ({ page }) => {
    await openTask(page);
    await expectVisibleFocusIndicator(page.getByTestId('field-displayName'), 'display name');
    await expectVisibleFocusIndicator(page.getByTestId('field-phoneNumber'), 'phone');
  });

  test('a malformed phone is reported inline and not sent', async ({ page }) => {
    const rec = await openTask(page);

    await page.getByTestId('field-phoneNumber').fill('12345');
    await page.getByTestId('field-displayName').click();

    await expect(
      page.getByText('Choose your phone country and enter the complete number.'),
    ).toBeVisible();
    expect(rec.patches.filter((p) => 'phoneNumber' in p.body)).toHaveLength(0);
  });

  test('a valid phone saves on blur', async ({ page }) => {
    const rec = await openTask(page);

    await page.getByTestId('field-phoneNumber').fill('+963912345678');
    await page.getByTestId('field-displayName').click();

    await expect.poll(() => rec.patches.filter((p) => 'phoneNumber' in p.body).length).toBe(1);
  });
});

test.describe('task 1 — Arabic', () => {
  test('renders Arabic in an RTL document without overflow', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 780 });
    await openTask(page, { lang: 'ar' });

    expect(await htmlLangDir(page)).toEqual({ lang: 'ar', dir: 'rtl' });
    // Was the provider-type legend, which ruling C1 removed. Asserts instead
    // on copy the approved screen actually shows.
    await expect(page.getByTestId('basics-task')).toContainText('الاسم الذي يراه العملاء');
    await expect(page.getByTestId('basics-task')).not.toContainText('Name customers see');
    await expectNoHorizontalPageOverflow(page);
  });
});

for (const lang of ['en', 'ar'] as const) {
  test(`${lang}: both photo cards open the intended native camera or gallery chooser`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 740 });
    const recorded = await openTask(page, { lang });
    await expect(page.getByTestId('identity-take-photo')).toBeVisible();
    await expectNoHorizontalPageOverflow(page);
    for (const purpose of ['avatar', 'identity']) {
      for (const action of ['take-photo', 'choose-file']) {
        const button = page.getByTestId(`${purpose}-${action}`);
        await expectVisibleFocusIndicator(button, `${purpose} ${action}`);
        const [picker] = await Promise.all([page.waitForEvent('filechooser'), button.click()]);
        const camera = action === 'take-photo';
        expect(await picker.element().getAttribute('data-testid')).toBe(
          `${purpose}-input-${camera ? 'camera' : 'gallery'}`,
        );
        expect(await picker.element().getAttribute('capture')).toBe(
          camera ? (purpose === 'avatar' ? 'user' : 'environment') : null,
        );
        await picker.setFiles([]);
      }
    }
    expect(recorded.presigns).toHaveLength(0);
  });
}
