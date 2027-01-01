import { expect, test, type Locator, type Page } from '@playwright/test';
import type {
  TechnicalIncidentDetail,
  TechnicalIncidentListResponse,
  TechnicalIncidentStats,
  TechnicalIncidentUpdateRequest,
  TechnicalTeamMember,
} from '@homeservicemarketplace/contracts';
import {
  expectNoHorizontalPageOverflow,
  expectVisibleFocusIndicator,
  seedLanguage,
  signedInAdmin,
  stubApi,
} from './fixtures';
import { assertFontsReady, serveVendoredAssets } from './prototype-assets';

// Real browser interaction/layout against explicit API presentation fixtures.
// These tests prove routing, request intent, feedback and keyboard behavior.
// Server authorization, cookie issuance and persistence require the API suite.
const INCIDENT_ID = 'incident-media-storage';
const EMAIL = 'responder@example.test';
const CREATED = '2026-12-12T05:30:00.000Z';
const RESPONDER: TechnicalTeamMember = { id: 'technical-1', displayName: 'Nour Responder' };
const TECHNICAL_USER = {
  id: RESPONDER.id,
  firstName: 'Nour',
  lastName: 'Responder',
  email: EMAIL,
  status: 'ACTIVE',
  emailVerifiedAt: null,
  mfaEnabled: false,
  roles: ['technical'],
};
const CUSTOMER_USER = {
  ...TECHNICAL_USER,
  id: 'customer-1',
  email: 'customer@example.test',
  roles: ['customer'],
};
type Lang = 'en' | 'ar';
const copy = (lang: Lang, en: string, ar: string) => (lang === 'ar' ? ar : en);

function initialIncident(): TechnicalIncidentDetail {
  return {
    id: INCIDENT_ID,
    number: 42,
    application: 'PROVIDER',
    title: 'تعطل في تسجيل المهني · DEPENDENCY_UNAVAILABLE',
    code: 'DEPENDENCY_UNAVAILABLE',
    route: '/v1/media/presigned-url',
    status: 'OPEN',
    priority: 'CRITICAL',
    occurrenceCount: 7,
    firstSeenAt: CREATED,
    lastSeenAt: CREATED,
    resolvedAt: null,
    assignee: null,
    version: 1,
    occurrences: [
      {
        id: 'occurrence-1',
        source: 'SERVER',
        application: 'PROVIDER',
        diagnostics: { method: 'POST', durationMs: 412, page: '/provider/onboarding/portfolio' },
        statusCode: 503,
        requestId: '4a62af0d-df33-4001-980f-dc8488298ccb',
        operation: 'portfolio_upload',
        onboardingStep: 'PORTFOLIO',
        release: '0123456789abcdef',
        diagnosticCode: 'MEDIA_STORAGE_UNAVAILABLE',
        createdAt: CREATED,
      },
    ],
    timeline: [
      {
        id: 'event-created',
        action: 'CREATED',
        actor: null,
        status: 'OPEN',
        priority: 'CRITICAL',
        assignee: null,
        resolutionCode: null,
        note: null,
        createdAt: CREATED,
      },
    ],
    hasMoreOccurrences: false,
    hasMoreEvents: false,
  };
}

async function prepare(page: Page, lang: Lang, user: Record<string, unknown> | null) {
  await seedLanguage(page, lang);
  const assets = await serveVendoredAssets(page);
  await stubApi(page, { me: user });
  const state = {
    user,
    incident: initialIncident(),
    loginRequests: [] as Array<{ email: string }>,
    updates: [] as TechnicalIncidentUpdateRequest[],
    requests: [] as Array<{ method: string; path: string; search: string }>,
    unexpected: [] as string[],
    pageErrors: [] as string[],
    logoutCalls: 0,
    refreshCalls: 0,
    incidentReadsDenied: false,
  };
  page.on('pageerror', (error) => state.pageErrors.push(error.message));

  await page.route('**/v1/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    state.requests.push({ method, path, search: url.search });
    if (path === '/v1/auth/session') return json(state.user);
    if (path === '/v1/auth/me')
      return state.user ? json(state.user) : json({ error: { code: 'UNAUTHORIZED' } }, 401);
    if (path === '/v1/auth/refresh') {
      state.refreshCalls += 1;
      return json({ error: { code: 'AUTH_INVALID_CREDENTIALS' } }, 401);
    }
    if (path === '/v1/auth/logout') {
      state.logoutCalls += 1;
      state.user = null;
      return route.fulfill({ status: 204 });
    }
    if (path === '/v1/auth/login' && method === 'POST') {
      const body = request.postDataJSON() as { email: string };
      state.loginRequests.push(body);
      return json({
        otpRequired: true,
        challengeId: 'technical-browser-fixture-1234567',
        channel: 'email',
        expiresInSeconds: 300,
        codeLength: 6,
      });
    }
    if (path === '/v1/auth/verify-otp' && method === 'POST') {
      const body = request.postDataJSON() as { code: string; challengeId: string };
      if (body.code !== '123456' || body.challengeId !== 'technical-browser-fixture-1234567')
        return json({ error: { code: 'AUTH_OTP_INVALID' } }, 400);
      state.user = TECHNICAL_USER;
      return json({ userId: RESPONDER.id, roles: ['technical'], mfaRequired: false, tokens: null });
    }
    if (path === '/v1/technical/incidents/stats') {
      const active = state.incident.status !== 'RESOLVED';
      return json({
        active: active ? 1 : 0,
        critical: active && state.incident.priority === 'CRITICAL' ? 1 : 0,
        unassigned: active && !state.incident.assignee ? 1 : 0,
        resolved: active ? 0 : 1,
        occurrencesLast24Hours: 7,
      } satisfies TechnicalIncidentStats);
    }
    if (path === '/v1/technical/incidents/assignees') return json({ items: [RESPONDER] });
    if (path === '/v1/technical/accounts' && method === 'GET') return json({ items: [] });
    if (path === '/v1/technical/incidents' && method === 'GET') {
      const status = url.searchParams.get('status');
      const priority = url.searchParams.get('priority');
      const search = url.searchParams.get('search');
      const incident = state.incident;
      const scope = url.searchParams.get('scope');
      const active = incident.status !== 'RESOLVED';
      const match =
        (!scope || (scope === 'resolved' ? !active : active)) &&
        (scope !== 'critical' || incident.priority === 'CRITICAL') &&
        (scope !== 'unassigned' || !incident.assignee) &&
        (!status || incident.status === status) &&
        (!priority || incident.priority === priority) &&
        (!search || `${incident.code} ${incident.route}`.includes(search));
      return json({
        items: match ? [incident] : [],
        total: match ? 1 : 0,
        page: Number(url.searchParams.get('page') ?? 1),
        pageSize: 20,
      } satisfies TechnicalIncidentListResponse);
    }
    if (path === `/v1/technical/incidents/${INCIDENT_ID}`) {
      if (method === 'GET')
        return state.incidentReadsDenied
          ? json({ error: { code: 'FORBIDDEN' } }, 403)
          : json(state.incident);
      if (method === 'PATCH') {
        const body = request.postDataJSON() as TechnicalIncidentUpdateRequest;
        state.updates.push(body);
        if (body.expectedVersion !== state.incident.version)
          return json({ error: { code: 'VERSION_CONFLICT' } }, 409);
        if (body.status === 'RESOLVED' && !body.resolutionCode)
          return json({ error: { code: 'VALIDATION_ERROR' } }, 400);
        const status = body.status ?? state.incident.status;
        const assignee =
          body.assigneeId === undefined
            ? state.incident.assignee
            : body.assigneeId === RESPONDER.id
              ? RESPONDER
              : null;
        state.incident = {
          ...state.incident,
          status,
          priority: body.priority ?? state.incident.priority,
          assignee,
          version: state.incident.version + 1,
          resolvedAt: status === 'RESOLVED' ? CREATED : null,
        };
        state.incident.timeline.unshift({
          id: `event-${state.incident.version}`,
          action: 'UPDATED',
          actor: RESPONDER,
          status,
          priority: state.incident.priority,
          assignee,
          resolutionCode: body.resolutionCode ?? null,
          note: body.note ?? null,
          createdAt: CREATED,
        });
        return json(state.incident);
      }
    }
    if (path.startsWith('/v1/technical/')) {
      state.unexpected.push(`${method} ${path}`);
      return json({ error: { code: 'NOT_FOUND' } }, 404);
    }
    return route.fallback();
  });

  return {
    state,
    async check() {
      await assertFontsReady(page);
      expect(assets.missing).toEqual([]);
      expect(state.pageErrors).toEqual([]);
      expect(state.unexpected).toEqual([]);
    },
  };
}

async function expectTargets(locator: Locator) {
  // The keyboard input is visually hidden. All six boxes share a single tap target.
  const targets = locator.locator(
    'button:visible, input:not([data-testid="otp-input"]):visible, select:visible, textarea:visible, [role="group"]:has([data-testid="otp-box-0"])',
  );
  expect(await targets.count()).toBeGreaterThan(0);
  for (const target of await targets.all()) {
    const box = await target.boundingBox();
    expect(box).not.toBeNull();
    expect(
      box!.height,
      `short touch target: ${await target.getAttribute('class')}`,
    ).toBeGreaterThanOrEqual(44);
    expect(box!.width, 'touch target width').toBeGreaterThanOrEqual(44);
  }
}

for (const lang of ['en', 'ar'] as const) {
  test(`${lang}: primary admin with technical access sees the live counter and urgent incidents link`, async ({
    page,
  }, testInfo) => {
    const fixture = await prepare(page, lang, {
      ...signedInAdmin(),
      roles: ['customer', 'admin', 'technical'],
      isPrimaryAdmin: true,
    });
    await page.goto('/admin/users');
    await expect(
      page.getByRole('status').filter({
        hasText: copy(
          lang,
          '1 critical technical incidents need attention',
          '1 أعطال تقنية بأولوية قصوى تحتاج معالجة',
        ),
      }),
    ).toBeVisible();
    const menu = page.getByRole('button', { name: /Open navigation|فتح القائمة/ });
    const mobile = await menu.isVisible();
    if (mobile) await menu.click();
    await expect(
      page.getByTestId(mobile ? 'mobile-technical-active-count' : 'admin-technical-active-count'),
    ).toHaveText('1');
    await page.getByTestId(mobile ? 'mobile-nav-technical-errors' : 'nav-technical-errors').click();
    await expect(page).toHaveURL(/\/admin\/technical-errors$/);
    await expect(page.locator('#technical-monitor-heading')).toHaveText(
      copy(lang, 'Error monitor', 'مراقبة الأخطاء'),
    );
    await expect(
      page.getByRole('heading', {
        name: copy(lang, 'Technical team accounts', 'حسابات الفريق التقني'),
      }),
    ).toBeVisible();
    await expectNoHorizontalPageOverflow(page);
    await assertFontsReady(page);
    await page.screenshot({
      path: testInfo.outputPath(`technical-monitor-${lang}.png`),
      fullPage: true,
    });

    await page.goBack();
    await page
      .getByRole('link', { name: copy(lang, 'Review incidents', 'عرض الأعطال'), exact: true })
      .click();
    await expect(page).toHaveURL(/\/admin\/technical-errors\?priority=CRITICAL$/);
    await expect(
      page.getByRole('combobox', { name: copy(lang, 'Priority', 'الأولوية'), exact: true }),
    ).toHaveValue('CRITICAL');
    await page.locator('.tm-ticket a').click();
    await expect(page).toHaveURL(new RegExp(`/admin/technical-errors/${INCIDENT_ID}$`));
    await expect(page.locator('#technical-ticket-title')).toBeVisible();
    await fixture.check();
  });

  test(`${lang}: incorrect staff code stays in the login form without refreshing a session`, async ({
    page,
  }) => {
    const fixture = await prepare(page, lang, null);
    await page.goto('/technical/login');
    const email = page.locator('input[type="email"]');
    await expect(email).toBeVisible();
    // Install only after anonymous bootstrap; a surviving CSRF marker makes an
    // accidental login-401 refresh observable, without provoking bootstrap refresh.
    await page.evaluate(() => {
      document.cookie = 'hsm_csrf=ui-test-csrf; path=/; SameSite=Lax';
    });
    await email.fill(EMAIL);
    await expectVisibleFocusIndicator(email, 'staff email');
    await page.keyboard.press('Enter');
    const otp = page.getByTestId('otp-input');
    await otp.fill('000000');
    await otp.press('Enter');
    await expect(page.getByRole('alert')).toBeVisible();
    expect(fixture.state.loginRequests).toEqual([{ email: EMAIL }]);
    expect(fixture.state.refreshCalls).toBe(0);
    await expect(page.getByRole('alert')).not.toContainText('000000');
    await expect(page).toHaveURL(/\/technical\/login$/);
    await expect(page.locator('#technical-monitor-heading')).toHaveCount(0);
    await expectTargets(page.locator('.tm-login'));
    await expectNoHorizontalPageOverflow(page);
    await fixture.check();
  });

  test(`${lang}: staff sign-in restores a deep link, manages a ticket and signs out`, async ({
    page,
  }) => {
    const fixture = await prepare(page, lang, null);
    await page.goto(`/technical/incidents/${INCIDENT_ID}`);
    await expect(page).toHaveURL(/\/technical\/login$/);
    await page.locator('input[type="email"]').fill(EMAIL);
    await page.keyboard.press('Enter');
    const otp = page.getByTestId('otp-input');
    await otp.fill('123456');
    await otp.press('Enter');
    await expect(page).toHaveURL(new RegExp(`/technical/incidents/${INCIDENT_ID}$`));
    await expect(page.locator('#technical-ticket-title')).toHaveText(
      copy(lang, 'Image upload or storage failure', 'تعطل حفظ أو رفع الصور'),
    );
    await expect(
      page.getByRole('heading', {
        name: copy(lang, 'Technical team accounts', 'حسابات الفريق التقني'),
      }),
    ).toHaveCount(0);
    await expect(
      page.getByRole('navigation', { name: /Admin navigation|التنقل في الإدارة/ }),
    ).toHaveCount(0);
    await expect(page.getByText('503', { exact: true })).toBeVisible();
    await expect(page.getByText('PORTFOLIO', { exact: true })).toBeVisible();
    expect(fixture.state.loginRequests).toEqual([{ email: EMAIL }]);

    const manage = page.getByRole('button', {
      name: copy(lang, 'Manage ticket', 'معالجة التذكرة'),
      exact: true,
    });
    await expectVisibleFocusIndicator(manage, 'manage ticket');
    await manage.press('Enter');
    const status = page.getByRole('combobox', {
      name: copy(lang, 'New status', 'الحالة الجديدة'),
      exact: true,
    });
    await page.keyboard.press('Tab');
    await expect(status).toBeFocused();
    await status.selectOption('IN_PROGRESS');
    await page
      .getByRole('combobox', {
        name: copy(lang, 'Assigned responder', 'المسؤول عن المعالجة'),
        exact: true,
      })
      .selectOption(RESPONDER.id);
    const note = page.getByLabel(
      copy(
        lang,
        'Response note (no personal data or secrets)',
        'ملاحظة المعالجة (بدون معلومات شخصية أو أسرار)',
      ),
      { exact: true },
    );
    await note.fill('Investigating storage service availability.');
    await expectTargets(page.locator('#technical-content'));
    await expectNoHorizontalPageOverflow(page);
    await page
      .getByRole('button', { name: copy(lang, 'Save response', 'حفظ المعالجة'), exact: true })
      .click();
    await expect(
      page.getByRole('form', { name: copy(lang, 'Update ticket', 'تحديث التذكرة') }),
    ).toHaveCount(0);
    expect(fixture.state.updates[0]).toEqual({
      expectedVersion: 1,
      status: 'IN_PROGRESS',
      assigneeId: RESPONDER.id,
      note: 'Investigating storage service availability.',
    });
    await expect(
      page.getByText('Investigating storage service availability.', { exact: true }),
    ).toBeVisible();

    await page
      .getByRole('link', { name: copy(lang, 'All tickets', 'كل التذاكر'), exact: true })
      .click();
    await expect(page.locator('.tm-ticket')).toContainText(
      copy(lang, 'In progress', 'قيد المعالجة'),
    );
    await expect(page.locator('.tm-ticket')).toContainText(RESPONDER.displayName);
    const ticket = page.locator('.tm-ticket a');
    await page
      .getByRole('combobox', { name: copy(lang, 'Priority', 'الأولوية'), exact: true })
      .focus();
    await page.keyboard.press('Tab');
    await expect(ticket).toBeFocused();
    await expectVisibleFocusIndicator(ticket, 'ticket deep link');
    await ticket.press('Enter');
    await page
      .getByRole('button', { name: copy(lang, 'Manage ticket', 'معالجة التذكرة'), exact: true })
      .click();
    await status.selectOption('RESOLVED');
    const resolution = page.getByRole('combobox', {
      name: copy(lang, 'Resolution', 'نتيجة المعالجة'),
      exact: true,
    });
    await expect(resolution).toHaveAttribute('required', '');
    await page
      .getByRole('button', { name: copy(lang, 'Save response', 'حفظ المعالجة'), exact: true })
      .click();
    expect(fixture.state.updates).toHaveLength(1);
    await expect(resolution).toBeFocused();
    await resolution.selectOption('DEPENDENCY_RECOVERED');
    await note.fill('Storage service recovered and a new upload was verified.');
    await page
      .getByRole('button', { name: copy(lang, 'Save response', 'حفظ المعالجة'), exact: true })
      .click();
    await expect(
      page.getByRole('form', { name: copy(lang, 'Update ticket', 'تحديث التذكرة') }),
    ).toHaveCount(0);
    expect(fixture.state.updates[1]).toEqual({
      expectedVersion: 2,
      status: 'RESOLVED',
      resolutionCode: 'DEPENDENCY_RECOVERED',
      note: 'Storage service recovered and a new upload was verified.',
    });
    await expect(
      page.getByText(copy(lang, 'Dependency recovered', 'عادت الخدمة للعمل'), { exact: true }),
    ).toBeVisible();

    await page.getByRole('button', { name: copy(lang, 'Sign out', 'خروج'), exact: true }).click();
    await expect(page).toHaveURL(/\/technical\/login$/);
    await expect.poll(() => fixture.state.logoutCalls).toBe(1);
    await expect(page.locator('#technical-ticket-title')).toHaveCount(0);
    await page.goto(`/technical/incidents/${INCIDENT_ID}`);
    await expect(page).toHaveURL(/\/technical\/login$/);
    await expect(page.locator('input[type="email"]')).toBeVisible();
    expect(
      fixture.state.requests.filter((request) => request.path === '/v1/technical/accounts'),
    ).toEqual([]);
    await fixture.check();
  });

  test(`${lang}: a customer sees denial before incident data is requested`, async ({ page }) => {
    const fixture = await prepare(page, lang, CUSTOMER_USER);
    await page.goto(`/technical/incidents/${INCIDENT_ID}`);
    await expect(
      page.getByRole('heading', {
        name: copy(lang, 'Access not authorized', 'غير مصرح لك بالدخول'),
      }),
    ).toBeVisible();
    await expect(page.locator('#technical-ticket-title')).toHaveCount(0);
    await expect(page.locator('#technical-monitor-heading')).toHaveCount(0);
    expect(
      fixture.state.requests.filter((request) => request.path.startsWith('/v1/technical/')),
    ).toEqual([]);
    await fixture.check();
  });

  test(`${lang}: admin without technical role has no submenu and sees denial on direct links`, async ({
    page,
  }) => {
    const fixture = await prepare(page, lang, signedInAdmin());
    await page.goto('/admin/users');
    await expect(page.getByTestId('admin-topbar')).toBeVisible();
    const menu = page.getByRole('button', { name: /Open navigation|فتح القائمة/ });
    const mobile = await menu.isVisible();
    if (mobile) await menu.click();
    await expect(
      page.getByTestId(mobile ? 'mobile-nav-technical-errors' : 'nav-technical-errors'),
    ).toHaveCount(0);
    await page.goto('/admin/technical-errors');
    const denial = page.getByRole('heading', {
      name: copy(lang, 'Access not authorized', 'غير مصرح لك بالدخول'),
    });
    await expect(denial).toBeVisible();
    await expect(page.locator('#technical-monitor-heading')).toHaveCount(0);
    await expect(page.locator('#technical-ticket-title')).toHaveCount(0);

    await page.goto(`/admin/technical-errors/${INCIDENT_ID}`);
    await expect(denial).toBeVisible();
    await expect(page.locator('#technical-ticket-title')).toHaveCount(0);
    await page.goto(`/technical/incidents/${INCIDENT_ID}`);
    await expect(denial).toBeVisible();
    await expect(page.locator('#technical-ticket-title')).toHaveCount(0);
    expect(
      fixture.state.requests.filter((request) => request.path.startsWith('/v1/technical/')),
    ).toEqual([]);
    await expectNoHorizontalPageOverflow(page);
    await fixture.check();
  });

  test(`${lang}: ordinary admin cannot provision accounts via the direct team link`, async ({
    page,
  }) => {
    const fixture = await prepare(page, lang, { ...signedInAdmin(), isPrimaryAdmin: false });
    await page.goto('/admin/settings/technical-team');
    await expect(
      page.getByRole('alert').filter({
        hasText: copy(
          lang,
          'Only the primary administrator can manage technical team accounts.',
          'إدارة حسابات الفريق التقني متاحة للمسؤول الرئيسي فقط.',
        ),
      }),
    ).toBeVisible();
    expect(fixture.state.requests.filter((r) => r.path === '/v1/technical/accounts')).toEqual([]);
    await fixture.check();
  });

  test(`${lang}: primary admin without technical role can provision staff from the separate settings page`, async ({
    page,
  }) => {
    const fixture = await prepare(page, lang, { ...signedInAdmin(), isPrimaryAdmin: true });
    await page.goto('/admin/settings/technical-team');
    await expect(
      page.getByRole('heading', {
        name: copy(lang, 'Technical team accounts', 'حسابات الفريق التقني'),
        exact: true,
      }),
    ).toBeVisible();
    await expect
      .poll(() =>
        fixture.state.requests.some((request) => request.path === '/v1/technical/accounts'),
      )
      .toBe(true);
    expect(
      fixture.state.requests.filter((request) =>
        request.path.startsWith('/v1/technical/incidents'),
      ),
    ).toEqual([]);
    await expect(page.locator('#technical-monitor-heading')).toHaveCount(0);
    await expectNoHorizontalPageOverflow(page);
    await fixture.check();
  });

  test(`${lang}: a fresh server denial hides cached incident details and the open editor`, async ({
    page,
  }) => {
    const fixture = await prepare(page, lang, TECHNICAL_USER);
    await page.goto(`/technical/incidents/${INCIDENT_ID}`);
    const reference = fixture.state.incident.occurrences[0].requestId!;
    await expect(page.getByText(reference, { exact: true })).toBeVisible();
    const manage = page.getByRole('button', {
      name: copy(lang, 'Manage ticket', 'معالجة التذكرة'),
      exact: true,
    });
    await manage.click();
    const note = page.getByLabel(
      copy(
        lang,
        'Response note (no personal data or secrets)',
        'ملاحظة المعالجة (بدون معلومات شخصية أو أسرار)',
      ),
      { exact: true },
    );
    await note.fill('Unsubmitted response note before the role was revoked.');

    // The session fixture deliberately retains its stale technical role. The
    // fresh server permission result must override previously cached details.
    fixture.state.incidentReadsDenied = true;
    await page.getByRole('button', { name: copy(lang, 'Refresh', 'تحديث'), exact: true }).click();
    await expect(
      page.getByRole('heading', {
        name: copy(lang, 'Access not authorized', 'غير مصرح لك بالدخول'),
        exact: true,
      }),
    ).toBeVisible();
    expect(fixture.state.user).toEqual(TECHNICAL_USER);
    await expect(page.locator('#technical-ticket-title')).toHaveCount(0);
    await expect(page.getByText(reference, { exact: true })).toHaveCount(0);
    await expect(page.getByText('503', { exact: true })).toHaveCount(0);
    await expect(manage).toHaveCount(0);
    await expect(note).toHaveCount(0);
    await expect(
      page.getByRole('form', { name: copy(lang, 'Update ticket', 'تحديث التذكرة') }),
    ).toHaveCount(0);
    await expectNoHorizontalPageOverflow(page);
    await fixture.check();
  });

  test(`${lang}: opens each statistics view, inspects the latest failure and restores results`, async ({
    page,
  }) => {
    const fixture = await prepare(page, lang, TECHNICAL_USER);
    await page.goto('/technical/incidents?status=RESOLVED');
    const cards = page.locator('.tm-stats button');
    await expect(cards).toHaveCount(4);
    for (const [index, scope] of ['active', 'critical', 'unassigned', 'resolved'].entries()) {
      const card = cards.nth(index);
      await expect(card).toBeEnabled();
      const previous =
        index === 0
          ? page.locator('section[aria-labelledby="technical-monitor-heading"] > header button')
          : cards.nth(index - 1);
      await expect(previous).toBeEnabled();
      await previous.press('Tab');
      await expect(card).toBeFocused();
      await expectVisibleFocusIndicator(card, scope);
      await card.press('Enter');
      await expect(page).toHaveURL(new RegExp(`/technical/incidents[?]scope=${scope}$`));
      await expect(card).toHaveAttribute('aria-pressed', 'true');
      await expect(page.locator('.tm-ticket')).toHaveCount(scope === 'resolved' ? 0 : 1);
      if (scope === 'critical') {
        await page.locator('.tm-ticket a').press('Enter');
        const latest = page.locator('.tm-evidence[open]');
        await expect(latest).toContainText('Network');
        await expect(latest).toContainText('POST /v1/media/presigned-url');
        await expect(latest).toContainText('412 ms');
        await expect(latest).toContainText('/provider/onboarding/portfolio');
        await expectNoHorizontalPageOverflow(page);
        await page.locator('a[href="/technical/incidents?scope=critical"]').press('Enter');
        await expect(card).toHaveAttribute('aria-pressed', 'true');
      }
    }
    await fixture.check();
  });

  test(`${lang}: the incident inbox fits its viewport and has keyboard-operable controls`, async ({
    page,
  }) => {
    const fixture = await prepare(page, lang, TECHNICAL_USER);
    await page.goto('/technical/incidents');
    await expect(page.locator('#technical-monitor-heading')).toBeVisible();
    await assertFontsReady(page);
    await expect(page.locator('html')).toHaveAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
    await expectTargets(page.locator('.tm-screen'));
    await expectNoHorizontalPageOverflow(page);
    const search = page.getByLabel(copy(lang, 'Search tickets', 'البحث في التذاكر'), {
      exact: true,
    });
    await search.fill('presigned-url');
    await expectVisibleFocusIndicator(search, 'ticket search');
    await page.keyboard.press('Tab');
    const searchButton = page.getByRole('button', {
      name: copy(lang, 'Search', 'بحث'),
      exact: true,
    });
    await expect(searchButton).toBeFocused();
    await searchButton.press('Enter');
    await expect(page).toHaveURL(/search=presigned-url/);
    await expect(page.locator('.tm-ticket')).toHaveCount(1);
    await page
      .getByRole('combobox', { name: copy(lang, 'Status', 'الحالة'), exact: true })
      .selectOption('RESOLVED');
    await expect(
      page.getByRole('heading', {
        name: copy(lang, 'No matching tickets', 'لا توجد تذاكر مطابقة'),
        exact: true,
      }),
    ).toBeVisible();
    await page
      .getByRole('combobox', { name: copy(lang, 'Status', 'الحالة'), exact: true })
      .selectOption('OPEN');
    await expect(page.locator('.tm-ticket')).toHaveCount(1);
    await expectNoHorizontalPageOverflow(page);
    await fixture.check();
  });
}

test('a concurrent update preserves another responder’s fields while saving a local note', async ({
  page,
}) => {
  const fixture = await prepare(page, 'en', TECHNICAL_USER);
  await page.goto(`/technical/incidents/${INCIDENT_ID}`);
  await page.getByRole('button', { name: 'Manage ticket', exact: true }).click();
  await page
    .getByLabel('Response note (no personal data or secrets)', { exact: true })
    .fill('Investigating the affected upload operation.');
  fixture.state.incident = {
    ...fixture.state.incident,
    version: 2,
    status: 'ACKNOWLEDGED',
    priority: 'HIGH',
    assignee: RESPONDER,
  };
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  const reconcile = page.getByRole('button', {
    name: 'I reviewed the update; use current version',
    exact: true,
  });
  await expect(reconcile).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save response', exact: true })).toBeDisabled();
  await reconcile.click();
  await expect(page.getByRole('combobox', { name: 'New status', exact: true })).toHaveValue(
    'ACKNOWLEDGED',
  );
  await expect(page.getByRole('combobox', { name: 'New priority', exact: true })).toHaveValue(
    'HIGH',
  );
  await expect(page.getByRole('combobox', { name: 'Assigned responder', exact: true })).toHaveValue(
    RESPONDER.id,
  );
  await page.getByRole('button', { name: 'Save response', exact: true }).click();
  await expect(page.getByRole('form', { name: 'Update ticket' })).toHaveCount(0);
  expect(fixture.state.updates).toEqual([
    { expectedVersion: 2, note: 'Investigating the affected upload operation.' },
  ]);
  await fixture.check();
});
