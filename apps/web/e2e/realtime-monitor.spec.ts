import { expect, test } from '@playwright/test';
import {
  DEFAULT_REALTIME_POLICY,
  type RealtimeMonitorSnapshot,
  type RealtimePolicy,
} from '@homeservicemarketplace/contracts';
import { expectNoHorizontalPageOverflow, seedLanguage, signedInAdmin, stubApi } from './fixtures';
import { assertFontsReady, serveVendoredAssets } from './prototype-assets';

// These browser fixtures exercise the routed UI. Auth, transport and storage
// are verified separately by the API integration suite.
for (const portal of ['technical', 'admin']) {
  test(`Arabic ${portal} monitoring shows traffic and applies a versioned policy`, async ({
    page,
  }, testInfo) => {
    await seedLanguage(page, 'ar');
    await serveVendoredAssets(page);
    const roles = portal === 'admin' ? ['admin', 'technical'] : ['technical'];
    await stubApi(page, { me: { ...signedInAdmin(), roles } });
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const snapshot: RealtimeMonitorSnapshot = {
      policy: { ...DEFAULT_REALTIME_POLICY, version: 3 },
      metrics: {
        status: 'ready',
        instances: 2,
        scope: 'cluster',
        windowSeconds: 300,
        sampledAt: '2026-12-17T13:50:00Z',
        applications: {
          SEEKER: { active: 78, disconnects: 4, reconnectAttempts: 6, httpRequests: 580 },
          PROVIDER: { active: 59, disconnects: 2, reconnectAttempts: 3, httpRequests: 375 },
          ADMIN: { active: 6, disconnects: 0, reconnectAttempts: 0, httpRequests: 82 },
          TECHNICAL: { active: 0, disconnects: 0, reconnectAttempts: 0, httpRequests: 26 },
          UNKNOWN: { active: 0, disconnects: 0, reconnectAttempts: 0, httpRequests: 0 },
        },
      },
      history: [],
    };
    await page.route('**/v1/technical/realtime', (route) => route.fulfill({ json: snapshot }));
    const writes: Array<{ policy: RealtimePolicy; reason: string }> = [];
    await page.route('**/v1/technical/realtime/policy', (route) => {
      const command = route.request().postDataJSON();
      writes.push(command);
      snapshot.policy = { ...command.policy, version: 4 };
      snapshot.history = [
        {
          changedAt: snapshot.metrics.sampledAt,
          changedBy: 'tech-2',
          version: 4,
          reason: command.reason,
        },
      ];
      return route.fulfill({ json: snapshot.policy });
    });
    if (portal === 'admin') {
      await page.goto('/admin/users');
      const menu = page.getByRole('button', { name: /فتح القائمة/ });
      await expect(page.getByTestId('nav-realtime')).toBeAttached();
      const mobile = await menu.isVisible();
      if (mobile) await menu.click();
      await page.getByTestId(mobile ? 'mobile-nav-realtime' : 'nav-realtime').click();
      await expect(page).toHaveURL(/\/admin\/realtime$/);
    } else {
      await page.goto('/technical/realtime');
      await expect(page.getByRole('link', { name: 'لوحة المراقبة' })).toHaveAttribute(
        'aria-current',
        'page',
      );
    }
    await expect(page.getByText('جاهز', { exact: true })).toBeVisible();
    await assertFontsReady(page);
    await expectNoHorizontalPageOverflow(page);
    await page.screenshot({ path: testInfo.outputPath('monitor-ar.png'), fullPage: true });
    const compact = page.getByRole('combobox', { name: 'قسم الإعدادات' });
    if (await compact.isVisible()) await compact.selectOption('offline');
    else await page.getByRole('button', { name: 'فقدان الاتصال' }).click();
    await page.getByLabel('أول قراءة احتياطية').fill('20');
    const save = page.getByRole('button', { name: 'حفظ وتطبيق' });
    await expect(save).toBeDisabled();
    const reason = 'ضبط وتيرة محاولات الاتصال';
    await page.getByLabel('سبب التعديل').fill(reason);
    await expectNoHorizontalPageOverflow(page);
    await save.click();
    await expect(page.getByText('حُفظت إعدادات الاتصال.')).toBeVisible();
    expect(writes).toEqual([
      {
        policy: {
          ...DEFAULT_REALTIME_POLICY,
          version: 3,
          offline: { ...DEFAULT_REALTIME_POLICY.offline, initialSeconds: 20 },
        },
        reason,
      },
    ]);
    await page.locator('.rt-history summary').click();
    await expect(page.getByText(reason, { exact: true })).toBeVisible();
    await expectNoHorizontalPageOverflow(page);
    expect(errors).toEqual([]);
  });
}
