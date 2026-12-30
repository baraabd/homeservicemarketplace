import { expect, test, type Page } from '@playwright/test';
import type {
  IntakeAiResult,
  IntakeAnswers,
  IntakeDraftInput,
  IntakeDraftUpdate,
  IntakeQuestion,
  IntakeSessionView,
  IntakeWorkType,
} from '@homeservicemarketplace/contracts';
import { intakeCopy } from '../src/app/features/request-intake/copy';
import {
  INTAKE_TEST_CATALOG,
  intakeTestView,
} from '../src/app/features/request-intake/testFixtures';
import { seedLanguage, stubApi, expectNoHorizontalPageOverflow } from './fixtures';
import { serveVendoredAssets } from './prototype-assets';
import { chooseWorkType, completeMediaStep, openIntakeSection } from './request-intake-helpers';

const ROOT = '/v1/me/request-intakes';
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==',
  'base64',
);
const text = (en: string, ar: string) => ({ en, ar });
const assetId = 'c000000000000000000000001';

/** Explicit UI fixtures. These narrow server projections exercise the actual
 * browser/controller/navigation. Backend policy, authorization, AI validation
 * and storage persistence have separate real-service acceptance suites. */
async function intakeFixture(
  page: Page,
  locale: 'ar' | 'en',
  specialty: 'carpentry' | 'electrical' = 'carpentry',
  preferredQuestion: 'quantity' | 'asset' = 'quantity',
) {
  const assets = await serveVendoredAssets(page);
  await seedLanguage(page, locale);
  const record = {
    creates: [] as IntakeDraftInput[],
    patches: [] as IntakeDraftUpdate[],
    assists: [] as Array<{
      revision: number;
      workType: IntakeWorkType;
      description: string;
      answers: IntakeAnswers;
    }>,
    publications: [] as Record<string, unknown>[],
    reservations: [] as unknown[],
    uploaded: [] as Buffer[],
    view: null as IntakeSessionView | null,
  };
  const categoryId = `fixture-${specialty}`;
  let failReservation = true;
  const project = (
    workType: IntakeWorkType,
    description: string,
    answers: IntakeAnswers,
    revision: number,
  ): IntakeSessionView => {
    const questions: IntakeQuestion[] = [
      {
        id: 'asset',
        group: 'scope',
        kind: 'multi_choice',
        required: true,
        allowUnknown: true,
        label:
          workType === 'install'
            ? text('What would you like installed?', 'ما القطعة التي تريد تركيبها؟')
            : text('What would you like repaired?', 'ما القطعة التي تريد إصلاحها؟'),
        options: [
          {
            value: specialty === 'carpentry' ? 'wardrobe' : 'socket',
            label:
              specialty === 'carpentry'
                ? text('Wardrobe', 'خزانة ملابس')
                : text('Electrical socket', 'مقبس كهربائي'),
          },
          ...(specialty === 'carpentry'
            ? [
                { value: 'shelves', label: text('Shelves', 'رفوف') },
                { value: 'door', label: text('Door', 'باب خشبي') },
                { value: 'desk', label: text('Desk', 'مكتب') },
                {
                  value: 'cabinets',
                  label: text('Kitchen cabinets', 'خزائن المطبخ العلوية والسفلية'),
                },
              ]
            : []),
        ],
      },
    ];
    if (workType === 'repair')
      questions.push({
        id: 'symptom',
        group: 'scope',
        kind: 'single_choice',
        required: true,
        allowUnknown: true,
        label: text('What fault have you noticed?', 'ما العطل الذي لاحظته؟'),
        options: [{ value: 'loose', label: text('A loose part', 'قطعة مرتخية') }],
      });
    questions.push({
      id: 'quantity',
      group: 'scope',
      kind: 'number',
      required: true,
      allowUnknown: true,
      label:
        workType === 'install'
          ? text('How many items would you like installed?', 'كم قطعة تريد تركيبها؟')
          : text('How many items need repair?', 'كم قطعة تحتاج إلى إصلاح؟'),
      min: 1,
      max: 1000,
      integer: true,
    });
    if (specialty === 'electrical' && description.includes('exposed wires'))
      questions.unshift({
        id: 'hazards',
        group: 'safety',
        kind: 'multi_choice',
        required: true,
        allowUnknown: true,
        label: text(
          'Have you noticed sparks or an electric shock?',
          'هل لاحظت شررًا أو صعقًا كهربائيًا؟',
        ),
        options: [
          {
            value: 'none',
            exclusive: true,
            label: text('No current danger observed', 'لم ألاحظ خطرًا حاليًا'),
          },
          {
            value: 'electric_shock',
            label: text('Sparks or electric shock', 'شرر أو صعق كهربائي'),
          },
        ],
      });
    const missing = questions
      .filter((question) => answers[question.id] === undefined || answers[question.id] === null)
      .map((question) => question.id);
    const unknowns = questions.filter((question) => answers[question.id] === 'unknown');
    const hold = Array.isArray(answers.hazards) && answers.hazards.includes('electric_shock');
    return intakeTestView({
      id: 'fixture-intake-owned',
      categoryId,
      specialty,
      workType,
      description,
      answers,
      revision,
      questions,
      evaluation: {
        readiness: hold
          ? 'safety_hold'
          : missing.length
            ? 'incomplete'
            : unknowns.length
              ? 'inspection'
              : 'quote',
        canPublish: !hold && missing.length === 0,
        missingRequiredIds: missing,
        invalidAnswerIds: [],
        unknownQuestionIds: unknowns.map((question) => question.id),
        reasons: [],
        answeredCount: questions.length - missing.length,
        totalRequired: questions.length,
        ...(hold
          ? {
              safetyMessage: text(
                'Move away from the electrical danger. Do not touch the socket.',
                'ابتعد عن الخطر الكهربائي ولا تلمس المقبس.',
              ),
            }
          : {}),
      },
      review: {
        title:
          workType === 'install'
            ? text('Install a wardrobe', 'تركيب خزانة ملابس')
            : text('Repair the selected item', 'إصلاح القطعة المحددة'),
        summary:
          workType === 'install'
            ? text(
                'Install the selected wardrobe. The professional will confirm any unknown quantities.',
                'تركيب خزانة الملابس المحددة. يؤكد المهني العدد غير المعروف عند المعاينة.',
              )
            : text('Inspect and repair the reported fault.', 'معاينة العطل المبلغ عنه وإصلاحه.'),
        observations: [],
        unknowns: unknowns.map((question) => question.label),
        requiresInspection: unknowns.length > 0,
        disclaimer: text(
          'The professional confirms the work during the visit.',
          'يؤكد المهني تفاصيل العمل عند المعاينة.',
        ),
      },
    });
  };
  await stubApi(page, {
    me: {
      id: 'fixture-customer',
      firstName: 'Fixture',
      lastName: 'Customer',
      email: 'fixture@example.test',
      status: 'ACTIVE',
      roles: ['customer'],
      emailVerifiedAt: '2026-12-01T10:00:00.000Z',
      mfaEnabled: false,
    },
    extra: {
      '/v1/services': {
        items: [
          {
            id: categoryId,
            slug: specialty,
            labelEn: specialty === 'carpentry' ? 'Carpentry' : 'Electrical',
            labelAr: specialty === 'carpentry' ? 'النجارة' : 'الكهرباء',
            icon: '',
            sortOrder: 1,
            parentId: null,
            isLeaf: true,
          },
        ],
      },
      '/me/addresses': {
        items: [
          {
            id: 'fixture-address',
            label: 'Home',
            line1: '10 Fixture Street',
            city: 'Gothenburg',
            country: 'Sweden',
            isDefault: true,
          },
        ],
      },
    },
  });
  await page.route('https://*.tile.openstreetmap.org/**', (route) =>
    route.fulfill({ contentType: 'image/png', body: PNG }),
  );
  await page.route('**/v1/me/request-intakes**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const key = `${request.method()} ${path}`;
    if (key === `GET ${ROOT}/templates`)
      return route.fulfill({
        json: {
          ...INTAKE_TEST_CATALOG,
          templates: [
            {
              specialty,
              version: 'test-v1',
              label: text(specialty, specialty),
              allowedWorkTypes: ['install', 'repair'],
            },
          ],
        },
      });
    if (key === `GET ${ROOT}`) return route.fulfill({ json: { items: [] } });
    if (key === `POST ${ROOT}`) {
      const body = request.postDataJSON() as IntakeDraftInput;
      record.creates.push(body);
      expect(body.categoryId).toBe(categoryId);
      record.view = project(body.workType, body.description ?? '', body.answers ?? {}, 1);
      return route.fulfill({ status: 201, json: record.view });
    }
    const current = record.view;
    if (!current) throw new Error(`Unexpected request before fixture draft creation: ${key}`);
    if (key === `PATCH ${ROOT}/${current.id}`) {
      const body = request.postDataJSON() as IntakeDraftUpdate;
      record.patches.push(body);
      expect(body.expectedRevision).toBe(current.revision);
      record.view = project(
        body.workType ?? current.workType,
        body.description ?? current.description,
        body.workType && body.workType !== current.workType
          ? {}
          : { ...current.answers, ...body.answers },
        current.revision + 1,
      );
      return route.fulfill({ json: record.view });
    }
    if (key === `POST ${ROOT}/${current.id}/assist`) {
      const body = request.postDataJSON() as { expectedRevision: number; locale: 'ar' | 'en' };
      expect(body.expectedRevision).toBe(current.revision);
      record.assists.push({
        revision: current.revision,
        workType: current.workType,
        description: current.description,
        answers: { ...current.answers },
      });
      const missing = current.questions.filter((question) =>
        current.evaluation.missingRequiredIds.includes(question.id),
      );
      // By default, start at the last question to exercise wraparound.
      const next = missing.find((question) => question.id === preferredQuestion) ?? missing[0];
      const result: IntakeAiResult = {
        mode: 'ai',
        suggestions: [],
        questionId: next?.id ?? null,
        questionText: next?.label[body.locale] ?? null,
        message: text(
          'The next question is selected for your current work.',
          'تم اختيار السؤال التالي حسب العمل المطلوب.',
        ),
      };
      return route.fulfill({ json: { revision: current.revision, result } });
    }
    if (key === `POST ${ROOT}/${current.id}/review`) {
      expect(current.evaluation.canPublish).toBe(true);
      expect(request.postDataJSON()).toEqual({ expectedRevision: current.revision });
      record.view = {
        ...current,
        status: 'REVIEWED',
        reviewedRevision: current.revision,
        reviewedAt: new Date().toISOString(),
      };
      return route.fulfill({ json: record.view });
    }
    throw new Error(`Unexpected intake fixture request: ${key}`);
  });
  await page.route('**/v1/media/presigned-url', async (route) => {
    const body = route.request().postDataJSON();
    record.reservations.push(body);
    if (failReservation) {
      failReservation = false;
      return route.fulfill({
        status: 503,
        json: {
          error: {
            code: 'DEPENDENCY_UNAVAILABLE',
            details: { reason: 'MEDIA_STORAGE_UNAVAILABLE' },
            requestId: 'fixture-upload-503',
          },
        },
      });
    }
    const origin = new URL(page.url()).origin;
    return route.fulfill({
      json: {
        items: [
          {
            assetId,
            uploadUrl: `${origin}/__intake_fixture/upload`,
            fileUrl: `${origin}/__intake_fixture/photo.png`,
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
          },
        ],
      },
    });
  });
  await page.route('**/__intake_fixture/upload', (route) => {
    expect(route.request().method()).toBe('PUT');
    expect(route.request().headers()['if-none-match']).toBe('*');
    record.uploaded.push(route.request().postDataBuffer()!);
    return route.fulfill({ status: 204 });
  });
  await page.route('**/v1/media/request-attachments/finalize', (route) => {
    expect(route.request().postDataJSON()).toEqual({ assetIds: [assetId] });
    return route.fulfill({ json: { items: [{ assetId }] } });
  });
  await page.route('**/v1/me/requests', (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    record.publications.push(route.request().postDataJSON());
    return route.fulfill({
      status: 201,
      json: { id: 'fixture-published-request', status: 'OPEN' },
    });
  });
  await page.goto('/home');
  await page.getByTestId('service-categories-grid').getByRole('button').first().click();
  await expect(page.getByTestId('request-intake')).toBeVisible();
  expect(assets.missing).toEqual([]);
  return record;
}

// Inspect the entering question at the same point regardless of the browser's frame rate.
async function pauseSlide(page: Page) {
  const pause = await page.addStyleTag({
    content: '#intake-fields fieldset { animation-play-state: paused; animation-delay: -50ms; }',
  });
  return () =>
    pause.evaluate((style) => {
      style.parentNode?.removeChild(style);
    });
}

test('Arabic mobile: automatic questions, unknown, reviewed scope and retained upload retry', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const record = await intakeFixture(page, 'ar');
  const copy = intakeCopy.ar;
  await chooseWorkType(page, 'install');
  await openIntakeSection(page, 'intake-notes');
  await expect(page.getByLabel(copy.intakeDescriptionInstall, { exact: true })).toHaveValue('');
  await expect(page.getByTestId('job-wizard-media-input')).toHaveCount(0);
  await page.getByRole('button', { name: copy.intakeStart, exact: true }).click();
  await expect.poll(() => record.assists.length).toBeGreaterThan(0);
  expect(record.creates[0].description).toBe('');
  expect(record.assists[0]).toMatchObject({ workType: 'install', description: '', answers: {} });
  const quantity = page.locator('fieldset[data-question-id="quantity"]');
  await expect(quantity).toBeVisible();
  await expect(quantity).toContainText('كم قطعة تريد تركيبها؟');
  await expect(page.locator('fieldset[data-question-id="hazards"]')).toHaveCount(0);
  await quantity.getByRole('button', { name: copy.intakeUnknown, exact: true }).click();
  await expect(page.getByTestId('intake-save-status')).toHaveText(copy.intakeSaved);
  await expect
    .poll(() =>
      record.assists.some((entry) => entry.revision === 2 && entry.answers.quantity === 'unknown'),
    )
    .toBe(true);
  await expect(page.getByTestId('intake-error-alert')).toHaveCount(0);
  await expect(page.getByRole('button', { name: copy.intakeNext, exact: true })).toBeEnabled();
  await page.setViewportSize({ width: 342, height: 620 });
  const sheet = page.getByTestId('job-wizard-sheet');
  const header = sheet.locator('header');
  const resume = await pauseSlide(page);
  await page.getByRole('button', { name: copy.intakeNext, exact: true }).click();
  const asset = page.locator('fieldset[data-question-id="asset"]');
  await expect(asset.locator('legend')).toBeInViewport();
  await expect(header).toBeInViewport({ ratio: 0.99 });
  await resume();
  await asset.getByLabel('خزانة ملابس', { exact: true }).check();
  await expect(page.getByTestId('intake-save-status')).toHaveText(copy.intakeSaved);
  await page.getByRole('button', { name: copy.intakeReview, exact: true }).click();
  const currentStep = page.getByRole('dialog').locator('[aria-current="step"]');
  await expect(currentStep).toContainText(copy.wizardReview);
  const review = page.getByTestId('intake-review');
  const title = review.getByRole('heading', { name: copy.intakeReviewTitle, level: 2 });
  await expect(title).toBeVisible();
  // scrollIntoView during a translated entrance can hide the first line once it settles.
  await sheet.evaluate(async (node) => {
    const transitions = node
      .getAnimations({ subtree: true })
      .filter((animation) => animation.effect?.getTiming().iterations !== Infinity);
    await Promise.allSettled(transitions.map((animation) => animation.finished));
  });
  await expect(header).toBeInViewport({ ratio: 0.99 });
  await expect(title).toBeInViewport({ ratio: 0.99 });
  const headerBottom = await header.evaluate((node) => node.getBoundingClientRect().bottom);
  expect(await title.evaluate((node) => node.getBoundingClientRect().top)).toBeGreaterThanOrEqual(
    headerBottom - 1,
  );
  await expect(review).toContainText('تركيب خزانة ملابس');
  await expect(review).toContainText(copy.intakeUnknowns);
  await expect(review.locator('dt')).toHaveText([
    'ما القطعة التي تريد تركيبها؟',
    'كم قطعة تريد تركيبها؟',
  ]);
  await expect(review.locator('dd')).toHaveText(['خزانة ملابس', copy.intakeUnknown]);
  await expect(page.getByTestId('intake-questions')).toHaveCount(0);
  await review.getByTestId('edit-answer-quantity').click();
  await expect(currentStep).toContainText(copy.wizardDetails);
  await expect(quantity).toBeInViewport();
  await expect(asset).toHaveCount(0);
  await quantity.getByRole('spinbutton').fill('2');
  await expect.poll(() => record.view?.answers.quantity).toBe(2);
  await page.getByRole('button', { name: copy.intakeReview, exact: true }).click();
  await expect(currentStep).toContainText(copy.wizardReview);
  await expect(review.locator('dd')).toHaveText(['خزانة ملابس', '2']);
  await expect(review).not.toContainText(copy.intakeUnknowns);
  await expectNoHorizontalPageOverflow(page);
  expect(record.publications).toHaveLength(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: copy.intakeReviewConfirm, exact: true }).click();
  await completeMediaStep(page, [{ name: 'installation.png', mimeType: 'image/png', buffer: PNG }]);
  const publish = page.getByRole('button', { name: 'تأكيد الطلب · نشر الآن', exact: true });
  const uploadFailureToast = page
    .locator('[data-sonner-toast][data-type="error"]:not([data-removed="true"])')
    .filter({ hasText: 'فشل رفع الصور' });
  await expect(publish).toBeVisible();
  await publish.click();
  await expect(
    page.getByText(
      'خدمة رفع الصور غير متاحة مؤقتًا. بقيت الصور محددة في هذه الصفحة؛ أعد المحاولة بعد قليل.',
      { exact: true },
    ),
  ).toBeVisible();
  await expect(uploadFailureToast).toBeVisible();
  expect(record.publications).toHaveLength(0);
  expect(record.uploaded).toHaveLength(0);
  await expect(publish).toBeEnabled();
  await publish.click();
  await expect(page.getByRole('heading', { name: 'تم نشر الطلب! 🎉', exact: true })).toBeVisible();
  // Inspect current feedback immediately; waiting for the old toast's ordinary
  // expiry would hide the regression on an otherwise successful retry.
  expect(await uploadFailureToast.count()).toBe(0);
  expect(record.reservations).toHaveLength(2);
  expect(record.reservations[1]).toEqual(record.reservations[0]);
  expect(record.uploaded).toEqual([PNG]);
  expect(record.publications).toHaveLength(1);
  expect(record.publications[0]).toMatchObject({
    intakeId: record.view!.id,
    intakeRevision: record.view!.revision,
    mediaAssetIds: [assetId],
    addressId: 'fixture-address',
  });
  await expectNoHorizontalPageOverflow(page);
  expect(errors).toEqual([]);
  await testInfo.attach('arabic-installed-request', {
    body: await page.screenshot(),
    contentType: 'image/png',
  });
});

test('guided repair waits for Next on checkboxes, advances on a radio choice and preserves both on Back', async ({
  page,
}) => {
  const record = await intakeFixture(page, 'ar', 'carpentry', 'asset');
  const copy = intakeCopy.ar;
  await chooseWorkType(page, 'repair');
  await page.getByRole('button', { name: copy.intakeStart, exact: true }).click();
  const asset = page.locator('fieldset[data-question-id="asset"]');
  const fault = page.getByRole('radio', { name: 'قطعة مرتخية', exact: true });
  const quantity = page.locator('fieldset[data-question-id="quantity"]');
  const back = page.getByRole('button', { name: copy.intakePrevious, exact: true });
  await asset.getByRole('checkbox', { name: 'خزانة ملابس' }).check();
  await asset.getByRole('checkbox', { name: 'رفوف' }).check();
  await expect.poll(() => record.view?.answers.asset).toEqual(['wardrobe', 'shelves']);
  await expect(page.getByTestId('intake-save-status')).toHaveText(copy.intakeSaved);
  await expect(asset.getByRole('checkbox', { checked: true })).toHaveCount(2);
  await expect(fault).toHaveCount(0);
  await expectNoHorizontalPageOverflow(page);
  const resume = await pauseSlide(page);
  await page.getByRole('button', { name: copy.intakeNext, exact: true }).click();
  await expect(fault).toBeInViewport();
  const motion = await page.locator('fieldset[data-question-id="symptom"]').evaluate((node) => {
    const style = getComputedStyle(node);
    const transform = new DOMMatrixReadOnly(style.transform);
    return { x: transform.m41, y: transform.m42, duration: parseFloat(style.animationDuration) };
  });
  expect(motion.x).toBe(0);
  expect(motion.y).toBeGreaterThan(0);
  expect(motion.duration).toBeGreaterThan(0.2);
  const overflow = await page
    .getByTestId('intake-questions')
    .evaluate((node) => node.scrollWidth - node.clientWidth);
  await resume();
  expect(overflow).toBeLessThanOrEqual(1);
  await fault.click();
  await expect(quantity.getByRole('spinbutton')).toBeInViewport();
  await expect(fault).toHaveCount(0);
  expect(record.view?.answers.symptom).toBe('loose');
  expect(record.patches.filter((patch) => patch.answers?.symptom)).toHaveLength(1);
  await back.click();
  await expect(fault).toBeChecked();
  await back.click();
  await expect(asset.getByRole('checkbox', { checked: true })).toHaveCount(2);
  await expectNoHorizontalPageOverflow(page);
  expect(record.publications).toHaveLength(0);
});

test('Arabic repair keeps several selections and replaces them with an explicit unknown', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 700 });
  const record = await intakeFixture(page, 'ar');
  const copy = intakeCopy.ar;
  await chooseWorkType(page, 'repair');
  await page.getByRole('button', { name: copy.intakeStart, exact: true }).click();
  await page.getByRole('button', { name: copy.intakeShowAll, exact: true }).click();
  const field = page.locator('fieldset[data-question-id="asset"]');
  const wardrobe = field.getByRole('checkbox', { name: 'خزانة ملابس', exact: true });
  const shelves = field.getByRole('checkbox', { name: 'رفوف', exact: true });
  await wardrobe.check();
  await shelves.check();
  await expect.poll(() => record.view?.answers.asset).toEqual(['wardrobe', 'shelves']);
  await expect(wardrobe).toBeChecked();
  await expect(shelves).toBeChecked();
  await expectNoHorizontalPageOverflow(page);
  await field.getByRole('button', { name: copy.intakeUnknown, exact: true }).click();
  await expect.poll(() => record.view?.answers.asset).toBe('unknown');
  await expect(wardrobe).not.toBeChecked();
  await expect(shelves).not.toBeChecked();
  await shelves.check();
  await expect.poll(() => record.view?.answers.asset).toEqual(['shelves']);
  await expect(wardrobe).not.toBeChecked();
  await expect(shelves).toBeChecked();
});

test('English desktop: changing installation to repair changes labels and projected fault questions', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const record = await intakeFixture(page, 'en');
  const copy = intakeCopy.en;
  await chooseWorkType(page, 'install');
  await openIntakeSection(page, 'intake-notes');
  await expect(page.getByLabel(copy.intakeDescriptionInstall, { exact: true })).toBeVisible();
  await page.getByRole('button', { name: copy.intakeStart, exact: true }).click();
  await expect.poll(() => record.assists.length).toBeGreaterThan(0);
  await page.getByRole('button', { name: copy.intakeShowAll, exact: true }).click();
  await expect(page.locator('fieldset[data-question-id="asset"]')).toContainText(
    'What would you like installed?',
  );
  await expect(page.locator('fieldset[data-question-id="symptom"]')).toHaveCount(0);
  await chooseWorkType(page, 'repair');
  await expect(page.getByTestId('intake-save-status')).toHaveText(copy.intakeSaved);
  await expect(page.getByLabel(copy.intakeDescriptionRepair, { exact: true })).toBeVisible();
  await expect(page.locator('fieldset[data-question-id="asset"]')).toContainText(
    'What would you like repaired?',
  );
  await expect(page.locator('fieldset[data-question-id="symptom"]')).toContainText(
    'What fault have you noticed?',
  );
  await expect(page.locator('fieldset[data-question-id="quantity"]')).toContainText(
    'How many items need repair?',
  );
  await expect(page.locator('fieldset[data-question-id="hazards"]')).toHaveCount(0);
  await expect.poll(() => record.assists.some((entry) => entry.workType === 'repair')).toBe(true);
  await expectNoHorizontalPageOverflow(page);
});

test('English desktop: new relevant safety question takes priority over an earlier AI selection', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const record = await intakeFixture(page, 'en', 'electrical');
  const copy = intakeCopy.en;
  await chooseWorkType(page, 'repair');
  await page.getByRole('button', { name: copy.intakeStart, exact: true }).click();
  await expect.poll(() => record.assists.length).toBeGreaterThan(0);
  await expect(page.locator('fieldset[data-question-id="quantity"]')).toBeVisible();
  await openIntakeSection(page, 'intake-options');
  await page
    .getByLabel(copy.intakeDescriptionRepair, { exact: true })
    .fill('I am unsure whether there are exposed wires.');
  const hazard = page.locator('fieldset[data-question-id="hazards"]');
  await expect(hazard).toBeVisible();
  await expect(page.locator('fieldset[data-question-id="quantity"]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: copy.intakeNext, exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: copy.intakeAssist, exact: true })).toBeDisabled();
  const before = record.assists.length;
  // Observe one complete automatic-assistance debounce window: an unanswered
  // safety question must not trigger a paid ordinary-question request.
  await page.waitForTimeout(650);
  expect(record.assists).toHaveLength(before);
  await hazard.getByLabel('Sparks or electric shock', { exact: true }).check();
  await expect(page.getByTestId('intake-safety-alert')).toContainText(
    'Move away from the electrical danger.',
  );
  await expect(hazard.getByLabel('Sparks or electric shock', { exact: true })).toBeChecked();
  await expect(page.getByRole('button', { name: copy.intakeReview, exact: true })).toBeDisabled();
  expect(record.publications).toHaveLength(0);
  await testInfo.attach('relevant-electrical-safety', {
    body: await page.screenshot(),
    contentType: 'image/png',
  });
});
