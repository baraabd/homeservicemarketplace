import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import {
  adminProviderRows,
  EMPTY_SUPPORT_SUMMARY,
  expectNoHorizontalPageOverflow,
  seedLanguage,
  signedInAdmin,
  stubApi,
} from './fixtures';

// Actual /admin route renders with deterministic HTTP fixtures. Backend claims
// and real-API screenshots remain in the separate un-stubbed acceptance suite.
const COUNTS = { all: 8, pendingReview: 2, draft: 1, active: 3, returned: 1, suspended: 1 };
async function prepare(page: Page, lang: 'en' | 'ar') {
  await seedLanguage(page, lang);
  const template = adminProviderRows().find((row) => row.status === 'PENDING_REVIEW')!;
  const names =
    lang === 'ar' ? ['أحمد الخطيب', 'نور الحسن'] : ['Ahmad Al Khatib', 'Nour Al Hassan'];
  const items = names.map((displayName, index) => ({
    ...template,
    displayName,
    id: `applicant-${index}`,
    initials: displayName
      .split(' ')
      .map((word) => word[0])
      .join(''),
    email: `applicant${index}@example.test`,
  }));
  await stubApi(page, {
    me: signedInAdmin(),
    extra: {
      '/admin/providers?': { items, counts: COUNTS, total: items.length, nextCursor: null },
    },
  });
  let failed = false;
  const queueReads: string[] = [];
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (
      [
        '/v1/admin/providers',
        '/v1/admin/support/tickets',
        '/v1/admin/annual-plans/payments',
      ].includes(pathname)
    ) {
      queueReads.push(pathname);
    }
  });
  await page.route('**/v1/admin/providers/stats/counts', async (route) => {
    return route.fulfill({
      status: failed ? 500 : 200,
      json: failed ? { error: { code: 'INTERNAL_ERROR' } } : COUNTS,
    });
  });
  return {
    queueReads,
    fail: () => {
      failed = true;
    },
  };
}

async function capture(page: Page, info: TestInfo, name: string) {
  const path = info.outputPath(`${name}.png`);
  await page.screenshot({ path, fullPage: true, animations: 'disabled' });
  await info.attach(name, { path, contentType: 'image/png' });
}

for (const lang of ['en', 'ar'] as const) {
  for (const theme of ['light', 'dark'] as const) {
    test(`dashboard statistics are accessible in ${lang} ${theme}`, async ({ page }, testInfo) => {
      const { queueReads } = await prepare(page, lang);
      await page.goto('/admin');
      const center = page.getByTestId('admin-approval-center');
      await expect(center).toBeVisible();
      await expect(page.getByTestId('approval-count-pendingReview')).toHaveText(
        COUNTS.pendingReview.toLocaleString(lang),
      );
      await expect(page.getByTestId('approval-count-active')).toHaveText(
        COUNTS.active.toLocaleString(lang),
      );
      const primary = center.getByRole('link', {
        name: lang === 'ar' ? /مراجعة طلبات التسجيل/ : /Review applications/,
      });
      await expect(primary).toHaveAttribute('href', '/admin/reviews');
      await expect(center.locator('a[href="/admin/providers?status=ACTIVE"]')).toBeVisible();
      await expect(center.locator('a[href="/admin/financials"]')).toBeVisible();
      await expect(center.locator('a[href="/admin/support"]')).toBeVisible();
      if (theme === 'dark')
        await page
          .getByRole('button', { name: lang === 'ar' ? 'الوضع الداكن' : 'Dark theme', exact: true })
          .click();
      const widths = testInfo.project.name.endsWith('desktop')
        ? [1024, 1440]
        : testInfo.project.name.endsWith('tablet')
          ? [768]
          : [320, 390, 430];
      for (const width of widths) {
        await page.setViewportSize({ width, height: 900 });
        await expect(center).toHaveAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
        await expect(primary).toBeVisible();
        await expectNoHorizontalPageOverflow(page);
        await page.evaluate(() => document.fonts.ready);
        const result = await new AxeBuilder({ page })
          .include('[data-testid="admin-approval-center"]')
          .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
          .analyze();
        expect(result.violations).toEqual([]);
        await primary.focus();
        await expect(primary).toBeFocused();
        const size = await primary.boundingBox();
        expect(size?.height).toBeGreaterThanOrEqual(44);
        await page.evaluate(() => window.scrollTo(0, 0));
        await capture(page, testInfo, `approval-center-${lang}-${theme}-${width}`);
      }
      expect(queueReads).toEqual([]);
      await primary.click();
      await expect(page).toHaveURL(/\/admin\/reviews$/);
      await expect(page.getByTestId('admin-review-directory')).toBeVisible();
      await expect(page.getByTestId('provider-row-applicant-0')).toBeVisible();
      await page.setViewportSize({ width: widths[0], height: 900 });
      await expect(page.getByTestId('section-nav-reviews')).toHaveAttribute('aria-current', 'page');
      const navigation = page.getByRole('navigation', {
        name: lang === 'ar' ? 'إدارة المهنيين' : 'Provider management',
      });
      await expect(navigation.getByRole('link')).toHaveCount(5);
      const activity = navigation.getByTestId('section-nav-activity');
      await activity.focus();
      await expect(activity).toBeFocused();
      expect((await activity.boundingBox())?.height).toBeGreaterThanOrEqual(44);
      await expectNoHorizontalPageOverflow(page);
      await capture(page, testInfo, `provider-center-${lang}-${theme}-${widths[0]}`);
      await page.goBack();
      await expect(center).toBeVisible();
      await page.reload();
      await expect(center).toBeVisible();
    });
  }
}

test('a failed refresh hides stale statistics without presenting zero as a result', async ({
  page,
}) => {
  const state = await prepare(page, 'en');
  await page.goto('/admin');
  const refresh = page.getByTestId('approval-refresh');
  await expect(page.getByTestId('approval-count-pendingReview')).toHaveText(
    String(COUNTS.pendingReview),
  );
  state.fail();
  await refresh.click();
  await expect(page.getByText('Provider statistics unavailable.')).toBeVisible();
  for (const id of ['pendingReview', 'active']) {
    await expect(page.getByTestId(`approval-count-${id}`)).toHaveText('—');
  }
  await expect(refresh).toBeEnabled();
  expect(state.queueReads).toEqual([]);
});

for (const lang of ['en', 'ar'] as const) {
  test(`legacy support shortcut opens the support center without loading dashboard data (${lang})`, async ({
    page,
  }) => {
    await seedLanguage(page, lang);
    const me = signedInAdmin();
    const counts = { open: 5, inProgress: 3, pending: 7, resolved: 42, unclosed: 15 };
    await stubApi(page, {
      me,
      extra: {
        '/admin/support/tickets/summary': {
          ...EMPTY_SUPPORT_SUMMARY,
          counts,
          byAssignee: [
            {
              user: { id: 'someone-else', displayName: 'Another agent' },
              open: 1,
              pending: 5,
              resolved: 9,
              inProgress: 2,
            },
            {
              user: { id: me.id, displayName: 'Ada Operator' },
              open: 4,
              pending: 2,
              resolved: 33,
              inProgress: 1,
            },
          ],
        },
        '/admin/support/tickets?': {
          items: [
            {
              id: 'next-1',
              subject: 'Synthetic ticket',
              ticketNumber: 38,
              createdAt: '2026-09-17T08:00:00Z',
              status: 'OPEN',
              requester: { firstName: 'A', lastName: 'B' },
            },
          ],
          nextCursor: null,
          counts,
        },
      },
    });
    const otherRequests: string[] = [];
    page.on('request', (req) => {
      const { pathname } = new URL(req.url());
      if (/^\/v1\/admin\/(providers|analytics)(?:\/|$)/.test(pathname))
        otherRequests.push(pathname);
    });
    await page.goto('/admin?focus=support');
    await expect(page).toHaveURL(/\/admin\/support$/);
    await expect(page.getByTestId('section-nav-support')).toHaveAttribute('aria-current', 'page');
    await expect(page.getByTestId('section-nav-disputes')).toHaveAttribute(
      'href',
      '/admin/disputes',
    );
    await expect(page.getByTestId('admin-support-ticket-next-1')).toContainText('Synthetic ticket');
    await expect(page.getByTestId('support-stat-pending')).toContainText('7');
    await page.getByText(/Workload by support agent|المتابعة حسب موظف الدعم/).click();
    await expect(
      page.getByTestId(`support-agent-row-${me.id}`).getByRole('cell').last(),
    ).toHaveText('33');
    expect(otherRequests).toEqual([]);
    await expectNoHorizontalPageOverflow(page);
    await page.goto('/admin/support?status=PENDING');
    await expect(page.getByRole('combobox', { name: /Ticket status|حالة التذكرة/ })).toHaveValue(
      'PENDING',
    );
  });
}
