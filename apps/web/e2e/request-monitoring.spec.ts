import { expect, test, type Page } from '@playwright/test';
import type {
  IntakeDraftInput,
  IntakeDraftUpdate,
  IntakeSessionView,
  TechnicalIncidentDetail,
  TechnicalIncidentReportRequest,
} from '@homeservicemarketplace/contracts';
import { intakeCopy } from '../src/app/features/request-intake/copy';
import {
  INTAKE_TEST_CATALOG,
  intakeTestView,
} from '../src/app/features/request-intake/testFixtures';
import { expectNoHorizontalPageOverflow, seedLanguage, stubApi } from './fixtures';
import { assertFontsReady, serveVendoredAssets } from './prototype-assets';
import { chooseWorkType, completeMediaStep, openIntakeSection } from './request-intake-helpers';

const ROOT = '/v1/me/request-intakes';
const DRAFT_ID = 'private-draft-identifier';
const ASSET_ID = 'c000000000000000000000001';
const PRIVATE_DESCRIPTION = 'Private request description: 555000123 customer-private@example.test';
const PRIVATE_FILENAME = 'private-customer-photo.png';
const PRIVATE_SIGNED_TOKEN = 'private-signed-upload-token';
const CREATED = '2026-12-12T10:00:00.000Z';
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==',
  'base64',
);
const CUSTOMER = {
  id: 'request-diagnostic-customer',
  firstName: 'Request',
  lastName: 'Customer',
  email: 'request-fixture@example.test',
  status: 'ACTIVE',
  roles: ['customer'],
  emailVerifiedAt: CREATED,
  mfaEnabled: false,
};

/** Real UI and browser transport behavior against explicit API fixtures.
 * Server-side capture, authorization and persisted incident deduplication are
 * proved separately by the real HTTP/Postgres suites. The simulated server
 * occurrence below is used only to verify the console's presentation. */
async function prepareRequestDiagnostics(page: Page) {
  const assets = await serveVendoredAssets(page);
  await seedLanguage(page, 'ar');
  const state = {
    user: CUSTOMER,
    patches: [] as IntakeDraftUpdate[],
    reservations: [] as unknown[],
    uploads: [] as Buffer[],
    publications: [] as Record<string, unknown>[],
    reports: [] as TechnicalIncidentReportRequest[],
    incidents: [] as TechnicalIncidentDetail[],
    requests: [] as Array<{ path: string; method: string; application: string | undefined }>,
    unexpected: [] as string[],
    pageErrors: [] as string[],
    view: null as IntakeSessionView | null,
  };
  let patchFailures = 2;
  let reserveFailures = 1;
  let uploadFailures = 2;
  page.on('pageerror', (error) => state.pageErrors.push(error.message));

  const addIncident = (
    report: TechnicalIncidentReportRequest,
    source: 'SERVER' | 'FRONTEND' = 'FRONTEND',
  ): TechnicalIncidentDetail => {
    const number = state.incidents.length + 1;
    const incident: TechnicalIncidentDetail = {
      id: `request-incident-${number}`,
      number,
      title: 'Request operation failed',
      application: report.application,
      code: report.code,
      route: report.route,
      status: 'OPEN',
      priority: 'HIGH',
      occurrenceCount: 1,
      firstSeenAt: CREATED,
      lastSeenAt: CREATED,
      resolvedAt: null,
      assignee: null,
      version: 1,
      occurrences: [
        {
          id: `request-occurrence-${number}`,
          source,
          application: report.application,
          statusCode: report.statusCode ?? null,
          requestId: report.requestId ?? null,
          operation: report.operation ?? null,
          onboardingStep: null,
          release: null,
          diagnosticCode: source === 'SERVER' ? 'MEDIA_STORAGE_UNAVAILABLE' : null,
          diagnostics: report.diagnostics,
          createdAt: CREATED,
        },
      ],
      timeline: [],
      hasMoreOccurrences: false,
      hasMoreEvents: false,
    };
    state.incidents.push(incident);
    return incident;
  };
  await stubApi(page, {
    me: CUSTOMER,
    extra: {
      '/v1/services': {
        items: [
          {
            id: 'cat-plumbing',
            slug: 'plumbing',
            labelEn: 'Plumbing',
            labelAr: 'السباكة',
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
  await page.route('**/v1/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();
    const key = `${method} ${path}`;
    state.requests.push({ path, method, application: request.headers()['x-hsm-application'] });
    if (path === '/v1/auth/session' || path === '/v1/auth/me')
      return route.fulfill({ json: state.user });
    if (key === `GET ${ROOT}/templates`) return route.fulfill({ json: INTAKE_TEST_CATALOG });
    if (key === `GET ${ROOT}`) return route.fulfill({ json: { items: [] } });
    if (key === `POST ${ROOT}`) {
      const body = request.postDataJSON() as IntakeDraftInput;
      state.view = intakeTestView({
        id: DRAFT_ID,
        categoryId: body.categoryId,
        workType: body.workType,
        description: body.description,
      });
      return route.fulfill({ status: 201, json: state.view });
    }
    if (key === `PATCH ${ROOT}/${DRAFT_ID}`) {
      const body = request.postDataJSON() as IntakeDraftUpdate;
      state.patches.push(body);
      expect(body.expectedRevision).toBe(state.view!.revision);
      if (patchFailures-- > 0) return route.abort('failed');
      state.view = {
        ...state.view!,
        revision: state.view!.revision + 1,
        answers: { ...state.view!.answers, ...body.answers },
        evaluation: {
          ...state.view!.evaluation,
          readiness: 'inspection',
          canPublish: true,
          missingRequiredIds: [],
          unknownQuestionIds: ['fixture.location'],
          answeredCount: 1,
        },
      };
      return route.fulfill({ json: state.view });
    }
    if (key === `POST ${ROOT}/${DRAFT_ID}/assist`)
      return route.fulfill({
        json: {
          revision: state.view!.revision,
          result: {
            mode: 'ai',
            suggestions: [],
            questionId: 'fixture.location',
            questionText: 'أين ترى التسرب؟',
            message: {
              ar: 'حدد موقع التسرب إن كنت تعرفه.',
              en: 'Choose the leak location if known.',
            },
          },
        },
      });
    if (key === `POST ${ROOT}/${DRAFT_ID}/review`) {
      state.view = {
        ...state.view!,
        status: 'REVIEWED',
        reviewedRevision: state.view!.revision,
        reviewedAt: CREATED,
      };
      return route.fulfill({ json: state.view });
    }
    if (key === 'POST /v1/media/presigned-url') {
      state.reservations.push(request.postDataJSON());
      if (reserveFailures-- > 0) {
        // Explicit presentation fixture for an occurrence captured on the
        // server. The browser must not emit a second report for this response.
        addIncident(
          {
            source: 'FRONTEND',
            application: 'SEEKER',
            code: 'DEPENDENCY_UNAVAILABLE',
            route: '/v1/media/presigned-url',
            operation: 'request_media_upload',
            statusCode: 503,
            requestId: 'request-storage-fixture-503',
          },
          'SERVER',
        );
        return route.fulfill({
          status: 503,
          json: {
            error: {
              code: 'DEPENDENCY_UNAVAILABLE',
              details: { reason: 'MEDIA_STORAGE_UNAVAILABLE' },
              requestId: 'request-storage-fixture-503',
            },
          },
        });
      }
      const origin = new URL(page.url()).origin;
      return route.fulfill({
        json: {
          items: [
            {
              assetId: ASSET_ID,
              uploadUrl: `${origin}/__monitoring_fixture/upload/${ASSET_ID}?token=${PRIVATE_SIGNED_TOKEN}`,
              fileUrl: `${origin}/__monitoring_fixture/${PRIVATE_FILENAME}`,
              expiresAt: new Date(Date.now() + 60_000).toISOString(),
            },
          ],
        },
      });
    }
    if (key === 'POST /v1/media/request-attachments/finalize')
      return route.fulfill({ json: { items: [{ assetId: ASSET_ID }] } });
    if (key === 'POST /v1/me/requests') {
      state.publications.push(request.postDataJSON());
      return route.fulfill({
        status: 201,
        json: { id: 'fixture-published-request', status: 'OPEN' },
      });
    }
    if (key === 'POST /v1/technical/incidents/report') {
      const report = request.postDataJSON() as TechnicalIncidentReportRequest;
      state.reports.push(report);
      const incident = addIncident(report);
      return route.fulfill({
        status: 201,
        json: {
          id: incident.id,
          incidentId: incident.id,
          occurrenceId: incident.occurrences[0].id,
        },
      });
    }
    if (key === 'GET /v1/technical/incidents/stats')
      return route.fulfill({
        json: {
          active: state.incidents.length,
          critical: 0,
          unassigned: state.incidents.length,
          resolved: 0,
          occurrencesLast24Hours: state.incidents.length,
        },
      });
    if (key === 'GET /v1/technical/incidents/assignees')
      return route.fulfill({
        json: { items: [{ id: 'fixture-technical', displayName: 'Technical Responder' }] },
      });
    if (key === 'GET /v1/technical/incidents')
      return route.fulfill({
        json: { items: state.incidents, total: state.incidents.length, page: 1, pageSize: 20 },
      });
    const incident = state.incidents.find(
      (entry) => path === `/v1/technical/incidents/${entry.id}`,
    );
    if (method === 'GET' && incident) return route.fulfill({ json: incident });
    if (path.startsWith(ROOT) || path.startsWith('/v1/technical/')) {
      state.unexpected.push(key);
      return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND' } } });
    }
    return route.fallback();
  });
  await page.route('**/__monitoring_fixture/upload/**', (route) => {
    expect(route.request().method()).toBe('PUT');
    state.uploads.push(route.request().postDataBuffer()!);
    if (uploadFailures-- > 0) return route.abort('failed');
    return route.fulfill({ status: 204 });
  });
  return { state, assets };
}

test('Arabic mobile: request faults report safe application diagnostics once and remain reviewable by technical staff', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { state, assets } = await prepareRequestDiagnostics(page);
  const copy = intakeCopy.ar;
  await page.goto('/home');
  await page.getByTestId('service-categories-grid').getByRole('button').first().click();
  await chooseWorkType(page, 'repair');
  await openIntakeSection(page, 'intake-notes');
  await page.getByLabel(copy.intakeDescriptionRepair, { exact: true }).fill(PRIVATE_DESCRIPTION);
  await expect(page.getByTestId('job-wizard-media-input')).toHaveCount(0);
  await page.getByRole('button', { name: copy.intakeStart, exact: true }).click();
  const question = page.locator('fieldset[data-question-id="fixture.location"]');
  await expect(question).toBeVisible();
  await question.getByRole('button', { name: copy.intakeUnknown, exact: true }).click();
  const saveError = page.getByTestId('intake-error-alert');
  await expect(saveError).toContainText(copy.intakeSaveFailed);
  await expect.poll(() => state.reports.length).toBe(1);
  await saveError.getByRole('button', { name: copy.intakeRetry, exact: true }).click();
  await expect.poll(() => state.patches.length).toBe(2);
  await expect(saveError).toContainText(copy.intakeSaveFailed);
  await saveError.getByRole('button', { name: copy.intakeRetry, exact: true }).click();
  await expect(page.getByTestId('intake-save-status')).toHaveText(copy.intakeSaved);
  expect(state.patches).toHaveLength(3);
  expect(state.patches[2]).toEqual(state.patches[0]);
  expect(state.view!.answers['fixture.location']).toBe('unknown');
  expect(state.reports).toHaveLength(1);
  expect(state.reports[0]).toMatchObject({
    source: 'FRONTEND',
    application: 'SEEKER',
    code: 'NETWORK_ERROR',
    route: '/v1/me/request-intakes/:id',
    operation: 'request_intake_save',
  });

  await page.getByRole('button', { name: copy.intakeReview, exact: true }).click();
  await page.getByRole('button', { name: copy.intakeReviewConfirm, exact: true }).click();
  await completeMediaStep(page, [{ name: PRIVATE_FILENAME, mimeType: 'image/png', buffer: PNG }]);
  const publish = page.getByRole('button', { name: 'تأكيد الطلب · نشر الآن', exact: true });
  const uploadFailureToast = page
    .locator('[data-sonner-toast][data-type="error"]:not([data-removed="true"])')
    .filter({ hasText: 'فشل رفع الصور' });
  await publish.click();
  await expect(
    page.getByText(
      'خدمة رفع الصور غير متاحة مؤقتًا. بقيت الصور محددة في هذه الصفحة؛ أعد المحاولة بعد قليل.',
      { exact: true },
    ),
  ).toBeVisible();
  await expect(uploadFailureToast).toBeVisible();
  expect(state.publications).toHaveLength(0);
  expect(state.reports).toHaveLength(1);
  await publish.click();
  await expect(
    page.getByText('تعذّر الاتصال بخدمة الصور. تحقق من اتصالك ثم أعد المحاولة.', { exact: true }),
  ).toBeVisible();
  await expect.poll(() => state.reports.length).toBe(2);
  await expect(uploadFailureToast).toHaveCount(1);
  expect(state.publications).toHaveLength(0);
  await publish.click();
  await expect.poll(() => state.uploads.length).toBe(2);
  await expect(publish).toBeEnabled();
  await expect(uploadFailureToast).toHaveCount(1);
  expect(state.reports).toHaveLength(2);
  expect(state.publications).toHaveLength(0);
  expect(state.reports[1]).toMatchObject({
    source: 'FRONTEND',
    application: 'SEEKER',
    code: 'UPLOAD_NETWORK_ERROR',
    route: '/v1/media/request-attachments/upload',
    operation: 'request_media_upload',
  });
  await publish.click();
  await expect(page.getByRole('heading', { name: 'تم نشر الطلب! 🎉', exact: true })).toBeVisible();
  expect(await uploadFailureToast.count()).toBe(0);
  expect(state.reservations).toHaveLength(4);
  expect(
    state.reservations.every(
      (entry) => JSON.stringify(entry) === JSON.stringify(state.reservations[0]),
    ),
  ).toBe(true);
  expect(state.uploads).toEqual([PNG, PNG, PNG]);
  expect(state.publications).toHaveLength(1);
  expect(state.publications[0]).toMatchObject({ mediaAssetIds: [ASSET_ID], intakeId: DRAFT_ID });
  const requestDiagnostics = state.requests.filter(
    (entry) => entry.path.startsWith(ROOT) || entry.path.startsWith('/v1/media/'),
  );
  expect(requestDiagnostics.length).toBeGreaterThan(0);
  expect(requestDiagnostics.every((entry) => entry.application === 'SEEKER')).toBe(true);
  const reportJson = JSON.stringify(state.reports);
  for (const privateValue of [
    PRIVATE_DESCRIPTION,
    PRIVATE_FILENAME,
    PRIVATE_SIGNED_TOKEN,
    ASSET_ID,
    DRAFT_ID,
    '555000123',
    'customer-private@example.test',
  ])
    expect(reportJson).not.toContain(privateValue);
  for (const report of state.reports) {
    expect(Object.keys(report).sort()).toEqual([
      'application',
      'code',
      'diagnostics',
      'operation',
      'requestId',
      'route',
      'source',
    ]);
    expect(report.diagnostics).toEqual({
      method: report.operation === 'request_media_upload' ? 'PUT' : 'PATCH',
      page: '/home',
      durationMs: expect.any(Number),
      online: true,
    });
    expect(report.requestId).toMatch(/^[a-f0-9-]{36}$/u);
    expect(report.route).not.toContain('?');
  }

  state.user = { ...CUSTOMER, id: 'fixture-technical', roles: ['technical'] };
  await page.goto('/technical/incidents');
  await expect(page.locator('#technical-monitor-heading')).toBeVisible();
  await expect(page.locator('.tm-ticket')).toHaveCount(3);
  await page
    .locator('.tm-ticket')
    .filter({ hasText: '/v1/media/presigned-url' })
    .getByRole('link')
    .click();
  await expect(page.locator('#technical-ticket-title')).toHaveText('تعطل حفظ أو رفع الصور');
  const occurrences = page.getByRole('region', { name: 'تفاصيل الظهور الأخيرة', exact: true });
  await expect(occurrences.getByText('التطبيق', { exact: true })).toBeVisible();
  await expect(occurrences.getByText('تطبيق العميل', { exact: true })).toBeVisible();
  await expect(occurrences.getByText('الخادم', { exact: true })).toBeVisible();
  await expect(occurrences.getByText('503', { exact: true })).toBeVisible();
  await expect(occurrences.getByText('request-storage-fixture-503', { exact: true })).toBeVisible();
  await expect(occurrences.getByText('MEDIA_STORAGE_UNAVAILABLE', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'كل التذاكر', exact: true }).click();
  await page
    .locator('.tm-ticket')
    .filter({ hasText: '/v1/media/request-attachments/upload' })
    .getByRole('link')
    .click();
  await expect(occurrences.getByText('المتصفح', { exact: true })).toBeVisible();
  await expect(occurrences.getByText('تطبيق العميل', { exact: true })).toBeVisible();
  await expect(occurrences.getByText('request_media_upload', { exact: true })).toBeVisible();
  await expect(
    occurrences.getByText('PUT /v1/media/request-attachments/upload', { exact: true }),
  ).toBeVisible();
  await expect(occurrences.getByText('/home', { exact: true })).toBeVisible();
  await expect(occurrences.getByText(state.reports[1].requestId!, { exact: true })).toBeVisible();
  await expectNoHorizontalPageOverflow(page);
  await assertFontsReady(page);
  expect(assets.missing).toEqual([]);
  expect(state.pageErrors).toEqual([]);
  expect(state.unexpected).toEqual([]);
  await testInfo.attach('safe-browser-diagnostic-reports', {
    body: Buffer.from(
      JSON.stringify({ reports: state.reports, simulatedServerOccurrences: 1 }, null, 2),
    ),
    contentType: 'application/json',
  });
  await testInfo.attach('request-technical-incident-detail', {
    body: await page.screenshot(),
    contentType: 'image/png',
  });
});
