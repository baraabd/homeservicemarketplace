import { randomUUID } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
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

type Lang = 'en' | 'ar';
const ROOT = '/v1/me/request-intakes';
const copy = {
  en: {
    service: 'Plumbing',
    dialog: 'Post Job',
    title: 'Describe your request',
    start: 'Start guided questions',
    resume: 'Resume draft',
    workType: 'What would you like done?',
    description: 'What have you noticed, or what would you like installed?',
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
    service: 'سباكة',
    dialog: 'نشر طلب',
    title: 'وصف طلبك',
    start: 'ابدأ الأسئلة الموجهة',
    resume: 'استكمال المسودة',
    workType: 'ما العمل المطلوب؟',
    description: 'ماذا لاحظت، أو ما الذي تريد تركيبه؟',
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

// Run only with the real-service harness. No API interception, fake route,
// direct database fixture writes, or credentials in browser traces.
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
  await page.getByLabel(copy[lang].workType, { exact: true }).selectOption(workType);
  await page
    .getByLabel(copy[lang].description, { exact: true })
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

async function answer(
  page: Page,
  lang: Lang,
  draft: IntakeSessionView,
  question: IntakeQuestion,
): Promise<IntakeSessionView> {
  const field = page.locator(`fieldset[data-question-id="${question.id}"]`);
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
  for (const width of [320, 390, 430, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await panel
      .getByRole('heading', { name: copy[lang].title, exact: true })
      .scrollIntoViewIfNeeded();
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
  await page.getByLabel(copy[lang].description, { exact: true }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath(`intake-${lang}-zoom200-equivalent.png`) });
  await page.setViewportSize({ width: 390, height: 844 });
  const workType = page.getByLabel(copy[lang].workType, { exact: true });
  const description = page.getByLabel(copy[lang].description, { exact: true });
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
  await expect(page.getByTestId('intake-review').getByRole('heading').first()).toBeInViewport();
  await expect(page.getByTestId('intake-review')).toContainText(draft.review.summary[lang]);
  await page.screenshot({ path: info.outputPath(`intake-${lang}-review.png`) });
  const reviewing = reply(page, `${ROOT}/${draft.id}/review`, 'POST');
  await page.getByRole('button', { name: copy[lang].confirm, exact: true }).click();
  const reviewResponse = await reviewing;
  expect(reviewResponse.status()).toBe(200);
  const approved = (await reviewResponse.json()) as IntakeSessionView;
  expect(approved.status).toBe('REVIEWED');
  expect(approved.reviewedRevision).toBe(approved.revision);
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
  draft = await answer(
    page,
    'en',
    draft,
    draft.questions.find((question) => question.group === 'safety')!,
  );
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
  const assisting = reply(page, `${ROOT}/${draft.id}/assist`, 'POST');
  await page.getByRole('button', { name: copy.en.assist, exact: true }).click();
  const assistResponse = await assisting;
  expect(assistResponse.status()).toBe(200);
  const assisted = (await assistResponse.json()) as { revision: number; result: IntakeAiResult };
  expect(assisted.revision).toBe(draft.revision);
  expect(assisted.result.mode).toBe('guided');
  expect(assisted.result.reason).toBe('not_configured');
  expect(assisted.result.suggestions).toEqual([]);
  await expect(
    page.getByTestId('request-intake').getByText(copy.en.guided + ':', { exact: true }),
  ).toBeVisible();
  await responsiveEvidence(page, 'en', info);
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
  draft = await answer(
    page,
    'ar',
    draft,
    draft.questions.find((question) => question.group === 'safety')!,
  );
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
  const editing = reply(page, `${ROOT}/${draft.id}`, 'PATCH');
  await page
    .getByLabel(copy.en.description, { exact: true })
    .fill('Updated observation from the first browser tab.');
  const updated = await editing;
  expect(updated.status()).toBe(200);
  draft = (await updated.json()) as IntakeSessionView;
  const conflicting = reply(other, `${ROOT}/${draft.id}`, 'PATCH');
  await other
    .getByLabel(copy.en.description, { exact: true })
    .fill('Unsaved text from the stale browser tab.');
  expect((await conflicting).status()).toBe(409);
  await expect(other.getByTestId('intake-error-alert')).toContainText(
    'This draft changed in another session.',
  );
  await expect(other.getByTestId('intake-error-alert')).toBeInViewport();
  await expect(other.getByLabel(copy.en.description, { exact: true })).toHaveValue(
    'Unsaved text from the stale browser tab.',
  );
  await expect(other.getByRole('button', { name: copy.en.review, exact: true })).toBeDisabled();
  await other.screenshot({ path: info.outputPath('intake-en-revision-conflict.png') });
  const reloading = reply(other, `${ROOT}/${draft.id}`, 'GET');
  await other
    .getByRole('button', { name: 'Load latest version (replaces unsaved edits)', exact: true })
    .click();
  expect((await reloading).status()).toBe(200);
  await expect(other.getByLabel(copy.en.description, { exact: true })).toHaveValue(
    draft.description,
  );
  let requestCreations = 0;
  other.on('request', (pending) => {
    if (new URL(pending.url()).pathname === '/v1/me/requests' && pending.method() === 'POST')
      requestCreations++;
  });
  const hazard = draft.questions.find((question) => question.group === 'safety')!;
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
  await expect(other.getByTestId('intake-safety-alert')).toBeVisible();
  await expect(other.getByTestId('intake-safety-alert')).toBeInViewport();
  await expect(other.getByRole('button', { name: copy.en.review, exact: true })).toBeDisabled();
  expect(requestCreations).toBe(0);
  const persisted = await api<IntakeSessionView>(account.jar, `${ROOT}/${draft.id}`);
  expect(persisted.body.status).toBe('DRAFT');
  expect(persisted.body.evaluation.readiness).toBe('safety_hold');
  await other.screenshot({ path: info.outputPath('intake-en-safety-hold.png') });
  await other.close();
});
