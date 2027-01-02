import { expect, test } from '@playwright/test';
import type {
  AdminSupportTicketDetailView,
  TechnicalIncidentReportRequest,
} from '@homeservicemarketplace/contracts';
import {
  ADMIN_USER_ROWS,
  EMPTY_SUPPORT_SUMMARY,
  seedLanguage,
  signedInAdmin,
  stubApi,
} from './fixtures';

const date = '2026-12-20T08:00:00Z';
const requester = ADMIN_USER_ROWS[0];
const ticket = {
  id: 'private-ticket-id',
  ticketNumber: 104,
  revision: 1,
  subject: 'Private support subject',
  status: 'IN_PROGRESS',
  requester,
  assignedTo: { id: 'private-operator', displayName: 'Support' },
  createdAt: date,
  updatedAt: date,
  closedAt: null,
  lastMessageAt: date,
  currentResolution: null,
  messages: [],
  resolutions: [],
  queue: {
    position: null,
    estimatedWaitMinutes: null,
    estimated: true,
    serviceMinutes: 10,
    availableAgents: 1,
    calculatedAt: date,
  },
  actions: {
    canReply: true,
    canClaim: false,
    canRelease: false,
    canSetPending: false,
    canResume: false,
    canClose: false,
    canReopen: false,
    canRate: false,
  },
} satisfies AdminSupportTicketDetailView;

for (const [application, path, role] of [
  ['SEEKER', '/home/support', 'customer'],
  ['PROVIDER', '/provider/support', 'provider'],
  ['ADMIN', '/admin/support', 'admin'],
] as const) {
  test(`${application} reports interrupted messages once and keeps the private draft`, async ({
    page,
  }) => {
    const reports: TechnicalIncidentReportRequest[] = [];
    const tickets = `/v1/${role === 'admin' ? 'admin' : 'me'}/support/tickets`;
    const draft = 'Private text contact@example.test';
    const reportEndpoint = '**/v1/technical/incidents/report';
    await seedLanguage(page, 'ar');
    await stubApi(page, {
      me: role === 'admin' ? signedInAdmin() : { ...requester, roles: [role] },
      extra: {
        [`${tickets}/${ticket.id}`]: ticket,
        [`${tickets}?`]: {
          items: [ticket],
          nextCursor: null,
          counts: { ...EMPTY_SUPPORT_SUMMARY.counts, inProgress: 1, unclosed: 1 },
        },
      },
    });

    let attempts = 0;
    await page.route(`**${tickets}/${ticket.id}/messages`, (route) => {
      expect(route.request().postDataJSON().body).toBe(draft);
      if (++attempts <= 2) return route.abort('failed');
      return route.fulfill({ status: 502, contentType: 'text/html', body: 'Private gateway text' });
    });
    await page.route(reportEndpoint, (route) => {
      reports.push(route.request().postDataJSON());
      // A refused report must not create another incident or block the next fault.
      return route.fulfill({ status: reports.length === 1 ? 403 : 202, json: {} });
    });

    await page.goto(`${path}?ticket=${ticket.id}#private-fragment`);
    const composer = page.getByTestId('support-composer');
    const input = composer.getByRole('textbox');
    const send = composer.getByRole('button');
    await input.fill(draft);
    const firstReport = page.waitForResponse(reportEndpoint);
    await send.click();
    expect((await firstReport).status()).toBe(403);
    await expect(input).toHaveValue(draft);
    await send.click();
    await expect.poll(() => attempts).toBe(2);
    await send.click();
    await expect.poll(() => reports.length).toBe(2);
    await expect(input).toHaveValue(draft);
    await expect(send).toBeEnabled();

    expect(reports.map((report) => report.code)).toEqual([
      'NETWORK_ERROR',
      'DEPENDENCY_UNAVAILABLE',
    ]);
    expect(reports[1].statusCode).toBe(502);
    for (const report of reports) {
      expect(report).toMatchObject({
        source: 'FRONTEND',
        application,
        route: `${tickets}/:id/messages`,
        diagnostics: { method: 'POST', page: path, online: true },
      });
    }
    expect(JSON.stringify(reports)).not.toMatch(/private|@example|idempotencyKey/i);
  });
}

const bootstrapModule = /\/(?:src\/bootstrap\.tsx|assets\/bootstrap-[\w-]+\.js)(?:\?.*)?$/u;

test.describe('public content without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('the home, city and service documents stay linked without a loading overlay', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.locator('#startup-loading')).toBeHidden();
    await page.getByRole('link', { name: 'دليل المدن', exact: true }).click();
    await page.locator('a[href="/cities/aleppo"]').click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('خدمات منزلية في حلب');
    await expect(page.locator('#startup-error, #startup-retry')).toHaveCount(0);
    await page.locator('a[href="/cities/aleppo/ac-repair"]').click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(/تكييف.*حلب/);
  });
});

test('a blocked entry script eventually reveals the homepage and a script-free reload link', async ({
  page,
}) => {
  // Scripting is enabled so the noscript styles cannot hide the splash for us.
  await page.route('**/*.js', (route) => route.abort());
  await page.goto('/');
  await expect(page.locator('#startup-error')).toHaveCount(0);
  // Advance only the two fallback animations, leaving infinite decorative motion alone.
  await page.evaluate(() => {
    for (const animation of document.getAnimations()) {
      if (
        animation instanceof CSSAnimation &&
        /startup-(uncover|offer-reload)/.test(animation.animationName)
      ) {
        animation.finish();
      }
    }
  });
  await expect(page.locator('#startup-loading')).toBeHidden();
  await page.locator('article a[href="/cities"]').click({ trial: true });
  const reload = page.getByRole('link', { name: 'تحديث الصفحة / Reload page' });
  await expect(reload).toHaveAttribute('href', '');
  await expect(reload).toBeVisible();
});

test('a failed production bootstrap leaves the public document readable and linked', async ({
  page,
}) => {
  await page.route(bootstrapModule, (route) => route.abort());
  await page.route('**/v1/technical/incidents/startup', (route) => route.abort());
  await page.goto('/');
  await expect(page.locator('#startup-error[data-nosnippet]')).toBeVisible();
  await expect(page.locator('#startup-loading')).toBeHidden();
  await expect(page.locator('article h1')).toHaveText(/بأمرك/);
  const cities = page.getByRole('link', { name: 'دليل المدن', exact: true });
  await expect(cities).toHaveAttribute('href', '/cities');
  // An opaque loading overlay must not intercept clicks on the static links.
  await cities.click({ trial: true });
});

test('a failed bootstrap sends only a fixed anonymous signal and leaves Retry available', async ({
  page,
}) => {
  const startup = '**/v1/technical/incidents/startup';
  await page.context().addCookies([
    {
      url: process.env.E2E_API_URL ?? 'http://127.0.0.1:4010',
      name: 'fixture',
      value: 'private-cookie',
    },
  ]);
  await page.route(bootstrapModule, (route) => route.abort());
  await page.route(startup, (route) => route.abort());
  const request = page.waitForRequest(startup);
  await page.goto('/provider/support?ticket=private-identifier');
  await expect(page.locator('#startup-retry')).toBeEnabled();
  const report = await request;
  expect(report.postDataJSON()).toEqual({ signal: 'WEB_BOOT', application: 'PROVIDER' });
  const headers = await report.allHeaders();
  for (const name of ['authorization', 'cookie', 'referer', 'x-csrf-token'])
    expect(headers[name]).toBeUndefined();
});

test('Admin reports an invalid successful query response without copying its payload', async ({
  page,
}) => {
  await stubApi(page, {
    me: signedInAdmin(),
    extra: { '/v1/admin/annual-plans/payments/count': { count: 'private-customer-id' } },
  });
  const endpoint = '**/v1/technical/incidents/report';
  await page.route(endpoint, (route) => route.fulfill({ status: 202, json: {} }));
  const diagnostic = page.waitForRequest(endpoint);
  await page.goto('/admin/support');
  const body = (await diagnostic).postDataJSON();
  expect(body).toMatchObject({
    source: 'FRONTEND',
    application: 'ADMIN',
    code: 'CLIENT_RUNTIME_ERROR',
    operation: 'query_load',
    diagnostics: { page: '/admin/support', errorType: 'Error' },
  });
  expect(JSON.stringify(body)).not.toMatch(/private-customer-id|Invalid count/);
});
