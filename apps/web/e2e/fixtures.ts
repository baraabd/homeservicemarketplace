import type {
  AdminProviderSummary,
  AdminSupportSummaryResponse,
} from '@homeservicemarketplace/contracts';
import { CURRENT_LEGAL_DOCUMENTS } from '@homeservicemarketplace/contracts';
import { expect, type Locator, type Page, type BrowserContext } from '@playwright/test';

// Phase 12 — shared fixtures for the real-browser suite.
//
// Two things live here:
//   1. API stubbing, so UI-state scenarios are deterministic. The brief allows
//      UI-mocked tests for visual state coverage; the authorization behaviour
//      itself is proved against the real API by the runtime harness
//      (scripts/runtime/verify-sprint01-security.cjs).
//   2. Geometry assertions, which are the reason this suite exists at all — a
//      DOM shim reports whatever it is told, so overflow, clipping, and focus
//      visibility can only be checked in a real layout engine.

export const LANG_STORAGE_KEY = 'hsm.lang';

// ─── API stubbing ────────────────────────────────────────────────────────────

export interface StubOptions {
  /** null → anonymous /auth/session (200 null), with /auth/me still protected (401). */
  me?: Record<string, unknown> | null;
  users?: unknown[];
  providers?: unknown[];
  /** Extra exact-path → JSON body overrides, matched by `url.includes`. */
  extra?: Record<string, unknown>;
}

const ADMIN_ME = {
  id: 'admin-1',
  email: 'operator@example.com',
  firstName: 'Ada',
  lastName: 'Operator',
  status: 'ACTIVE',
  emailVerifiedAt: '2026-08-01T00:00:00.000Z',
  mfaEnabled: false,
  roles: ['customer', 'admin'],
};

// Every Admin route mounts the support badge. Keep its explicit fixture in
// sync with the contract instead of falling through to a collection response.
export const EMPTY_SUPPORT_SUMMARY = {
  counts: { open: 0, inProgress: 0, pending: 0, resolved: 0, unclosed: 0 },
  canRespond: true,
  byAssignee: [],
  myAvailability: {
    available: false,
    effectiveAvailable: false,
    lastSeenAt: null,
    activeTicketId: null,
  },
  estimatedServiceMinutes: 10,
} satisfies AdminSupportSummaryResponse;

// A row per axis-combination the dashboard must be able to render distinctly.
// The point of the fixture is that account status, roles, and admin-access
// request status VARY INDEPENDENTLY across these rows — if the UI ever
// collapses them, one of these rows renders wrongly.
export const ADMIN_USER_ROWS = [
  {
    id: 'u-active-customer',
    email: 'customer@example.com',
    firstName: 'Cara',
    lastName: 'Customer',
    status: 'ACTIVE',
    isActive: true,
    emailVerifiedAt: '2026-08-01T00:00:00.000Z',
    mfaEnabled: false,
    roles: ['customer'],
    adminAccessRequestStatus: null,
    createdAt: '2026-08-01T00:00:00.000Z',
    updatedAt: '2026-08-01T00:00:00.000Z',
  },
  {
    // ACTIVE account, ordinary roles, but a PENDING admin request. This is the
    // row that used to be mis-described as "Admin active".
    id: 'u-active-pending-admin',
    email: 'hopeful@example.com',
    firstName: 'Hope',
    lastName: 'Ful',
    status: 'ACTIVE',
    isActive: true,
    emailVerifiedAt: '2026-08-02T00:00:00.000Z',
    mfaEnabled: false,
    roles: ['customer'],
    adminAccessRequestStatus: 'PENDING',
    createdAt: '2026-08-02T00:00:00.000Z',
    updatedAt: '2026-08-02T00:00:00.000Z',
  },
  {
    id: 'u-suspended-provider',
    email: 'suspended@example.com',
    firstName: 'Sam',
    lastName: 'Suspended',
    status: 'SUSPENDED',
    isActive: false,
    emailVerifiedAt: '2026-08-03T00:00:00.000Z',
    mfaEnabled: false,
    roles: ['customer', 'provider'],
    adminAccessRequestStatus: 'REJECTED',
    createdAt: '2026-08-03T00:00:00.000Z',
    updatedAt: '2026-08-03T00:00:00.000Z',
  },
  {
    id: 'u-real-admin',
    email: 'operator@example.com',
    firstName: 'Ada',
    lastName: 'Operator',
    status: 'ACTIVE',
    isActive: true,
    emailVerifiedAt: '2026-08-04T00:00:00.000Z',
    mfaEnabled: false,
    roles: ['customer', 'admin'],
    adminAccessRequestStatus: 'APPROVED',
    createdAt: '2026-08-04T00:00:00.000Z',
    updatedAt: '2026-08-04T00:00:00.000Z',
  },
  {
    id: 'u-locked',
    email: 'locked@example.com',
    firstName: 'Lee',
    lastName: 'Locked',
    status: 'LOCKED',
    isActive: false,
    emailVerifiedAt: null,
    mfaEnabled: false,
    roles: ['customer'],
    adminAccessRequestStatus: 'CANCELLED',
    createdAt: '2026-08-05T00:00:00.000Z',
    updatedAt: '2026-08-05T00:00:00.000Z',
  },
];

export const PROVIDER_STATUSES = [
  'DRAFT',
  'PENDING_REVIEW',
  'ACTIVE',
  'SUSPENDED',
  'REJECTED',
] as const;
export type ProviderStatus = (typeof PROVIDER_STATUSES)[number];

export function adminProviderRows(): AdminProviderSummary[] {
  return PROVIDER_STATUSES.map((status, i) => ({
    id: `pp-${status.toLowerCase()}`,
    status,
    userId: `u-${i}`,
    email: `${status.toLowerCase()}@example.com`,
    displayName: `${status} Provider`,
    initials: 'PP',
    ratingAvg: 4.5,
    reviewCount: 10,
    completedJobs: 5,
    verified: status === 'ACTIVE' || status === 'SUSPENDED',
    topPro: false,
    serviceAreaCity: 'Gothenburg',
    serviceAreaCountry: 'Sweden',
    reviewNotes: null,
    account: { status: 'ACTIVE', isActive: true, deletedAt: null },
    onboardingState:
      status === 'DRAFT'
        ? 'DRAFT'
        : status === 'REJECTED'
          ? 'RETURNED'
          : status === 'PENDING_REVIEW'
            ? 'SUBMITTED'
            : 'ACCEPTED',
    verificationState: status === 'ACTIVE' || status === 'SUSPENDED' ? 'VERIFIED' : 'UNVERIFIED',
    standingState: status === 'SUSPENDED' ? 'SUSPENDED' : 'GOOD',
    verificationCase: null,
    portfolio: { total: 0, pending: 0, approved: 0, rejected: 0 },
    workAccess: {
      canWork: status === 'ACTIVE',
      hasLiveGrant: status === 'ACTIVE' || status === 'SUSPENDED',
      denialReason:
        status === 'ACTIVE'
          ? null
          : status === 'SUSPENDED'
            ? 'PROVIDER_SUSPENDED'
            : status === 'DRAFT'
              ? 'ONBOARDING_INCOMPLETE'
              : 'AWAITING_REVIEW',
    },
    attentionReasons:
      status === 'DRAFT'
        ? ['APPLICATION_NOT_SUBMITTED']
        : status === 'PENDING_REVIEW'
          ? ['APPLICATION_REVIEW_REQUIRED', 'IDENTITY_REQUIRED']
          : status === 'REJECTED'
            ? ['APPLICATION_RETURNED']
            : [],
    submittedForReviewAt: status === 'DRAFT' ? null : '2026-08-06T00:00:00.000Z',
    reviewedAt: status === 'ACTIVE' || status === 'REJECTED' ? '2026-08-07T00:00:00.000Z' : null,
    rejectionReason: status === 'REJECTED' ? 'Service area outside current coverage.' : null,
    createdAt: '2026-08-06T00:00:00.000Z',
    updatedAt: '2026-08-07T00:00:00.000Z',
  }));
}

/**
 * Intercepts every `/v1/**` call so a scenario renders from a known state.
 * Unmatched calls answer with an empty collection rather than failing, so a
 * new query added to a screen cannot silently turn a scenario red for an
 * unrelated reason.
 */
export async function stubApi(page: Page, options: StubOptions = {}): Promise<void> {
  const {
    me = null,
    users = ADMIN_USER_ROWS,
    providers = adminProviderRows(),
    extra = {},
  } = options;

  await page.route('**/v1/**', async (route) => {
    const url = route.request().url();
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

    for (const [fragment, body] of Object.entries(extra)) {
      if (url.includes(fragment)) return json(body);
    }

    // Ordinary journey fixtures model the admin's zero-delay setting.
    // The dedicated startup suite exercises real elapsed time.
    if (new URL(url).pathname === '/v1/app/startup') return json({ splashDurationSeconds: 0 });

    if (route.request().method() === 'GET' && new URL(url).pathname === '/v1/auth/config') {
      return json({ otpChannel: 'email', whatsappAvailable: false });
    }

    if (new URL(url).pathname === '/v1/legal/documents') {
      return json({ documents: Object.values(CURRENT_LEGAL_DOCUMENTS), acceptanceOpen: true });
    }

    if (new URL(url).pathname === '/v1/auth/session') return json(me);
    if (url.includes('/auth/me')) {
      return me
        ? json(me)
        : json({ success: false, error: { code: 'AUTH_INVALID_CREDENTIALS' } }, 401);
    }
    if (url.includes('/admin/users')) {
      // The detail endpoint returns ONE user, the list endpoint returns a
      // collection. Answering both with a collection left the detail drawer
      // stuck on its loading state, so its action controls never rendered.
      const detail = new RegExp('\\/admin\\/users\\/([^/?]+)').exec(url);
      if (detail) {
        const found = (users as Array<{ id: string }>).find((u) => u.id === detail[1]);
        return found ? json(found) : json({ success: false, error: { code: 'NOT_FOUND' } }, 404);
      }
      return json({ items: users, nextCursor: null });
    }
    if (url.includes('/admin/roles')) {
      return json({
        items: [
          { id: 'r-customer', name: 'customer', description: null },
          { id: 'r-provider', name: 'provider', description: null },
          { id: 'r-admin', name: 'admin', description: 'Platform admin' },
        ],
      });
    }
    if (url.includes('/admin/providers')) {
      const path = new URL(url).pathname;
      if (path.endsWith('/review/history')) return json({ items: [], nextCursor: null });
      const detail = /^\/v1\/admin\/providers\/([^/]+)$/.exec(path);
      if (detail) {
        const found = (providers as Array<{ id: string }>).find(
          (provider) => provider.id === detail[1],
        );
        return found ? json(found) : json({ error: { code: 'NOT_FOUND' } }, 404);
      }
      const rows = providers as Array<{ status: string }>;
      const count = (status: string) =>
        rows.filter((provider) => provider.status === status).length;
      const counts = {
        all: providers.length,
        pendingReview: count('PENDING_REVIEW'),
        active: count('ACTIVE'),
        returned: count('REJECTED'),
        suspended: count('SUSPENDED'),
        draft: count('DRAFT'),
      };
      if (path === '/v1/admin/providers/stats/counts') return json(counts);
      return json({ items: providers, total: providers.length, counts, nextCursor: null });
    }
    if (url.includes('/admin/access-requests')) return json({ items: [], nextCursor: null });
    // The Admin shell reads the pending annual payment count on every page.
    if (new URL(url).pathname === '/v1/admin/annual-plans/payments/count')
      return json({ count: 0 });
    if (new URL(url).pathname === '/v1/admin/support/tickets/summary')
      return json(EMPTY_SUPPORT_SUMMARY);
    if (url.includes('/notifications/unread-count')) return json({ count: 0 });

    // The dashboard overview reads nested aggregates and would throw on a
    // bare `{ items: [] }`. Shapes mirror the contracts exactly; the numbers
    // are arbitrary because these scenarios assert LAYOUT, not arithmetic.
    if (url.includes('/admin/analytics/overview')) return json(ANALYTICS_OVERVIEW);
    if (url.includes('/admin/analytics/revenue')) {
      return json({
        range: RANGE,
        currency: 'SAR',
        // R17-D contract: no fee is approved; booked value per currency.
        platformFeeRateBps: null,
        feeStatus: 'NOT_APPROVED',
        buckets: [
          {
            date: '2026-08-01',
            grossEarnings: 100,
            platformFees: null,
            netProviderEarnings: null,
            completedBookings: 1,
          },
          {
            date: '2026-08-02',
            grossEarnings: 250,
            platformFees: null,
            netProviderEarnings: null,
            completedBookings: 2,
          },
        ],
        series: [
          {
            currency: 'SAR',
            amountScale: 2,
            buckets: [
              { date: '2026-08-01', bookedValue: 10_000, completedBookings: 1 },
              { date: '2026-08-02', bookedValue: 25_000, completedBookings: 4 },
            ],
          },
        ],
      });
    }
    if (url.includes('/admin/analytics')) return json(ANALYTICS_OVERVIEW);
    if (url.includes('/admin/financials/summary')) return json(FINANCIALS_SUMMARY);

    return json({ items: [], nextCursor: null });
  });
}

const RANGE = { from: '2026-08-01T00:00:00.000Z', to: '2026-08-08T00:00:00.000Z' };

const ANALYTICS_OVERVIEW = {
  range: RANGE,
  counts: {
    users: 42,
    providers: 8,
    requests: 17,
    bookingsCompleted: 5,
    bookingsCancelled: 1,
    disputesOpen: 0,
    undatedCompletions: 0,
  },
  revenue: {
    grossWithinRange: 350,
    platformFeesWithinRange: null,
    netProviderEarningsWithinRange: null,
    grossLifetime: 1200,
  },
  revenueByCurrency: [
    {
      currency: 'SAR',
      amountScale: 2,
      bookedValueLifetime: 120_000,
      completedLifetime: 12,
      bookedValueWithinRange: 35_000,
      completedWithinRange: 5,
    },
  ],
  currency: 'SAR',
  platformFeeRateBps: null,
  feeStatus: 'NOT_APPROVED',
  generatedAt: RANGE.to,
};

const FINANCIALS_SUMMARY = {
  totalRevenue: 1200,
  totalPlatformFees: 120,
  totalProviderEarnings: 1080,
  totalRefunds: 0,
  pendingBalance: 300,
  completedBookingsCount: 5,
  currency: 'SAR',
  platformFeeRateBps: 1000,
  generatedAt: RANGE.to,
};

export function signedInAdmin(): Record<string, unknown> {
  return { ...ADMIN_ME };
}

// ─── language ────────────────────────────────────────────────────────────────

/** The visible control a user would actually click. Never a direct state poke. */
export function langToggle(page: Page): Locator {
  // K02 — the toggle's accessible name is localised and states the current
  // language, so tests address it by its stable test id.
  return page.getByTestId('lang-toggle');
}

export async function htmlLangDir(page: Page): Promise<{ lang: string; dir: string }> {
  return page.evaluate(() => ({
    lang: document.documentElement.lang,
    dir: document.documentElement.dir,
  }));
}

/**
 * Seed the persisted language BEFORE the app boots, so a scenario can start in
 * Arabic without clicking through. Uses the same key the app writes, which is
 * itself part of what the persistence test verifies.
 */
export async function seedLanguage(
  target: Page | BrowserContext,
  lang: 'en' | 'ar',
): Promise<void> {
  await target.addInitScript(
    ([key, value]) => window.localStorage.setItem(key as string, value as string),
    [LANG_STORAGE_KEY, lang],
  );
}

// ─── geometry ────────────────────────────────────────────────────────────────

/**
 * The PAGE must never scroll sideways. Checked against the documentElement
 * rather than a wrapper, because horizontal overflow is what the user actually
 * experiences — a wrapper that fits while the document does not is still broken.
 *
 * A 1px allowance absorbs sub-pixel rounding in the layout engine; anything
 * beyond that is a real overflow.
 */
export async function expectNoHorizontalPageOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => {
    const el = document.documentElement;
    return { scrollWidth: el.scrollWidth, clientWidth: el.clientWidth };
  });
  expect(
    overflow.scrollWidth - overflow.clientWidth,
    `page scrolls horizontally by ${overflow.scrollWidth - overflow.clientWidth}px ` +
      `(scrollWidth ${overflow.scrollWidth} vs clientWidth ${overflow.clientWidth})`,
  ).toBeLessThanOrEqual(1);
}

/** Every matched element must sit inside its own offsetParent's box. */
export async function expectContainedInParent(locator: Locator, label: string): Promise<void> {
  // `count()` is a SNAPSHOT: unlike an `expect(...)` assertion it does not
  // retry, so asking for it the instant a screen is reached measures whatever
  // has painted so far. Every caller here asserts "at least one element", and
  // several of them target content that arrives with its own query — the
  // portfolio grid renders after the section it lives in. Under a loaded
  // parallel run that read lands early and the helper fails with "expected at
  // least one element to check", which reads as a missing element rather than
  // as the race it is.
  //
  // Waiting for the first match makes the precondition explicit. It is an
  // auto-waiting assertion, not a sleep or a retry: a genuinely absent element
  // still fails, just with a timeout that says so.
  await locator.first().waitFor({ state: 'attached' });

  const count = await locator.count();
  expect(count, `${label}: expected at least one element to check`).toBeGreaterThan(0);

  for (let i = 0; i < count; i += 1) {
    const el = locator.nth(i);
    const overflowing = await el.evaluate((node) => {
      const parent = (node as HTMLElement).parentElement;
      if (!parent) return null;
      const a = (node as HTMLElement).getBoundingClientRect();
      const b = parent.getBoundingClientRect();
      // Only report escapes the user can see; a 1px bleed is rounding.
      return {
        left: b.left - a.left,
        right: a.right - b.right,
        text: (node.textContent ?? '').trim().slice(0, 40),
      };
    });
    if (!overflowing) continue;
    expect(
      Math.max(overflowing.left, overflowing.right),
      `${label}: "${overflowing.text}" escapes its container ` +
        `(left ${overflowing.left.toFixed(1)}px, right ${overflowing.right.toFixed(1)}px)`,
    ).toBeLessThanOrEqual(1);
  }
}

/** Rendered, non-zero-sized, and not clipped to nothing. */
export async function expectLegible(locator: Locator, label: string): Promise<void> {
  await expect(locator, `${label}: not visible`).toBeVisible();
  const box = await locator.boundingBox();
  expect(box, `${label}: has no layout box`).not.toBeNull();
  expect(box!.width, `${label}: zero width`).toBeGreaterThan(0);
  expect(box!.height, `${label}: zero height`).toBeGreaterThan(0);

  // Text that is present but scrolled out of its own box reads as truncated to
  // the user even though it is technically "visible".
  const clipped = await locator.evaluate((node) => {
    const el = node as HTMLElement;
    return {
      hiddenX: el.scrollWidth - el.clientWidth,
      hiddenY: el.scrollHeight - el.clientHeight,
      overflow: getComputedStyle(el).overflow,
    };
  });
  if (clipped.overflow === 'hidden') {
    expect(clipped.hiddenY, `${label}: text is vertically clipped`).toBeLessThanOrEqual(1);
  }
}

/**
 * Keyboard focus must remain perceivable. A control that takes focus with no
 * visible indicator is unusable for anyone not using a mouse.
 */
export async function expectVisibleFocusIndicator(locator: Locator, label: string): Promise<void> {
  await locator.focus();
  const style = await locator.evaluate((node) => {
    const s = getComputedStyle(node as HTMLElement);
    return {
      outlineStyle: s.outlineStyle,
      outlineWidth: s.outlineWidth,
      boxShadow: s.boxShadow,
      isFocused: document.activeElement === node,
    };
  });
  expect(style.isFocused, `${label}: did not take focus`).toBe(true);
  const hasOutline = style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0;
  const hasRing = style.boxShadow !== 'none' && style.boxShadow.length > 0;
  expect(
    hasOutline || hasRing,
    `${label}: focused with no visible indicator (outline ${style.outlineStyle} ` +
      `${style.outlineWidth}, box-shadow ${style.boxShadow})`,
  ).toBe(true);
}
