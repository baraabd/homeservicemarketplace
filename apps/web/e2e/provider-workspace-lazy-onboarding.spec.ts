import { expect, test } from '@playwright/test';
import { PROVIDER_ONBOARDING_V2_OVERRIDE_KEY } from '../src/lib/feature-flags';
import { APPLYING_CAPABILITIES } from '../src/test-support/provider-capability-fixtures';
import { installProviderMarketWorkspace } from './provider-market-fixtures';

for (const lang of ['en', 'ar'] as const) {
  test(`V1 onboarding loads only when its guarded route opens, with visible loading (${lang})`, async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const state = await installProviderMarketWorkspace(page, lang);
    await page.addInitScript(
      (key) => window.localStorage.setItem(key, 'false'),
      PROVIDER_ONBOARDING_V2_OVERRIDE_KEY,
    );

    let wizardRequests = 0;
    let releaseWizard!: () => void;
    const released = new Promise<void>((resolve) => {
      releaseWizard = resolve;
    });
    // Hold the real emitted module, then release its unchanged bytes. This
    // exercises the new loading boundary without replacing the wizard UI.
    await page.route('**/assets/ProviderOnboardingWizard-*.js', async (route) => {
      wizardRequests += 1;
      await released;
      await route.continue();
    });

    try {
      await page.goto('/provider/jobs');
      await expect(page.getByTestId('provider-map-work-area')).toBeVisible();
      expect(wizardRequests, 'approved workspace entry does not fetch the V1 form').toBe(0);

      state.profile.status = 'DRAFT';
      await page.route('**/v1/me/provider/capabilities', (route) =>
        route.fulfill({ json: APPLYING_CAPABILITIES }),
      );
      await page.route('**/v1/me/provider/onboarding/draft', (route) =>
        route.fulfill({
          json: {
            state: 'DRAFT',
            currentStep: 'PROVIDER_TYPE',
            steps: [],
            completedSteps: [],
            percentComplete: 0,
            nextAction: { kind: 'COMPLETE_STEP', step: 'PROVIDER_TYPE' },
            complete: false,
            missing: [],
            version: 0,
            policyVersion: 'sprint-08',
            lastSavedAt: null,
            editable: true,
            data: {},
          },
        }),
      );
      await page.goto('/provider/profile', { waitUntil: 'domcontentloaded' });
      const loading = page.getByTestId('provider-onboarding-loading');
      await expect(loading).toBeVisible();
      await expect(loading).toContainText(lang === 'ar' ? 'جارٍ التحميل…' : 'Loading…');
      expect(wizardRequests).toBe(1);
      await expect(page.getByTestId('provider-bottom-nav')).toHaveCount(0);

      releaseWizard();
      await expect(
        page.getByText(lang === 'ar' ? 'إعداد حساب مزوّد الخدمة' : 'Set up your provider account', {
          exact: true,
        }),
      ).toBeVisible();
      await expect(loading).toHaveCount(0);
      await expect(page).toHaveURL(/\/provider\/profile$/);
      await expect(page.getByTestId('provider-bottom-nav')).toHaveCount(0);
      expect(errors).toEqual([]);
    } finally {
      releaseWizard();
    }
  });
}
