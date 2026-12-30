import { marketplaceTextMarker } from './marketplace-text-marker';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import type { ProviderAvailableRequestListResponse } from '@homeservicemarketplace/contracts';

import { elapseMapDelay } from './booking-fixtures';
import { twoTradeMapFixture } from './isolated-map-timing';
import { seedLanguage } from './fixtures';
import { serveVendoredAssets } from './prototype-assets';
import { LEGAL_ACCEPTANCE } from './legal-acceptance';
import {
  adminJar,
  api,
  loginViaUi,
  newJar,
  otpFor,
  REAL_API,
  registerProvider,
  type Account,
} from './real-api';
import { WORK_AREA_CITIES } from './work-area-city-fixtures';
import {
  chooseWorkType,
  completeIntakeQuestions,
  openIntakeSection,
} from './request-intake-helpers';

// Imported by the R09 real-service entrypoint, including its existing CI job.
// Separate BrowserContexts model separate browser profiles. Two Pages in one
// context model Chrome's shared Incognito session. Neither case intercepts an
// API response or replaces an eligibility guard. Session cookies come from the
// public registration and OTP verification endpoints.
test.use({ trace: 'off', video: 'off' });

const BASE_URL = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:4173';
const CITY = WORK_AREA_CITIES.Aleppo;
const POINTS = {
  Plumbing: {
    lat: Number((CITY.lat - 0.006).toFixed(6)),
    lng: Number((CITY.lng - 0.008).toFixed(6)),
  },
  Electrical: {
    lat: Number((CITY.lat + 0.006).toFixed(6)),
    lng: Number((CITY.lng + 0.008).toFixed(6)),
  },
};
type Service = keyof typeof POINTS;
const SERVICE_LABELS: Record<Service, string> = {
  Plumbing: 'Plumbing and sanitary installations',
  Electrical: 'Electrical',
};

async function withDb<T>(run: (db: Client) => Promise<T>): Promise<T> {
  if (!process.env.DATABASE_URL) throw new Error('R09 session acceptance requires DATABASE_URL');
  const db = new Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  try {
    return await run(db);
  } finally {
    await db.end();
  }
}

async function registerSeeker(): Promise<Account> {
  const jar = newJar();
  const email = `r09-session-${randomUUID()}@itest.local`;
  const password = `R09-${randomUUID()}-Aa1!`;
  const registered = await api<{ challengeId: string }>(jar, '/v1/auth/register', {
    method: 'POST',
    body: {
      email,
      password,
      firstName: 'Session',
      lastName: 'Customer',
      legalAcceptance: LEGAL_ACCEPTANCE,
    },
  });
  expect(registered.status, 'customer registration').toBeLessThan(400);
  const verified = await api(jar, '/v1/auth/verify-otp', {
    method: 'POST',
    body: { challengeId: registered.body.challengeId, code: await otpFor(email) },
  });
  expect(verified.status, 'customer email verification').toBe(200);
  return { email, password, jar, profileId: '' };
}

async function applySession(context: BrowserContext, account: Account): Promise<void> {
  await context.addCookies(
    [...account.jar].map(([name, value]) => ({
      name,
      value,
      domain: new URL(REAL_API).hostname,
      path: name === 'hsm_rt' ? '/v1/auth/refresh' : '/',
    })),
  );
}

async function browserIdentity(context: BrowserContext): Promise<string> {
  const response = await context.request.get(`${REAL_API}/v1/auth/me`);
  expect(response.status(), 'the browser session resolves to a real account').toBe(200);
  return ((await response.json()) as { id: string }).id;
}

async function accountIdentity(account: Account): Promise<string> {
  const response = await api<{ id: string }>(account.jar, '/v1/auth/me');
  expect(response.status).toBe(200);
  return response.body.id;
}

async function workingProvider(): Promise<Account> {
  const provider = await registerProvider();
  const draft = await api<{ version: number }>(provider.jar, '/v1/me/provider/onboarding/draft');
  expect(draft.status).toBe(200);
  // The operating country, city and point go through the public, validated
  // onboarding endpoint while the profile is still a draft.
  const location = await api(provider.jar, '/v1/me/provider/onboarding/steps/LOCATION', {
    method: 'PATCH',
    body: {
      version: draft.body.version,
      serviceAreaCountryCode: 'SY',
      serviceAreaCity: CITY.nameEn,
      serviceAreaCityId: CITY.id,
      serviceAreaLat: CITY.lat,
      serviceAreaLng: CITY.lng,
      serviceAreaRadiusKm: 10,
    },
  });
  expect(location.status, JSON.stringify(location.body)).toBe(200);

  // As in the existing R09 marketplace test, seed ONLY the initial approved
  // services and work grant. This case tests marketplace/session behavior,
  // not the separately covered administrator review journey.
  await withDb(async (db) => {
    const categories = await db.query<{ id: string; slug: string }>(
      `SELECT id, slug FROM "ServiceCategory"
        WHERE slug IN ('plumbing', 'electrical')
          AND "isLeaf" = TRUE AND "isActive" = TRUE AND "deletedAt" IS NULL`,
    );
    expect(categories.rows.map((row) => row.slug).sort()).toEqual(['electrical', 'plumbing']);
    await db.query(
      `UPDATE "ProviderProfile"
          SET status = 'ACTIVE', "onboardingState" = 'ACCEPTED', "standingState" = 'GOOD',
              "verificationState" = 'VERIFIED', verified = TRUE WHERE id = $1`,
      [provider.profileId],
    );
    await db.query('DELETE FROM "ProviderProfileServiceCategory" WHERE "providerProfileId" = $1', [
      provider.profileId,
    ]);
    for (const category of categories.rows) {
      await db.query(
        `INSERT INTO "ProviderProfileServiceCategory" ("providerProfileId", "serviceCategoryId", "createdAt")
         VALUES ($1, $2, NOW())`,
        [provider.profileId, category.id],
      );
    }
    await db.query('DELETE FROM "ProviderWorkAccessGrant" WHERE "providerProfileId" = $1', [
      provider.profileId,
    ]);
    await db.query(
      `INSERT INTO "ProviderWorkAccessGrant"
         ("id", "providerProfileId", "status", "reason", "source", "grantedAt", "expiresAt", "createdAt", "updatedAt")
       VALUES ($1, $2, 'ACTIVE', 'R09_SESSION_BROWSER_FIXTURE', 'VERIFIED_DOCUMENTS',
               (NOW() AT TIME ZONE 'UTC') - INTERVAL '1 minute',
               (NOW() AT TIME ZONE 'UTC') + INTERVAL '1 day',
               NOW() AT TIME ZONE 'UTC', NOW() AT TIME ZONE 'UTC')`,
      [`r09-session-grant-${randomUUID()}`, provider.profileId],
    );
  });
  const capabilities = await api<{ allowed: string[] }>(
    provider.jar,
    '/v1/me/provider/capabilities',
  );
  expect(capabilities.status, 'the seeded provider is authenticated').toBe(200);
  expect(capabilities.body.allowed, 'the fixture has live marketplace permission').toContain(
    'VIEW_MARKETPLACE',
  );
  return provider;
}

async function defaultAddress(account: Account, service: Service): Promise<string> {
  const result = await api<{ id: string }>(account.jar, '/v1/me/addresses', {
    method: 'POST',
    body: {
      label: `R09 ${service}`,
      type: 'HOME',
      line1: `9 ${service} Test Street`,
      city: CITY.nameEn,
      country: 'Syria',
      ...POINTS[service],
      isDefault: true,
    },
  });
  expect(result.status, 'synthetic saved address').toBe(201);
  return result.body.id;
}

async function openRequestDraft(page: Page, service: Service, description: string): Promise<void> {
  await page
    .getByTestId('service-categories-grid')
    .getByRole('button', { name: SERVICE_LABELS[service], exact: true })
    .click();
  await chooseWorkType(page, 'repair');
  await openIntakeSection(page, 'intake-notes');
  await page.locator('#intake-description').fill(description);
}

async function publishRequest(
  page: Page,
  service: Service,
  description: string,
  accountName: 'Session Customer' | 'Pat Provider',
): Promise<string> {
  await openRequestDraft(page, service, description);
  await completeIntakeQuestions(page);
  const accountNotice = page.getByTestId('request-publication-account');
  await expect(accountNotice).toContainText(accountName);
  if (accountName === 'Pat Provider') {
    await expect(accountNotice).toContainText(
      'It will not appear among your own job opportunities in the provider app.',
    );
  }
  const created = page.waitForResponse(
    (response) =>
      response.url() === `${REAL_API}/v1/me/requests` && response.request().method() === 'POST',
  );
  await page.getByRole('button', { name: /^Confirm Job/ }).click();
  const response = await created;
  expect(response.status(), await response.text()).toBe(201);
  return ((await response.json()) as { id: string }).id;
}

async function requestRow(id: string) {
  return withDb(async (db) => {
    const result = await db.query<{
      seekerUserId: string;
      category: string;
      countryCode: string;
      locationCityKey: string;
      locationLat: number;
      locationLng: number;
    }>(
      `SELECT r."seekerUserId", c.slug AS category, r."countryCode", r."locationCityKey",
              r."locationLat", r."locationLng"
         FROM "ServiceRequest" r JOIN "ServiceCategory" c ON c.id = r."categoryId"
        WHERE r.id = $1`,
      [id],
    );
    expect(result.rowCount).toBe(1);
    return result.rows[0];
  });
}

async function appFeed(
  page: Page,
  action: () => Promise<unknown>,
): Promise<ProviderAvailableRequestListResponse> {
  const feed = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return (
      url.origin === new URL(REAL_API).origin &&
      url.pathname === '/v1/provider/available-requests' &&
      response.request().method() === 'GET' &&
      response.status() === 200
    );
  });
  await action();
  return (await (await feed).json()) as ProviderAvailableRequestListResponse;
}

async function expectPinOpensRequest(
  page: Page,
  feed: ProviderAvailableRequestListResponse,
  id: string,
  description: string,
): Promise<void> {
  const located = feed.items.filter(
    (item) => item.location.lat !== null && item.location.lng !== null,
  );
  const index = located.findIndex((item) => item.id === id);
  expect(index, 'the real feed contains coordinates for this request').toBeGreaterThanOrEqual(0);
  const pins = page.locator('.job-pin-icon');
  await expect(pins).toHaveCount(located.length);
  await pins.nth(index).click();
  const popup = page.locator('.leaflet-popup-content');
  await expect(popup).toContainText(located[index].category!.labelEn);
  await popup.getByRole('button', { name: 'Place Bid', exact: true }).click();
  await expect(page.getByTestId('job-detail-overlay')).toContainText(description);
  await page.getByTestId('job-detail-close').click();
  await page.locator('.leaflet-popup-close-button').click();
  await expect(popup).toHaveCount(0);
}

test.describe('R09 marketplace session identity — real browsers, API and Postgres', () => {
  test.skip(!REAL_API, 'E2E_REAL_API is required for marketplace session acceptance.');
  test.describe.configure({ timeout: 240_000 });
  let fixtureOwners: string[] = [];
  let restoreTradeLimit: (() => Promise<void>) | undefined;

  // Make both trades eligible so that exclusion can only be attributed to
  // ownership. Exercise the same audited plan edit that an admin would use.
  test.beforeAll(async () => {
    restoreTradeLimit = await twoTradeMapFixture(
      async <T>(path: string, init?: { method?: string; body?: unknown }) =>
        api<T>(await adminJar(), path, init),
    );
  });
  test.afterAll(async () => {
    await restoreTradeLimit?.();
  });

  test.beforeEach(() => {
    fixtureOwners = [];
  });
  test.afterEach(async () => {
    if (!fixtureOwners.length) return;
    // Keep repeated acceptance runs from leaving eligible requests at the same
    // coordinates. Only these newly registered synthetic owners are touched;
    // the assertions above use the real public creation and matching paths.
    await withDb((db) =>
      db.query(
        `UPDATE "ServiceRequest" SET status = 'CANCELLED'
          WHERE "seekerUserId" = ANY($1::text[]) AND status = 'OPEN_FOR_BIDS'`,
        [fixtureOwners],
      ),
    );
  });

  test('isolated customer and provider sessions show both Aleppo services on the map and in cards', async ({
    browser,
  }, testInfo) => {
    const seeker = await registerSeeker();
    const provider = await workingProvider();
    const seekerId = await accountIdentity(seeker);
    const providerId = await accountIdentity(provider);
    fixtureOwners.push(seekerId, providerId);
    expect(seekerId).not.toBe(providerId);
    const seekerContext = await browser.newContext({ viewport: { width: 393, height: 852 } });
    const providerContext = await browser.newContext({ viewport: { width: 393, height: 852 } });
    seekerContext.setDefaultTimeout(15_000);
    providerContext.setDefaultTimeout(15_000);
    try {
      await applySession(seekerContext, seeker);
      await applySession(providerContext, provider);
      const seekerPage = await seekerContext.newPage();
      const providerPage = await providerContext.newPage();
      // Use the repository's verified static font/icon assets so a third-party
      // font outage cannot reject Vite's CSS preload before the app starts.
      // Authentication, requests, matching and all other API calls remain real.
      const seekerAssets = await serveVendoredAssets(seekerPage);
      const providerAssets = await serveVendoredAssets(providerPage);
      await seedLanguage(seekerPage, 'en');
      await seedLanguage(providerPage, 'en');
      const runtimeErrors: string[] = [];
      seekerPage.on('pageerror', (error) => runtimeErrors.push(error.message));
      providerPage.on('pageerror', (error) => runtimeErrors.push(error.message));

      const posted: Array<{ id: string; service: Service; description: string }> = [];
      for (const service of ['Plumbing', 'Electrical'] as const) {
        await defaultAddress(seeker, service);
        // A fresh load reads the new default address through the real API.
        await seekerPage.goto(`${BASE_URL}/home`);
        await expect(seekerPage.getByTestId('home-header-name')).toHaveText('Session Customer');
        const description = `R09 independent ${service} ${marketplaceTextMarker()}`;
        const id = await publishRequest(seekerPage, service, description, 'Session Customer');
        expect(await requestRow(id)).toMatchObject({
          seekerUserId: seekerId,
          category: service.toLowerCase(),
          countryCode: 'SY',
          locationCityKey: 'aleppo',
          locationLat: POINTS[service].lat,
          locationLng: POINTS[service].lng,
        });
        await elapseMapDelay(id, seeker);
        posted.push({ id, service, description });
      }

      const feed = await appFeed(providerPage, () =>
        providerPage.goto(`${BASE_URL}/provider/jobs`),
      );
      for (const request of posted) {
        expect(feed.items.find((item) => item.id === request.id)).toMatchObject({
          category: { slug: request.service.toLowerCase() },
          currency: 'SYP',
          location: { city: 'Aleppo', ...POINTS[request.service] },
        });
        await expectPinOpensRequest(providerPage, feed, request.id, request.description);
      }
      await testInfo.attach('aleppo-plumbing-electrical-map', {
        body: await providerPage.screenshot(),
        contentType: 'image/png',
      });

      // The control intentionally bounces. Exercise its native keyboard
      // activation without disabling animation or bypassing hit testing.
      await providerPage.getByTestId('pull-up-control').press('Enter');
      for (const { id } of posted)
        await expect(providerPage.getByTestId(`job-card-${id}`)).toBeVisible();
      const reloaded = await appFeed(providerPage, () => providerPage.reload());
      for (const { id } of posted) expect(reloaded.items.some((item) => item.id === id)).toBe(true);
      expect(await browserIdentity(seekerContext)).toBe(seekerId);
      expect(await browserIdentity(providerContext)).toBe(providerId);
      await seedLanguage(providerPage, 'ar');
      await providerPage.reload();
      await providerPage.getByTestId('pull-up-control').press('Enter');
      await expect(providerPage.getByRole('link', { name: 'عرض طلباتي كعميل' })).toBeVisible();
      await expect(
        providerPage.getByText('تظهر هنا طلبات العملاء الآخرين', { exact: false }),
      ).toBeVisible();
      for (const { id } of posted)
        await expect(providerPage.getByTestId(`job-card-${id}`)).toBeVisible();
      await testInfo.attach('aleppo-request-list-arabic', {
        body: await providerPage.screenshot(),
        contentType: 'image/png',
      });
      expect(seekerAssets.missing).toEqual([]);
      expect(providerAssets.missing).toEqual([]);
      await expect(seekerPage.getByTestId('home-header-name')).toHaveText('Session Customer');
      expect(
        runtimeErrors,
        'both real application sessions remain free of unhandled exceptions',
      ).toEqual([]);
    } finally {
      await seekerContext.close();
      await providerContext.close();
    }
  });

  test('shared-context account replacement clears the peer draft and own requests remain excluded', async ({
    browser,
  }) => {
    const seeker = await registerSeeker();
    const provider = await workingProvider();
    const seekerId = await accountIdentity(seeker);
    const providerId = await accountIdentity(provider);
    fixtureOwners.push(seekerId, providerId);
    await defaultAddress(seeker, 'Plumbing');
    await defaultAddress(provider, 'Electrical');
    const context = await browser.newContext({ viewport: { width: 393, height: 852 } });
    context.setDefaultTimeout(15_000);
    try {
      await applySession(context, seeker);
      const seekerTab = await context.newPage();
      const switchingTab = await context.newPage();
      const seekerAssets = await serveVendoredAssets(seekerTab);
      const switchingAssets = await serveVendoredAssets(switchingTab);
      await seedLanguage(seekerTab, 'en');
      await seedLanguage(switchingTab, 'en');
      await seekerTab.goto(`${BASE_URL}/home`);
      const seekerRequest = await publishRequest(
        seekerTab,
        'Plumbing',
        `R09 original customer ${marketplaceTextMarker()}`,
        'Session Customer',
      );
      expect((await requestRow(seekerRequest)).seekerUserId).toBe(seekerId);
      await seekerTab.goto(`${BASE_URL}/home`);
      await expect(seekerTab.getByTestId('lead-card')).toHaveCount(1);
      const unsent = `R09 must discard unsent draft ${marketplaceTextMarker()}`;
      await openRequestDraft(seekerTab, 'Plumbing', unsent);

      // Real UI logout and OTP login in a peer tab, with no synthetic storage
      // event or cookie mutation. Both tabs use the same browser cookie store.
      await switchingTab.goto(`${BASE_URL}/home/profile`);
      await switchingTab.getByRole('button', { name: 'Settings', exact: true }).click();
      await switchingTab.getByRole('button', { name: 'Sign Out' }).first().click();
      const logout = switchingTab.waitForResponse(
        (response) =>
          response.url() === `${REAL_API}/v1/auth/logout` && response.request().method() === 'POST',
      );
      await switchingTab.getByRole('button', { name: 'Sign Out' }).last().click();
      expect((await logout).status()).toBe(204);
      await expect(seekerTab).toHaveURL(/\/login/, { timeout: 30_000 });
      await expect(seekerTab.locator('#intake-description')).toHaveCount(0);
      await switchingTab.waitForURL(/\/(login|select)/);
      await switchingTab.goto(`${BASE_URL}/login`);
      await loginViaUi(switchingTab, provider);
      await expect(switchingTab).not.toHaveURL(/\/login/, { timeout: 60_000 });

      // The untouched peer tab must react to the actual storage boundary.
      // Reloading or navigating it here would conceal a stale-session defect.
      await expect(seekerTab).toHaveURL(/\/home$/, { timeout: 30_000 });
      await expect(seekerTab.getByTestId('home-header-name')).toHaveText('Pat Provider');
      expect(await browserIdentity(context)).toBe(providerId);
      await expect(seekerTab.getByTestId('lead-card')).toHaveCount(0);
      await openRequestDraft(seekerTab, 'Electrical', '');
      await expect(seekerTab.locator('#intake-description')).toHaveValue('');
      // Close the blank, newly mounted draft by leaving the page, then submit
      // as the account actually shown in the header.
      await seekerTab.goto(`${BASE_URL}/home`);
      const ownRequest = await publishRequest(
        seekerTab,
        'Electrical',
        `R09 own request ${marketplaceTextMarker()}`,
        'Pat Provider',
      );
      expect(await requestRow(ownRequest)).toMatchObject({
        seekerUserId: providerId,
        category: 'electrical',
        locationCityKey: 'aleppo',
        countryCode: 'SY',
        locationLat: POINTS.Electrical.lat,
        locationLng: POINTS.Electrical.lng,
      });

      await elapseMapDelay(seekerRequest, seeker);
      await elapseMapDelay(ownRequest, provider);
      const currentCapabilities = await switchingTab.request.get(
        `${REAL_API}/v1/me/provider/capabilities`,
      );
      expect(currentCapabilities.status()).toBe(200);
      expect((await currentCapabilities.json()).allowed).toContain('VIEW_MARKETPLACE');

      const feed = await appFeed(switchingTab, () =>
        switchingTab.goto(`${BASE_URL}/provider/jobs`),
      );
      expect(
        feed.items.some((item) => item.id === seekerRequest),
        'another customer remains eligible',
      ).toBe(true);
      expect(
        feed.items.some((item) => item.id === ownRequest),
        'a provider must not receive their own request',
      ).toBe(false);
      await switchingTab.getByTestId('pull-up-control').press('Enter');
      await expect(
        switchingTab.getByRole('link', { name: 'View my requests as a customer', exact: true }),
      ).toHaveAttribute('href', '/home');
      await expect(switchingTab.getByTestId(`job-card-${seekerRequest}`)).toBeVisible();
      await expect(switchingTab.getByTestId(`job-card-${ownRequest}`)).toHaveCount(0);
      const browserJar = newJar();
      for (const cookie of await context.cookies()) browserJar.set(cookie.name, cookie.value);
      expect((await api(browserJar, `/v1/provider/available-requests/${ownRequest}`)).status).toBe(
        404,
      );
      expect(
        (
          await api(browserJar, '/v1/provider/bids', {
            method: 'POST',
            body: {
              requestId: ownRequest,
              amountDecimal: '100',
              currency: 'SYP',
              pricingType: 'FIXED',
            },
          })
        ).status,
      ).toBe(404);
      const discarded = await withDb(async (db) =>
        db.query('SELECT id FROM "ServiceRequest" WHERE description = $1', [unsent]),
      );
      expect(discarded.rowCount, 'the previous account draft was never submitted').toBe(0);
      expect(seekerAssets.missing).toEqual([]);
      expect(switchingAssets.missing).toEqual([]);
    } finally {
      await context.close();
    }
  });
});
