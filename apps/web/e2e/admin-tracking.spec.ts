import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import type { TrackingLeadUpdate } from '@homeservicemarketplace/contracts';
import {
  seedLanguage,
  signedInAdmin,
  stubApi,
  expectNoHorizontalPageOverflow,
  langToggle,
} from './fixtures';
import { serveVendoredAssets } from './prototype-assets';
import {
  overview,
  lead,
  eventItem,
  funnels,
  settings,
  searchReport,
} from '../src/test-support/tracking-reports';

async function checkAccessibility(page: Page, selector = '[data-testid="tracking-center"]') {
  const audit = await new AxeBuilder({ page })
    .include(selector)
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(audit.violations).toEqual([]);
}

test('admin tracks a provider from a filtered report to the recovery timeline in both directions', async ({
  page,
}, info) => {
  await seedLanguage(page, 'ar');
  await serveVendoredAssets(page);
  await stubApi(page, {
    me: signedInAdmin(),
    extra: {
      '/admin/tracking/overview': overview,
      '/admin/tracking/funnels': funnels,
      '/admin/tracking/events': { items: [eventItem], nextCursor: null },
      '/admin/tracking/config': settings,
    },
  });
  let current = { ...lead };
  const writes: TrackingLeadUpdate[] = [];
  await page.route('**/v1/admin/tracking/leads**', (route) => {
    const req = route.request();
    if (req.method() === 'PATCH') {
      const patch: TrackingLeadUpdate = req.postDataJSON();
      writes.push(patch);
      current = { ...current, ...patch };
      return route.fulfill({ json: { id: lead.id } });
    }
    const detail = new URL(req.url()).pathname.endsWith('/' + lead.id);
    return route.fulfill({ json: detail ? current : { items: [current], nextCursor: null } });
  });
  await page.goto('/admin/tracking');
  await expect(page.getByTestId('nav-tracking')).toHaveAttribute('aria-current', 'page');
  await expect(page.getByTestId('metric-visits')).toContainText(
    await page.evaluate(() => new Intl.NumberFormat('ar').format(27)),
  );
  await expect(page.getByRole('heading', { name: 'المهنيون' })).toBeVisible();
  await expectNoHorizontalPageOverflow(page);
  await checkAccessibility(page);
  await page.screenshot({ path: info.outputPath('overview-rtl.png'), fullPage: true });
  await page.getByLabel('المنصة').selectOption('android');
  await expect(page).toHaveURL(/platform=android/);
  await page.getByTestId('metric-stalledProviders').click();
  await expect(page).toHaveURL(/tab=recovery/);
  await expect(page).toHaveURL(/role=provider/);
  await expect(page).toHaveURL(/status=stalled/);
  await page.getByRole('button', { name: lead.contactMasked }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toHaveAttribute('dir', 'rtl');
  await expect(dialog.getByText('/provider/onboarding')).toBeVisible();
  await expect(dialog.getByText('مشكلة في الوثائق')).toBeVisible();
  await expectNoHorizontalPageOverflow(page);
  await checkAccessibility(page, '[role="dialog"]');
  await dialog.getByLabel('حالة المتابعة').selectOption('abandoned');
  await dialog.getByLabel('ملاحظات داخلية').fill('متابعة غداً');
  await dialog.getByText('حفظ المتابعة').click();
  await expect(dialog.getByText('تم حفظ المتابعة')).toBeVisible();
  expect(writes).toEqual([{ status: 'abandoned', adminNotes: 'متابعة غداً' }]);
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await expect(page.getByRole('button', { name: lead.contactMasked })).toBeFocused();
  await langToggle(page).click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  await expect(page.getByRole('cell', { name: 'Abandoned', exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Dark theme' }).click();
  await page.getByRole('tab', { name: 'Events' }).click();
  await page.getByRole('button', { name: 'Registration error' }).click();
  await expect(dialog).toHaveAttribute('dir', 'ltr');
  await expect(dialog).toContainText('document_upload_failed');
  await expectNoHorizontalPageOverflow(page);
  await page.keyboard.press('Escape');
  await page.getByRole('tab', { name: 'Rules' }).click();
  await expect(page.getByLabel('Unique pages')).toHaveValue('5');
  await checkAccessibility(page);
  await expectNoHorizontalPageOverflow(page);
});

test('search performance separates AI and brand data from visit filters across locales', async ({
  page,
}) => {
  await seedLanguage(page, 'ar');
  await serveVendoredAssets(page);
  await stubApi(page, {
    me: signedInAdmin(),
    extra: {
      '/admin/tracking/search-console': {
        ...searchReport,
        insights: {
          previousStart: '2026-11-02',
          previousEnd: '2026-11-29',
          homeUrl: 'https://bamrak.com/',
          site: {
            current: searchReport.totals,
            previous: { ...searchReport.totals, impressions: 400 },
          },
          syriaMobile: { current: searchReport.totals, previous: null },
          syriaQueries: [
            { query: 'فني تكييف في حلب', previous: null, current: searchReport.totals },
          ],
          home: { verdict: 'PASS', canonicalMatches: true },
          sitemap: { state: 'processed', errors: 0, warnings: 0 },
          failures: {},
        },
      },
    },
  });
  await page.goto('/admin/tracking?report=seo');
  await expect(page.getByRole('link', { name: 'بحث Google (SEO)' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(page.getByText('بأمرك سوريا')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'تغيّرات تستحق المراجعة' })).toBeVisible();
  await page.getByText(/عبارات البحث المتابَعة في سوريا/).click();
  await expect(page.getByRole('cell', { name: 'فني تكييف في حلب' })).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'ملخّصات Google ووضع الذكاء الاصطناعي' }),
  ).toBeVisible();
  await expectNoHorizontalPageOverflow(page);
  await checkAccessibility(page);
  await page.getByRole('tab', { name: 'الصفحات' }).click();
  await expect(page.getByRole('cell', { name: searchReport.pages[0].key })).toBeVisible();
  await langToggle(page).click();
  await page.getByRole('button', { name: 'Dark theme' }).click();
  await page.getByRole('tab', { name: 'Countries' }).click();
  await expect(page.getByText('Syria (SYR)')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Mobile in Syria' })).toBeVisible();
  await expectNoHorizontalPageOverflow(page);
  await checkAccessibility(page);
});

test('Arabic campaign planner and article editor remain usable on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seedLanguage(page, 'ar');
  await serveVendoredAssets(page);
  await stubApi(page, {
    me: signedInAdmin(),
    extra: {
      '/admin/tracking/organic-posts': { items: [], canManage: true },
      '/admin/editorial/articles': { items: [], more: false },
    },
  });
  await page.goto('/admin/tracking?report=campaigns');
  await page.getByLabel('قناة النشر').selectOption('instagram');
  await expect(page.getByLabel('رابط الحملة')).toHaveValue(/utm_source=instagram&.*bamrak_w01/);
  await expectNoHorizontalPageOverflow(page);
  await checkAccessibility(page);
  await page.getByRole('link', { name: 'إدارة المقالات' }).click();
  await expect(page.getByLabel('عنوان المقال')).toBeVisible();
  await expectNoHorizontalPageOverflow(page);
  await checkAccessibility(page);
});
