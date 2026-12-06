import { setTimeout as delay } from 'node:timers/promises';
import { expect, test, type Page } from '@playwright/test';
import type {
  AdminPortfolioListResponse,
  GetProviderProfileResponse,
  MutateProviderProfileCorrectionResponse,
  ProviderProfileCorrectionsView,
  ProviderWorkAreaChangeView,
} from '@homeservicemarketplace/contracts';
import { enterAdmin, recordAdminEvidence } from './admin-review-real-api';
import { legacyReviewProvider } from './admin-review-completion-fixtures';
import { openReviewTask } from './admin-review-tabs';
import { expectNoHorizontalPageOverflow, seedLanguage } from './fixtures';
import { adminJar, api, loginViaUi, REAL_API } from './real-api';
import { providerApplicationReview } from './phase3-activation';
import { WORK_AREA_CITIES } from './work-area-city-fixtures';

test.use({ trace: 'off', video: 'off' });

function watchFailures(page: Page) {
  const failures: string[] = [];
  page.on('pageerror', (error) => failures.push(error.message));
  page.on('response', (response) => {
    if (response.url().startsWith(REAL_API) && response.status() >= 400)
      failures.push(`${response.status()} ${new URL(response.url()).pathname}`);
  });
  return failures;
}
function responseFor(page: Page, path: string, method = 'POST') {
  return page.waitForResponse(
    (response) => response.url() === `${REAL_API}${path}` && response.request().method() === method,
  );
}

test.describe('Admin review completion', () => {
  test.beforeAll(async () => {
    // The preceding lifecycle group uses seven UI logins. These two cases add
    // four more, so a fast runner can exceed the unchanged 10/IP/minute budget.
    // Let that window expire before any fixture or login; never reset Redis,
    // retry a rejected login, or replace the real UI/OTP authentication flow.
    // beforeAll has its own 60s default, so allow the 65s wait plus scheduling.
    test.setTimeout(90_000);
    await delay(65_000);
  });

  for (const scenario of [
    { lang: 'en', width: 1440 },
    { lang: 'ar', width: 390 },
  ] as const) {
    test(`admin review completion: accepted legacy provider ${scenario.lang} at ${scenario.width}px`, async ({
      page,
      browser,
    }, testInfo) => {
      test.setTimeout(180_000);
      const { account, portfolioIds, evidence } = await legacyReviewProvider();
      const lang = scenario.lang;
      const original = await providerApplicationReview(account);
      expect(original.provider.onboardingState).toBe('ACCEPTED');
      expect(original.submission).toBeNull();
      expect(original.current.profile.yearsOfExperience).toBeNull();
      expect(original.verification?.state).toBe('DRAFT');
      expect(original.verification?.documents[0].detectedMimeType).toBeNull();
      await enterAdmin(page);
      await page.setViewportSize({ width: scenario.width, height: 900 });
      if (lang === 'ar') await page.getByTestId('lang-toggle').click();
      const adminFailures = watchFailures(page);
      await page.goto(`/admin/providers?query=${encodeURIComponent(account.email)}`);
      const row = page.getByTestId(`provider-row-${account.profileId}`);
      const portfolioLink = row.getByRole('link', {
        name: lang === 'ar' ? /مراجعة معرض الأعمال/ : /Review portfolio/,
      });
      await expect(portfolioLink).toContainText((3).toLocaleString(lang));
      await portfolioLink.click();
      await expect(page.getByTestId('review-tab-PORTFOLIO')).toHaveAttribute(
        'aria-selected',
        'true',
      );
      await expect(page.getByTestId('review-panel-PORTFOLIO')).toBeVisible();
      await expect(page.getByTestId('review-approve')).toHaveCount(0);
      await expectNoHorizontalPageOverflow(page);

      for (const [index, action] of ['APPROVE', 'REJECT'].entries()) {
        const itemId = portfolioIds[index];
        const bytes = responseFor(
          page,
          `/v1/admin/providers/${account.profileId}/portfolio/${itemId}/media`,
          'GET',
        );
        await page.getByTestId(`review-portfolio-open-${itemId}`).click();
        expect((await bytes).status()).toBe(200);
        await expect
          .poll(() =>
            page
              .getByRole('dialog')
              .getByRole('img')
              .evaluate((image) => (image as HTMLImageElement).naturalWidth),
          )
          .toBeGreaterThan(0);
        await page.getByTestId(`review-portfolio-action-${action.toLowerCase()}`).click();
        if (action === 'REJECT')
          await page
            .getByRole('dialog')
            .getByRole('textbox')
            .fill('Please provide a clearer work sample.');
        const decided = responseFor(
          page,
          `/v1/admin/providers/${account.profileId}/portfolio/${itemId}/review`,
          'PATCH',
        );
        await page.getByTestId('review-portfolio-confirm').click();
        expect((await decided).status()).toBe(200);
        await expect(page.getByRole('dialog')).toHaveCount(0);
      }
      const portfolio = await api<AdminPortfolioListResponse>(
        await adminJar(),
        `/v1/admin/providers/${account.profileId}/portfolio`,
      );
      expect(
        portfolio.body.items.filter((item) => item.moderationState === 'PENDING'),
      ).toHaveLength(1);
      expect(
        portfolio.body.items.filter((item) => item.moderationState === 'APPROVED'),
      ).toHaveLength(1);
      expect(
        portfolio.body.items.filter((item) => item.moderationState === 'REJECTED'),
      ).toHaveLength(1);

      await openReviewTask(page, 'BASICS_IDENTITY');
      const privateBytes = responseFor(
        page,
        `/v1/verification/documents/${evidence.documentId}/content`,
        'GET',
      );
      await page.getByTestId(`review-evidence-${evidence.documentId}`).click();
      const content = await privateBytes;
      expect(content.status()).toBe(200);
      expect(content.headers()['content-type']).toContain('image/png');
      expect(content.headers()['cache-control']).toContain('no-store');
      await expect
        .poll(() =>
          page
            .getByTestId('identity-evidence-image')
            .evaluate((image) => (image as HTMLImageElement).naturalWidth),
        )
        .toBeGreaterThan(0);
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('review-case-approve')).toHaveCount(0);
      const reminder = responseFor(
        page,
        `/v1/admin/verification/cases/${evidence.caseId}/request-submission`,
      );
      await page.getByTestId('review-identity-request-submission').click();
      expect((await reminder).status()).toBe(200);
      await expect(page.getByTestId('review-identity-request-submission')).toHaveCount(0);
      const reminded = await providerApplicationReview(account);
      expect(reminded.verification?.state).toBe('DRAFT');
      expect(reminded.verification?.documents.map((document) => document.id)).toEqual([
        evidence.documentId,
      ]);
      expect(reminded.submission).toBeNull();
      expect(reminded.canWork).toBe(original.canWork);
      const identityNotifications = await api<{
        items: Array<{ resourceId: string | null; deepLink: string | null }>;
      }>(account.jar, '/v1/me/notifications?experience=provider');
      expect(identityNotifications.body.items).toContainEqual(
        expect.objectContaining({
          resourceId: evidence.caseId,
          deepLink: '/provider/verification',
        }),
      );

      await openReviewTask(page, 'SERVICES_EXPERIENCE');
      const correctionPanel = page.getByTestId('review-profile-corrections-yearsOfExperience');
      await expect(correctionPanel).toBeVisible();
      const providerContext = await browser.newContext({
        baseURL: testInfo.project.use.baseURL,
        viewport: { width: scenario.width, height: 900 },
      });
      const providerPage = await providerContext.newPage();
      try {
        await providerPage.goto('/login');
        await loginViaUi(providerPage, account);
        await expect(providerPage).not.toHaveURL(/\/login(?:\?|$)/);
        await seedLanguage(providerPage, lang);
        const providerFailures = watchFailures(providerPage);
        for (const decision of ['APPROVED', 'REJECTED'] as const) {
          const message =
            decision === 'APPROVED'
              ? 'Please complete your years of experience.'
              : 'Please confirm your revised experience.';
          await correctionPanel
            .getByRole('button', {
              name:
                lang === 'ar' ? 'طلب تصحيح من المهني' : 'Request a correction from the provider',
            })
            .click();
          await page.getByRole('dialog').getByRole('textbox').fill(message);
          const requested = responseFor(
            page,
            `/v1/admin/providers/${account.profileId}/profile-corrections`,
          );
          await page.getByTestId('profile-correction-confirm').click();
          const requestResponse = await requested;
          expect(requestResponse.status()).toBe(200);
          const requestedBody =
            (await requestResponse.json()) as MutateProviderProfileCorrectionResponse;
          const request = requestedBody.view.requests.find((item) => item.status === 'REQUESTED')!;
          expect(request).toBeTruthy();
          const correctionNotifications = await api<{
            items: Array<{ resourceId: string | null; deepLink: string | null }>;
          }>(account.jar, '/v1/me/notifications?experience=provider');
          expect(correctionNotifications.body.items).toContainEqual(
            expect.objectContaining({ deepLink: '/provider/profile-corrections' }),
          );
          await expect(page.getByRole('dialog')).toHaveCount(0);
          const before = await api<ProviderProfileCorrectionsView>(
            account.jar,
            '/v1/me/provider/profile-corrections',
          );
          const beforeYears = before.body.current.yearsOfExperience;
          await providerPage.goto('/provider/profile-corrections');
          const form = providerPage.getByTestId(`provider-correction-${request.id}`);
          await expect(form).toContainText(message);
          await form
            .getByLabel(lang === 'ar' ? 'سنوات الخبرة' : 'Years of experience', { exact: true })
            .fill(decision === 'APPROVED' ? '8' : '12');
          await form
            .getByLabel(
              lang === 'ar' ? 'تاريخ بداية العمل بالمهنة' : 'Working in this profession since',
              { exact: true },
            )
            .fill('');
          const submission = responseFor(
            providerPage,
            `/v1/me/provider/profile-corrections/${request.id}/submit`,
          );
          await form
            .getByRole('button', {
              name: lang === 'ar' ? 'إرسال التصحيح للمراجعة' : 'Submit correction for review',
            })
            .click();
          expect((await submission).status()).toBe(200);
          const stillApproved = await api<ProviderProfileCorrectionsView>(
            account.jar,
            '/v1/me/provider/profile-corrections',
          );
          expect(stillApproved.body.current.yearsOfExperience).toEqual(beforeYears);
          const waiting = await providerApplicationReview(account);
          expect(waiting.provider.onboardingState).toBe('ACCEPTED');
          expect(waiting.submission).toBeNull();
          expect(waiting.canWork).toBe(original.canWork);
          await expectNoHorizontalPageOverflow(providerPage);
          await page.reload();
          await openReviewTask(page, 'SERVICES_EXPERIENCE');
          const action =
            decision === 'APPROVED'
              ? lang === 'ar'
                ? 'اعتماد المعلومات المصححة'
                : 'Approve corrected information'
              : lang === 'ar'
                ? 'رفض المعلومات المصححة'
                : 'Reject corrected information';
          await correctionPanel.getByRole('button', { name: action }).click();
          await page
            .getByRole('dialog')
            .getByRole('textbox')
            .fill(`Browser review ${decision.toLowerCase()}.`);
          const reviewed = responseFor(
            page,
            `/v1/admin/providers/${account.profileId}/profile-corrections/${request.id}/decide`,
          );
          await page.getByTestId('profile-correction-confirm').click();
          expect((await reviewed).status()).toBe(200);
          await expect(page.getByRole('dialog')).toHaveCount(0);
          const ownCorrections = await api<ProviderProfileCorrectionsView>(
            account.jar,
            '/v1/me/provider/profile-corrections',
          );
          expect(ownCorrections.body.current.yearsOfExperience).toBe(8);
          expect((await providerApplicationReview(account)).current.profile.yearsOfExperience).toBe(
            8,
          );
          expect(ownCorrections.body.requests.find((item) => item.id === request.id)?.status).toBe(
            decision,
          );
          await providerPage.reload();
          await expect(providerPage.getByTestId(`provider-correction-${request.id}`)).toContainText(
            `Browser review ${decision.toLowerCase()}.`,
          );
        }

        const ownArea = await api<ProviderWorkAreaChangeView>(
          account.jar,
          '/v1/me/provider/work-area-change',
        );
        expect(ownArea.status).toBe(200);
        const areaRequest = await api<ProviderWorkAreaChangeView>(
          account.jar,
          '/v1/me/provider/work-area-change',
          {
            method: 'POST',
            body: {
              expectedRevision: ownArea.body.revision,
              countryCode: 'SA',
              city: WORK_AREA_CITIES.Riyadh.nameEn,
              cityId: WORK_AREA_CITIES.Riyadh.id,
              radiusKm: 20,
              timezone: 'Asia/Riyadh',
              reason: 'Moving the workplace for this browser scenario.',
            },
          },
        );
        expect(areaRequest.status).toBe(200);
        expect(areaRequest.body.current.countryCode).toBe('SY');
        await openReviewTask(page, 'WORK_AREA');
        const areaPanel = page.getByTestId('review-work-area-requests');
        await expect(areaPanel.getByRole('article')).toContainText('Riyadh');
        await areaPanel.getByRole('textbox').fill('Confirmed the new workplace.');
        const areaDecision = responseFor(
          page,
          `/v1/admin/provider-work-area-changes/${areaRequest.body.pending!.id}/approve`,
        );
        await areaPanel
          .getByRole('button', { name: lang === 'ar' ? 'اعتماد منطقة العمل' : 'Approve work area' })
          .click();
        expect((await areaDecision).status()).toBe(200);
        await expect(areaPanel.getByRole('article')).toHaveCount(0);
        const approvedArea = await api<ProviderWorkAreaChangeView>(
          account.jar,
          '/v1/me/provider/work-area-change',
        );
        expect(approvedArea.body.current).toMatchObject({
          countryCode: 'SA',
          city: 'Riyadh',
          timezone: 'Asia/Riyadh',
        });
        const approvedProfile = await api<GetProviderProfileResponse>(
          account.jar,
          '/v1/me/provider/profile',
        );
        expect(approvedProfile.body.profile.serviceAreaCountryCode).toBe('SA');
        expect(approvedProfile.body.profile.serviceAreaCity).toBe('Riyadh');
        expect(approvedProfile.body.profile.pricing).toMatchObject({
          status: 'AVAILABLE',
          countryCode: 'SA',
          currency: 'SAR',
        });
        await recordAdminEvidence(
          page,
          testInfo,
          `admin-review-completion-${lang}`,
          await providerApplicationReview(account),
        );
        expect(adminFailures).toEqual([]);
        expect(providerFailures).toEqual([]);
      } finally {
        await providerContext.close();
      }
    });
  }
});
