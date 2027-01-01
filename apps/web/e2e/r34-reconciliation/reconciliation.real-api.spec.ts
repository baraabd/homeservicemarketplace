import { randomUUID } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import type {
  FinancialReconciliationCaseV2,
  FinancialReconciliationProposalsV2,
  FinancialReconciliationRunsV2,
} from '@homeservicemarketplace/contracts';
import { api, loginViaUi, newJar, REAL_API, registerProvider, type Account } from '../real-api';
import { registerSeeker, withDb } from '../booking-fixtures';
import { expectNoHorizontalPageOverflow, seedLanguage } from '../fixtures';

// Real production build, cookies, guards, API, PostgreSQL and Redis. Source/case
// fixtures are deliberately synthetic, in a disposable CI database. No provider
// credentials or browser request mocks: this is not Stripe or G3 acceptance.
test.use({ trace: 'off', video: 'off', screenshot: 'off' });
const route = '/admin/financial-operations?workspace=reconciliation';
const contractVersion = 'hsm.reconciliation.v2';
const id = () => `r34-${randomUUID()}`;
type Actor = Account & { userId: string; roleId: string };
let maker: Actor;
let checker: Actor;
let professional: Account;
let customer: Account;
const exceptionId = id();
let caseCode: string;
const observationId = id();
const windowId = id();
const runId = id();
// Playwright starts a fresh worker after a failed case even with retries=0.
// Keep its immutable source/window scope distinct from every earlier worker.
const accountReference = `r34-browser-synthetic-${windowId}`;

function requireIsolatedFixture() {
  const database = new URL(process.env.DATABASE_URL ?? 'https://invalid.invalid');
  if (
    process.env.R34_ACCEPTANCE_SCOPE !== 'isolated-ci' ||
    process.env.CI !== 'true' ||
    process.env.GITHUB_ACTIONS !== 'true' ||
    process.env.RUNNER_ENVIRONMENT !== 'github-hosted' ||
    process.env.GITHUB_JOB !== 'acceptance' ||
    database.protocol !== 'postgresql:' ||
    database.hostname !== '127.0.0.1' ||
    database.port !== '5432' ||
    database.pathname !== '/hsm_r34_reconciliation' ||
    database.search ||
    database.hash ||
    REAL_API !== 'http://127.0.0.1:4010' ||
    process.env.MONEY_RECONCILIATION_ENABLED !== 'true' ||
    process.env.MONEY_STRIPE_SANDBOX_JSON
  )
    throw new Error('R34 requires its disposable CI database and no provider credentials.');
}
async function actor(): Promise<Actor> {
  const account = await registerProvider();
  return withDb(async (db) => {
    const user = await db.query<{ id: string }>('SELECT id FROM "User" WHERE email=$1', [
      account.email,
    ]);
    expect(user.rowCount).toBe(1);
    const userId = user.rows[0].id;
    const roleId = id();
    await db.query('INSERT INTO "Role" (id,name,"updatedAt") VALUES ($1,$1,NOW())', [roleId]);
    const grants = await db.query(
      'INSERT INTO "RolePermission" ("roleId","permissionId") SELECT $1,id FROM "Permission" WHERE key=ANY($2::text[])',
      [
        roleId,
        [
          'money:review:read',
          'money:reconciliation:run',
          'money:reconciliation:review',
          'money:reconciliation:approve',
        ],
      ],
    );
    expect(grants.rowCount).toBe(4);
    await db.query('INSERT INTO "UserRole" ("userId","roleId") VALUES ($1,$2)', [userId, roleId]);
    await db.query(
      `INSERT INTO "UserRole" ("userId","roleId") SELECT $1,id FROM "Role" WHERE name='admin' ON CONFLICT DO NOTHING`,
      [userId],
    );
    return { ...account, userId, roleId };
  });
}
async function open(page: Page, account: Actor) {
  await seedLanguage(page, 'en');
  await page.goto('/admin/financial-operations');
  await loginViaUi(page, account);
  await expect(page.getByTestId('financial-operations')).toBeVisible();
  await page.goto(route);
  await expect(page.getByTestId('reconciliation-workspace')).toBeVisible();
  await expect(page.getByRole('button', { name: new RegExp(caseCode) })).toBeEnabled();
}
async function inspect(page: Page) {
  const responsePromise = page.waitForResponse(
    (response) =>
      response.url() === `${REAL_API}/v1/money/reconciliation/exceptions/${exceptionId}` &&
      response.request().method() === 'GET',
  );
  await page.getByRole('button', { name: new RegExp(caseCode) }).click();
  const response = await responsePromise;
  expect(response.status()).toBe(200);
  const detail = (await response.json()) as FinancialReconciliationCaseV2;
  expect(detail.contractVersion).toBe(contractVersion);
  expect(detail.exceptionId).toBe(exceptionId);
  expect(detail.publicCode).toBe(caseCode);
  await expect(page.getByTestId('reconciliation-case')).toBeVisible();
  return detail;
}
async function post(page: Page, path: string, data: unknown) {
  const csrf = (await page.context().cookies()).find((cookie) => cookie.name === 'hsm_csrf');
  expect(csrf, 'the genuine browser session supplies CSRF protection').toBeDefined();
  return page.request.post(`${REAL_API}/v1/money/reconciliation/${path}`, {
    data,
    headers: { 'X-CSRF-Token': csrf!.value },
  });
}

test.beforeAll(async () => {
  requireIsolatedFixture();
  maker = await actor();
  checker = await actor();
  professional = await registerProvider();
  customer = await registerSeeker('r34');
  await withDb(async (db) => {
    await db.query(
      `INSERT INTO "MoneyReconciliationWindow" (id,"adapterId",mode,"accountReference",currency,"startsAt","endsAt","updatedAt") VALUES ($1,'hsm.stripe.v1','SANDBOX',$2,'SEK','2026-01-01T00:00:00Z','2026-01-02T00:00:00Z',NOW())`,
      [windowId, accountReference],
    );
    await db.query(
      `INSERT INTO "MoneyReconciliationRun" (id,"windowId",state,"sourceKind","sourceReference","sourceComplete","matchedCount","unmatchedCount","failureCode",fence) VALUES ($1,$2,'BLOCKED','PROVIDER_STATEMENT','synthetic-fixture-not-a-provider-result',false,0,1,'SYNTHETIC_SOURCE_UNAVAILABLE',0)`,
      [runId, windowId],
    );
    await db.query(
      `INSERT INTO "MoneyReconciliationObservation" (id,"windowId","adapterId",mode,"accountReference",currency,"sourceEventId","payloadDigest","observedAt") VALUES ($1,$2,'hsm.stripe.v1','SANDBOX',$3,'SEK',$4,$5,'2026-01-01T12:00:00Z')`,
      [observationId, windowId, accountReference, id(), 'a'.repeat(64)],
    );
    await db.query(
      `INSERT INTO "MoneyReconciliationException" (id,kind,"subjectType","subjectId") VALUES ($1,'TIMING_DIFFERENCE','ExternalObservation',$2)`,
      [exceptionId, observationId],
    );
    const recorded = await db.query<{ publicCode: string }>(
      `INSERT INTO "MoneyReconciliationCase" ("exceptionId","windowId",severity,"originalEvidenceDigest","lastCheckedAt") VALUES ($1,$2,'WARNING',$3,NOW()) RETURNING "publicCode"`,
      [exceptionId, windowId, 'a'.repeat(64)],
    );
    caseCode = recorded.rows[0].publicCode;
  });
});

test.afterEach(async ({ page }, testInfo) => {
  if (testInfo.status === testInfo.expectedStatus || page.isClosed()) return;
  // Capture only the synthetic reconciliation surface, never login/OTP screens
  // or the surrounding account shell. The existing artifact path includes PNGs.
  const dialog = page.getByRole('dialog');
  const workspace = page.getByTestId('reconciliation-workspace');
  if (await dialog.isVisible())
    await dialog.screenshot({ path: testInfo.outputPath('failure-case.png') });
  else if (await workspace.isVisible())
    await workspace.screenshot({ path: testInfo.outputPath('failure-workspace.png') });
});

test('real workspace supports both languages, narrow layouts, focus and unavailable source', async ({
  page,
}, testInfo) => {
  await open(page, maker);
  const response = await page.request.get(`${REAL_API}/v1/money/reconciliation/runs`);
  expect(response.status()).toBe(200);
  expect(response.headers()['cache-control']).toContain('no-store');
  const runs = (await response.json()) as FinancialReconciliationRunsV2;
  expect(runs.contractVersion).toBe(contractVersion);
  expect(runs.canRun).toBe(false);
  expect(runs.status.state).toBe('UNAVAILABLE');
  expect(runs.status.lastSuccessAt).toBeNull();
  expect(runs.source).toBeNull();
  expect(runs.allowedCurrencies).toEqual([]);
  await expect(page.getByRole('button', { name: 'Start comparison', exact: true })).toHaveCount(0);
  await expect(page.getByTestId(`reconciliation-run-${runId}`)).toContainText(
    'Independent source is incomplete',
  );
  for (const language of ['en', 'ar'] as const) {
    if (language === 'ar') await page.getByRole('button', { name: 'Switch to Arabic' }).click();
    await expect(page.getByTestId('reconciliation-workspace').locator('..')).toHaveAttribute(
      'dir',
      language === 'ar' ? 'rtl' : 'ltr',
    );
    for (const width of [320, 390, 430, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await expectNoHorizontalPageOverflow(page);
      await page.screenshot({
        path: testInfo.outputPath(`workspace-${language}-${width}.png`),
        fullPage: true,
      });
    }
  }
  await page.getByRole('button', { name: 'التبديل إلى الإنجليزية' }).click();
  const opener = page.getByRole('button', { name: new RegExp(caseCode) });
  await opener.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByLabel('Reason code', { exact: true }).fill('REVIEWED_TIMING');
  await page.getByRole('dialog').getByRole('button', { name: 'Switch to Arabic' }).click();
  await expect(page.getByLabel('رمز السبب', { exact: true })).toHaveValue('REVIEWED_TIMING');
  await page.setViewportSize({ width: 320, height: 900 });
  await expectNoHorizontalPageOverflow(page);
  await page.screenshot({ path: testInfo.outputPath('case-ar-320.png'), fullPage: true });
  const audit = await new AxeBuilder({ page })
    .include('[role="dialog"]')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(audit.violations).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(opener).toBeFocused();
  await page.setViewportSize({ width: 1024, height: 900 });
  await page.evaluate(() => {
    document.documentElement.style.zoom = '2';
  });
  await expectNoHorizontalPageOverflow(page);
  await page.screenshot({
    path: testInfo.outputPath('workspace-ar-200-percent.png'),
    fullPage: true,
  });
  await page.evaluate(() => {
    document.documentElement.style.zoom = '';
  });
  await page.setViewportSize({ width: 320, height: 900 });
  await page.getByRole('button', { name: 'تغيير المظهر' }).click();
  await expectNoHorizontalPageOverflow(page);
  await page.screenshot({ path: testInfo.outputPath('workspace-ar-dark-320.png'), fullPage: true });
});

test('maker previews, a separate checker approves, and the original maker executes exactly once', async ({
  page,
  browser,
}) => {
  await open(page, maker);
  const ledgerBefore = await withDb(
    async (db) =>
      (await db.query('SELECT count(*)::int AS count FROM "LedgerTransaction"')).rows[0]
        .count as number,
  );
  const currentCase = await inspect(page);
  expect(currentCase.allowedActions).toContain('RESOLVE');
  const action = page.getByLabel('Proposed action', { exact: true });
  await expect(action).toBeVisible();
  await expect(action).toBeEnabled();
  await action.selectOption('RESOLVE');
  await page.getByLabel('Reason code', { exact: true }).fill('REVIEWED_TIMING');
  await page.getByRole('button', { name: 'Check the proposed action', exact: true }).click();
  await expect(
    page.getByText('The server checked this exact proposal. No decision has been executed.', {
      exact: true,
    }),
  ).toBeVisible();
  expect(
    await withDb(
      async (db) =>
        (
          await db.query(
            'SELECT count(*)::int AS count FROM "MoneyReconciliationDecision" WHERE "exceptionId"=$1',
            [exceptionId],
          )
        ).rows[0].count,
    ),
  ).toBe(0);
  await page.getByRole('button', { name: 'Submit for independent review', exact: true }).click();
  await expect(
    page.getByText('You created this proposal. A different authorized reviewer must approve it.', {
      exact: true,
    }),
  ).toBeVisible();
  const submittedResponse = await page.request.get(
    `${REAL_API}/v1/money/reconciliation/exceptions/${exceptionId}/proposals`,
  );
  expect(submittedResponse.status()).toBe(200);
  const submitted = (await submittedResponse.json()) as FinancialReconciliationProposalsV2;
  expect(submitted.items).toHaveLength(1);
  const stored = submitted.items[0];
  expect(stored.makerUserId).toBe(maker.userId);
  expect(stored.status).toBe('PENDING_APPROVAL');
  await expect(
    page.getByRole('button', { name: 'Approve this exact proposal', exact: true }),
  ).toHaveCount(0);
  expect(
    (
      await post(page, `proposals/${stored.id}/approval`, { contractVersion, idempotencyKey: id() })
    ).status(),
  ).toBe(409);
  const checkerContext = await browser.newContext({
    baseURL: 'http://127.0.0.1:4173',
    locale: 'en-US',
    timezoneId: 'UTC',
  });
  try {
    const reviewer = await checkerContext.newPage();
    await open(reviewer, checker);
    await inspect(reviewer);
    await reviewer
      .getByRole('button', { name: 'Approve this exact proposal', exact: true })
      .click();
    await expect(reviewer.getByTestId(`proposal-${stored.id}`)).toContainText('Approved');
    await expect(
      reviewer.getByRole('button', { name: 'Execute the checked proposal', exact: true }),
    ).toHaveCount(0);
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Refresh current state', exact: true })
      .click();
    await page.getByRole('button', { name: 'Execute the checked proposal', exact: true }).click();
    await expect(page.getByTestId(`proposal-${stored.id}`)).toContainText('Decision recorded');
    await page.reload();
    await inspect(page);
    const detailResponse = await page.request.get(
      `${REAL_API}/v1/money/reconciliation/exceptions/${exceptionId}`,
    );
    expect(detailResponse.status()).toBe(200);
    const detail = (await detailResponse.json()) as FinancialReconciliationCaseV2;
    expect(detail.operation.revision).toBe(1);
    expect(detail.resolvedAt).not.toBeNull();
    expect(detail.decisions).toHaveLength(1);
    expect(detail.decisions[0]).toMatchObject({
      makerUserId: maker.userId,
      checkerUserId: checker.userId,
      payloadHash: stored.proposal.payloadHash,
      reasonCode: 'REVIEWED_TIMING',
    });
    const latestResponse = await page.request.get(
      `${REAL_API}/v1/money/reconciliation/proposals/${stored.id}`,
    );
    expect(latestResponse.status()).toBe(200);
    const latest = await latestResponse.json();
    const replay = await post(page, 'decisions', {
      ...stored.proposal,
      approvalDecisionId: latest.approval.approvalDecisionId,
    });
    expect(replay.status()).toBe(201);
    expect((await replay.json()).decisionId).toBe(detail.decisions[0].id);
    const database = await withDb(async (db) => ({
      decisions: (
        await db.query(
          'SELECT count(*)::int AS count FROM "MoneyReconciliationDecision" WHERE "exceptionId"=$1',
          [exceptionId],
        )
      ).rows[0].count as number,
      ledger: (await db.query('SELECT count(*)::int AS count FROM "LedgerTransaction"')).rows[0]
        .count as number,
    }));
    expect(database).toEqual({ decisions: 1, ledger: ledgerBefore });
  } finally {
    await checkerContext.close();
  }
});

test('anonymous, professional and customer sessions cannot read or submit admin reconciliation', async () => {
  expect((await api(newJar(), '/v1/money/reconciliation/runs')).status).toBe(401);
  for (const account of [professional, customer]) {
    expect((await api(account.jar, '/v1/money/reconciliation/runs')).status).toBe(403);
    expect(
      (
        await api(account.jar, '/v1/money/reconciliation/decisions', {
          method: 'POST',
          body: { contractVersion, exceptionId, action: 'RESOLVE' },
        })
      ).status,
    ).toBe(403);
  }
});

test('fresh read revocation clears private workspace and case data in the same browser session', async ({
  page,
}) => {
  await open(page, maker);
  await inspect(page);
  await withDb(async (db) => {
    await db.query('DELETE FROM "RolePermission" WHERE "roleId"=$1', [maker.roleId]);
  });
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Refresh current state', exact: true })
    .click();
  await expect(
    page.getByText('Your current account cannot access this reconciliation workspace.', {
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.getByTestId('reconciliation-case')).toHaveCount(0);
  await expect(page.getByText(exceptionId, { exact: true })).toHaveCount(0);
  await expect(page.getByText(caseCode, { exact: true })).toHaveCount(0);
  expect((await page.request.get(`${REAL_API}/v1/money/reconciliation/runs`)).status()).toBe(403);
  expect((await page.request.get(`${REAL_API}/v1/money/operations/reconciliation`)).status()).toBe(
    403,
  );
});
