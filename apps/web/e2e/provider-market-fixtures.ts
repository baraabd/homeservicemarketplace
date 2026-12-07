import type { Page } from '@playwright/test';
import { WORKING_CAPABILITIES } from '../src/test-support/provider-capability-fixtures';
import { seedLanguage } from './fixtures';
import { serveVendoredAssets } from './prototype-assets';
import { verifiedWorkArea, WORK_AREA_CITIES, workAreaCityCatalog } from './work-area-city-fixtures';

export const APPROVED_PROVIDER_PROFILE = {
  id: 'provider-market-review',
  displayName: 'Test Provider',
  initials: 'TP',
  avatarUrl: null,
  bio: null,
  headline: null,
  phoneNumber: null,
  ratingAvg: 0,
  reviewCount: 0,
  completedJobs: 0,
  verified: true,
  topPro: false,
  availability: 'OFFLINE',
  status: 'ACTIVE',
  ...verifiedWorkArea(WORK_AREA_CITIES.Jeddah),
  serviceAreaCountry: 'Saudi Arabia',
  serviceAreaLat: 21.5433,
  serviceAreaLng: 39.1728,
  serviceAreaRadiusKm: 25,
  serviceAreaRevision: 3,
  serviceCategories: [],
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-06T10:00:00.000Z',
};

const MARKETS = [
  {
    countryCode: 'SA',
    displayNameKey: 'market.SA',
    radius: { minKm: 1, maxKm: 50, defaultKm: 25 },
    timezone: { kind: 'RESOLVED', id: 'Asia/Riyadh' },
    bounds: { south: 16.3, west: 34.5, north: 32.2, east: 55.7 },
  },
  {
    countryCode: 'SY',
    displayNameKey: 'market.SY',
    radius: { minKm: 1, maxKm: 50, defaultKm: 25 },
    timezone: { kind: 'RESOLVED', id: 'Asia/Damascus' },
    bounds: { south: 32.3, west: 35.6, north: 37.4, east: 42.4 },
  },
];

export const SYRIAN_REQUEST = {
  id: 'request-sy',
  currency: 'SYP',
  amountScale: 2,
  category: { id: 'plumbing', slug: 'plumbing', labelEn: 'Plumbing', labelAr: 'سباكة' },
  customServiceText: null,
  description: 'Pipe leak under kitchen sink',
  media: [],
  scheduleType: 'ASAP',
  scheduledAt: null,
  location: { city: 'Aleppo', country: 'Syria', lat: 36.2, lng: 37.16 },
  bidsCount: 0,
  createdAt: '2026-12-06T08:00:00.000Z',
};

/** Observed UI transport only; real API tests own persistence and permission enforcement. */
export async function installProviderMarketWorkspace(
  page: Page,
  lang: 'en' | 'ar',
  overrides: {
    profile?: Record<string, unknown>;
    missingReview?: boolean;
    tileFailure?: boolean;
    requests?: Record<string, unknown>[];
  } = {},
) {
  await seedLanguage(page, lang);
  const { missing } = await serveVendoredAssets(page);
  const state = {
    profile: { ...APPROVED_PROVIDER_PROFILE, ...overrides.profile } as Record<string, unknown>,
    missingReview: overrides.missingReview ?? false,
    tileFailure: overrides.tileFailure ?? false,
    requests: overrides.requests ?? [],
    pending: null as Record<string, unknown> | null,
    reads: [] as string[],
    writes: [] as { path: string; body: Record<string, unknown> }[],
    tileRequests: [] as string[],
    missing,
  };
  // One valid image keeps map geometry deterministic without external imagery.
  const tile = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0c0AAAAASUVORK5CYII=',
    'base64',
  );
  await page.route('https://*.tile.openstreetmap.org/**', (route) => {
    state.tileRequests.push(route.request().url());
    return state.tileFailure
      ? route.abort()
      : route.fulfill({ contentType: 'image/png', body: tile });
  });
  const currentArea = () => ({
    countryCode: state.profile.serviceAreaCountryCode,
    country: state.profile.serviceAreaCountry,
    city: state.profile.serviceAreaCity,
    cityId: state.profile.serviceAreaCityId,
    lat: state.profile.serviceAreaLat,
    lng: state.profile.serviceAreaLng,
    radiusKm: state.profile.serviceAreaRadiusKm,
    timezone: state.profile.serviceAreaCountryCode === 'SY' ? 'Asia/Damascus' : 'Asia/Riyadh',
  });
  const areaView = () => ({
    current: currentArea(),
    currentValidation: state.profile.serviceAreaValidation,
    revision: state.profile.serviceAreaRevision,
    canRequestChange: true,
    pending: state.pending,
    latest: state.pending,
  });
  const person = {
    firstName: 'Test',
    lastName: 'Provider',
    displayName: 'Test Provider',
    initials: 'TP',
    email: 'provider@example.test',
    phoneNumber: null,
    city: 'Personal city',
    bio: null,
    avatarUrl: null,
    updatedAt: '2026-12-06T10:00:00.000Z',
  };
  await page.route('**/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    const method = route.request().method();
    if (method === 'GET') state.reads.push(path + url.search);
    const body =
      method === 'POST' || method === 'PATCH' ? (route.request().postDataJSON() ?? {}) : {};
    if (method === 'POST' || method === 'PATCH') state.writes.push({ path, body });
    const json = (response: unknown, status = 200) => route.fulfill({ status, json: response });
    if (path === '/v1/auth/me' || path === '/v1/auth/session')
      return json({
        id: 'provider-user',
        ...person,
        status: 'ACTIVE',
        roles: ['customer', 'provider'],
        emailVerifiedAt: '2026-12-01T10:00:00.000Z',
        mfaEnabled: false,
      });
    if (path === '/v1/me/profile') return json({ profile: { ...person, ...body } });
    if (path === '/v1/me/provider/profile') return json({ profile: state.profile });
    if (path === '/v1/me/provider/capabilities') return json(WORKING_CAPABILITIES);
    if (path === '/v1/me/provider/verification/case') return json({ case: null });
    if (path === '/v1/me/provider/work-area-change') {
      if (state.missingReview)
        return json({ error: { code: 'NOT_FOUND', message: `Cannot GET ${path}` } }, 404);
      if (method === 'POST')
        state.pending = {
          id: 'requested-change',
          providerProfileId: state.profile.id,
          providerDisplayName: state.profile.displayName,
          status: 'PENDING',
          previous: currentArea(),
          requested: { ...body, country: body.countryCode === 'SY' ? 'Syria' : 'Saudi Arabia' },
          reason: body.reason,
          decisionReason: null,
          createdAt: '2026-12-06T10:00:00.000Z',
          reviewedAt: null,
        };
      return json(areaView());
    }
    if (path === '/v1/me/provider/onboarding/markets')
      return json({
        markets: MARKETS,
        selectedCountryCode: state.profile.serviceAreaCountryCode,
        locationSuggestionAvailable: false,
      });
    if (path === '/v1/me/provider/work-area-cities')
      return json(workAreaCityCatalog(url.searchParams.get('countryCode')));
    if (path === '/v1/money/access') return json({ canReadSelf: false, canPurchaseSelf: false });
    if (path.startsWith('/v1/money/')) return json({ error: { code: 'FORBIDDEN' } }, 403);
    if (path === '/v1/provider/available-requests')
      return json({ items: state.requests, nextCursor: null });
    if (path === '/v1/provider/bids' && method === 'POST')
      return json({ bid: { id: 'bid-created' } }, 201);
    if (path === '/v1/provider/earnings/summary')
      return json({
        byCurrency: [],
        excluded: [],
        completedBookingsCount: 0,
        feeStatus: 'NOT_APPROVED',
        platformFeeRateBps: null,
        ratingAvg: 0,
        reviewCount: 0,
      });
    if (path === '/v1/provider/earnings/chart')
      return json({
        range: url.searchParams.get('range') ?? '30d',
        currency: url.searchParams.get('currency'),
        amountScale: 2,
        buckets: [],
      });
    if (path === '/v1/me/provider/portfolio')
      return json({ items: [], maxItems: 12, remainingSlots: 12 });
    return json({ items: [], nextCursor: null });
  });
  return state;
}
