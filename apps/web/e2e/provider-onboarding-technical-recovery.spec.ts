import { expect, test, type Page, type Route } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { expectNoHorizontalPageOverflow, seedLanguage, stubApi } from './fixtures';

// Real Chromium layout/navigation; failure and persistence HTTP responses are
// controlled here. Actual Postgres + authenticated command semantics are
// covered by onboarding-review-submit.integration.spec.ts.
const PROVIDER = {
  id: 'u-provider',
  email: 'provider@example.test',
  firstName: 'Pat',
  lastName: 'Provider',
  status: 'ACTIVE',
  emailVerifiedAt: '2026-08-01T00:00:00Z',
  mfaEnabled: false,
  roles: ['customer', 'provider'],
};
const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const base = (missingHeadline = false) => ({
  draftId: 'recovery-browser',
  state: 'DRAFT',
  version: 3,
  editable: true,
  completedSteps: [],
  steps: [],
  missing: missingHeadline ? [{ field: 'headline', code: 'REQUIRED' }] : [],
  complete: false,
  percentComplete: 0,
  policyVersion: 'p1',
  lastSavedAt: null,
  data: {
    displayName: 'Pat Provider',
    headline: missingHeadline ? null : 'Electrician',
    professionalTitle: 'Electrician',
    bio: 'Experienced electrician for residential repairs and installation.',
    phoneNumber: '+963991234567',
    availability: [],
    timezone: 'Asia/Damascus',
    resolvedTimezone: {
      resolved: 'Asia/Damascus',
      display: { city: 'Damascus', offset: 'UTC+3' },
      needsConfirmation: false,
    },
  },
});
async function setup(
  page: Page,
  lang: 'ar' | 'en',
  taskId: 'PORTFOLIO' | 'WORKING_HOURS' | 'PUBLIC_PROFILE',
  missingHeadline = false,
) {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await seedLanguage(page, lang);
  await page.addInitScript(() =>
    window.localStorage.setItem('hsm.ff.providerOnboardingV2', 'true'),
  );
  await stubApi(page, { me: PROVIDER });
  let current: Record<string, unknown> = base(missingHeadline);
  const hubTaskId = taskId === 'PUBLIC_PROFILE' ? 'PORTFOLIO' : taskId;
  const calls: Array<{ route: string; body: Record<string, unknown> }> = [];
  await page.route('**/v1/me/provider/onboarding/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/hub'))
      return json(route, {
        status: 'DRAFT',
        tasks: [
          { id: hubTaskId, group: 'PROFILE', status: 'AVAILABLE', title: taskId, description: '' },
        ],
        progress: { complete: 0, total: 6 },
        nextAction: { kind: 'COMPLETE_TASK', taskId: hubTaskId },
        deferredSteps: current.deferredSteps ?? [],
      });
    if (path.includes('/steps/')) {
      const body = route.request().postDataJSON();
      calls.push({ route: path, body });
      return json(
        route,
        { error: { code: 'DEPENDENCY_UNAVAILABLE', requestId: 'save-hours-fault' } },
        503,
      );
    }
    if (path.endsWith('/deferred-steps')) {
      const body = route.request().postDataJSON();
      calls.push({ route: path, body });
      current = {
        ...current,
        version: 4,
        deferredSteps: [
          {
            id: 'deferral-browser',
            taskId: body.taskId,
            incidentId: body.incidentId,
            createdAt: '2026-12-12T06:00:00Z',
            pendingData: body.pendingData ?? null,
          },
        ],
      };
      return json(route, current);
    }
    return json(route, current);
  });
  await page.route('**/v1/technical/incidents/report', async (route) => {
    calls.push({ route: '/v1/technical/incidents/report', body: route.request().postDataJSON() });
    return json(route, { id: 'incident-browser' }, 202);
  });
  await page.route('**/v1/me/provider/portfolio', (route) =>
    json(route, { items: [], remainingSlots: 8, maxItems: 8 }),
  );
  await page.route('**/v1/me/provider/public-profile/preview', (route) =>
    json(route, {
      profile: {
        displayName: 'Pat Provider',
        initials: 'PP',
        avatarUrl: null,
        about: { headline: 'Electrician', bio: 'An electrician.' },
        area: { city: 'Damascus', country: 'Syria' },
        standing: { ratingAvg: 0, reviewCount: 0, completedJobs: 0, verified: false },
        portfolio: [],
        services: [],
      },
      awaitingReviewCount: 0,
      publicProfileRouteAvailable: false,
      moderationReviewAvailable: false,
    }),
  );
  await page.route('**/v1/media/presigned-url', (route) =>
    json(route, { error: { code: 'DEPENDENCY_UNAVAILABLE', requestId: 'photo-fault' } }, 503),
  );
  return { calls, pageErrors };
}

for (const lang of ['ar', 'en'] as const) {
  for (const field of ['bio', 'headline'] as const) {
    test(`${lang}: focused profile ${field} can defer a failed autosave on the first click`, async ({
      page,
    }) => {
      const { calls, pageErrors } = await setup(page, lang, 'PUBLIC_PROFILE', field === 'headline');
      await page.goto('/provider/onboarding/PORTFOLIO');
      const input = page.getByTestId(field === 'bio' ? 'bio-input' : 'headline-recovery-input');
      const value =
        field === 'bio'
          ? 'Qualified electrician offering careful electrical repairs and safe home installation.'
          : 'Qualified electrician';
      await input.fill(value);
      const recovery = page.getByTestId('technical-recovery-PUBLIC_PROFILE');
      await expect(recovery).toBeVisible();
      await expect(input).toBeFocused();
      // Real pointerdown → blur → click ordering is the regression boundary.
      // An unchanged blur must not replace the error card before the click reaches it.
      await recovery.getByRole('button').click();
      await expect(page).toHaveURL(/\/provider\/onboarding$/);
      expect(calls.filter((call) => call.route.endsWith('/steps/PROFILE'))).toHaveLength(1);
      expect(
        calls.find((call) => call.route.endsWith('/deferred-steps'))?.body.pendingData,
      ).toEqual({ [field]: value });
      await page.goto('/provider/onboarding/PORTFOLIO');
      await page.reload();
      await expect(
        page.getByTestId(field === 'bio' ? 'bio-input' : 'headline-recovery-input'),
      ).toHaveValue(value);
      await expect(page.getByTestId('task-save-status')).toHaveAttribute('data-status', 'deferred');
      await expectNoHorizontalPageOverflow(page);
      expect(pageErrors).toEqual([]);
    });
  }

  test(`${lang}: failed photo continues with a visible reminder after a full browser reload`, async ({
    page,
  }, testInfo) => {
    const { calls, pageErrors } = await setup(page, lang, 'PORTFOLIO');
    await page.goto('/provider/onboarding/PORTFOLIO#portfolio');
    await page.getByTestId('portfolio-file-input').setInputFiles({
      name: 'work.jpg',
      mimeType: 'image/jpeg',
      buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x01]),
    });
    await page.getByRole('checkbox').check();
    await page.getByTestId('portfolio-consent-agree').click();
    const recovery = page.getByTestId('technical-recovery-PORTFOLIO');
    await expect(recovery).toBeVisible();
    await expect
      .poll(() => calls.filter((call) => call.route.endsWith('/incidents/report')).length)
      .toBe(1);
    expect(calls.find((call) => call.route.endsWith('/incidents/report'))?.body).toMatchObject({
      application: 'PROVIDER',
      operation: 'portfolio_upload',
      requestId: 'photo-fault',
    });
    await expectNoHorizontalPageOverflow(page);
    const accessibility = await new AxeBuilder({ page })
      .include('[data-testid="technical-recovery-PORTFOLIO"]')
      .analyze();
    expect(accessibility.violations).toEqual([]);
    await recovery.screenshot({ path: testInfo.outputPath(`photo-outage-${lang}.png`) });
    await recovery.getByRole('button').click();
    await expect(page).toHaveURL(/\/provider\/onboarding$/);
    await expect(page.getByTestId('onboarding-deferred-steps')).toBeVisible();
    await page.reload();
    await expect(page.getByTestId('onboarding-deferred-steps')).toBeVisible();
    expect(calls.filter((call) => call.route.endsWith('/incidents/report'))).toHaveLength(1);
    expect(calls.find((call) => call.route.endsWith('/deferred-steps'))?.body).toEqual({
      taskId: 'PORTFOLIO',
      incidentId: 'incident-browser',
      version: 3,
    });
    expect(pageErrors).toEqual([]);
  });

  test(`${lang}: applied hours survive a failed save, continuation and reload without a saved claim`, async ({
    page,
  }, testInfo) => {
    const { calls, pageErrors } = await setup(page, lang, 'WORKING_HOURS');
    await page.goto('/provider/onboarding/WORKING_HOURS');
    await page.getByTestId('day-toggle-1').click();
    await page.getByTestId('apply-to-selected').click();
    const recovery = page.getByTestId('technical-recovery-WORKING_HOURS');
    await expect(recovery).toBeVisible();
    await expectNoHorizontalPageOverflow(page);
    await recovery.getByRole('button').click();
    await expect(page).toHaveURL(/\/provider\/onboarding$/);
    await page.goto('/provider/onboarding/WORKING_HOURS');
    await page.reload();
    await expect(page.getByTestId('day-toggle-1')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('task-save-status')).toHaveAttribute('data-status', 'deferred');
    await expect(page.getByTestId('retry-deferred-draft')).toBeVisible();
    await expectNoHorizontalPageOverflow(page);
    await page.screenshot({
      path: testInfo.outputPath(`hours-deferred-${lang}.png`),
      fullPage: true,
    });
    expect(calls.find((call) => call.route.endsWith('/deferred-steps'))?.body.pendingData).toEqual({
      availability: [{ dayOfWeek: 1, startMinute: 540, endMinute: 1020 }],
      timezone: 'Asia/Damascus',
    });
    expect(pageErrors).toEqual([]);
  });
}
