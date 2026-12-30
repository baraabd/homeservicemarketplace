import { expectStreetMap } from './street-map';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { ADMIN_PROVIDER_REVIEW_TASK_IDS } from '@homeservicemarketplace/contracts';
import type {
  AdminPortfolioListResponse,
  AdminProviderReview,
  AdminProviderSummary,
  AdminProviderReviewHistoryResponse,
  ApproveAdminProviderReviewRequest,
  ProviderReviewSnapshot,
  RequestAdminProviderReviewChangesRequest,
} from '@homeservicemarketplace/contracts';
import { openReviewTask } from './admin-review-tabs';
import {
  EMPTY_SUPPORT_SUMMARY,
  expectNoHorizontalPageOverflow,
  htmlLangDir,
  seedLanguage,
  signedInAdmin,
} from './fixtures';

// UI-state fixtures only. These tests exercise the real Admin route and browser
// layout; they do not prove authorization or persistence. The matching real
// PostgreSQL HTTP suite owns those claims. Screenshots are attached to the CI
// report for human inspection, never labelled as inspected by these tests.
const PROFILE = 'review-provider';
const ROOT = `/v1/admin/providers/${PROFILE}`;
const STAMP = '2026-09-14T09:30:00.000Z';
const SECTION_NAMES = {
  en: [
    'Basics & identity',
    'Services & experience',
    'Work area',
    'Working hours',
    'Profile & portfolio',
    'Submission & consent',
  ],
  ar: [
    'البيانات والهوية',
    'الخدمات والخبرة',
    'منطقة العمل',
    'أوقات العمل',
    'الملف ومعرض الأعمال',
    'الطلب والموافقة',
  ],
} as const;
const NOTE = 'Internal note retained while resolving the conflict.';
const INSTRUCTION = 'Please confirm the district and service radius before resubmitting.';
const SNAPSHOT: ProviderReviewSnapshot = {
  schemaVersion: 1,
  capturedAt: STAMP,
  providerProfileId: PROFILE,
  profile: {
    displayName: 'أحمد الخطيب · Ahmad Al Khatib',
    profileImageUrl: null,
    providerType: 'INDIVIDUAL',
    legalBusinessName: null,
    phoneNumber: '+963900000111',
    phoneVerifiedAt: null,
    email: 'ahmad@example.test',
    emailVerified: true,
    headline: 'Residential electrical maintenance',
    bio: 'Experienced electrician for residential repairs, careful safety inspections and reliable appointments.',
    additionalInformation:
      'ألتزم بتوضيح خطوات العمل والتكلفة قبل البدء وتنظيف المكان بعد الانتهاء.',
    yearsOfExperience: 8,
    professionSince: '2018-01-01T00:00:00.000Z',
    transportMode: null,
    transportModes: ['CAR'],
  },
  services: {
    primaryGroupIds: ['home-maintenance'],
    primarySpecialtyId: 'electrical',
    equipmentCodes: ['MULTIMETER'],
    specialties: [
      {
        id: 'electrical',
        slug: 'electrical',
        labelEn: 'Electrical maintenance',
        labelAr: 'صيانة التمديدات الكهربائية والأجهزة المنزلية',
        state: 'APPROVED',
        applicationId: 'application-1',
        requestedAt: STAMP,
        reviewedAt: STAMP,
      },
    ],
  },
  workArea: {
    country: 'سوريا',
    countryCode: 'SY',
    city: 'دمشق',
    lat: 33.5138,
    lng: 36.2765,
    radiusKm: 20,
    workshopAddressLine: 'المزة، شارع الجلاء، بجانب مركز الخدمات',
    workshopLat: null,
    workshopLng: null,
    areas: [
      {
        cityId: 'damascus',
        districtId: 'mezzeh',
        neighborhoodId: null,
        labelEn: 'Mezzeh',
        labelAr: 'حي المزة والمناطق المحيطة',
      },
    ],
  },
  availability: {
    timezone: 'Asia/Damascus',
    intervals: [
      { dayOfWeek: 0, startMinute: 540, endMinute: 1020, timezone: 'Asia/Damascus' },
      { dayOfWeek: 2, startMinute: 600, endMinute: 1200, timezone: 'Asia/Damascus' },
    ],
  },
  consent: { acceptedVersion: 'terms-2026-09', acceptedAt: STAMP },
  portfolio: [
    {
      id: 'portfolio-1',
      mediaAssetId: 'portfolio-asset-1',
      revision: 3,
      title: 'Kitchen lighting installation',
      description: 'تركيب إنارة المطبخ مع تنظيم التوصيلات الكهربائية.',
      serviceCategoryId: 'electrical',
      position: 0,
      publicationRightAckAt: STAMP,
      publicationRightAckVersion: 'publication-2026-09',
      moderationState: 'PENDING',
    },
  ],
};
function fixture(): AdminProviderReview {
  return {
    provider: {
      id: PROFILE,
      userId: 'provider-owner',
      displayName: SNAPSHOT.profile.displayName,
      email: SNAPSHOT.profile.email,
      accountStatus: 'ACTIVE',
      providerStatus: 'PENDING_REVIEW',
      onboardingState: 'DOCUMENTS_REQUIRED',
      verificationState: 'PENDING',
      standingState: 'GOOD',
    },
    revision: 'a'.repeat(64),
    submission: {
      id: 'submission-1',
      submittedAt: STAMP,
      policyVersion: 'onboarding-v1',
      decision: null,
      decidedAt: null,
      snapshot: structuredClone(SNAPSHOT),
      feedback: null,
    },
    current: structuredClone(SNAPSHOT),
    verification: {
      id: 'case-1',
      providerProfileId: PROFILE,
      state: 'SUBMITTED',
      policyVersion: 'identity-sy-v1',
      country: 'SY',
      providerType: 'INDIVIDUAL',
      submittedAt: STAMP,
      assignedToUserId: null,
      assignedAt: null,
      decidedAt: null,
      requirements: [
        {
          kind: 'INDIVIDUAL_IDENTITY',
          serviceCategoryId: null,
          serviceCategoryLabelEn: null,
          serviceCategoryLabelAr: null,
          satisfied: true,
        },
      ],
      documents: [
        {
          id: 'document-1',
          kind: 'INDIVIDUAL_IDENTITY',
          serviceCategoryId: null,
          serviceCategoryLabelEn: null,
          serviceCategoryLabelAr: null,
          detectedMimeType: 'application/pdf',
          sizeBytes: IDENTITY_PDF.byteLength,
          displayFilename: 'Identity document.pdf',
          scanState: 'CLEAN',
          viewable: true,
          uploadedAt: STAMP,
          evidenceDeletedAt: null,
          supersededAt: null,
        },
      ],
      decisions: [],
      availableActions: [],
      blockedReason: null,
      workAccess: null,
    },
    categoryApplications: [],
    capabilities: {
      allowed: ['VIEW_OWN_PROFILE', 'MANAGE_VERIFICATION'],
      capabilities: ['VIEW_MARKETPLACE', 'SUBMIT_BID', 'MANAGE_BOOKINGS', 'VIEW_EARNINGS'].map(
        (capability) => ({
          capability: capability as
            | 'VIEW_MARKETPLACE'
            | 'SUBMIT_BID'
            | 'MANAGE_BOOKINGS'
            | 'VIEW_EARNINGS',
          allowed: false,
          reason: 'AWAITING_REVIEW',
        }),
      ),
      nextActions: ['WAIT_FOR_REVIEW'],
      primaryReason: 'AWAITING_REVIEW',
    },
    canWork: false,
    availableActions: ['approve', 'requestChanges'],
    blockers: [],
    permissions: { canDecide: true, canViewEvidence: true, canModeratePortfolio: true },
  };
}
const PORTFOLIO: AdminPortfolioListResponse = {
  items: [
    {
      id: 'portfolio-1',
      title: 'Kitchen lighting installation',
      description: 'تركيب إنارة المطبخ',
      media: { url: `${ROOT}/portfolio/portfolio-1/media`, contentType: 'image/png' },
      serviceCategoryId: 'electrical',
      position: 0,
      moderationState: 'PENDING',
      moderationReason: null,
      revision: 3,
      createdAt: STAMP,
      updatedAt: STAMP,
      moderatedAt: null,
      reviewBlockedReason: null,
      availableActions: ['APPROVE', 'REJECT'],
      history: [],
    },
  ],
};
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jf9sAAAAASUVORK5CYII=',
  'base64',
);
// A valid one-page PDF exercises the sandboxed renderer as well as download.
// These are synthetic test bytes, never user identity evidence.
function identityPdfFixture(): Buffer {
  const stream = 'BT /F1 16 Tf 24 100 Td (Synthetic identity fixture) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 180] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  let content = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(content));
    content += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xrefOffset = Buffer.byteLength(content);
  content += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  content += offsets
    .slice(1)
    .map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`)
    .join('');
  content += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return Buffer.from(content);
}
const IDENTITY_PDF = identityPdfFixture();

function summaryFixture(review: AdminProviderReview): AdminProviderSummary {
  const accepted = review.provider.providerStatus === 'ACTIVE';
  return {
    id: PROFILE,
    userId: 'provider-owner',
    displayName: review.provider.displayName,
    email: review.provider.email,
    initials: 'AK',
    status: accepted
      ? 'ACTIVE'
      : review.provider.providerStatus === 'REJECTED'
        ? 'REJECTED'
        : 'PENDING_REVIEW',
    ratingAvg: 0,
    reviewCount: 0,
    completedJobs: 0,
    verified: accepted,
    topPro: false,
    serviceAreaCity: 'Damascus',
    serviceAreaCountry: 'SY',
    reviewNotes: null,
    submittedForReviewAt: review.submission?.submittedAt ?? null,
    reviewedAt: review.submission?.decidedAt ?? null,
    createdAt: STAMP,
    updatedAt: STAMP,
    account: { status: 'ACTIVE', isActive: true, deletedAt: null },
    onboardingState: accepted
      ? 'ACCEPTED'
      : review.provider.providerStatus === 'REJECTED'
        ? 'RETURNED'
        : 'DOCUMENTS_REQUIRED',
    verificationState: accepted ? 'VERIFIED' : 'PENDING',
    standingState: 'GOOD',
    verificationCase: accepted
      ? null
      : { id: 'case-1', state: 'SUBMITTED', submittedAt: STAMP, assignedTo: null },
    portfolio: { total: 1, pending: 1, approved: 0, rejected: 0 },
    workAccess: {
      canWork: review.canWork,
      hasLiveGrant: accepted,
      denialReason: accepted ? null : 'AWAITING_REVIEW',
    },
    attentionReasons: accepted
      ? ['PORTFOLIO_REVIEW_REQUIRED']
      : ['APPLICATION_REVIEW_REQUIRED', 'IDENTITY_IN_REVIEW', 'PORTFOLIO_REVIEW_REQUIRED'],
    availableActions: accepted && review.permissions.canDecide ? ['suspend'] : [],
  };
}
function historyFixture(review: AdminProviderReview): AdminProviderReviewHistoryResponse {
  return {
    items: review.submission
      ? [
          {
            id: 'history-submission-1',
            kind: 'SUBMITTED',
            occurredAt: review.submission.submittedAt,
            actor: { id: 'provider-owner', displayName: review.provider.displayName },
            submission: {
              id: review.submission.id,
              submittedAt: review.submission.submittedAt,
              policyVersion: review.submission.policyVersion,
              reviewedRevision: null,
            },
            subject: null,
            contentRevision: null,
            reason: null,
            privateNote: null,
            feedback: null,
          },
        ]
      : [],
    nextCursor: null,
  };
}
interface HarnessOptions {
  review?: AdminProviderReview;
  denied?: boolean;
  conflictOnce?: boolean;
  path?: string;
  portfolioMediaFailureOnce?: 'not-found' | 'forbidden' | 'invalid-image';
}
async function open(page: Page, lang: 'en' | 'ar', options: HarnessOptions = {}) {
  let review = options.review ?? fixture();
  let conflict = options.conflictOnce ?? false;
  const decisions: Array<
    ApproveAdminProviderReviewRequest | RequestAdminProviderReviewChangesRequest
  > = [];
  const evidenceReads: string[] = [];
  const portfolioReads: string[] = [];
  const portfolioDecisions: unknown[] = [];
  let portfolioMediaFailure = options.portfolioMediaFailureOnce;
  const directoryQueries: URLSearchParams[] = [];
  await seedLanguage(page, lang);
  await page.route('**/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (path === '/v1/auth/me' || path === '/v1/auth/session') return json(signedInAdmin());
    if (path === '/v1/admin/support/tickets/summary') return json(EMPTY_SUPPORT_SUMMARY);
    if (path === `${ROOT}/review`)
      return options.denied ? json({ error: { code: 'FORBIDDEN' } }, 403) : json(review);
    if (path === ROOT) return json(summaryFixture(review));
    if (path === `${ROOT}/review/history`) return json(historyFixture(review));
    if (path === `${ROOT}/review/approve` || path === `${ROOT}/review/request-changes`) {
      const body = route.request().postDataJSON();
      decisions.push(body);
      if (conflict) {
        conflict = false;
        review = { ...review, revision: 'b'.repeat(64) };
        return json(
          {
            error: {
              code: 'CONFLICT',
              message: 'Review changed',
              details: { reason: 'STALE_REVIEW' },
            },
          },
          409,
        );
      }
      const accepted = path.endsWith('/approve');
      review = {
        ...review,
        revision: 'c'.repeat(64),
        availableActions: [],
        canWork: accepted,
        provider: {
          ...review.provider,
          providerStatus: accepted ? 'ACTIVE' : 'REJECTED',
          onboardingState: accepted ? 'ACCEPTED' : 'RETURNED',
        },
        submission: {
          ...review.submission!,
          decision: accepted ? 'ACCEPTED' : 'RETURNED',
          decidedAt: STAMP,
          feedback: accepted
            ? null
            : {
                requestedAt: STAMP,
                items: body.feedback.map((item: object, index: number) => ({
                  ...item,
                  id: `feedback-${index}`,
                })),
              },
        },
      };
      return json({ changed: true, review });
    }
    if (path === `${ROOT}/portfolio`) return json(PORTFOLIO);
    if (path === `${ROOT}/portfolio/portfolio-1/review`) {
      portfolioDecisions.push(route.request().postDataJSON());
      return json(PORTFOLIO.items[0]);
    }
    if (path === `${ROOT}/portfolio/portfolio-1/media`) {
      portfolioReads.push(path);
      if (portfolioMediaFailure) {
        const failure = portfolioMediaFailure;
        portfolioMediaFailure = undefined;
        if (failure === 'not-found') return json({ error: { code: 'NOT_FOUND' } }, 404);
        if (failure === 'forbidden') return json({ error: { code: 'FORBIDDEN' } }, 403);
        return route.fulfill({
          contentType: 'image/png',
          body: Buffer.from('unreadable image bytes'),
        });
      }
      return route.fulfill({
        contentType: 'image/png',
        body: PNG,
        headers: { 'Cache-Control': 'private, no-store' },
      });
    }
    const requestedDocument = review.verification?.documents.find(
      (document) => path === `/v1/verification/documents/${document.id}/content`,
    );
    if (requestedDocument) {
      evidenceReads.push(path);
      if (!requestedDocument.viewable) return json({ error: { code: 'NOT_FOUND' } }, 404);
      return route.fulfill({
        body: IDENTITY_PDF,
        contentType: 'application/pdf',
        headers: {
          'Content-Disposition': 'attachment; filename="Identity document.pdf"',
          'Access-Control-Expose-Headers': 'Content-Disposition',
          'Cache-Control': 'private, no-store',
        },
      });
    }
    if (path === '/v1/admin/providers') {
      directoryQueries.push(url.searchParams);
      const next = url.searchParams.get('cursor') === 'page-two';
      return json({
        items: [
          {
            ...summaryFixture(review),
            id: next ? PROFILE : 'first-provider',
            displayName: next ? SNAPSHOT.profile.displayName : 'First page provider',
            email: 'provider@example.test',
            initials: 'AP',
            status: 'PENDING_REVIEW',
            serviceAreaCity: 'Damascus',
            serviceAreaCountry: 'SY',
            submittedForReviewAt: STAMP,
          },
        ],
        total: 2,
        counts: { all: 2, pendingReview: 2, active: 0, returned: 0, suspended: 0, draft: 0 },
        nextCursor: next ? null : 'page-two',
      });
    }
    if (path.includes('/notifications/unread-count')) return json({ count: 0 });
    return json({ items: [], nextCursor: null });
  });
  await page.goto(options.path ?? `/admin/providers/${PROFILE}`);
  if (!options.denied && !options.path)
    await expect(page.getByTestId('admin-provider-review-workspace')).toBeVisible();
  return { decisions, evidenceReads, portfolioReads, portfolioDecisions, directoryQueries };
}

test('work area map loads only on request and keeps the reviewed pin read-only', async ({
  page,
}) => {
  const tiles: string[] = [];
  await page.route('https://tile.openstreetmap.org/**', (route) => {
    tiles.push(route.request().url());
    return route.fulfill({ contentType: 'image/png', body: PNG });
  });
  const state = await open(page, 'en');
  await openReviewTask(page, 'WORK_AREA');
  const show = page.getByRole('button', { name: 'Show map — Work area' });
  await expect(show).toHaveAttribute('aria-expanded', 'false');
  expect(tiles).toEqual([]);
  await show.click();
  const map = page.getByRole('region', { name: 'Work area map' });
  await expectStreetMap(map);
  const pin = map.locator('.leaflet-marker-icon');
  await expect(pin).toBeVisible();
  await expect(pin).not.toHaveClass(/leaflet-marker-draggable/);
  await expectNoHorizontalPageOverflow(page);
  await page.getByRole('button', { name: 'Hide map — Work area' }).click();
  await expect(map).toHaveCount(0);
  expect(state.decisions).toEqual([]);
});

for (const lang of ['en', 'ar'] as const) {
  for (const theme of ['light', 'dark'] as const) {
    test(`six-task dossier is legible and accessible (${lang}, ${theme}, UI fixture)`, async ({
      page,
    }, testInfo) => {
      await open(page, lang);
      if (theme === 'dark')
        await page
          .getByRole('button', { name: lang === 'ar' ? 'الوضع الداكن' : 'Dark theme', exact: true })
          .click();
      expect((await htmlLangDir(page)).dir).toBe(lang === 'ar' ? 'rtl' : 'ltr');
      for (const [index, task] of ADMIN_PROVIDER_REVIEW_TASK_IDS.entries()) {
        await openReviewTask(page, task);
        const section = page.getByRole('region', { name: SECTION_NAMES[lang][index], exact: true });
        await expect(section).toBeVisible();
        await expect(section.getByRole('heading', { level: 2 })).toBeVisible();
        await expect(page.getByTestId('review-approve')).toBeEnabled();
        await expectNoHorizontalPageOverflow(page);
        const audit = await new AxeBuilder({ page })
          .include('[data-testid="admin-provider-review-workspace"]')
          .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
          .analyze();
        await testInfo.attach(`axe-admin-dossier-${task}.json`, {
          body: JSON.stringify(audit, null, 2),
          contentType: 'application/json',
        });
        expect(audit.violations).toEqual([]);
        await page.evaluate(() => window.scrollTo(0, 0));
        const screenshot = testInfo.outputPath(`admin-tabs-v1-${lang}-${theme}-${task}.png`);
        await page.screenshot({ path: screenshot, fullPage: true, animations: 'disabled' });
        await testInfo.attach(`Admin tabs ${lang} ${theme} ${task} (API fixture)`, {
          path: screenshot,
          contentType: 'image/png',
        });
      }
    });
  }

  test(`approval requires explicit accessible confirmation (${lang})`, async ({ page }) => {
    const state = await open(page, lang);
    const opener = page.getByTestId('review-approve');
    await opener.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAccessibleName(
      lang === 'ar' ? 'هل توافق على هذا الطلب؟' : 'Approve this application?',
    );
    expect(state.decisions).toHaveLength(0);
    // Keyboard containment in a real browser, including Shift+Tab wrap.
    await dialog.getByTestId('review-confirm').focus();
    for (let index = 0; index < 8; index++) {
      await page.keyboard.press('Tab');
      expect(await dialog.evaluate((element) => element.contains(document.activeElement))).toBe(
        true,
      );
    }
    await page.keyboard.press('Escape');
    await expect(dialog).not.toBeVisible();
    await expect(opener).toBeFocused();
    await opener.click();
    await page.getByTestId('review-approval-ack').check();
    await page.getByTestId('review-confirm').click();
    await expect.poll(() => state.decisions.length).toBe(1);
    expect(state.decisions[0]).toMatchObject({
      submissionId: 'submission-1',
      expectedRevision: 'a'.repeat(64),
    });
    expect(state.decisions[0].idempotencyKey.length).toBeGreaterThan(7);
  });

  test(`tabs support keyboard, reload and retained unsent notes without approving (${lang})`, async ({
    page,
  }) => {
    const state = await open(page, lang);
    const workspace = page.getByTestId('admin-provider-review-workspace');
    await expect(workspace).toHaveAttribute('data-admin-review-layout', 'tabbed-v1');
    await page.getByTestId('review-private-note').fill(NOTE);
    await openReviewTask(page, 'BASICS_IDENTITY');
    await page.getByTestId('review-tab-BASICS_IDENTITY').focus();
    await page.keyboard.press(lang === 'ar' ? 'ArrowLeft' : 'ArrowRight');
    await expect(page.getByTestId('review-tab-SERVICES_EXPERIENCE')).toBeFocused();
    await expect(page.getByTestId('review-tab-SERVICES_EXPERIENCE')).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await page.keyboard.press('End');
    await expect(page.getByTestId('review-tab-REVIEW_SUBMISSION')).toBeFocused();
    await page.keyboard.press('Home');
    await expect(page.getByTestId('review-tab-BASICS_IDENTITY')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByTestId('review-panel-BASICS_IDENTITY')).toBeFocused();
    for (const task of ADMIN_PROVIDER_REVIEW_TASK_IDS) await openReviewTask(page, task);
    await expect(page.getByTestId('review-private-note')).toHaveValue(NOTE);
    expect(state.decisions).toHaveLength(0);
    expect(state.evidenceReads).toHaveLength(0);
    expect(state.portfolioReads).toHaveLength(0);
    await openReviewTask(page, 'WORKING_HOURS');
    await page.getByTestId('review-source-current').click();
    await expect(page.getByTestId('review-tab-WORKING_HOURS')).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(page).toHaveURL(/reviewTab=WORKING_HOURS/);
    await page.reload();
    await expect(page.getByTestId('review-tab-WORKING_HOURS')).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(workspace.getByRole('tabpanel')).toHaveCount(1);
    await expect(page.getByTestId('review-panel-BASICS_IDENTITY')).toBeHidden();
  });
}

test('server blocker links select hidden panels and the decision anchor preserves the selection', async ({
  page,
}) => {
  const review = fixture();
  review.availableActions = ['requestChanges'];
  review.blockers = [{ code: 'CATEGORY_REVIEW_REQUIRED', taskId: 'SERVICES_EXPERIENCE' }];
  const state = await open(page, 'en', { review });
  const link = page.locator('#review-decision-panel a[href="#review-section-SERVICES_EXPERIENCE"]');
  await link.click();
  await expect(page.getByTestId('review-tab-SERVICES_EXPERIENCE')).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByTestId('review-panel-SERVICES_EXPERIENCE')).toBeFocused();
  await expect(page).toHaveURL(/reviewTab=SERVICES_EXPERIENCE/);
  await expect(page.getByTestId('review-approve')).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId('review-panel-SERVICES_EXPERIENCE')).toBeVisible();
  // The mobile shortcut is a normal anchor, not a tab change or an approval command.
  await page.setViewportSize({ width: 390, height: 844 });
  const mobileDecision = page.getByRole('link', { name: 'Review decision', exact: true });
  await expect(mobileDecision).toHaveAttribute('href', '#review-decision-panel');
  await mobileDecision.click();
  await expect(page.getByTestId('review-tab-SERVICES_EXPERIENCE')).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByTestId('review-approve')).toHaveCount(0);
  expect(state.decisions).toHaveLength(0);
});

test('a 409 keeps correction instructions and private notes until a refreshed decision is confirmed', async ({
  page,
}) => {
  const state = await open(page, 'en', { conflictOnce: true });
  await page.getByTestId('review-private-note').fill(NOTE);
  await page.getByTestId('review-request-changes').click();
  await page.getByTestId('review-correction-task-0').selectOption('WORK_AREA');
  await page.getByTestId('review-correction-message-0').fill(INSTRUCTION);
  await page.getByTestId('review-confirm').click();
  await expect(page.getByTestId('review-conflict')).toBeVisible();
  expect(state.decisions[0]).toMatchObject({
    expectedRevision: 'a'.repeat(64),
    note: NOTE,
    feedback: [expect.objectContaining({ taskId: 'WORK_AREA', providerMessage: INSTRUCTION })],
  });
  await expect(page.getByTestId('review-correction-message-0')).toHaveValue(INSTRUCTION);
  await page.getByRole('dialog').getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(page.getByTestId('review-private-note')).toHaveValue(NOTE);
  await page.getByTestId('review-request-changes').click();
  await expect(page.getByTestId('review-correction-message-0')).toHaveValue(INSTRUCTION);
  await page.getByTestId('review-confirm').click();
  await expect.poll(() => state.decisions.length).toBe(2);
  expect(state.decisions[1]).toMatchObject({ expectedRevision: 'b'.repeat(64), note: NOTE });
  expect(state.decisions[1].idempotencyKey).not.toBe(state.decisions[0].idempotencyKey);
});

test('manual identity review displays only the protected JPEG before the separate decision', async ({
  page,
}) => {
  const review = fixture();
  const kase = review.verification!;
  const image = kase.documents[0]!;
  Object.assign(kase, {
    state: 'DRAFT',
    scanMode: 'MANUAL',
    submittedAt: null,
    blockedReason: 'NOT_SUBMITTED',
  });
  Object.assign(image, {
    detectedMimeType: 'image/png',
    displayFilename: 'identity.png',
    scanState: 'PENDING',
    manualReview: 'AVAILABLE',
    viewable: false,
  });
  const state = await open(page, 'ar', { review });
  // Exercise an actual browser decode, without storing real identity evidence.
  const jpeg = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = '#202020';
    context.font = '22px sans-serif';
    context.fillText('Test document', 40, 85);
    return canvas.toDataURL('image/jpeg');
  });
  const requests: string[] = [];
  await page.route('**/v1/admin/verification/documents/document-1/manual-preview', (route) => {
    requests.push('preview');
    return route.fulfill({
      contentType: 'image/jpeg',
      body: Buffer.from(jpeg.split(',')[1]!, 'base64'),
    });
  });
  await page.route('**/v1/admin/verification/documents/document-1/manual-confirm', (route) => {
    requests.push('confirm');
    image.manualReview = 'CONFIRMED';
    kase.state = 'SUBMITTED';
    kase.submittedAt = STAMP;
    kase.blockedReason = null;
    kase.availableActions = ['approve'];
    return route.fulfill({ json: { confirmed: true } });
  });
  await page.route('**/v1/admin/verification/cases/case-1/approve', (route) => {
    requests.push('approve');
    kase.state = 'VERIFIED';
    kase.availableActions = [];
    return route.fulfill({
      json: { caseId: kase.id, state: kase.state, changed: true, availableActions: [] },
    });
  });
  await openReviewTask(page, 'BASICS_IDENTITY');
  await expect(page.getByTestId('review-evidence-download-document-1')).toHaveCount(0);
  await page.getByTestId('review-evidence-document-1').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByTestId('identity-evidence-image')).toBeVisible();
  await expect(dialog.getByTestId('identity-manual-confirm')).toBeEnabled();
  await expect(dialog.getByRole('button', { name: /تنزيل/ })).toHaveCount(0);
  await expectNoHorizontalPageOverflow(page);
  await dialog.getByTestId('identity-manual-confirm').click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId('review-case-approve')).toBeEnabled();
  expect(requests).toEqual(['preview', 'confirm']);
  await page.getByTestId('review-case-approve').click();
  await dialog.getByTestId('review-identity-inspection-confirm').check();
  await dialog.getByRole('combobox').selectOption('DOCUMENTS_COMPLETE_AND_LEGIBLE');
  await dialog.getByTestId('review-case-confirm').click();
  await expect(page.getByTestId('review-identity-next-step')).toHaveAttribute(
    'data-step',
    'verified',
  );
  expect(requests).toEqual(['preview', 'confirm', 'approve']);
  expect(state.evidenceReads).toEqual([]);
  expect(state.decisions).toEqual([]);
  await expectNoHorizontalPageOverflow(page);
});

test('restricted evidence and pending portfolio bytes are fetched only after an explicit action', async ({
  page,
}) => {
  const state = await open(page, 'en');
  await openReviewTask(page, 'PORTFOLIO');
  await expect(page.getByTestId('review-portfolio-portfolio-1')).toBeVisible();
  expect(state.evidenceReads).toEqual([]);
  expect(state.portfolioReads).toEqual([]);
  await expect(page.locator('img[src*="verification/"]')).toHaveCount(0);
  await openReviewTask(page, 'BASICS_IDENTITY');
  const download = page.waitForEvent('download');
  await page.getByTestId('review-evidence-download-document-1').click();
  expect((await download).suggestedFilename()).toBe('Identity document.pdf');
  expect(state.evidenceReads).toEqual(['/v1/verification/documents/document-1/content']);
  await page.getByTestId('review-evidence-document-1').click();
  const identityDialog = page.getByRole('dialog');
  await expect(identityDialog.getByTestId('identity-evidence-pdf')).toBeVisible();
  await expect(identityDialog.getByRole('region')).toHaveAttribute('aria-busy', 'false');
  await identityDialog.getByTestId('identity-evidence-zoom-in').click();
  await expect(identityDialog.getByRole('group')).toContainText('125%');
  await expect.poll(() => state.evidenceReads.length).toBe(2);
  await page.keyboard.press('Escape');
  await expect(identityDialog).not.toBeVisible();
  await expect(page.getByTestId('review-evidence-document-1')).toBeFocused();
  await openReviewTask(page, 'PORTFOLIO');
  await page.getByTestId('review-portfolio-open-portfolio-1').click();
  await expect.poll(() => state.portfolioReads.length).toBe(1);
  await expect(page.getByRole('dialog').getByRole('img')).toBeVisible();
});

for (const failure of ['not-found', 'forbidden', 'invalid-image'] as const) {
  test(`a ${failure} portfolio preview prevents approval and can recover through a fresh inspection (UI fixture)`, async ({
    page,
  }) => {
    const state = await open(page, 'en', { portfolioMediaFailureOnce: failure });
    await openReviewTask(page, 'PORTFOLIO');
    await page.getByTestId('review-portfolio-open-portfolio-1').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('alert')).toBeVisible();
    await expect(page.getByTestId('review-portfolio-action-approve')).toBeDisabled();
    if (failure === 'forbidden') {
      // An explicit permission denial cannot permit decisions using an older
      // list's permissions. The server also reauthorizes every mutation.
      await expect(page.getByTestId('review-portfolio-action-reject')).toBeDisabled();
    } else {
      // An unavailable or unreadable supplied image cannot be accepted, but
      // its server-authorized rejection can request a provider replacement.
      await expect(page.getByTestId('review-portfolio-action-reject')).toBeEnabled();
    }
    expect(state.portfolioDecisions).toEqual([]);
    await page.getByTestId('review-portfolio-media-retry').click();
    const image = dialog.getByRole('img');
    await expect
      .poll(() => image.evaluate((element) => (element as HTMLImageElement).naturalWidth))
      .toBeGreaterThan(0);
    await expect(page.getByTestId('review-portfolio-action-approve')).toBeEnabled();
    await expect(page.getByTestId('review-portfolio-action-reject')).toBeEnabled();
    expect(state.portfolioReads).toHaveLength(2);
    expect(state.portfolioDecisions).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('review-portfolio-open-portfolio-1')).toBeFocused();
  });
}

for (const lang of ['en', 'ar'] as const) {
  test(`retained historical identity remains inspectable while erased history stays unavailable (${lang}, UI fixture)`, async ({
    page,
  }) => {
    const review = fixture();
    const document = review.verification!.documents[0]!;
    review.verification!.documents.push(
      {
        ...document,
        id: 'previous-retained',
        supersededAt: STAMP,
        retentionState: 'ACTIVE',
        viewable: true,
      },
      {
        ...document,
        id: 'previous-erased',
        supersededAt: STAMP,
        retentionState: 'ERASED',
        viewable: false,
        evidenceDeletedAt: STAMP,
      },
    );
    const state = await open(page, lang, { review });
    const history = page
      .getByTestId('review-identity')
      .locator('details')
      .filter({
        has: page.locator('summary', {
          hasText: lang === 'ar' ? 'الوثائق السابقة' : 'Previous documents',
        }),
      });
    await history.locator('summary').click();
    await expect(history.getByTestId('review-evidence-previous-retained')).toBeEnabled();
    await expect(history.getByTestId('review-evidence-download-previous-retained')).toBeEnabled();
    await expect(history.getByTestId('review-evidence-previous-erased')).toHaveCount(0);
    await expect(history.getByTestId('review-evidence-download-previous-erased')).toHaveCount(0);
    await expect(history.getByTestId('evidence-retention-notice')).toContainText(
      lang === 'ar'
        ? 'حُذف الملف من مخزن الأدلة'
        : 'The file has been removed from the evidence store',
    );
    await expect(history).not.toContainText(lang === 'ar' ? 'بانتظار المراجعة' : 'Pending review');
    await history.getByTestId('review-evidence-previous-retained').click();
    await expect(page.getByTestId('identity-evidence-pdf')).toBeVisible();
    await expect(page.getByRole('dialog').getByRole('region')).toHaveAttribute(
      'aria-busy',
      'false',
    );
    await page.keyboard.press('Escape');
    await expect(history.getByTestId('review-evidence-previous-retained')).toBeFocused();
    expect(state.evidenceReads).toEqual(['/v1/verification/documents/previous-retained/content']);
    expect(state.decisions).toEqual([]);
    await expectNoHorizontalPageOverflow(page);
  });
}

test('read-only reviewers can inspect metadata without decision or evidence access', async ({
  page,
}) => {
  const review = fixture();
  review.permissions = { canDecide: false, canViewEvidence: false, canModeratePortfolio: false };
  review.availableActions = [];
  review.blockers = [{ code: 'PERMISSION_REQUIRED' }];
  review.verification!.documents[0]!.viewable = false;
  const state = await open(page, 'en', { review });
  await expect(page.getByTestId('review-evidence-document-1')).toBeDisabled();
  await expect(page.getByTestId('review-approve')).toHaveCount(0);
  await expect(page.getByTestId('review-request-changes')).toHaveCount(0);
  expect(state.decisions).toEqual([]);
  expect(state.evidenceReads).toEqual([]);
});

test('historic missing fields remain distinct from the current profile', async ({ page }) => {
  const review = fixture();
  review.submission!.snapshot = null;
  review.current.profile.displayName = 'Current profile name only';
  review.availableActions = ['requestChanges'];
  review.blockers = [{ code: 'SNAPSHOT_UNAVAILABLE' }];
  await open(page, 'en', { review });
  await expect(
    page.getByRole('region', { name: 'Basics & identity', exact: true }),
  ).not.toContainText('Current profile name only');
  await expect(page.getByTestId('review-approve')).toHaveCount(0);
  await page.getByTestId('review-source-current').click();
  await expect(page.getByRole('region', { name: 'Basics & identity', exact: true })).toContainText(
    'Current profile name only',
  );
});

test('a forbidden dossier exposes neither submitted fields nor controls', async ({ page }) => {
  await open(page, 'en', { denied: true });
  await expect(
    page.getByText('You do not have permission to view this provider review.'),
  ).toBeVisible();
  await expect(page.getByRole('region', { name: 'Basics & identity', exact: true })).toHaveCount(0);
  await expect(page.getByTestId('review-approve')).toHaveCount(0);
  await expect(page.getByRole('tab')).toHaveCount(0);
  await expect(page.getByRole('tabpanel', { includeHidden: true })).toHaveCount(0);
});

test('activity keeps the filtered directory and opens only the selected provider', async ({
  page,
}) => {
  const review = fixture();
  review.permissions.activity = ['bookings'];
  const path = '/admin/providers?query=Ahmad&cursor=page-two';
  const reads: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith(`${ROOT}/activity/`)) reads.push(url.pathname);
  });
  const state = await open(page, 'en', { review, path });
  await page.getByTestId('section-nav-activity').click();
  const row = page.getByTestId(`provider-row-${PROFILE}`);
  const activity = row.getByRole('link', { name: /View activity/ });
  await expect(activity).toBeVisible();
  expect(reads).toEqual([]);
  await activity.click();
  await expect(page.getByRole('button', { name: 'Professional activity' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.getByText('No records in this section.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Conversations' })).toHaveCount(0);
  await expect(page.getByTestId('review-approve')).toHaveCount(0);
  await page.getByRole('button', { name: 'Decision history' }).click();
  await expect(page.getByTestId('review-history')).toContainText('Application submitted');
  await expectNoHorizontalPageOverflow(page);
  expect(reads).toEqual([`${ROOT}/activity/bookings`]);
  expect(state.evidenceReads).toEqual([]);
  expect(state.decisions).toEqual([]);
  await page.getByRole('button', { name: 'Back to providers', exact: true }).click();
  await expect(page.getByTestId('section-nav-activity')).toHaveAttribute('aria-current', 'page');
  expect(new URL(page.url()).search).toBe('?query=Ahmad&cursor=page-two&view=activity');
});

test('directory pagination, filters and the return route survive opening a provider', async ({
  page,
}) => {
  const state = await open(page, 'en', {
    path: '/admin/providers?status=PENDING_REVIEW&query=Ahmad',
  });
  const directory = page.getByTestId('admin-provider-directory');
  await expect(directory).toBeVisible();
  await directory.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page).toHaveURL(/cursor=page-two/);
  await directory
    .getByRole('link', { name: `Open profile ${SNAPSHOT.profile.displayName}` })
    .click();
  await expect(page.getByTestId('admin-provider-review-workspace')).toBeVisible();
  await openReviewTask(page, 'WORKING_HOURS');
  await page.reload();
  await expect(page.getByTestId('review-tab-WORKING_HOURS')).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await page.getByRole('button', { name: 'Back to providers', exact: true }).click();
  await expect(directory).toBeVisible();
  const restored = new URL(page.url());
  expect(restored.searchParams.get('status')).toBe('PENDING_REVIEW');
  expect(restored.searchParams.get('query')).toBe('Ahmad');
  expect(restored.searchParams.get('cursor')).toBe('page-two');
  expect(
    state.directoryQueries.some(
      (query) => query.get('cursor') === 'page-two' && query.get('query') === 'Ahmad',
    ),
  ).toBe(true);
  await expectNoHorizontalPageOverflow(page);
});

test('Arabic dossier adapts to narrow phones and small desktop without losing actions', async ({
  page,
}, testInfo) => {
  await open(page, 'ar');
  for (const width of [320, 390, 430, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expectNoHorizontalPageOverflow(page);
    for (const task of ADMIN_PROVIDER_REVIEW_TASK_IDS) {
      const tab = page.getByTestId(`review-tab-${task}`);
      const box = await tab.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.width).toBeGreaterThanOrEqual(44);
      expect(box!.height).toBeGreaterThanOrEqual(44);
      expect(box!.x).toBeGreaterThanOrEqual(-1);
      expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
    }
    const action = page.getByTestId('review-approve');
    await action.scrollIntoViewIfNeeded();
    const box = await action.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThanOrEqual(44);
    expect(box!.height).toBeGreaterThanOrEqual(44);
    expect(box!.x).toBeGreaterThanOrEqual(-1);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({
      path: testInfo.outputPath(`admin-ar-width-${width}.png`),
      fullPage: true,
      animations: 'disabled',
    });
  }
});

for (const lang of ['en', 'ar'] as const) {
  for (const state of ['EXPIRED', 'ERASING', 'ERASED'] as const) {
    test(`retention availability ${lang} ${state} (server fixture, no storage proof)`, async ({
      page,
    }, testInfo) => {
      const review = fixture();
      review.verification!.documents = review.verification!.documents.map((document) => ({
        ...document,
        retentionState: state,
        viewable: false,
        evidenceDeletedAt: state === 'ERASED' ? STAMP : null,
      }));
      const harness = await open(page, lang, { review });
      const panel = page.getByTestId('review-identity');
      await expect(panel.getByTestId('evidence-retention-notice')).toHaveCount(
        review.verification!.documents.length,
      );
      const phrase = {
        en: {
          EXPIRED: 'erasure has not been confirmed',
          ERASING: 'Erasure is in progress',
          ERASED: 'The file has been removed from the evidence store',
        },
        ar: {
          EXPIRED: 'لم يتأكد المحو بعد',
          ERASING: 'المحو قيد التنفيذ',
          ERASED: 'حُذف الملف من مخزن الأدلة',
        },
      }[lang][state];
      await expect(panel.getByTestId('evidence-retention-notice').first()).toContainText(phrase);
      for (const document of review.verification!.documents) {
        await expect(page.getByTestId(`review-evidence-${document.id}`)).toBeDisabled();
        await expect(page.getByTestId(`review-evidence-download-${document.id}`)).toBeDisabled();
      }
      expect(harness.evidenceReads).toHaveLength(0);
      expect((await htmlLangDir(page)).dir).toBe(lang === 'ar' ? 'rtl' : 'ltr');
      await expectNoHorizontalPageOverflow(page);
      const audit = await new AxeBuilder({ page })
        .include('[data-testid="review-identity"]')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze();
      expect(audit.violations).toEqual([]);
      await testInfo.attach(`retention-${lang}-${state}-axe.json`, {
        body: JSON.stringify(audit),
        contentType: 'application/json',
      });
      const screenshot = testInfo.outputPath(`retention-${lang}-${state}.png`);
      await panel.screenshot({ path: screenshot, animations: 'disabled' });
      await testInfo.attach(`retention-${lang}-${state} (UI fixture)`, {
        path: screenshot,
        contentType: 'image/png',
      });
    });
  }
}
