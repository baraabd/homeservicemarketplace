import { randomUUID } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { PNG } from 'pngjs';
import { SERVICE_SPECIALTIES, type IntakeAnswerValue } from '@homeservicemarketplace/contracts';
import { expect, test, type BrowserContext, type Page, type TestInfo } from '@playwright/test';
import type {
  CreateServiceRequestRequest,
  IntakeAiResult,
  IntakeQuestion,
  IntakeSessionView,
  ServiceRequestSummary,
} from '@homeservicemarketplace/contracts';
import { seedLanguage, expectNoHorizontalPageOverflow } from './fixtures';
import { LEGAL_ACCEPTANCE } from './legal-acceptance';
import { api, newJar, otpFor, REAL_API, type Jar } from './real-api';
import { serveVendoredAssets } from './prototype-assets';
import { chooseWorkType, completeMediaStep, openIntakeSection } from './request-intake-helpers';

type Lang = 'en' | 'ar';
const ROOT = '/v1/me/request-intakes';
const copy = {
  en: {
    service: 'Plumbing and sanitary installations',
    dialog: 'Post Job',
    start: 'Start guided questions',
    resume: 'Resume draft',
    workType: 'What would you like done?',
    description: 'What would you like repaired, and what have you noticed?',
    showAll: 'Show all questions',
    unknown: 'I don’t know',
    saved: 'Answers saved',
    assist: 'Help me describe this with AI',
    guided: 'Guided questions',
    review: 'Review request description',
    confirm: 'Confirm description and continue',
    publish: 'Confirm Job · Post Now',
    success: 'Job Posted! 🎉',
    cancel: 'Cancel',
  },
  ar: {
    service: 'التمديدات الصحية',
    dialog: 'نشر طلب',
    start: 'ابدأ الأسئلة الموجهة',
    resume: 'استكمال المسودة',
    workType: 'ما العمل المطلوب؟',
    description: 'ما الذي تريد إصلاحه؟ وما الأعراض التي لاحظتها؟',
    showAll: 'إظهار جميع الأسئلة',
    unknown: 'لا أعرف',
    saved: 'تم حفظ الإجابات',
    assist: 'ساعدني في الوصف بالذكاء الاصطناعي',
    guided: 'أسئلة موجهة',
    review: 'مراجعة وصف الطلب',
    confirm: 'تأكيد الوصف والمتابعة',
    publish: 'تأكيد الطلب · نشر الآن',
    success: 'تم نشر الطلب! 🎉',
    cancel: 'إلغاء',
  },
} as const;

// Run only with the real-service harness. Fonts and map tiles are deterministic
// presentation fixtures; authentication, draft, request and media API responses
// are never substituted. No direct database writes or credentials in traces.
test.use({ trace: 'off', video: 'off' });
test.setTimeout(120_000);

async function customer(
  context: BrowserContext,
  page: Page,
  lang: Lang,
): Promise<{ jar: Jar; addressId: string }> {
  expect(REAL_API, 'A real API origin is required').toBeTruthy();
  const jar = newJar();
  const email = `intake-${lang}-${randomUUID()}@itest.local`;
  const registration = await api<{ challengeId: string }>(jar, '/v1/auth/register', {
    method: 'POST',
    body: {
      email,
      password: `Intake-${randomUUID()}-Aa1!`,
      firstName: 'Intake',
      lastName: 'Customer',
      legalAcceptance: { ...LEGAL_ACCEPTANCE, locale: lang },
    },
  });
  expect(registration.status, 'Real customer registration').toBe(202);
  const verified = await api(jar, '/v1/auth/verify-otp', {
    method: 'POST',
    body: { challengeId: registration.body.challengeId, code: await otpFor(email) },
  });
  expect(verified.status, 'Mailbox OTP verification').toBe(200);
  const address = await api<{ id: string }>(jar, '/v1/me/addresses', {
    method: 'POST',
    body: {
      label: 'Intake home',
      type: 'HOME',
      line1: '12 Intake Street',
      city: 'Aleppo',
      country: 'SY',
      isDefault: true,
    },
  });
  expect(address.status).toBe(201);
  await context.addCookies(
    [...jar].map(([name, value]) => ({
      name,
      value,
      domain: new URL(REAL_API).hostname,
      path: name === 'hsm_rt' ? '/v1/auth/refresh' : '/',
    })),
  );
  await seedLanguage(context, lang);
  const assets = await serveVendoredAssets(page);
  // External tile availability is outside this application's acceptance gate.
  // Keep the real Leaflet/address flow while isolating its decorative imagery.
  await page.route(/^https:\/\/[abc]\.tile\.openstreetmap\.org\/\d+\/\d+\/\d+\.png$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'image/png',
      body: PNG.sync.write(new PNG({ width: 1, height: 1 })),
    }),
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/home');
  expect(assets.missing, 'Pinned presentation assets must be present').toEqual([]);
  return { jar, addressId: address.body.id };
}

function reply(page: Page, path: string, method: string) {
  return page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === path && response.request().method() === method,
  );
}

async function openIntake(page: Page, lang: Lang) {
  await page.getByRole('button', { name: copy[lang].service, exact: true }).click();
  const dialog = page.getByRole('dialog', { name: copy[lang].dialog, exact: true });
  await expect(dialog).toBeVisible();
  await expect(page.getByTestId('request-intake')).toBeVisible();
  return dialog;
}

async function start(
  page: Page,
  lang: Lang,
  workType: 'repair' | 'inspect' = 'repair',
): Promise<IntakeSessionView> {
  await chooseWorkType(page, workType);
  await openIntakeSection(page, 'intake-notes');
  await page
    .locator('#intake-description')
    .fill(
      lang === 'ar'
        ? 'أحتاج معاينة تسرب أسفل حوض المطبخ. لا أعرف القطعة المطلوبة.'
        : 'Water is dripping beneath the kitchen sink. I do not know which part is needed.',
    );
  const pending = reply(page, ROOT, 'POST');
  await page.getByRole('button', { name: copy[lang].start, exact: true }).click();
  const response = await pending;
  expect(response.status()).toBe(201);
  await expect(page.getByTestId('intake-save-status')).toHaveText(copy[lang].saved);
  return response.json() as Promise<IntakeSessionView>;
}

function expectNoUnrelatedHazards(draft: IntakeSessionView) {
  expect(draft.questions.find((question) => question.id === 'hazards')).toBeUndefined();
  expect(draft.answers.hazards).toBeUndefined();
  expect(draft.evaluation.missingRequiredIds).not.toContain('hazards');
  expect(draft.evaluation.readiness).not.toBe('safety_hold');
}

async function answer(
  page: Page,
  lang: Lang,
  draft: IntakeSessionView,
  question: IntakeQuestion,
): Promise<IntakeSessionView> {
  expect(question, 'The fixture must answer an active server-owned question').toBeDefined();
  const field = page.locator(`fieldset[data-question-id="${question.id}"]`);
  if (!(await field.isVisible())) {
    await page.getByRole('button', { name: copy[lang].showAll, exact: true }).click();
  }
  await expect(field).toBeVisible();
  const pending = reply(page, `${ROOT}/${draft.id}`, 'PATCH');
  if (question.group === 'safety') {
    await field
      .getByLabel(question.options!.find((option) => option.value === 'none')!.label[lang], {
        exact: true,
      })
      .check();
  } else if (question.allowUnknown) {
    await field.getByRole('button', { name: copy[lang].unknown, exact: true }).click();
  } else if (question.kind === 'number') {
    await field.getByRole('spinbutton').fill(String(question.min ?? 1));
  } else if (question.kind === 'text') {
    await field
      .getByRole('textbox')
      .fill(lang === 'ar' ? 'الملاحظة الظاهرة' : 'Visible observation');
  } else {
    await field.getByLabel(question.options![0].label[lang], { exact: true }).check();
  }
  const response = await pending;
  expect(response.status()).toBe(200);
  const saved = (await response.json()) as IntakeSessionView;
  expect(saved.revision).toBe(draft.revision + 1);
  await expect(page.getByTestId('intake-save-status')).toHaveText(copy[lang].saved);
  return saved;
}

async function complete(
  page: Page,
  lang: Lang,
  draft: IntakeSessionView,
): Promise<IntakeSessionView> {
  const showAll = page.getByRole('button', { name: copy[lang].showAll, exact: true });
  if (await showAll.isVisible()) await showAll.click();
  for (let count = 0; count < 30 && !draft.evaluation.canPublish; count++) {
    const id = draft.evaluation.invalidAnswerIds[0] ?? draft.evaluation.missingRequiredIds[0];
    expect(id, 'The server must identify the next required answer').toBeTruthy();
    draft = await answer(
      page,
      lang,
      draft,
      draft.questions.find((question) => question.id === id)!,
    );
  }
  expect(draft.evaluation.canPublish).toBe(true);
  expect(draft.evaluation.readiness).toBe('inspection');
  await expect(page.getByRole('button', { name: copy[lang].review, exact: true })).toBeEnabled();
  return draft;
}

async function responsiveEvidence(page: Page, lang: Lang, info: TestInfo) {
  const dialog = page.getByRole('dialog', { name: copy[lang].dialog, exact: true });
  const panel = page.getByTestId('request-intake');
  await expect(panel).toHaveAttribute('lang', lang);
  await expect(panel).toHaveAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
  await openIntakeSection(page, 'intake-options');
  await expect(panel.getByText(copy[lang].workType, { exact: true })).toBeVisible();
  const questions = panel.getByTestId('intake-questions');
  for (const width of [320, 390, 430, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await questions.evaluate((node) =>
      node.scrollIntoView({ block: 'start', behavior: 'instant' }),
    );
    await expect(questions.locator('legend').first()).toBeInViewport();
    expect(
      await questions.evaluate((node) => node.scrollWidth - node.clientWidth),
    ).toBeLessThanOrEqual(1);
    await expectNoHorizontalPageOverflow(page);
    const dimensions = await dialog.evaluate((node) => ({
      width: node.getBoundingClientRect().width,
      scrollWidth: node.scrollWidth,
      clientWidth: node.clientWidth,
      viewport: window.innerWidth,
    }));
    expect(dimensions.width).toBeLessThanOrEqual(dimensions.viewport + 1);
    expect(dimensions.scrollWidth - dimensions.clientWidth).toBeLessThanOrEqual(1);
    await page.screenshot({ path: info.outputPath(`intake-${lang}-${width}.png`) });
  }
  // 1440x900 at 200% zoom has a 720x450 CSS layout viewport. This checks
  // layout reflow equivalence; it does not claim to emulate OS magnification.
  await page.setViewportSize({ width: 720, height: 450 });
  await expectNoHorizontalPageOverflow(page);
  await page.locator('#intake-description').scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath(`intake-${lang}-zoom200-equivalent.png`) });
  await page.setViewportSize({ width: 390, height: 844 });
  const workType = page.locator('#intake-work-type').getByRole('radio', { checked: true });
  const description = page.locator('#intake-description');
  await workType.focus();
  await page.keyboard.press('Tab');
  await expect(description).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(workType).toBeFocused();
  const cancel = dialog.getByRole('button', { name: copy[lang].cancel, exact: true });
  await cancel.focus();
  await page.keyboard.press('Shift+Tab');
  expect(await dialog.evaluate((node) => node.contains(document.activeElement))).toBe(true);
  await page.keyboard.press('Tab');
  await expect(cancel).toBeFocused();
  const accessibility = await new AxeBuilder({ page })
    .include('[data-testid="request-intake"]')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(accessibility.violations).toEqual([]);
}

async function publish(
  page: Page,
  lang: Lang,
  info: TestInfo,
  account: { jar: Jar; addressId: string },
  draft: IntakeSessionView,
) {
  await page.getByRole('button', { name: copy[lang].review, exact: true }).click();
  const review = page.getByTestId('intake-review');
  await expect(review.getByRole('heading').first()).toBeInViewport();
  await page.screenshot({ path: info.outputPath(`intake-${lang}-review.png`) });
  await review.locator('summary').click();
  const summary = review.locator('details p');
  await expect(summary).toBeVisible();
  await expect(summary).toHaveText(draft.review.summary[lang]);
  const reviewing = reply(page, `${ROOT}/${draft.id}/review`, 'POST');
  await page.getByRole('button', { name: copy[lang].confirm, exact: true }).click();
  const reviewResponse = await reviewing;
  expect(reviewResponse.status()).toBe(200);
  const approved = (await reviewResponse.json()) as IntakeSessionView;
  expect(approved.status).toBe('REVIEWED');
  expect(approved.reviewedRevision).toBe(approved.revision);
  await completeMediaStep(page);
  const posting = reply(page, '/v1/me/requests', 'POST');
  await page.getByRole('button', { name: copy[lang].publish, exact: true }).click();
  const response = await posting;
  expect(response.status()).toBe(201);
  const submitted = response.request().postDataJSON() as CreateServiceRequestRequest;
  expect(submitted.intakeId).toBe(approved.id);
  expect(submitted.intakeRevision).toBe(approved.revision);
  expect(submitted.intakeLocale).toBe(lang);
  expect(submitted.addressId).toBe(account.addressId);
  const created = (await response.json()) as ServiceRequestSummary;
  expect(created.description).toBe(approved.review.summary[lang]);
  await expect(page.getByText(copy[lang].success, { exact: true })).toBeVisible();
  const saved = await api<IntakeSessionView>(account.jar, `${ROOT}/${draft.id}`);
  expect(saved.status).toBe(200);
  expect(saved.body.status).toBe('SUBMITTED');
  expect(saved.body.submittedRequestId).toBe(created.id);
  const replay = await api<ServiceRequestSummary>(account.jar, '/v1/me/requests', {
    method: 'POST',
    body: submitted,
  });
  expect(replay.status).toBe(201);
  expect(replay.body.id).toBe(created.id);
  expect(replay.body.description).toBe(created.description);
  await page.screenshot({ path: info.outputPath(`intake-${lang}-published.png`) });
  await info.attach(`intake-${lang}-acceptance`, {
    body: Buffer.from(
      JSON.stringify({
        language: lang,
        intakeId: approved.id,
        revision: approved.revision,
        requestId: created.id,
        readiness: approved.evaluation.readiness,
        replayMatched: true,
        serverSummaryMatched: true,
      }),
    ),
    contentType: 'application/json',
  });
}

test('English intake resumes persisted answers, reports honest guided AI fallback and publishes reviewed scope', async ({
  context,
  page,
}, info) => {
  const account = await customer(context, page, 'en');
  await openIntake(page, 'en');
  let draft = await start(page, 'en');
  expectNoUnrelatedHazards(draft);
  draft = await answer(
    page,
    'en',
    draft,
    draft.questions.find((question) => question.id === 'propertyType')!,
  );
  expect(draft.answers.propertyType).toBe('unknown');
  const beforeReload = draft;
  await page.reload();
  await openIntake(page, 'en');
  const restoring = reply(page, `${ROOT}/${draft.id}`, 'GET');
  await page.getByRole('button', { name: copy.en.resume, exact: true }).click();
  const restored = await restoring;
  expect(restored.status()).toBe(200);
  draft = (await restored.json()) as IntakeSessionView;
  expect(draft.id).toBe(beforeReload.id);
  expect(draft.revision).toBe(beforeReload.revision);
  expect(draft.answers).toEqual(beforeReload.answers);
  // Automatic assistance does not call an unconfigured provider, but the
  // explicit manual action remains available and returns the honest fallback.
  expect(draft.ai.reason).toBe('not_configured');
  await openIntakeSection(page, 'intake-options');
  const manualAssistance = page.getByRole('button', { name: copy.en.assist, exact: true });
  await expect(manualAssistance).toBeEnabled();
  const assisting = reply(page, `${ROOT}/${draft.id}/assist`, 'POST');
  await manualAssistance.click();
  const assistResponse = await assisting;
  expect(assistResponse.status()).toBe(200);
  expect(assistResponse.request().postDataJSON()).toMatchObject({
    expectedRevision: draft.revision,
    locale: 'en',
  });
  const assisted = (await assistResponse.json()) as { revision: number; result: IntakeAiResult };
  expect(assisted.revision).toBe(draft.revision);
  expect(assisted.result.mode).toBe('guided');
  expect(assisted.result.reason).toBe('not_configured');
  expect(assisted.result.suggestions).toEqual([]);
  await expect(
    page.getByTestId('request-intake').getByText(copy.en.guided + ':', { exact: true }),
  ).toBeVisible();
  await responsiveEvidence(page, 'en', info);
  await page.getByRole('button', { name: copy.en.showAll, exact: true }).click();
  const assets = page.locator('fieldset[data-question-id="asset"]');
  for (const name of ['Tap or mixer', 'Washbasin or kitchen sink']) {
    const saving = reply(page, `${ROOT}/${draft.id}`, 'PATCH');
    await assets.getByRole('checkbox', { name, exact: true }).check();
    const response = await saving;
    expect(response.status(), await response.text()).toBe(200);
    draft = (await response.json()) as IntakeSessionView;
    await expect(page.getByTestId('intake-save-status')).toHaveText(copy.en.saved);
  }
  expect(draft.workItems![0].answers.asset).toEqual(['faucet', 'sink']);
  await expect(assets.getByRole('checkbox', { checked: true })).toHaveCount(2);
  draft = await complete(page, 'en', draft);
  await publish(page, 'en', info, account, draft);
});

test('Arabic inspection follows the real RTL journey and publishes its native Arabic summary', async ({
  context,
  page,
}, info) => {
  const account = await customer(context, page, 'ar');
  await openIntake(page, 'ar');
  let draft = await start(page, 'ar', 'inspect');
  expectNoUnrelatedHazards(draft);
  draft = await answer(
    page,
    'ar',
    draft,
    draft.questions.find((question) => question.id === 'propertyType')!,
  );
  expect(draft.answers.propertyType).toBe('unknown');
  await responsiveEvidence(page, 'ar', info);
  draft = await complete(page, 'ar', draft);
  expect(draft.review.requiresInspection).toBe(true);
  expect(draft.review.summary.ar).toMatch(/[\u0600-\u06ff]/);
  await publish(page, 'ar', info, account, draft);
});

test('a stale tab preserves unsaved text and a real danger answer blocks publication', async ({
  context,
  page,
}, info) => {
  const account = await customer(context, page, 'en');
  await openIntake(page, 'en');
  let draft = await start(page, 'en');
  const other = await context.newPage();
  const assets = await serveVendoredAssets(other);
  await other.setViewportSize({ width: 390, height: 844 });
  await other.goto('/home');
  expect(assets.missing).toEqual([]);
  await openIntake(other, 'en');
  const restoring = reply(other, `${ROOT}/${draft.id}`, 'GET');
  await other.getByRole('button', { name: copy.en.resume, exact: true }).click();
  expect((await restoring).status()).toBe(200);
  await openIntakeSection(page, 'intake-options');
  await openIntakeSection(other, 'intake-options');
  const editing = reply(page, `${ROOT}/${draft.id}`, 'PATCH');
  await page.locator('#intake-description').fill('Updated observation from the first browser tab.');
  const updated = await editing;
  expect(updated.status()).toBe(200);
  draft = (await updated.json()) as IntakeSessionView;
  const conflicting = reply(other, `${ROOT}/${draft.id}`, 'PATCH');
  await other.locator('#intake-description').fill('Unsaved text from the stale browser tab.');
  expect((await conflicting).status()).toBe(409);
  await expect(other.getByTestId('intake-error-alert')).toContainText(
    'This draft changed in another session.',
  );
  await expect(other.getByTestId('intake-error-alert')).toBeInViewport();
  await expect(other.locator('#intake-description')).toHaveValue(
    'Unsaved text from the stale browser tab.',
  );
  await expect(other.getByRole('button', { name: copy.en.review, exact: true })).toBeDisabled();
  await other.screenshot({ path: info.outputPath('intake-en-revision-conflict.png') });
  const reloading = reply(other, `${ROOT}/${draft.id}`, 'GET');
  await other
    .getByRole('button', { name: 'Load latest version (replaces unsaved edits)', exact: true })
    .click();
  expect((await reloading).status()).toBe(200);
  await openIntakeSection(other, 'intake-options');
  await expect(other.locator('#intake-description')).toHaveValue(draft.description);
  let requestCreations = 0;
  other.on('request', (pending) => {
    if (new URL(pending.url()).pathname === '/v1/me/requests' && pending.method() === 'POST')
      requestCreations++;
  });
  expectNoUnrelatedHazards(draft);
  // A plumbing category alone is not a reported danger. Introduce a real
  // uncertain observation through the form, then explicitly confirm it.
  const observation = 'I am not sure if there is a smell of gas near the water heater.';
  const observing = reply(other, `${ROOT}/${draft.id}`, 'PATCH');
  await other.locator('#intake-description').fill(observation);
  const observed = await observing;
  expect(observed.status()).toBe(200);
  draft = (await observed.json()) as IntakeSessionView;
  expect(draft.description).toBe(observation);
  expect(draft.evaluation.readiness).toBe('incomplete');
  expect(draft.evaluation.missingRequiredIds).toContain('hazards');
  const hazard = draft.questions.find((question) => question.group === 'safety')!;
  expect(hazard, 'The gas observation must activate its specific safety question').toBeDefined();
  expect(hazard.options!.map((option) => option.value)).toEqual(['none', 'gas_smell', 'unknown']);
  const danger = reply(other, `${ROOT}/${draft.id}`, 'PATCH');
  await other
    .locator(`fieldset[data-question-id="${hazard.id}"]`)
    .getByLabel(hazard.options!.find((option) => option.value === 'gas_smell')!.label.en, {
      exact: true,
    })
    .check();
  const dangerous = await danger;
  expect(dangerous.status()).toBe(200);
  const held = (await dangerous.json()) as IntakeSessionView;
  expect(held.evaluation.readiness).toBe('safety_hold');
  expect(held.evaluation.canPublish).toBe(false);
  expect(held.answers.hazards).toEqual(['gas_smell']);
  await expect(other.getByTestId('intake-safety-alert')).toBeVisible();
  await expect(other.getByTestId('intake-safety-alert')).toBeInViewport();
  await expect(other.getByRole('button', { name: copy.en.review, exact: true })).toBeDisabled();
  expect(requestCreations).toBe(0);
  const persisted = await api<IntakeSessionView>(account.jar, `${ROOT}/${draft.id}`);
  expect(persisted.body.status).toBe('DRAFT');
  expect(persisted.body.evaluation.readiness).toBe('safety_hold');
  expect(persisted.body.answers.hazards).toEqual(['gas_smell']);
  await other.screenshot({ path: info.outputPath('intake-en-safety-hold.png') });
  await other.close();
});

test('all services are available and a mixed electrical request keeps its detailed work items and uploads through publication without console errors', async ({
  context,
  page,
}, info) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  const failedApi: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') {
      const source = message.location().url;
      errors.push(`${message.text()}${source ? ` (${source.split('?')[0]})` : ''}`);
    }
  });
  page.on('response', (response) => {
    const url = new URL(response.url());
    if (url.origin === new URL(REAL_API).origin && response.status() >= 400)
      failedApi.push(`${response.status()} ${url.pathname}`);
  });
  const account = await customer(context, page, 'ar');
  const grid = page.getByTestId('service-categories-grid');
  const pages = page.getByRole('navigation', { name: 'صفحات الخدمات' });
  await expect(pages).toBeVisible();
  const total = Number(await pages.getByRole('button').last().textContent());
  const seen = new Set<string>();
  let electricalPage = 1;
  for (let n = 1; n <= total; n++) {
    await pages.getByRole('button', { name: 'صفحة ' + n, exact: true }).click();
    const tiles = grid.getByRole('button');
    expect(await tiles.count()).toBeLessThanOrEqual(10);
    for (const tile of await tiles.all()) {
      await expect(tile).toBeVisible();
      const label = (await tile.innerText()).trim();
      seen.add(label);
      if (label === 'الكهرباء') electricalPage = n;
    }
  }
  for (const specialty of SERVICE_SPECIALTIES)
    expect(seen.has(specialty.labelAr), specialty.slug).toBe(true);
  await pages.getByRole('button', { name: 'صفحة ' + electricalPage, exact: true }).click();
  await grid.getByRole('button', { name: 'الكهرباء', exact: true }).click();
  await chooseWorkType(page, 'repair');
  await openIntakeSection(page, 'intake-notes');
  await expect(
    page.getByLabel('ما الذي تريد إصلاحه؟ وما الأعراض التي لاحظتها؟', { exact: true }),
  ).toBeVisible();
  await page
    .locator('#intake-description')
    .fill(
      'أريد إصلاح مروحة سقف واحدة في غرفة النوم لا تعمل وتصدر صوتًا، وتركيب أربع لمبات في غرفة المعيشة والمدخل.',
    );
  const creating = reply(page, ROOT, 'POST');
  await page.getByRole('button', { name: copy.ar.start, exact: true }).click();
  const creation = await creating;
  expect(creation.status()).toBe(201);
  let current = (await creation.json()) as IntakeSessionView;
  expectNoUnrelatedHazards(current);
  await page.getByRole('button', { name: copy.ar.showAll, exact: true }).click();

  async function setAnswer(itemId: string, id: string, value: IntakeAnswerValue) {
    const item = current.workItems!.find((candidate) => candidate.id === itemId)!;
    const question = item.questions.find((candidate) => candidate.id === id)!;
    expect(question, `active question ${id}`).toBeDefined();
    const values = Array.isArray(value) ? value : [value];
    for (const part of values) {
      const field = page.locator(`fieldset[data-question-id="${id}"]`);
      const pending = reply(page, `${ROOT}/${current.id}`, 'PATCH');
      if (part === 'unknown')
        await field.getByRole('button', { name: copy.ar.unknown, exact: true }).click();
      else if (question.kind === 'number') await field.getByRole('spinbutton').fill(String(part));
      else if (question.kind === 'text') await field.getByRole('textbox').fill(String(part));
      else
        await field
          .getByLabel(question.options!.find((option) => option.value === part)!.label.ar, {
            exact: true,
          })
          .check();
      const response = await pending;
      expect(response.status(), await response.text()).toBe(200);
      current = (await response.json()) as IntakeSessionView;
      await expect(page.getByTestId('intake-save-status')).toHaveText(copy.ar.saved);
    }
  }
  const firstId = current.workItems![0]!.id;
  await setAnswer(firstId, 'propertyType', 'apartment');
  await setAnswer(firstId, 'asset', ['fan']);
  await setAnswer(firstId, 'assetType', 'ceiling');
  await setAnswer(firstId, 'quantity', 1);
  await setAnswer(firstId, 'workArea', ['bedroom']);
  expect(current.workItems![0]!.questions.map((question) => question.id)).not.toContain(
    'locationDetails',
  );
  await expect(page.locator('fieldset[data-question-id="locationDetails"]')).toHaveCount(0);
  await setAnswer(firstId, 'symptom', ['no_power', 'noise']);
  await expect(page.locator('fieldset[data-question-id="symptom"]')).not.toContainText('وميض');
  await setAnswer(firstId, 'symptomSince', 'days');
  await setAnswer(firstId, 'symptomFrequency', 'constant');
  await setAnswer(firstId, 'faultExtent', 'one_item');
  await setAnswer(firstId, 'materialsProvider', 'provider');
  await setAnswer(firstId, 'urgency', 'regular');
  expectNoUnrelatedHazards(current);
  expect(current.evaluation.canPublish).toBe(true);

  const adding = reply(page, `${ROOT}/${current.id}`, 'PATCH');
  await page.getByRole('button', { name: 'إضافة عمل أو مكان آخر', exact: true }).click();
  current = (await (await adding).json()) as IntakeSessionView;
  const secondId = current.workItems![1]!.id;
  const changing = reply(page, `${ROOT}/${current.id}`, 'PATCH');
  await chooseWorkType(page, 'install');
  current = (await (await changing).json()) as IntakeSessionView;
  await expect(page.locator('fieldset[data-question-id="asset"]')).toContainText(
    'ما الذي تريد تركيبه؟',
  );
  await setAnswer(secondId, 'asset', ['lighting']);
  await setAnswer(secondId, 'assetType', 'bulbs');
  await setAnswer(secondId, 'quantity', 4);
  await setAnswer(secondId, 'workArea', ['living_room', 'entrance']);
  await setAnswer(secondId, 'existingConnections', 'ready');
  await setAnswer(secondId, 'materialsProvider', 'customer');
  expect(current.workItems![1]!.evaluation.missingRequiredIds).toEqual(['installationSite']);
  await setAnswer(secondId, 'installationSite', 'prepared_location');
  expectNoUnrelatedHazards(current);
  expect(current.evaluation.canPublish).toBe(true);
  expect(current.workItems).toHaveLength(2);
  expect(current.workItems![0]).toMatchObject({
    workType: 'repair',
    answers: {
      asset: ['fan'],
      assetType: 'ceiling',
      quantity: 1,
      workArea: ['bedroom'],
      symptom: ['no_power', 'noise'],
    },
  });
  expect(current.workItems![1]).toMatchObject({
    workType: 'install',
    answers: {
      asset: ['lighting'],
      assetType: 'bulbs',
      quantity: 4,
      workArea: ['living_room', 'entrance'],
      installationSite: 'prepared_location',
    },
  });

  await page.reload();
  await page
    .getByTestId('service-categories-grid')
    .getByRole('button', { name: 'الكهرباء', exact: true })
    .click();
  const restoring = reply(page, `${ROOT}/${current.id}`, 'GET');
  await page.getByRole('button', { name: copy.ar.resume, exact: true }).click();
  const restored = (await (await restoring).json()) as IntakeSessionView;
  expect(restored.workItems).toEqual(current.workItems);
  await openIntakeSection(page, 'intake-options');
  await expect(page.getByTestId('intake-item-1')).toContainText('إصلاح');
  await expect(page.getByTestId('intake-item-2')).toContainText('تركيب');
  const imageFixture = (red: number) => {
    const png = new PNG({ width: 16, height: 16 });
    for (let index = 0; index < png.data.length; index += 4) {
      png.data[index] = red;
      png.data[index + 1] = 80;
      png.data[index + 2] = 120;
      png.data[index + 3] = 255;
    }
    return PNG.sync.write(png);
  };
  await page.getByRole('button', { name: copy.ar.review, exact: true }).click();
  await expect(page.getByTestId('intake-review-item-1')).toContainText('مروحة سقف');
  await expect(page.getByTestId('intake-review-item-1')).toContainText('غرفة نوم');
  await expect(page.getByTestId('intake-review-item-2')).toContainText('لمبات');
  await expect(page.getByTestId('intake-review-item-2')).toContainText('غرفة المعيشة');
  await expectNoHorizontalPageOverflow(page);
  await page.screenshot({ path: info.outputPath('multi-item-ar-review.png') });
  const confirming = reply(page, `${ROOT}/${current.id}/review`, 'POST');
  await page.getByRole('button', { name: copy.ar.confirm, exact: true }).click();
  const confirmed = (await (await confirming).json()) as IntakeSessionView;
  await completeMediaStep(page, [
    { name: 'fan.png', mimeType: 'image/png', buffer: imageFixture(180) },
    { name: 'lights.png', mimeType: 'image/png', buffer: imageFixture(60) },
  ]);
  const posting = reply(page, '/v1/me/requests', 'POST');
  await page.getByRole('button', { name: copy.ar.publish, exact: true }).click();
  const response = await posting;
  expect(response.status(), await response.text()).toBe(201);
  const submitted = response.request().postDataJSON() as CreateServiceRequestRequest;
  expect(submitted.mediaAssetIds).toHaveLength(2);
  expect(submitted.addressId).toBe(account.addressId);
  const published = (await response.json()) as ServiceRequestSummary;
  expect(published.description).toBe(confirmed.review.summary.ar);
  expect(published.mediaUrls).toHaveLength(2);
  for (const media of published.mediaUrls) {
    const decoded = await page.evaluate(async (url) => {
      const response = await fetch(url, { credentials: 'omit' });
      if (!response.ok) return { status: response.status };
      const bitmap = await createImageBitmap(await response.blob());
      return { status: response.status, width: bitmap.width, height: bitmap.height };
    }, media);
    expect(decoded).toEqual({ status: 200, width: 16, height: 16 });
  }
  await expect(page.getByText(copy.ar.success, { exact: true })).toBeVisible();
  expect(failedApi).toEqual([]);
  expect(errors).toEqual([]);
  await info.attach('multi-item-media-acceptance', {
    contentType: 'application/json',
    body: Buffer.from(
      JSON.stringify({
        canonicalServices: SERVICE_SPECIALTIES.length,
        items:
          published.description?.includes('مروحة سقف') && published.description?.includes('لمبات')
            ? 2
            : 0,
        uploadedImages: published.mediaUrls.length,
        presentationFixtures: ['pinned fonts', 'map tiles'],
        apiErrors: failedApi,
        consoleErrors: errors,
        requestId: published.id,
      }),
    ),
  });
});
