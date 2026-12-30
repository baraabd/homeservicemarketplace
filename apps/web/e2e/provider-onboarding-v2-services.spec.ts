import { expect, test, type Page } from '@playwright/test';

import type {
  IntakeCatalogResponse,
  IntakeSessionView,
  ServiceCategorySummary,
} from '@homeservicemarketplace/contracts';
import { launchCatalog } from '../src/test-support/launch-catalog';
import {
  INTAKE_TEST_CATALOG,
  intakeTestView,
} from '../src/app/features/request-intake/testFixtures';
import { expectNoHorizontalPageOverflow, htmlLangDir, seedLanguage, stubApi } from './fixtures';
import {
  chooseWorkType,
  completeIntakeQuestions,
  openIntakeSection,
} from './request-intake-helpers';
import { assertFontsReady, serveVendoredAssets } from './prototype-assets';

// Sprint 9B.18 — V2 Task 2 in a real browser.
//
// The component suite covers behaviour against a DOM shim. This layer covers
// what a shim cannot see: that the picker still fits a 320px phone once a
// catalogue with real depth is loaded into it, that the four review states are
// visually separable, and that Arabic lays out without overflow.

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
      id: 'SERVICES_EXPERIENCE',
      group: 'SERVICES',
      status: 'AVAILABLE',
      title: 'الخدمات والخبرة',
      description: 'التخصص، سنوات الخبرة، ووسيلة النقل',
    },
  ],
  progress: { complete: 1, total: 6 },
  nextAction: { kind: 'COMPLETE_TASK', taskId: 'SERVICES_EXPERIENCE' },
  status: 'DRAFT',
};

/** A catalogue with enough depth that a flat chip cloud would be unusable —
 *  which is the situation this screen was built for. */
const CATEGORIES = [
  {
    id: 'g-1',
    slug: 'plumbing-group',
    labelEn: 'Plumbing',
    labelAr: 'سباكة',
    icon: '',
    sortOrder: 1,
    parentId: null,
    isLeaf: false,
  },
  {
    id: 'leak',
    slug: 'plumbing',
    labelEn: 'Leak repair',
    labelAr: 'إصلاح تسريب',
    icon: '',
    sortOrder: 1,
    parentId: 'g-1',
    isLeaf: true,
  },
  {
    id: 'drains',
    slug: 'drains',
    labelEn: 'Drain unblocking',
    labelAr: 'تسليك مجاري',
    icon: '',
    sortOrder: 2,
    parentId: 'g-1',
    isLeaf: true,
  },
  {
    id: 'g-2',
    slug: 'electrical-group',
    labelEn: 'Electrical',
    labelAr: 'كهرباء',
    icon: '',
    sortOrder: 2,
    parentId: null,
    isLeaf: false,
  },
  {
    id: 'wiring',
    slug: 'electrical',
    labelEn: 'Wiring',
    labelAr: 'تمديدات',
    icon: '',
    sortOrder: 1,
    parentId: 'g-2',
    isLeaf: true,
  },
  {
    id: 'sockets',
    slug: 'sockets',
    labelEn: 'Sockets and switches',
    labelAr: 'مقابس ومفاتيح',
    icon: '',
    sortOrder: 2,
    parentId: 'g-2',
    isLeaf: true,
  },
];

const EQUIPMENT = [
  { id: 'e-1', code: 'LADDER', labelEn: 'Ladder', labelAr: 'سلّم', categoryId: null, sortOrder: 1 },
];

const specialty = (id: string, state: string) => ({
  categoryId: id,
  state,
  labelEn: 'Label ' + id,
  labelAr: 'تسمية ' + id,
  parentId: 'g-1',
  decidedAt: null,
});

const draft = (over: Record<string, unknown> = {}) => ({
  state: 'DRAFT',
  currentStep: 'SPECIALTIES',
  steps: [],
  completedSteps: [],
  percentComplete: 0,
  nextAction: { kind: 'COMPLETE_STEP', step: 'SPECIALTIES' },
  complete: false,
  missing: [],
  version: 4,
  policyVersion: 'sprint-08',
  lastSavedAt: null,
  editable: true,
  data: {
    primaryGroupIds: [],
    specialtyLeafIds: [],
    pendingSpecialtyIds: [],
    specialties: [],
    primarySpecialtyId: null,
    maxSpecialties: 3,
    suggestedTitle: null,
    yearsOfExperience: null,
    professionSince: null,
    equipmentCodes: [],
    transportMode: null,
    transportModes: [],
    headline: null,
    ...((over.data as Record<string, unknown>) ?? {}),
  },
  ...over,
});

interface Recorded {
  patches: Array<{ url: string; body: Record<string, unknown> }>;
}

async function openTask(
  page: Page,
  options: {
    lang?: 'en' | 'ar';
    draftOver?: Record<string, unknown>;
    categories?: ServiceCategorySummary[];
  } = {},
): Promise<Recorded> {
  const recorded: Recorded = { patches: [] };
  const assets = await serveVendoredAssets(page);

  await page.addInitScript(
    ([key, value]) => window.localStorage.setItem(key as string, value as string),
    [FLAG_KEY, 'true'],
  );
  await seedLanguage(page, options.lang ?? 'en');

  await stubApi(page, { me: PROVIDER_ME, extra: { '/me/provider/onboarding/hub': HUB } });

  await page.route('**/v1/services**', async (route) => {
    const url = route.request().url();
    const body = url.includes('/equipment')
      ? { items: EQUIPMENT }
      : { items: options.categories ?? CATEGORIES };
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(body),
    });
  });

  await page.route('**/v1/me/provider/onboarding/**', async (route) => {
    const url = route.request().url();
    const json = (b: unknown) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(b) });

    if (url.includes('/onboarding/hub')) return json(HUB);
    if (url.includes('/onboarding/steps/')) {
      recorded.patches.push({ url, body: JSON.parse(route.request().postData() ?? '{}') });
      return json(draft(options.draftOver));
    }
    return json(draft(options.draftOver));
  });

  await page.goto('/provider/onboarding/SERVICES_EXPERIENCE');
  await expect(page.getByTestId('services-task')).toBeVisible();
  await assertFontsReady(page);
  expect(assets.missing).toEqual([]);
  return recorded;
}

// Sprint 09B.29 Phase 5A — the approved services screen is a FLAT, searchable
// list, not a group browser, and moderation is one sentence rather than a
// section per state. The tests below are rewritten onto that design; every
// behavioural intent they carried is preserved and two are stricter.

test.describe('task 2 — the picker at catalogue scale', () => {
  test('the Arabic launch catalog sends the same specialty ID from both applications', async ({
    page,
  }) => {
    const assets = await serveVendoredAssets(page);
    const rec = await openTask(page, { lang: 'ar', categories: launchCatalog });
    const choices = page.getByTestId('specialty-choices');
    await expect(choices.getByRole('button')).toHaveCount(24);
    await choices.getByTestId('specialty-choice-category-ac-repair').click();
    await expect.poll(() => rec.patches[0]?.body.specialtyLeafIds).toEqual(['category-ac-repair']);

    // This test owns only the cross-application specialty identity. Its narrow
    // server projections exercise the real customer question/review journey;
    // real-service intake specs prove the full template and persistence policy.
    const intakeRoot = '/v1/me/request-intakes';
    const description = 'المكيف لا يبرد بشكل كاف، وأحتاج إلى معاينة.';
    const initial = intakeTestView({
      id: 'intake-ac-repair',
      categoryId: 'category-ac-repair',
      specialty: 'ac-repair',
      description,
      questions: [
        {
          id: 'asset',
          group: 'scope',
          kind: 'single_choice',
          required: true,
          allowUnknown: true,
          label: { ar: 'ما نوع الجهاز؟', en: 'What type of equipment is it?' },
          options: [{ value: 'split', label: { ar: 'مكيف سبليت', en: 'Split air conditioner' } }],
        },
      ],
      evaluation: {
        readiness: 'incomplete',
        canPublish: false,
        missingRequiredIds: ['asset'],
        invalidAnswerIds: [],
        unknownQuestionIds: [],
        reasons: [],
        answeredCount: 0,
        totalRequired: 1,
      },
      review: {
        title: { ar: 'معاينة عطل تكييف', en: 'Inspect an air-conditioning fault' },
        summary: {
          ar: 'أبلغ العميل عن ضعف التبريد. نوع الجهاز غير معروف ويحتاج إلى معاينة.',
          en: 'The customer reports insufficient cooling. The equipment type is unknown and needs inspection.',
        },
        observations: [],
        unknowns: [{ ar: 'نوع الجهاز', en: 'Equipment type' }],
        requiresInspection: true,
        disclaimer: {
          ar: 'يؤكد المهني سبب العطل عند المعاينة.',
          en: 'A professional confirms the fault during the visit.',
        },
      },
    });
    const answered: IntakeSessionView = {
      ...initial,
      revision: 2,
      answers: { asset: 'unknown' },
      evaluation: {
        ...initial.evaluation,
        readiness: 'inspection',
        canPublish: true,
        missingRequiredIds: [],
        unknownQuestionIds: ['asset'],
        answeredCount: 1,
      },
    };
    const reviewed: IntakeSessionView = {
      ...answered,
      status: 'REVIEWED',
      reviewedRevision: 2,
      reviewedAt: '2026-12-06T10:01:00.000Z',
    };
    const intakeCatalog: IntakeCatalogResponse = {
      templates: [
        {
          specialty: 'ac-repair',
          version: initial.templateVersion,
          label: { ar: 'صيانة تكييف', en: 'AC Repair' },
          allowedWorkTypes: ['repair'],
        },
      ],
      workTypeLabels: INTAKE_TEST_CATALOG.workTypeLabels,
    };
    const unexpectedIntakeRequests: string[] = [];
    await page.route('**/v1/me/request-intakes**', async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      const key = `${request.method()} ${path}`;
      if (key === `GET ${intakeRoot}/templates`) return route.fulfill({ json: intakeCatalog });
      if (key === `GET ${intakeRoot}`) return route.fulfill({ json: { items: [] } });
      if (key === `POST ${intakeRoot}`) {
        expect(request.postDataJSON()).toEqual({
          categoryId: 'category-ac-repair',
          workType: 'repair',
          description,
          answers: {},
        });
        return route.fulfill({ status: 201, json: initial });
      }
      if (key === `PATCH ${intakeRoot}/${initial.id}`) {
        expect(request.postDataJSON()).toEqual({
          expectedRevision: 1,
          answers: { asset: 'unknown' },
        });
        return route.fulfill({ json: answered });
      }
      if (key === `POST ${intakeRoot}/${initial.id}/review`) {
        expect(request.postDataJSON()).toEqual({ expectedRevision: 2 });
        return route.fulfill({ json: reviewed });
      }
      unexpectedIntakeRequests.push(key);
      return route.fulfill({
        status: 500,
        json: { error: { code: 'UNEXPECTED_INTAKE_FIXTURE_REQUEST' } },
      });
    });
    await page.route('**/v1/me/addresses', (route) =>
      route.fulfill({
        json: {
          items: [
            {
              id: 'address-1',
              label: 'Home',
              line1: '1 Test Street',
              city: 'Jeddah',
              country: 'SA',
              isDefault: true,
            },
          ],
        },
      }),
    );
    await page.route('**/v1/me/requests', (route) =>
      route.request().method() === 'POST'
        ? route.fulfill({
            status: 201,
            json: { id: 'request-1', description: reviewed.review.summary.ar },
          })
        : route.fallback(),
    );
    await page.goto('/home');
    const grid = page.getByTestId('service-categories-grid');
    const pages = page.getByRole('navigation', { name: 'صفحات الخدمات' });
    const labels: string[] = [];
    for (const [index, count] of [10, 10, 4].entries()) {
      await pages.getByRole('button', { name: 'صفحة ' + (index + 1) }).click();
      await expect(grid.getByRole('button')).toHaveCount(count);
      labels.push(...(await grid.getByRole('button').allTextContents()));
    }
    expect(labels).toEqual(launchCatalog.filter((item) => item.isLeaf).map((item) => item.labelAr));
    await pages.getByRole('button', { name: 'صفحة 1' }).click();
    await grid.getByRole('button', { name: 'البرادات والمكيفات', exact: true }).click();
    await chooseWorkType(page, 'repair');
    await openIntakeSection(page, 'intake-notes');
    await page.locator('#intake-description').fill(description);
    const confirmed = await completeIntakeQuestions(page, 'ar');
    expect(confirmed).toMatchObject({
      categoryId: 'category-ac-repair',
      status: 'REVIEWED',
      reviewedRevision: 2,
    });
    const submitted = page.waitForRequest(
      (r) => r.method() === 'POST' && new URL(r.url()).pathname === '/v1/me/requests',
    );
    const published = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        new URL(response.url()).pathname === '/v1/me/requests',
    );
    await page.getByRole('button', { name: /تأكيد الطلب/ }).click();
    expect((await submitted).postDataJSON()).toMatchObject({
      categoryId: 'category-ac-repair',
      customServiceText: null,
      intakeId: reviewed.id,
      intakeRevision: reviewed.revision,
      intakeLocale: 'ar',
    });
    expect(await (await published).json()).toMatchObject({
      description: reviewed.review.summary.ar,
    });
    await expect(
      page.getByRole('heading', { name: 'تم نشر الطلب! 🎉', exact: true }),
    ).toBeVisible();
    expect(unexpectedIntakeRequests).toEqual([]);
    expect(assets.missing).toEqual([]);
  });

  test('offers every selectable leaf, and nothing that is not one', async ({ page }) => {
    await openTask(page);

    // SUPERSEDED: this asserted a group browser that opened one group at a
    // time. The approved screen lists the leaves directly and puts a search
    // above them, so "you cannot see a leaf until you open its group" is no
    // longer true and is no longer the thing worth protecting.
    //
    // What IS worth protecting survives, and is asserted harder: a GROUP must
    // never be selectable. `isLeaf` is a server fact the screen reads rather
    // than derives, and the failure this guards is a parent whose last child
    // was retired quietly becoming a competency a provider can claim.
    await expect(page.getByTestId('specialty-choice-leak')).toBeVisible();
    await expect(page.getByTestId('specialty-choice-sockets')).toBeVisible();
    await expect(page.getByTestId('specialty-choice-g-1')).toHaveCount(0);
  });

  test('search narrows the list to what was typed', async ({ page }) => {
    await openTask(page);
    await page.getByTestId('specialty-search').fill('sockets');

    await expect(page.getByTestId('specialty-choice-sockets')).toBeVisible();
    await expect(page.getByTestId('specialty-choice-leak')).toHaveCount(0);
  });

  test('saves the selection to the SPECIALTIES step', async ({ page }) => {
    const rec = await openTask(page);
    // The native service card exposes the provider's toggle intention. This
    // fixture asserts the saved catalog identity; persistence has its own suite.
    await page.getByTestId('specialty-choice-leak').click();

    await expect.poll(() => rec.patches.length).toBeGreaterThan(0);
    expect(rec.patches[0].url).toContain('/steps/SPECIALTIES');
    expect(rec.patches[0].body.specialtyLeafIds).toEqual(['leak']);
  });

  test('Enter and Space toggle selection without a pointer and keep focus', async ({ page }) => {
    const rec = await openTask(page);
    // Hold the real autosave request so this checks immediate feedback while
    // the provider's intention has not yet been acknowledged by the server.
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route('**/v1/me/provider/onboarding/steps/SPECIALTIES', async (route) => {
      await gate;
      return route.fallback();
    });
    const choice = page.getByTestId('specialty-choice-leak');
    await choice.focus();
    await expect(choice).toHaveAttribute('type', 'button');
    await expect(choice).toHaveAttribute('aria-pressed', 'false');
    await page.keyboard.press('Enter');
    await expect(choice).toHaveAttribute('aria-pressed', 'true');
    await expect(choice).toBeFocused();
    await expect(page.getByTestId('specialty-selection-count')).toContainText('1 of 3 chosen');
    await page.keyboard.press('Space');
    await expect(choice).toHaveAttribute('aria-pressed', 'false');
    await expect(choice).toBeFocused();
    release();
    await expect.poll(() => rec.patches.at(-1)?.body.specialtyLeafIds).toEqual([]);
  });
});

test.describe('task 2 — review state is separate from selection', () => {
  const mixed = {
    data: {
      specialties: [
        specialty('a', 'APPROVED'),
        specialty('p', 'PENDING'),
        specialty('r', 'REJECTED'),
        specialty('x', 'INACTIVE'),
      ],
    },
  };

  test('says once that moderation is separate, not once per state', async ({ page }) => {
    await openTask(page, { draftOver: mixed });

    // SUPERSEDED: four labelled sections, one per state. The approved screen
    // carries a single sentence instead — and the sentence is the load-bearing
    // one, because it is what stops a PENDING specialty reading as a mistake
    // the provider has to fix before they can submit.
    await expect(page.getByTestId('specialty-moderation-notice')).toHaveCount(1);
    await expect(page.getByTestId('specialty-moderation-notice')).toContainText(
      'will not block submission',
    );
  });

  test('a refusal still says so on its own row', async ({ page }) => {
    await openTask(page, { draftOver: mixed });

    // The regression this replaces the state sections with. PENDING is covered
    // by the notice above and carries no alarm of its own; REJECTED and
    // INACTIVE are outcomes a provider must be able to see, so they travel on
    // the row itself rather than disappearing with the section that held them.
    await expect(page.getByTestId('specialty-choice-r')).toContainText('Not approved');
    await expect(page.getByTestId('specialty-choice-p')).not.toContainText('Not approved');
  });
});

test.describe('task 2 — the title is suggested, never published', () => {
  const withSuggestion = {
    data: {
      specialties: [specialty('leak', 'APPROVED')],
      primarySpecialtyId: 'leak',
      suggestedTitle: { en: 'Plumber', ar: 'سبّاك' },
    },
  };

  test('offers it and says it can be changed later', async ({ page }) => {
    const rec = await openTask(page, { draftOver: withSuggestion });
    // The panel lives on the SECOND approved screen of this task.
    await page.goto('/provider/onboarding/SERVICES_EXPERIENCE#experience');
    await expect(page.getByTestId('experience-section')).toBeVisible();

    await expect(page.getByTestId('title-suggestion-text')).toContainText('Plumber');
    await expect(page.getByTestId('title-suggestion-text')).toContainText('editable later');
    // Rendering a suggestion must write nothing.
    expect(rec.patches.filter((patch) => 'headline' in patch.body)).toHaveLength(0);
  });

  // SUPERSEDED CONTRACT, recorded rather than deleted.
  //
  // These drove an EDITABLE title: accepting a suggestion into a box, and
  // refusing "Certified Plumber" inline. Ruling C1 makes the generated title
  // server-owned, and the approved experience screen presents it as a panel
  // that says it can be changed later on the surface that owns it.
  //
  // The replacement is stricter: the old tests proved the editor behaved, this
  // proves no editor can be reached, so no unverifiable credential can be
  // typed here at all.
  test('offers no control to accept or edit it', async ({ page }) => {
    const rec = await openTask(page, { draftOver: withSuggestion });
    await page.goto('/provider/onboarding/SERVICES_EXPERIENCE#experience');
    await expect(page.getByTestId('experience-section')).toBeVisible();

    await expect(page.getByTestId('title-suggestion-text')).toBeVisible();
    await expect(page.getByTestId('title-accept')).toHaveCount(0);
    await expect(page.getByTestId('title-edit')).toHaveCount(0);
    await expect(page.getByTestId('title-input')).toHaveCount(0);

    // Still writes nothing: showing a suggestion is not publishing it.
    expect(rec.patches.filter((patch) => 'headline' in patch.body)).toHaveLength(0);
  });
});

test.describe('task 2 — geometry and language', () => {
  for (const width of [320, 430]) {
    test(`${width}px: the picker fits without horizontal overflow`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await openTask(page, {
        draftOver: {
          data: { specialties: [specialty('a', 'APPROVED'), specialty('p', 'PENDING')] },
        },
      });

      // No group to open any more — the approved screen lists the leaves.
      await expectNoHorizontalPageOverflow(page);

      const box = (await page.getByTestId('specialty-search').boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(44);

      // The choice rows are targets too, and they are the controls a provider
      // actually presses on this screen.
      const choice = (await page.getByTestId('specialty-choice-leak').boundingBox())!;
      expect(choice.height, 'a choice row is a touch target').toBeGreaterThanOrEqual(44);
    });
  }

  test('Arabic renders RTL without overflow', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 900 });
    await openTask(page, {
      lang: 'ar',
      draftOver: { data: { specialties: [specialty('p', 'PENDING')] } },
    });

    expect(await htmlLangDir(page)).toEqual({ lang: 'ar', dir: 'rtl' });
    // The per-state sections are gone with the approved design; the sentence
    // that replaced them is what has to read correctly in Arabic, and it is
    // the one a provider with a specialty in moderation depends on.
    await expect(page.getByTestId('specialty-moderation-notice')).toContainText(
      'تُراجع التخصصات لاحقاً',
    );
    await expectNoHorizontalPageOverflow(page);
  });
});
