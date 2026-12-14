import { verifiedWorkArea, WORK_AREA_CITIES } from './work-area-city-fixtures';
import { expect, test, type Page } from '@playwright/test';
import type { ProviderCapabilitiesResponse } from '@homeservicemarketplace/contracts';

import {
  SUSPENDED_CAPABILITIES,
  WORKING_CAPABILITIES,
} from '../src/test-support/provider-capability-fixtures';
import {
  NO_WORK_ACCESS_CAPABILITIES,
  SUBMITTED_CAPABILITIES,
  VERIFICATION_REQUIRED_CAPABILITIES,
} from './provider-capabilities-fixtures';

import {
  expectContainedInParent,
  expectLegible,
  expectNoHorizontalPageOverflow,
  expectVisibleFocusIndicator,
  htmlLangDir,
  seedLanguage,
} from './fixtures';

// Sprint 9B.11 — the provider verification journey in a real browser.
//
// docs/sprint-09b11/PROVIDER_VERIFICATION_EXPERIENCE.md
//
// What only a browser can show:
//
//   1. The five axes stay legible and side by side on a 360px phone, in both
//      directions. Badge rows are the first thing to overflow, and this one
//      carries the answer to "may I work?".
//
//   2. The screen is reachable and operable by KEYBOARD, with a visible focus
//      ring. A provider who cannot use a mouse still has to be able to send
//      their documents.
//
//   3. The Arabic layout genuinely mirrors — `dir` on the document AND the
//      section, not a stylesheet that merely right-aligns text.

const PROVIDER_ME = {
  id: 'u-provider',
  email: 'provider@example.com',
  firstName: 'Pat',
  lastName: 'Provider',
  status: 'ACTIVE',
  emailVerifiedAt: '2026-08-01T00:00:00.000Z',
  mfaEnabled: false,
  roles: ['customer', 'provider'],
};

const PROFILE = (over: Record<string, unknown> = {}) => ({
  profile: {
    id: 'pp-1',
    displayName: 'Pat Provider',
    initials: 'PP',
    avatarUrl: null,
    bio: null,
    headline: null,
    phoneNumber: null,
    ratingAvg: 0,
    reviewCount: 0,
    completedJobs: 0,
    verified: false,
    topPro: false,
    availability: 'OFFLINE',
    status: 'ACTIVE',
    ...verifiedWorkArea(WORK_AREA_CITIES.Aleppo),
    serviceAreaCountry: 'SY',
    serviceAreaLat: null,
    serviceAreaLng: null,
    serviceAreaRadiusKm: null,
    serviceCategories: [],
    createdAt: '2026-08-01T00:00:00.000Z',
    ...over,
  },
});

const doc = (over: Record<string, unknown> = {}) => ({
  id: 'd1',
  kind: 'INDIVIDUAL_IDENTITY',
  serviceCategoryId: null,
  scanState: 'CLEAN',
  uploadedAt: '2026-08-01T00:00:00.000Z',
  superseded: false,
  ...over,
});

/**
 * The actions the SERVER would offer for a given case state.
 *
 * Mirrors `offerableCaseActions(state, 'provider')`: the transition table
 * gives a provider `submit` from DRAFT and from ACTION_REQUIRED — resubmission
 * is the same edge — and nothing from any other state.
 *
 * Defaulting every fixture to `['submit']` would manufacture responses the
 * API cannot produce (a SUBMITTED case offering submit), and hide exactly the
 * mismatch these fixtures exist to catch. Tests that need a specific list —
 * the fail-closed cases — override it explicitly.
 */
function actionsFor(state: string): 'submit'[] {
  return state === 'DRAFT' || state === 'ACTION_REQUIRED' ? ['submit'] : [];
}
const kase = (over: Record<string, unknown> = {}) => {
  const state = (over.state as string) ?? 'DRAFT';
  return {
    case: {
      id: 'c1',
      state,
      policyVersion: 'v1',
      createdAt: '2026-08-01T00:00:00.000Z',
      updatedAt: '2026-08-01T00:00:00.000Z',
      submittedAt: null,
      verificationRequired: true,
      requirements: [{ kind: 'INDIVIDUAL_IDENTITY', serviceCategoryId: null }],
      documents: [],
      latestDecision: null,
      // STATE-AWARE, and overridable. The submit CTA is gated on this list and
      // the gate fails closed, so a fixture that omits it renders no button —
      // which is the correct rendering of a response that offered none.
      availableActions: actionsFor(state),
      ...over,
    },
  };
};

/** Only the strings each assertion needs, so a copy edit fails loudly in the
 *  unit tests rather than silently here. */
const COPY = {
  en: {
    axesHeading: 'Your status',
    canWork: 'Can take work',
    featured: 'Featured',
    readyCta: 'Send for review',
    evidenceTitle: 'Send us your documents',
    pendingTitle: 'With our team',
    refresh: 'Refresh status',
    suspendedTitle: 'Your account is suspended',
    verifiedTitle: 'You are verified',
    renewTitle: 'Your verification needs renewing',
    noAccessTitle: 'You cannot take work right now',
    renewCta: 'Renew verification',
    renewEntry: 'Renew identity verification',
    renewUpload: 'Upload new document',
    renewSent: 'Renewal sent for review',
    trackReview: 'Track review',
  },
  ar: {
    axesHeading: 'حالتك',
    canWork: 'يمكنك استلام الأعمال',
    featured: 'مميّز',
    readyCta: 'إرسال للمراجعة',
    evidenceTitle: 'أرسل لنا مستنداتك',
    pendingTitle: 'لدى فريقنا',
    refresh: 'تحديث الحالة',
    suspendedTitle: 'حسابك موقوف',
    verifiedTitle: 'تم توثيقك',
    renewTitle: 'توثيقك بحاجة إلى تجديد',
    noAccessTitle: 'لا يمكنك استلام أعمال حالياً',
    renewCta: 'تجديد التوثيق',
    renewEntry: 'تجديد توثيق الهوية',
    renewUpload: 'رفع وثيقة جديدة',
    renewSent: 'أُرسل طلب التجديد للمراجعة',
    trackReview: 'متابعة المراجعة',
  },
} as const;

interface Options {
  direct?: boolean;
  capabilities?: ProviderCapabilitiesResponse;
  verificationCase?: ReturnType<typeof kase> | { case: null };
  profile?: ReturnType<typeof PROFILE>;
}

async function stubVerification(page: Page, options: Options): Promise<void> {
  await page.route('**/v1/**', async (route) => {
    const url = route.request().url();
    const json = (body: unknown, s = 200) =>
      route.fulfill({ status: s, contentType: 'application/json', body: JSON.stringify(body) });

    if (['/v1/auth/me', '/v1/auth/session'].includes(new URL(url).pathname))
      return json(PROVIDER_ME);
    if (url.includes('/me/provider/capabilities')) {
      return json(options.capabilities ?? VERIFICATION_REQUIRED_CAPABILITIES);
    }
    if (url.includes('/me/provider/verification/case')) {
      return json(options.verificationCase ?? { case: null });
    }
    if (url.includes('/me/provider/profile')) return json(options.profile ?? PROFILE());
    if (url.includes('/me/provider/portfolio')) {
      return json({ items: [], remainingSlots: 12, maxItems: 12 });
    }
    return json({ items: [], nextCursor: null });
  });
}

async function openVerification(
  page: Page,
  lang: 'en' | 'ar' = 'en',
  options: Options = {},
): Promise<void> {
  await seedLanguage(page, lang);
  await stubVerification(page, options);
  // Evidence remains reachable independently of workspace admission. Denied
  // personas must not be granted marketplace access merely to reach this page.
  // A working provider's profile-navigation path is covered explicitly below.
  if (options.direct !== false) {
    await page.goto('/provider/verification');
  } else {
    await page.goto('/provider');
    await page.getByRole('link', { name: lang === 'ar' ? 'ملفي' : 'Profile' }).click();
  }
  await expect(page.getByRole('region', { name: COPY[lang].axesHeading })).toBeVisible();
}

for (const lang of ['en', 'ar'] as const) {
  const c = COPY[lang];

  test.describe(`provider verification (${lang})`, () => {
    test('an applicant reaches document upload before workspace activation and after reload', async ({
      page,
    }) => {
      await openVerification(page, lang, {
        direct: true,
        profile: PROFILE({ status: 'PENDING_REVIEW', verified: false }),
        capabilities: SUBMITTED_CAPABILITIES,
        verificationCase: kase(),
      });
      await expect(page).toHaveURL(/\/provider\/verification$/);
      await expect(page.getByTestId('verification-EVIDENCE_REQUIRED')).toBeVisible();
      await expect(
        page.getByTestId('verification-EVIDENCE_REQUIRED').getByRole('button').first(),
      ).toBeEnabled();
      await page.reload();
      await expect(page.getByTestId('verification-EVIDENCE_REQUIRED')).toBeVisible();
      await expectNoHorizontalPageOverflow(page);
    });

    test('the document direction matches the language', async ({ page }) => {
      await openVerification(page, lang, { verificationCase: kase() });

      const { dir } = await htmlLangDir(page);
      expect(dir).toBe(lang === 'ar' ? 'rtl' : 'ltr');
      // The section carries it too, so the mirroring is real rather than a
      // stylesheet that merely right-aligns text.
      await expect(page.getByTestId('verification-EVIDENCE_REQUIRED')).toHaveAttribute(
        'dir',
        lang === 'ar' ? 'rtl' : 'ltr',
      );
    });

    test('the three access axes are visible and legible on a phone', async ({ page }) => {
      await page.setViewportSize({ width: 360, height: 740 });
      await openVerification(page, lang, {
        capabilities: WORKING_CAPABILITIES,
        verificationCase: kase({ state: 'VERIFIED' }),
        profile: PROFILE({ verified: true }),
      });

      const axes = page.getByTestId('verification-axes');
      await expect(axes).toBeVisible();
      await expectLegible(axes, 'verification axes');
      await expectContainedInParent(axes, 'verification axes');
      await expectNoHorizontalPageOverflow(page);
    });

    test('verified WITHOUT a grant is about the GRANT, not the documents', async ({ page }) => {
      // The distinction the whole sprint turns on. Telling a verified provider
      // they are unverified sends them to re-upload documents that are fine.
      //
      // Sprint 9B.24 sharpened it further: this state used to say "send fresh
      // documents", which is the message for an EXPIRED case. A provider whose
      // GRANT was revoked would have uploaded documents that could not have
      // helped them. It now says what is true — the documents stand, the
      // permission does not.
      await openVerification(page, lang, {
        capabilities: NO_WORK_ACCESS_CAPABILITIES,
        verificationCase: kase({ state: 'VERIFIED' }),
        profile: PROFILE({ verified: true }),
      });

      const section = page.getByTestId('verification-VERIFIED_NO_ACCESS');
      await expect(section).toContainText(c.noAccessTitle);
      // And emphatically NOT the renewal message.
      await expect(section).not.toContainText(c.renewTitle);
      await expect(page.getByTestId('axis-identityVerified')).toHaveAttribute(
        'data-active',
        'true',
      );
      await expect(page.getByTestId('axis-workAccessActive')).toHaveAttribute(
        'data-active',
        'false',
      );
    });

    test('an EXPIRED case is the one that reads as "renew"', async ({ page }) => {
      // The other half of the split. Here re-uploading IS the answer, so this
      // is where the renewal copy belongs — and the CTA has to be reachable by
      // keyboard like every other primary action on this surface.
      await openVerification(page, lang, {
        capabilities: VERIFICATION_REQUIRED_CAPABILITIES,
        verificationCase: kase({ state: 'EXPIRED' }),
        profile: PROFILE({ verified: true }),
      });

      const section = page.getByTestId('verification-REVERIFICATION_REQUIRED');
      await expect(section).toContainText(c.renewTitle);
      // Not the other half of the split.
      await expect(page.getByTestId('verification-VERIFIED_NO_ACCESS')).toHaveCount(0);
      await expect(section).not.toContainText(c.noAccessTitle);

      // The renewal action, reachable without a mouse.
      const cta = page.getByRole('button', { name: c.renewCta });
      await expect(cta).toBeVisible();
      await cta.focus();
      await expect(cta).toBeFocused();

      // And it grants nothing: work access stays off.
      await expect(page.getByTestId('axis-workAccessActive')).toHaveAttribute(
        'data-active',
        'false',
      );
    });

    test('a DRAFT case the server did NOT authorise offers no submit button', async ({ page }) => {
      // FAIL CLOSED. Every requirement is satisfied by a clean document, so
      // this client's own reading is READY_TO_SUBMIT — and it still must not
      // offer the transition, because the server did not.
      //
      // This is the whole reason availableActions exists: document
      // completeness is evidence, not authorisation.
      await openVerification(page, lang, {
        verificationCase: kase({ documents: [doc()], availableActions: [] }),
      });

      await expect(page.getByTestId('verification-READY_TO_SUBMIT')).toBeVisible();
      await expect(page.getByRole('button', { name: c.readyCta })).toHaveCount(0);
      // Neither language's label, so a copy swap cannot make this pass.
      await expect(page.getByRole('button', { name: 'Send for review' })).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'إرسال للمراجعة' })).toHaveCount(0);
    });

    test('verified WITH a grant says so', async ({ page }) => {
      await openVerification(page, lang, {
        direct: false,
        capabilities: WORKING_CAPABILITIES,
        verificationCase: kase({ state: 'VERIFIED' }),
        profile: PROFILE({ verified: true }),
      });

      await expect(page.getByTestId('verification-VERIFIED_ACTIVE')).toContainText(c.verifiedTitle);
      await expect(page.getByTestId('axis-workAccessActive')).toHaveAttribute(
        'data-active',
        'true',
      );
    });

    test('Featured is a separate badge and grants nothing', async ({ page }) => {
      await openVerification(page, lang, {
        capabilities: VERIFICATION_REQUIRED_CAPABILITIES,
        verificationCase: kase(),
        profile: PROFILE({ topPro: true }),
      });

      await expect(page.getByTestId('axis-featured')).toContainText(c.featured);
      await expect(page.getByTestId('verification-badge-note')).toBeVisible();
      // ADR 0005 axis 5: recognition must never move the access axis.
      await expect(page.getByTestId('axis-workAccessActive')).toHaveAttribute(
        'data-active',
        'false',
      );
    });

    test('a suspended provider is told about the suspension, not asked to upload', async ({
      page,
    }) => {
      await openVerification(page, lang, {
        capabilities: SUSPENDED_CAPABILITIES,
        verificationCase: kase({ documents: [doc({ scanState: 'QUARANTINED' })] }),
      });

      await expect(page.getByTestId('verification-SUSPENDED')).toContainText(c.suspendedTitle);
      await expect(page.getByTestId('verification-EVIDENCE_UNUSABLE')).toHaveCount(0);
    });

    test('a suspended provider can renew from status and track the new review', async ({
      page,
    }) => {
      const capabilities: ProviderCapabilitiesResponse = {
        ...SUSPENDED_CAPABILITIES,
        allowed: [...SUSPENDED_CAPABILITIES.allowed, 'MANAGE_VERIFICATION'],
        capabilities: SUSPENDED_CAPABILITIES.capabilities.map((decision) =>
          decision.capability === 'MANAGE_VERIFICATION'
            ? { capability: decision.capability, allowed: true }
            : decision,
        ),
        nextActions: ['VERIFY_IDENTITY', 'APPEAL_DECISION'],
      };
      const options: Options = {
        profile: PROFILE({ status: 'SUSPENDED' }),
        capabilities,
        verificationCase: kase({
          id: 'expired',
          state: 'EXPIRED',
          documents: [doc({ id: 'old' })],
          latestDecision: {
            outcome: 'REVERIFY_REQUIRED',
            reasonCode: 'DOCUMENT_EXPIRED',
            decidedAt: '2026-08-03T00:00:00.000Z',
          },
        }),
      };
      await seedLanguage(page, lang);
      await stubVerification(page, options);
      // Evolve the same snapshot used by case refetches, scan polling and a fresh visit.
      const mutations: string[] = [];
      await page.route('**/v1/me/provider/verification/case**', (route) => {
        if (route.request().method() !== 'POST') return route.fallback();
        const submit = route.request().url().endsWith('/submit');
        mutations.push(submit ? 'submit' : 'create');
        if (submit) {
          capabilities.nextActions = ['WAIT_FOR_REVIEW', 'APPEAL_DECISION'];
          options.verificationCase = kase({
            isRenewal: true,
            state: 'SUBMITTED',
            submittedAt: '2026-08-05T00:00:00.000Z',
            documents: [doc()],
          });
          return route.fulfill({ json: options.verificationCase });
        }
        options.verificationCase = kase({ isRenewal: true });
        return route.fulfill({ json: { ...options.verificationCase, created: true } });
      });
      await stubUpload(page, {
        onFinalize: () => {
          mutations.push('upload');
          options.verificationCase = kase({
            isRenewal: true,
            documents: [doc({ scanState: 'PENDING' })],
          });
        },
      });

      await page.goto('/provider/status');
      const entry = page.getByRole('button', { name: c.renewEntry });
      await expect(entry).toBeVisible();
      expect((await htmlLangDir(page)).dir).toBe(lang === 'ar' ? 'rtl' : 'ltr');
      await expectNoHorizontalPageOverflow(page);
      await entry.click();
      await expect(page).toHaveURL(/\/provider\/verification$/);
      await page.getByRole('button', { name: c.renewCta, exact: true }).click();
      await expect(page.getByTestId('verification-EVIDENCE_REQUIRED')).toBeVisible();
      await expect(page.getByTestId('document-old')).toHaveCount(0);
      await expectNoHorizontalPageOverflow(page);
      const picker = page.waitForEvent('filechooser');
      await page.getByRole('button', { name: c.renewUpload }).click();
      await (await picker).setFiles(A_PDF);

      const send = page.getByRole('button', { name: c.readyCta, exact: true });
      await expect(page.getByTestId('verification-SCANNING')).toBeVisible();
      await expect(send).toHaveCount(0);
      options.verificationCase = kase({ isRenewal: true, documents: [doc()] });
      await expect(send).toBeEnabled();
      await send.click();
      const pending = page.getByTestId('verification-PENDING_REVIEW');
      await expect(pending).toContainText(c.renewSent);
      await expect(page.getByTestId('axis-workAccessActive')).toHaveAttribute(
        'data-active',
        'false',
      );
      await expectNoHorizontalPageOverflow(page);
      await page.goto('/provider/status');
      await page.getByRole('button', { name: c.trackReview }).click();
      await expect(pending).toContainText(c.renewSent);
      await expect(pending.locator('input[type="file"]')).toHaveCount(0);
      expect(mutations).toEqual(['create', 'upload', 'submit']);
    });

    test('pending review can refresh its status without offering a document mutation', async ({
      page,
    }) => {
      const mutations: string[] = [];
      page.on('request', (request) => {
        if (
          request.url().includes('/v1/me/provider/verification') &&
          !['GET', 'HEAD', 'OPTIONS'].includes(request.method())
        ) {
          mutations.push(request.method());
        }
      });
      await openVerification(page, lang, { verificationCase: kase({ state: 'SUBMITTED' }) });

      const section = page.getByTestId('verification-PENDING_REVIEW');
      await expect(section).toContainText(c.pendingTitle);
      await expect(section.getByRole('button')).toHaveCount(1);
      await expect(section.locator('input[type="file"]')).toHaveCount(0);
      await expect(section.getByRole('button', { name: c.readyCta, exact: true })).toHaveCount(0);
      const refreshed = Promise.all(
        ['/v1/me/provider/capabilities', '/v1/me/provider/verification/case'].map((endpoint) =>
          page.waitForResponse(
            (response) =>
              response.url().endsWith(endpoint) && response.request().method() === 'GET',
          ),
        ),
      );
      await section.getByRole('button', { name: c.refresh, exact: true }).click();
      for (const response of await refreshed) expect(response.status()).toBe(200);
      await expect(section).toContainText(c.pendingTitle);
      await expect(section.getByRole('button')).toHaveCount(1);
      expect(mutations).toEqual([]);
    });

    test('the primary action is keyboard reachable with a visible focus ring', async ({ page }) => {
      // A provider who cannot use a mouse still has to be able to send their
      // documents.
      await openVerification(page, lang, { verificationCase: kase({ documents: [doc()] }) });

      const cta = page.getByRole('button', { name: c.readyCta });
      await expect(cta).toBeVisible();
      await cta.focus();
      await expect(cta).toBeFocused();
      await expectVisibleFocusIndicator(cta, 'verification primary action');
    });

    test('each document shows its own scan verdict', async ({ page }) => {
      await openVerification(page, lang, {
        verificationCase: kase({
          requirements: [],
          documents: [doc({ id: 'a' }), doc({ id: 'b', scanState: 'QUARANTINED' })],
        }),
      });

      await expect(page.getByTestId('document-a')).toHaveAttribute('data-scan', 'CLEAN');
      await expect(page.getByTestId('document-b')).toHaveAttribute('data-scan', 'QUARANTINED');
    });

    test('the whole surface fits a phone without horizontal scroll', async ({ page }) => {
      await page.setViewportSize({ width: 360, height: 740 });
      await openVerification(page, lang, {
        verificationCase: kase({
          requirements: [
            { kind: 'INDIVIDUAL_IDENTITY', serviceCategoryId: null },
            { kind: 'BUSINESS_REGISTRATION', serviceCategoryId: null },
            { kind: 'CATEGORY_LICENSE', serviceCategoryId: 'cat-1' },
          ],
          documents: [doc({ id: 'a', scanState: 'PENDING' })],
        }),
        profile: PROFILE({ topPro: true }),
      });

      await expect(page.getByTestId('verification-EVIDENCE_REQUIRED')).toBeVisible();
      await expectNoHorizontalPageOverflow(page);
    });
  });
}

// ── Sprint 9B.13 — the two provider flows only a browser can walk ─────────
//
// Uploading is a three-call dance (prepare → PUT the bytes → finalize) driven
// by a hidden file input and an XHR progress handler. A jsdom test can assert
// that the calls were made; only a real browser can say that a provider who
// picks a file, fails, and picks it again ends up with a document — which is
// the actual path a phone on a bad connection takes.
//
// The resubmission loop is the other one: "changes requested" is where a real
// application spends its time, and the screen has to move from asking for a
// replacement to saying it is with the team, without a reload.

/** Everything the upload dance needs, with each leg independently failable. */
interface UploadStubs {
  /** Status for the prepare call. 500 = the first attempt fails. */
  prepareStatus?: number;
  onFinalize?: () => void;
}

async function stubUpload(page: Page, stubs: UploadStubs): Promise<void> {
  await page.route('**/v1/me/provider/verification/evidence/**', async (route) => {
    const url = route.request().url();
    const json = (body: unknown, s = 200) =>
      route.fulfill({ status: s, contentType: 'application/json', body: JSON.stringify(body) });

    if (url.includes('/prepare')) {
      if (stubs.prepareStatus && stubs.prepareStatus !== 200) {
        return json({ success: false, error: { code: 'INTERNAL' } }, stubs.prepareStatus);
      }
      return json({ assetId: 'a1', maxBytes: 10485760, expiresAt: '2099-01-01T00:00:00.000Z' });
    }
    if (url.includes('/content')) {
      return json({ assetId: 'a1', sizeBytes: 12, detectedMimeType: 'application/pdf' });
    }
    if (url.includes('/finalize')) {
      stubs.onFinalize?.();
      return json({ documentId: 'd1', caseId: 'c1' });
    }
    return json({});
  });
}

const A_PDF = {
  name: 'passport.pdf',
  mimeType: 'application/pdf',
  buffer: Buffer.from('%PDF-1.4\n%%EOF\n', 'utf8'),
};

test.describe('provider verification — uploading on a phone', () => {
  test.skip(({ viewport }) => (viewport?.width ?? 0) > 500, 'the provider app is a phone surface');

  test('a failed upload says so, and the retry succeeds', async ({ page }) => {
    let finalized = 0;
    await openVerification(page, 'en', {
      capabilities: VERIFICATION_REQUIRED_CAPABILITIES,
      verificationCase: kase({ state: 'DRAFT' }),
    });
    // Registered AFTER openVerification, so it wins over that helper's
    // catch-all route for the evidence paths only.
    await stubUpload(page, { prepareStatus: 500, onFinalize: () => (finalized += 1) });

    await page.getByRole('button', { name: 'Add a document' }).click();
    await page.getByLabel('Choose a document file').setInputFiles(A_PDF);

    // A provider on a phone needs "try again", not a taxonomy of upload codes.
    await expect(page.getByTestId('verification-error')).toBeVisible();
    expect(finalized).toBe(0);

    // Second attempt, same file, everything working.
    await stubUpload(page, { onFinalize: () => (finalized += 1) });
    await page.getByRole('button', { name: 'Add a document' }).click();
    await page.getByLabel('Choose a document file').setInputFiles(A_PDF);

    await expect.poll(() => finalized).toBe(1);
    // The error does not linger past the attempt that cleared it.
    await expect(page.getByTestId('verification-error')).toHaveCount(0);
  });

  test('the file picker is not in the tab order when uploading is impossible', async ({ page }) => {
    // A control that cannot do anything is worse than absent for someone
    // tabbing through: it is a stop with no outcome.
    await openVerification(page, 'en', {
      capabilities: VERIFICATION_REQUIRED_CAPABILITIES,
      verificationCase: kase({ state: 'SUBMITTED', submittedAt: '2026-08-02T00:00:00.000Z' }),
    });

    await expect(page.getByLabel('Choose a document file')).toHaveCount(0);
  });
});

test.describe('provider verification — changes requested, then resubmitted', () => {
  test.skip(({ viewport }) => (viewport?.width ?? 0) > 500, 'the provider app is a phone surface');

  for (const lang of ['en', 'ar'] as const) {
    const cta = lang === 'en' ? 'Replace the document' : 'استبدال المستند';
    const title = lang === 'en' ? 'We need something changed' : 'نحتاج إلى تعديل';

    test(`${lang}: the reviewer's reason is shown, and a replacement can be sent`, async ({
      page,
    }) => {
      let finalized = 0;
      await openVerification(page, lang, {
        capabilities: VERIFICATION_REQUIRED_CAPABILITIES,
        verificationCase: kase({
          state: 'ACTION_REQUIRED',
          submittedAt: '2026-08-02T00:00:00.000Z',
          documents: [
            {
              id: 'd0',
              kind: 'INDIVIDUAL_IDENTITY',
              serviceCategoryId: null,
              scanState: 'CLEAN',
              uploadedAt: '2026-08-02T00:00:00.000Z',
              superseded: false,
            },
          ],
          latestDecision: {
            outcome: 'ACTION_REQUIRED',
            reasonCode: 'DOCUMENT_ILLEGIBLE',
            decidedAt: '2026-08-03T00:00:00.000Z',
          },
        }),
      });
      await stubUpload(page, { onFinalize: () => (finalized += 1) });

      // The screen says what happened, in the reviewer's own reason CODE
      // rendered as prose — never the reviewer's private note.
      await expect(page.getByText(title)).toBeVisible();
      await expect(page.getByTestId('verification-reason')).toBeVisible();

      // And it offers the ONE action that moves them forward.
      await page.getByRole('button', { name: cta }).click();
      await page
        .getByLabel(lang === 'en' ? 'Choose a document file' : 'اختر ملف المستند')
        .setInputFiles(A_PDF);

      await expect.poll(() => finalized).toBe(1);
    });
  }

  test('keyboard alone reaches the replacement action, with a visible focus ring', async ({
    page,
  }) => {
    await openVerification(page, 'en', {
      capabilities: VERIFICATION_REQUIRED_CAPABILITIES,
      verificationCase: kase({
        state: 'ACTION_REQUIRED',
        submittedAt: '2026-08-02T00:00:00.000Z',
        latestDecision: {
          outcome: 'ACTION_REQUIRED',
          reasonCode: 'DOCUMENT_ILLEGIBLE',
          decidedAt: '2026-08-03T00:00:00.000Z',
        },
      }),
    });

    const cta = page.getByRole('button', { name: 'Replace the document' });
    await cta.focus();
    await expect(cta).toBeFocused();
    await expectVisibleFocusIndicator(cta, 'replace-document CTA');
  });
});
