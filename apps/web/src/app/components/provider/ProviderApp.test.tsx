import { WORK_AREA_MARKETS_FIXTURE } from '../../../test-support/work-area-fixtures';
import { WORKING_CAPABILITIES } from '../../../test-support/provider-capability-fixtures';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useLayoutEffect, type ReactNode } from 'react';
import { Link, MemoryRouter, Route, Routes } from 'react-router';
import MockAdapter from 'axios-mock-adapter';

// Phase 6 (Provider) — LiveJobsScreen mounts a Leaflet MapContainer
// at the top of the default tab. Real Leaflet measures the viewport
// (clientWidth/Height) on init, which happy-dom does not size, so the
// map throws on mount during tests. We replace react-leaflet with
// minimal DOM stubs that surface the props we want to assert on
// (center / position / popup contents) without booting Leaflet's
// rendering engine. The stubs are scoped to the test file so the real
// Leaflet code path is exercised in the runtime build.
vi.mock('react-leaflet', () => ({
  MapContainer: ({
    children,
    center,
    'aria-label': ariaLabel,
  }: {
    children?: ReactNode;
    center?: [number, number];
    'aria-label'?: string;
  }) => (
    <div data-testid="leaflet-map" data-center={JSON.stringify(center)} aria-label={ariaLabel}>
      {children}
    </div>
  ),
  TileLayer: ({ url }: { url?: string }) => <div data-testid="leaflet-tile" data-url={url} />,
  Marker: ({ children, position }: { children?: ReactNode; position?: [number, number] }) => (
    <div data-testid="leaflet-marker" data-position={JSON.stringify(position)}>
      {children}
    </div>
  ),
  Popup: ({ children }: { children?: ReactNode }) => (
    <div data-testid="leaflet-popup">{children}</div>
  ),
  // MapResizer (mounted by LocationMap to call `map.invalidateSize()`
  // on mount + container resize) calls these two extra members. The
  // stubs satisfy them safely — `getContainer()` returns a real DOM
  // node so `ResizeObserver.observe(container)` accepts the argument
  // even on environments that ship a strict implementation.
  useMapEvents: () => ({}),
  useMap: () => ({
    fitBounds: () => {},
    setView: () => {},
    flyTo: () => {},
    stop: () => {},
    getZoom: () => 15,
    invalidateSize: () => {},
    getContainer: () => document.createElement('div'),
  }),
}));

// L.divIcon / L.latLngBounds are called from JobMarker / MapAutoFit at
// render time. The real implementations need a DOM-attached element to
// compute bounds; the no-op stubs are enough to satisfy the call sites.
vi.mock('leaflet', () => ({
  DomEvent: { disableClickPropagation: () => {} },
  divIcon: vi.fn((opts: unknown) => opts ?? {}),
  latLngBounds: vi.fn(() => ({})),
}));

// Importing the leaflet stylesheet has no DOM side-effect under
// happy-dom, but Vite would still try to resolve the asset at test
// time. The stub keeps the import a no-op.
vi.mock('leaflet/dist/leaflet.css', () => ({}));

// Sprint 7.0 — sonner is imported by BiddingModal (toast.error path)
// and by LiveJobsScreen (the new-job toast.success path). Mock at
// module scope so the new-job toast tests can assert on the mock,
// and so existing BiddingModal tests don't fire real toasts during
// happy-dom runs.
vi.mock('sonner', () => ({
  toast: {
    info: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    dismiss: vi.fn(),
  },
}));

import { toast } from 'sonner';
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import { api } from '../../../lib/api';
import { providerQueryKeys } from '../../../lib/provider/query-keys';
import { AuthProvider, createAuthQueryClient } from '../../../lib/auth-provider';
import { LanguageProvider } from '../../i18n/LanguageContext';
import { EcosystemProvider } from '../../context/EcosystemContext';
import { ProviderApp } from './ProviderApp';
import { LiveJobsScreen } from './screens/LiveJobsScreen';

// Sprint 09B.29 — resolve the code-split screens BEFORE any assertion window.
//
// `ProviderApp` loads its tabs with `React.lazy(() => import('./screens/...'))`.
// In a browser that is a fetch of an already-built chunk. Under Vitest it is an
// on-demand ESM transform, and its cost lands inside whichever `findBy*` window
// happens to be open when the tab is clicked. At full worker concurrency
// (measured: 19 node processes, ~2 GB peak) that transform has exceeded the 5s
// `asyncUtilTimeout`, and the test then failed reporting "Unable to find an
// element with the text: 540" — blaming the product for what was actually the
// bundler.
//
// Awaiting the imports here moves the transform outside the assertion window.
// Nothing is concealed: no timeout is raised, no test is skipped, concurrency
// is untouched and no retry is added. The assertions still prove each screen
// renders the values the API gave it; they simply no longer race the module
// loader to do it.
await Promise.all([
  import('./screens/LiveJobsScreen'),
  import('./screens/MyBidsScreen'),
  import('./screens/ProviderProfileScreen'),
  import('../profile/SettingsPage'),
  import('../profile/AccountSignInSettings'),
  import('../../features/provider-work-area/ProviderWorkAreaSettings'),
  import('../../features/programs/Rewards'),
]);

// ─────────────────────────────────────────────────────────────────────────────
// Sprint 5 Slice 5.1 — Provider Profile foundation.
//
// These tests pin the slice's frontend contract:
//   • Provider top bar + ProviderProfileScreen render real
//     ProviderProfile from the backend (no hardcoded "Omar" / "OK").
//   • Non-provider users (403/404 from /v1/me/provider/profile) see
//     the safe Activate Provider Account onboarding state.
//   • Clicking Activate posts /v1/me/provider/upgrade and refetches.
//   • Availability toggle calls PATCH /v1/me/provider/availability.
//   • Backend errors never render the raw payload.
// ─────────────────────────────────────────────────────────────────────────────

function renderProvider(initialPath = '/provider', navigation?: ReactNode) {
  // Mode B — the workspace owns real routes now, so it has to be mounted the
  // way production mounts it: under `provider/*`. Rendering <ProviderApp />
  // bare resolves its inner <Routes> against "/" instead of "/provider", and
  // the catch-all then redirects to /provider forever. Mirroring the real
  // route entry keeps the test honest about where the component lives, and
  // lets a test start on any workspace screen by passing its URL.
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      {navigation}
      <AuthProvider client={qc}>
        <LanguageProvider>
          <EcosystemProvider>
            <Routes>
              <Route path="/provider/*" element={<ProviderApp />} />
            </Routes>
          </EcosystemProvider>
        </LanguageProvider>
      </AuthProvider>
    </MemoryRouter>,
  );
}

let mock: MockAdapter;
let qc: QueryClient;
const ORIGINAL_FETCH = globalThis.fetch;
beforeEach(() => {
  mock = new MockAdapter(api);
  mock.onGet('/v1/me/provider/onboarding/markets').reply(200, {
    markets: WORK_AREA_MARKETS_FIXTURE,
    selectedCountryCode: 'SA',
    locationSuggestionAvailable: false,
  });
  mock.onGet('/v1/money/access').reply(200, { canReadSelf: true, canPurchaseSelf: false });
  mock.onGet('/v1/me/provider/capabilities').reply(200, WORKING_CAPABILITIES);
  mock.onGet('/v1/me/provider/work-area-change').reply(200, {
    current: {
      countryCode: 'SA',
      country: 'Saudi Arabia',
      city: 'Riyadh',
      lat: 24.7136,
      lng: 46.6753,
      radiusKm: 25,
      timezone: 'Asia/Riyadh',
    },
    revision: 0,
    currentValidation: 'VERIFIED',
    canRequestChange: true,
    pending: null,
    latest: null,
  });
  qc = createAuthQueryClient();
  // Sprint 7.x — LiveJobsScreen now forward-geocodes the provider's
  // serviceAreaCity through Nominatim when lat/lng are null. Stub
  // global.fetch with an empty-result response so the screen shows
  // an unavailable map deterministically; tests that want to
  // assert a resolved centre stub fetch themselves with their own
  // payload. Without this default, Vitest workers would hit the real
  // OpenStreetMap servers and pick up whatever coords Nominatim
  // happens to return today (flaky + slow + offline-breaking).
  globalThis.fetch = (async () =>
    new Response('[]', {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })) as typeof fetch;
});
afterEach(() => {
  mock.restore();
  globalThis.fetch = ORIGINAL_FETCH;
  document.cookie.split(';').forEach((c) => {
    const name = c.split('=')[0]?.trim();
    if (name) document.cookie = `${name}=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/`;
  });
});

const MOCK_ME = {
  id: 'u-1',
  email: 'grace@example.com',
  firstName: 'Grace',
  lastName: 'Hopper',
  status: 'ACTIVE' as const,
  emailVerifiedAt: '2026-04-29T00:00:00.000Z',
  mfaEnabled: false,
  roles: ['customer' as const, 'provider' as const],
};

const MOCK_PROFILE = {
  id: 'pp-1',
  displayName: 'Grace Hopper',
  initials: 'GH',
  avatarUrl: null,
  bio: null,
  headline: null,
  phoneNumber: null,
  ratingAvg: 4.9,
  reviewCount: 312,
  completedJobs: 540,
  verified: true,
  topPro: true,
  availability: 'OFFLINE' as const,
  status: 'ACTIVE' as const,
  serviceAreaCity: 'Riyadh',
  serviceAreaCountry: 'Saudi Arabia',
  serviceAreaCountryCode: 'SA',
  serviceAreaValidation: 'VERIFIED',
  pricing: { status: 'AVAILABLE', countryCode: 'SA', currency: 'SAR', amountScale: 2 },
  serviceAreaLat: 24.7136,
  serviceAreaLng: 46.6753,
  serviceAreaRadiusKm: 25,
  serviceCategories: [
    { id: 'c1', slug: 'plumbing', labelEn: 'Plumbing', labelAr: 'سباكة', icon: 'wrench' },
    { id: 'c2', slug: 'electrical', labelEn: 'Electrical', labelAr: 'كهرباء', icon: 'zap' },
  ],
  createdAt: '2024-06-15T00:00:00.000Z',
  updatedAt: '2026-04-30T00:00:00.000Z',
};

// Switch to the Profile tab (the bottom-nav button is matched by its label).
//
// Phase 4: the shell no longer mounts until the provider profile query has
// SETTLED — previously it rendered immediately and a non-ACTIVE provider saw
// the live marketplace flash before being replaced. So the tab bar has to be
// awaited rather than assumed present on the first tick.
async function openProfileTab() {
  const tab = await screen.findByRole('link', { name: /^profile|ملفي/i }, { timeout: 5000 });
  fireEvent.click(tab);
}

const ACTIVATE_CTA = /activate provider account|تفعيل حساب المحترف/i;

// Click the onboarding CTA and keep clicking until the effect actually lands.
//
// The CTA is mounted inside a subtree React REPLACES when the `/v1/auth/session`
// query settles. An element captured by `findByRole` can therefore already be
// detached by the time the test clicks it — and clicking a detached node
// dispatches nothing at all: no handler runs, no request leaves. Verified
// directly, on a failing run: `isConnected === false` at click time, with a
// different, live CTA sitting in the DOM.
//
// That failure mode is invisible to a longer timeout. The POST is not late, it
// never happens, so the test waits out its budget and then reports the last
// assertion — "expected +0 to be 1" — which reads as though the component
// called the wrong endpoint. It does not; the click went to a corpse.
//
// Re-querying at click time is the fix. The guard means a click is only ever
// re-issued while nothing has happened yet, so this cannot inflate the call
// counts these tests assert on.
//
// `assertLanded` is an assertion rather than a boolean on purpose: when the
// budget does expire, the error the caller sees is their OWN assertion
// ("expected +0 to be 1", "unable to find the error message") rather than a
// generic one from in here. Diagnosing the previous version of this cost a
// whole round trip precisely because the reported error described the
// scaffolding instead of the expectation.
//
// The CTA is looked up with queryByRole, not getByRole: it is legitimately
// absent for a tick while React swaps the subtree, and getByRole would throw
// "Unable to find an accessible element with the role button" from inside the
// retry loop — which reads like the button never existing, when it is simply
// mid-remount.
async function clickActivateUntil(assertLanded: () => void) {
  const landed = () => {
    try {
      assertLanded();
      return true;
    } catch {
      return false;
    }
  };

  await waitFor(() => {
    if (!landed()) {
      const cta = screen.queryByRole('button', { name: ACTIVATE_CTA });
      if (cta) fireEvent.click(cta);
    }
    assertLanded();
  });
}

describe('ProviderApp — provider with profile', () => {
  it('renders the real provider identity (no "Omar Al-Khalid" hardcoded)', async () => {
    mock.onGet('/v1/auth/session').reply(200, MOCK_ME);
    mock.onGet('/v1/me/provider/profile').reply(200, { profile: MOCK_PROFILE });

    renderProvider();
    await openProfileTab();

    await waitFor(() => expect(screen.getAllByText('Grace Hopper').length).toBeGreaterThan(0));
    expect(screen.getAllByAltText('BAmrak')[0]).toHaveAttribute('src', '/bamrak/mark.svg');
    // Real stats from the backend.
    expect(await screen.findByText('540')).toBeInTheDocument();
    expect(screen.getByText('4.9★')).toBeInTheDocument();
    // Service area pill — stays on jobs tab when we open it; for now,
    // confirm the city/country roundtrip is in the rendered profile.
    expect(screen.queryByText(/Omar Al-Khalid/i)).toBeNull();
    expect(screen.queryByText(/^OK$/)).toBeNull();
    expect(screen.queryByText(/Member since Jan 2023/i)).toBeNull();
  });

  it('renders skills from the backend categories (not the hardcoded array)', async () => {
    mock.onGet('/v1/auth/session').reply(200, MOCK_ME);
    mock.onGet('/v1/me/provider/profile').reply(200, { profile: MOCK_PROFILE });

    renderProvider();
    await openProfileTab();

    expect(await screen.findByText('Plumbing')).toBeInTheDocument();
    expect(screen.getByText('Electrical')).toBeInTheDocument();
    // The legacy hardcoded list also included AC Repair / Carpentry —
    // those should NOT appear because the backend rows don't include them.
    expect(screen.queryByText('AC Repair')).toBeNull();
    expect(screen.queryByText('Carpentry')).toBeNull();
  });

  it('availability toggle calls PATCH /v1/me/provider/availability', async () => {
    mock.onGet('/v1/auth/session').reply(200, MOCK_ME);
    mock.onGet('/v1/me/provider/profile').reply(200, { profile: MOCK_PROFILE });
    let postedBody: Record<string, unknown> = {};
    mock.onPatch('/v1/me/provider/availability').reply((config) => {
      postedBody = JSON.parse(config.data as string) as Record<string, unknown>;
      return [200, { profile: { ...MOCK_PROFILE, availability: 'ONLINE' } }];
    });

    renderProvider();
    await openProfileTab();
    await waitFor(() => expect(screen.getAllByText('Grace Hopper').length).toBeGreaterThan(0));

    // The toggle button has aria-label = the current availability label.
    // Awaited, not synchronous: "Grace Hopper" above also matches the top bar,
    // so it resolves before the Profile tab's own content has rendered.
    const toggle = await screen.findByRole('button', { name: /unavailable|غير متاح/i });
    fireEvent.click(toggle);

    await waitFor(() => expect(postedBody.availability).toBe('ONLINE'));
  });

  it('shows safe error copy when availability PATCH fails (no raw payload in DOM)', async () => {
    mock.onGet('/v1/auth/session').reply(200, MOCK_ME);
    mock.onGet('/v1/me/provider/profile').reply(200, { profile: MOCK_PROFILE });
    mock.onPatch('/v1/me/provider/availability').reply(500, {
      error: { code: 'INTERNAL_ERROR', message: 'PrismaClientKnownRequestError: boom' },
    });

    renderProvider();
    await openProfileTab();
    await waitFor(() => expect(screen.getAllByText('Grace Hopper').length).toBeGreaterThan(0));
    fireEvent.click(await screen.findByRole('button', { name: /unavailable|غير متاح/i }));

    await waitFor(() =>
      expect(
        screen.getByText(/couldn't update your availability|تعذر تحديث الحالة/i),
      ).toBeInTheDocument(),
    );
    expect(screen.queryByText(/PrismaClient/i)).toBeNull();
    expect(screen.queryByText(/boom/i)).toBeNull();
  });
});

describe('ProviderApp — non-provider onboarding', () => {
  it('shows the Activate Provider Account state when the API returns 403', async () => {
    mock.onGet('/v1/auth/session').reply(200, { ...MOCK_ME, roles: ['customer' as const] });
    mock.onGet('/v1/me/provider/profile').reply(403, {
      error: { code: 'FORBIDDEN', message: 'Forbidden' },
    });

    renderProvider();
    await openProfileTab();

    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: /activate provider account|تفعيل حساب المحترف/i }),
      ).toBeInTheDocument(),
    );
    // No fake stats on the onboarding surface.
    expect(screen.queryByText(/156/)).toBeNull();
    expect(screen.queryByText(/4\.8★/)).toBeNull();
  });

  it('Activate button calls POST /v1/me/provider/upgrade with no body and seeds the cache', async () => {
    mock.onGet('/v1/auth/session').reply(200, { ...MOCK_ME, roles: ['customer' as const] });
    mock.onGet('/v1/me/provider/profile').reply(403, { error: { code: 'FORBIDDEN' } });
    let upgradeCalls = 0;
    let upgradeBody: string | null = null;
    mock.onPost('/v1/me/provider/upgrade').reply((config) => {
      upgradeCalls += 1;
      // The deliberate-upgrade contract: no client body. axios serialises
      // an empty post as undefined / "" — both are acceptable.
      upgradeBody = (config.data as string | undefined) ?? null;
      return [200, { profile: MOCK_PROFILE }];
    });

    renderProvider();
    await openProfileTab();
    await screen.findByRole('button', { name: ACTIVATE_CTA });
    await clickActivateUntil(() => expect(upgradeCalls).toBeGreaterThan(0));

    // Exactly one POST — the guard above re-clicks only while nothing has
    // landed, so this still pins "one deliberate upgrade per press".
    expect(upgradeCalls).toBe(1);
    // No client-supplied body — userId comes from the session only.
    expect(upgradeBody === null || upgradeBody === '').toBe(true);

    // The mutation seeds the profile cache even if session synchronisation
    // subsequently fails. A still-forbidden GET must not expose that cached
    // profile as proof of access. Inspect the cache fact this test promises.
    await waitFor(() =>
      expect(
        qc.getQueryData<{ profile: typeof MOCK_PROFILE }>(['provider', 'profile', 'get'])?.profile
          .completedJobs,
      ).toBe(540),
    );
  });

  it('shows the safe upgrade error when POST /upgrade fails (no raw payload)', async () => {
    mock.onGet('/v1/auth/session').reply(200, { ...MOCK_ME, roles: ['customer' as const] });
    mock.onGet('/v1/me/provider/profile').reply(403);
    mock.onPost('/v1/me/provider/upgrade').reply(500, {
      error: {
        code: 'INTERNAL_ERROR',
        message: 'PrismaClientKnownRequestError: provider role missing',
      },
    });

    renderProvider();
    await openProfileTab();
    await screen.findByRole('button', { name: ACTIVATE_CTA });
    // Same detached-node race as the test above: this one re-queried before
    // clicking but could still catch the CTA in the instant before React
    // swapped the subtree, which is why it flaked independently.
    //
    // The landing condition IS the assertion this test exists to make — the
    // provider is told the activation failed — so a timeout reports that
    // directly rather than reporting the button.
    await clickActivateUntil(() =>
      expect(
        screen.getByText(/couldn't activate your provider account|تعذر تفعيل الحساب/i),
      ).toBeInTheDocument(),
    );
    expect(screen.queryByText(/PrismaClient/i)).toBeNull();
    expect(screen.queryByText(/provider role missing/i)).toBeNull();
  });
});

describe('ProviderApp — shell top bar identity', () => {
  it('uses the auth identity when no provider profile is loaded yet', async () => {
    mock.onGet('/v1/auth/session').reply(200, { ...MOCK_ME, roles: ['customer' as const] });
    mock.onGet('/v1/me/provider/profile').reply(403);

    renderProvider();
    // The activation profile renders the auth identity while work links
    // remain unavailable to a user with no provider profile.
    await openProfileTab();
    expect(screen.queryByRole('link', { name: /^my bids|عروضي/i })).toBeNull();

    await waitFor(() => expect(screen.getAllByText('Grace Hopper').length).toBeGreaterThan(0));
    expect(screen.queryByText(/Omar Al-Khalid/i)).toBeNull();
    expect(screen.queryByText(/^OK$/)).toBeNull();
  });

  it('prefers the provider profile identity over the auth identity once loaded', async () => {
    const profileWithDifferentIdentity = {
      ...MOCK_PROFILE,
      displayName: 'Trade Name LLC',
      initials: 'TN',
    };
    mock.onGet('/v1/auth/session').reply(200, MOCK_ME);
    mock.onGet('/v1/me/provider/profile').reply(200, { profile: profileWithDifferentIdentity });

    renderProvider();
    // Phase 4: the shell mounts only once the provider profile query has
    // settled (no marketplace flash), so the tab bar must be AWAITED.
    fireEvent.click(await screen.findByRole('link', { name: /^my bids|عروضي/i }));

    await waitFor(() => expect(screen.getAllByText('Trade Name LLC').length).toBeGreaterThan(0));
    // Auth identity (Grace Hopper) is overridden.
    expect(screen.queryByText('Grace Hopper')).toBeNull();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Phase 5 — Provider Profile actions.
// Bug 4 (Sign Out) and Feature 5 (Edit Profile) used to be no-ops.
// ─────────────────────────────────────────────────────────────────────────────

describe('ProviderApp — Phase 5 profile actions', () => {
  it('opens a work-area notification from the mounted account settings view and returns to profile', async () => {
    mock.onGet('/v1/auth/session').reply(200, MOCK_ME);
    mock.onGet('/v1/me/provider/profile').reply(200, { profile: MOCK_PROFILE });
    mock.onGet('/v1/auth/config').reply(200, { otpChannel: 'whatsapp', whatsappAvailable: true });
    mock
      .onGet('/v1/me/provider/onboarding/markets')
      .reply(200, { markets: [], selectedCountryCode: 'SA', locationSuggestionAvailable: false });
    renderProvider(
      '/provider/profile',
      <Link to="/provider/profile/work-area">Open work area notification</Link>,
    );
    fireEvent.click(await screen.findByTestId('provider-menu-settings'));
    await screen.findByRole('heading', { name: 'Sign-in methods' });
    fireEvent.click(screen.getByRole('link', { name: 'Open work area notification' }));
    expect(await screen.findByTestId('approved-work-area')).toHaveTextContent('Riyadh');
    expect(screen.queryByRole('heading', { name: 'Sign-in methods' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Back to profile' }));
    expect(await screen.findByTestId('provider-menu-work-area')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Sign-in methods' })).toBeNull();
  });

  it('opens the reward ledger from the owner profile and returns via the workspace', async () => {
    mock.onGet('/v1/auth/session').reply(200, MOCK_ME);
    mock
      .onGet('/v1/me/provider/profile')
      .reply(200, { profile: { ...MOCK_PROFILE, founder: true } });
    const ledgerRequests = () => mock.history.get.filter((call) => call.url === '/v1/me/programs');
    mock.onGet('/v1/me/programs').reply(200, {
      founder: true,
      eligible: true,
      referrals: { qualified: 0, pending: 0, rejected: 0 },
      settings: { referralsEnabled: false, ambassadorsEnabled: false },
      rewards: [],
    });
    renderProvider('/provider/profile');
    await waitFor(() => expect(screen.getByText('Founding professional')).toBeVisible());
    expect(ledgerRequests()).toHaveLength(0);
    fireEvent.click(screen.getByTestId('provider-menu-rewards'));
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Reward history' })).toBeVisible(),
    );
    expect(screen.getByText('Invitations are currently unavailable.')).toBeVisible();
    expect(ledgerRequests()).toHaveLength(1);
    fireEvent.click(within(screen.getByRole('main')).getByRole('link', { name: 'Profile' }));
    await waitFor(() => expect(screen.getByTestId('provider-menu-rewards')).toBeVisible());
    expect(ledgerRequests()).toHaveLength(1);
  });

  it('shares the tile calculator through a profile shortcut and returns to the profile', async () => {
    mock.onGet('/v1/auth/session').reply(200, MOCK_ME);
    mock.onGet('/v1/me/provider/profile').reply(200, { profile: MOCK_PROFILE });
    renderProvider('/provider/profile');
    fireEvent.click(await screen.findByTestId('provider-menu-tile-calculator'));
    expect(await screen.findByLabelText('Area (m²)')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Profile' }));
    await waitFor(() => expect(screen.getByTestId('provider-menu-tile-calculator')).toBeVisible());
    expect(screen.queryByLabelText('Area (m²)')).toBeNull();
  });

  it('loads the persisted approved city at the work-area settings deep link', async () => {
    mock.onGet('/v1/auth/session').reply(200, MOCK_ME);
    mock.onGet('/v1/me/provider/profile').reply(200, { profile: MOCK_PROFILE });
    mock
      .onGet('/v1/me/provider/onboarding/markets')
      .reply(200, { markets: [], selectedCountryCode: 'SA', locationSuggestionAvailable: false });
    renderProvider('/provider/profile/work-area');
    expect(await screen.findByTestId('approved-work-area')).toHaveTextContent('Riyadh');
    expect(screen.queryByTestId('provider-sign-out')).toBeNull();
  });

  it('applies the grouping distance from profile settings without changing the work area', async () => {
    mock.onGet('/v1/auth/session').reply(200, MOCK_ME);
    mock.onGet('/v1/me/provider/profile').reply(200, { profile: MOCK_PROFILE });
    mock.onGet('/v1/auth/config').reply(200, { otpChannel: 'whatsapp', whatsappAvailable: true });
    mock.onGet('/v1/provider/available-requests').reply(200, { items: [], nextCursor: null });
    renderProvider('/provider/profile', <Link to="/provider/jobs">Open jobs map</Link>);
    fireEvent.click(await screen.findByTestId('provider-menu-settings'));
    const name = 'Request grouping distance';
    const control = await screen.findByRole('combobox', { name });
    expect(control).toHaveValue('1');
    fireEvent.change(control, { target: { value: '0.5' } });
    fireEvent.click(screen.getByRole('link', { name: 'Open jobs map' }));
    await screen.findByTestId('leaflet-map');
    expect(screen.getByRole('combobox', { name })).toHaveDisplayValue('500 m');
    expect(mock.history.patch).toHaveLength(0);
    expect(mock.history.post.some((call) => call.url?.includes('work-area'))).toBe(false);
  });

  it('opens the protected account sign-in methods from provider profile Settings', async () => {
    mock.onGet('/v1/auth/session').reply(200, MOCK_ME);
    mock.onGet('/v1/me/provider/profile').reply(200, { profile: MOCK_PROFILE });
    mock.onGet('/v1/auth/config').reply(200, { otpChannel: 'whatsapp', whatsappAvailable: true });
    renderProvider('/provider/profile');
    fireEvent.click(await screen.findByTestId('provider-menu-settings'));
    expect(await screen.findByRole('heading', { name: 'Sign-in methods' })).toBeInTheDocument();
    expect(await screen.findByLabelText('WhatsApp phone number')).toBeInTheDocument();
    expect(screen.queryByTestId('provider-sign-out')).not.toBeInTheDocument();
  });

  it('Sign Out calls /v1/auth/logout and the button reflects an in-flight state', async () => {
    mock.onGet('/v1/auth/session').reply(200, MOCK_ME);
    mock.onGet('/v1/me/provider/profile').reply(200, { profile: MOCK_PROFILE });
    let logoutHits = 0;
    mock.onPost('/v1/auth/logout').reply(() => {
      logoutHits += 1;
      return [204];
    });

    renderProvider();
    await openProfileTab();

    const signOut = await screen.findByTestId('provider-sign-out');
    fireEvent.click(signOut);

    await waitFor(() => expect(logoutHits).toBe(1));
  });

  it('Edit Profile button swaps to the EditProfilePage in place', async () => {
    mock.onGet('/v1/auth/session').reply(200, MOCK_ME);
    mock.onGet('/v1/me/provider/profile').reply(200, { profile: MOCK_PROFILE });
    // EditProfilePage hits /v1/me/profile on mount; mock that too so
    // the swapped surface doesn't sit stuck on a loading state.
    mock.onGet('/v1/me/profile').reply(200, {
      id: 'u-1',
      firstName: 'Grace',
      lastName: 'Hopper',
      email: 'grace@example.com',
      phone: null,
      bio: null,
      avatarUrl: null,
    });

    renderProvider();
    await openProfileTab();

    const edit = await screen.findByTestId('provider-menu-edit-profile');
    fireEvent.click(edit);

    // EditProfilePage replaces the profile menu — the Sign Out button
    // disappears because we're on the Edit surface now.
    await waitFor(() => {
      expect(screen.queryByTestId('provider-sign-out')).toBeNull();
    });
  });
});

// Phase 6 — LiveJobsScreen interactive map.
// Replaces the static Unsplash photo with a Leaflet MapContainer that
// renders one Marker per available-request that carries real lat/lng,
// skipping rows whose location.{lat,lng} are null. The map's default
// center comes from the approved serviceArea. A legacy city-only profile
// is resolved within its saved country, with no unrelated fallback city.
// react-leaflet + leaflet are mocked at the top of this file
// because happy-dom doesn't size the viewport for real Leaflet to
// measure.
// ─────────────────────────────────────────────────────────────────────────────

const SAMPLE_AVAILABLE_REQUEST = {
  id: 'r1',
  currency: 'SAR',
  amountScale: 2,
  category: { id: 'c1', slug: 'plumbing', labelEn: 'Plumbing', labelAr: 'سباكة' },
  customServiceText: null,
  description: 'Pipe leak under kitchen sink',
  media: [],
  scheduleType: 'ASAP' as const,
  scheduledAt: null,
  location: {
    city: 'Riyadh',
    country: 'Saudi Arabia',
    lat: 24.6904,
    lng: 46.6863,
  },
  bidsCount: 0,
  createdAt: '2026-05-01T08:00:00.000Z',
};

describe('ProviderApp — Phase 6 Live Jobs map', () => {
  it.each([
    { state: 'empty', items: [] },
    { state: 'populated', items: [SAMPLE_AVAILABLE_REQUEST] },
  ])(
    'explains whose requests appear in a $state feed and links to the customer workspace',
    async ({ items }) => {
      localStorage.setItem('hsm.lang', 'en');
      mock.onGet('/v1/auth/session').reply(200, MOCK_ME);
      mock.onGet('/v1/me/provider/profile').reply(200, { profile: MOCK_PROFILE });
      mock.onGet('/v1/provider/available-requests').reply(200, { items, nextCursor: null });

      renderProvider('/provider/jobs');
      fireEvent.click(await screen.findByTestId('pull-up-control'));

      expect(
        await screen.findByText(/other customers’ requests matching your approved services/i),
      ).toHaveTextContent('Requests you post yourself are not your own job opportunities.');
      expect(screen.getByRole('link', { name: 'View my requests as a customer' })).toHaveAttribute(
        'href',
        '/home',
      );
      if (items.length) {
        await waitFor(() =>
          expect(screen.getByTestId(`job-card-${SAMPLE_AVAILABLE_REQUEST.id}`)).toBeVisible(),
        );
        expect(screen.queryByText('No jobs right now')).toBeNull();
      } else {
        await waitFor(() => expect(screen.getByText('No jobs right now')).toBeVisible());
        expect(screen.queryByTestId(/^job-card-/)).toBeNull();
      }
    },
  );

  it('refuses a legacy point outside the verified country and links to administrator review', async () => {
    mock.onGet('/v1/auth/session').reply(200, MOCK_ME);
    mock.onGet('/v1/me/provider/profile').reply(200, {
      profile: {
        ...MOCK_PROFILE,
        serviceAreaCity: 'Aleppo',
        serviceAreaCountryCode: 'SY',
        serviceAreaCityCenter: { lat: 36.2, lng: 37.16 },
        serviceAreaLat: 0,
        serviceAreaLng: 0,
      },
    });
    mock.onGet('/v1/provider/available-requests').reply(200, { items: [], nextCursor: null });
    renderProvider();
    await waitFor(() =>
      expect(screen.getByTestId('provider-map-location-status')).toHaveTextContent('needs review'),
    );
    expect(screen.queryByTestId('leaflet-map')).toBeNull();
    expect(screen.getByTestId('provider-map-work-area')).toHaveTextContent('Aleppo, Syria');
    expect(screen.getByRole('link', { name: 'Review work area' })).toHaveAttribute(
      'href',
      '/provider/profile/work-area',
    );
  });

  it('does not present a mismatched city/country as an approved map location', async () => {
    mock.onGet('/v1/auth/session').reply(200, MOCK_ME);
    mock.onGet('/v1/me/provider/profile').reply(200, {
      profile: {
        ...MOCK_PROFILE,
        serviceAreaCity: 'Aleppo',
        serviceAreaValidation: 'REVIEW_REQUIRED',
        pricing: { status: 'UNAVAILABLE', reason: 'WORK_AREA_REVIEW_REQUIRED' },
      },
    });
    mock.onGet('/v1/provider/available-requests').reply(200, { items: [], nextCursor: null });
    renderProvider();
    await screen.findByTestId('provider-map-location-status');
    expect(screen.queryByTestId('leaflet-map')).toBeNull();
    expect(screen.getByTestId('provider-map-work-area')).toHaveTextContent(
      'Work area needs review',
    );
    expect(screen.getByTestId('provider-map-work-area')).not.toHaveTextContent(
      'Aleppo, Saudi Arabia',
    );
  });

  it('mounts a Leaflet MapContainer + TileLayer on the default Live Jobs tab', async () => {
    mock.onGet('/v1/auth/session').reply(200, MOCK_ME);
    mock.onGet('/v1/me/provider/profile').reply(200, { profile: MOCK_PROFILE });
    mock.onGet('/v1/provider/available-requests').reply(200, { items: [], nextCursor: null });

    renderProvider();

    // The aria-label distinguishes our map from any other landmarks.
    await waitFor(() =>
      expect(screen.getByLabelText(/live jobs map|خريطة الوظائف الحية/i)).toBeInTheDocument(),
    );
    expect(screen.getByTestId('leaflet-tile')).toBeInTheDocument();
    // The static-image map is gone — no img with alt 'City map' remains.
    expect(screen.queryByAltText(/city map/i)).toBeNull();
  });

  it('renders separate markers for distant jobs and skips null-coord rows', async () => {
    mock.onGet('/v1/auth/session').reply(200, MOCK_ME);
    mock.onGet('/v1/me/provider/profile').reply(200, { profile: MOCK_PROFILE });
    // Three rows: two carry real lat/lng, the third has null coords and
    // must NOT render a marker (the LiveJobsScreen does not synthesise
    // fake locations for missing-coord rows).
    mock.onGet('/v1/provider/available-requests').reply(200, {
      items: [
        SAMPLE_AVAILABLE_REQUEST,
        {
          ...SAMPLE_AVAILABLE_REQUEST,
          id: 'r2',
          location: { ...SAMPLE_AVAILABLE_REQUEST.location, lat: 24.8112, lng: 46.6298 },
        },
        {
          ...SAMPLE_AVAILABLE_REQUEST,
          id: 'r3',
          location: { ...SAMPLE_AVAILABLE_REQUEST.location, lat: null, lng: null },
        },
      ],
      nextCursor: null,
    });

    renderProvider();

    // Wait for the feed to land and the markers to mount.
    await waitFor(() => expect(screen.getAllByTestId('leaflet-marker')).toHaveLength(2));
    const markers = screen.getAllByTestId('leaflet-marker');
    const positions = markers.map((m) => m.getAttribute('data-position'));
    expect(positions).toContain(JSON.stringify([24.6904, 46.6863]));
    expect(positions).toContain(JSON.stringify([24.8112, 46.6298]));
  });

  it('uses the provider serviceArea coords as the map center when present', async () => {
    mock.onGet('/v1/auth/session').reply(200, MOCK_ME);
    // MOCK_PROFILE carries Riyadh's coords on serviceAreaLat/Lng — use
    // a different city to prove the wire field, not the fallback,
    // is what the map reads.
    mock.onGet('/v1/me/provider/profile').reply(200, {
      profile: { ...MOCK_PROFILE, serviceAreaLat: 21.5433, serviceAreaLng: 39.1728 },
    });
    mock.onGet('/v1/provider/available-requests').reply(200, { items: [], nextCursor: null });

    renderProvider();

    await waitFor(() => {
      const map = screen.getByTestId('leaflet-map');
      expect(map.getAttribute('data-center')).toBe(JSON.stringify([21.5433, 39.1728]));
    });
  });

  it('keeps requests accessible when verified city coordinates are unavailable', async () => {
    mock.onGet('/v1/auth/session').reply(200, MOCK_ME);
    mock.onGet('/v1/me/provider/profile').reply(200, {
      profile: {
        ...MOCK_PROFILE,
        serviceAreaCity: 'Jeddah',
        serviceAreaLat: null,
        serviceAreaLng: null,
      },
    });
    mock.onGet('/v1/provider/available-requests').reply(200, { items: [], nextCursor: null });

    renderProvider();

    await waitFor(() => {
      expect(screen.getByTestId('provider-map-location-status')).toHaveTextContent(
        /could not be shown|تعذّر عرض/,
      );
    });
    expect(screen.queryByTestId('leaflet-map')).toBeNull();
    expect(screen.getByTestId('provider-map-work-area')).toHaveTextContent('Jeddah');
    fireEvent.click(screen.getByTestId('pull-up-control'));
    expect(await screen.findByText(/no jobs right now|لا توجد وظائف حالياً/i)).toBeInTheDocument();
  });

  it('uses the verified catalog city centre without an external or device lookup', async () => {
    const lookup = vi.fn<typeof fetch>(
      async () =>
        new Response('[{"lat":"57.7089","lon":"11.9746"}]', {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    );
    globalThis.fetch = lookup as typeof fetch;
    mock.onGet('/v1/auth/session').reply(200, MOCK_ME);
    mock.onGet('/v1/me/provider/profile').reply(200, {
      profile: {
        ...MOCK_PROFILE,
        serviceAreaCity: 'Gothenburg',
        serviceAreaCityCenter: { lat: 57.7089, lng: 11.9746 },
        serviceAreaCountry: 'Sweden',
        serviceAreaCountryCode: 'SE',
        serviceAreaLat: null,
        serviceAreaLng: null,
      },
    });
    mock.onGet('/v1/provider/available-requests').reply(200, { items: [], nextCursor: null });

    renderProvider();

    await waitFor(() =>
      expect(screen.getByTestId('leaflet-map')).toHaveAttribute(
        'data-center',
        JSON.stringify([57.7089, 11.9746]),
      ),
    );
    expect(lookup).not.toHaveBeenCalled();
    expect(screen.getByTestId('provider-map-work-area')).toHaveTextContent('Gothenburg');
  });

  it('starts a new feed and clears old request details when the approved city changes', async () => {
    mock.onGet('/v1/auth/session').reply(200, MOCK_ME);
    mock.onGet('/v1/me/provider/profile').reply(200, { profile: MOCK_PROFILE });
    mock.onGet('/v1/provider/available-requests').replyOnce(200, {
      items: [SAMPLE_AVAILABLE_REQUEST],
      nextCursor: 'old-city-cursor',
    });
    mock.onGet('/v1/provider/available-requests').reply(200, { items: [], nextCursor: null });
    renderProvider();
    fireEvent.click(await screen.findByTestId('pull-up-control'));
    fireEvent.click(await screen.findByTestId('job-card-r1'));
    expect(await screen.findByTestId('job-detail-overlay')).toBeInTheDocument();

    await act(async () => {
      qc.setQueryData(providerQueryKeys.profile.get(), {
        profile: {
          ...MOCK_PROFILE,
          serviceAreaRevision: 1,
          serviceAreaCity: 'Jeddah',
          serviceAreaLat: 21.5433,
          serviceAreaLng: 39.1728,
        },
      });
    });

    await waitFor(() =>
      expect(screen.getByTestId('leaflet-map')).toHaveAttribute(
        'data-center',
        JSON.stringify([21.5433, 39.1728]),
      ),
    );
    await waitFor(() => expect(screen.queryByTestId('job-detail-overlay')).toBeNull());
    expect(screen.getByTestId('provider-map-work-area')).toHaveTextContent('Jeddah');
    await waitFor(() =>
      expect(
        mock.history.get.filter((request) => request.url === '/v1/provider/available-requests'),
      ).toHaveLength(2),
    );
    const latestRequest = mock.history.get
      .filter((request) => request.url === '/v1/provider/available-requests')
      .at(-1);
    expect(latestRequest?.params?.cursor).toBeUndefined();
    fireEvent.click(screen.getByTestId('pull-up-control'));
    expect(await screen.findByText(/no jobs right now|لا توجد وظائف حالياً/i)).toBeInTheDocument();
    expect(screen.queryByTestId('job-card-r1')).toBeNull();
  });

  it('keeps the approved map while another city is awaiting approval', async () => {
    mock.onGet('/v1/auth/session').reply(200, MOCK_ME);
    mock.onGet('/v1/me/provider/profile').reply(200, { profile: MOCK_PROFILE });
    mock.onGet('/v1/provider/available-requests').reply(200, { items: [], nextCursor: null });
    mock.onGet('/v1/me/provider/work-area-change').reply(200, {
      current: {
        countryCode: 'SA',
        country: 'Saudi Arabia',
        city: 'Riyadh',
        lat: 24.7136,
        lng: 46.6753,
        radiusKm: 25,
        timezone: 'Asia/Riyadh',
      },
      revision: 0,
      canRequestChange: false,
      pending: {
        id: 'area-change-1',
        status: 'PENDING',
        requested: {
          countryCode: 'SA',
          country: 'Saudi Arabia',
          city: 'Jeddah',
          lat: 21.5433,
          lng: 39.1728,
          radiusKm: 25,
          timezone: 'Asia/Riyadh',
        },
      },
      latest: null,
    });

    renderProvider();

    await waitFor(() =>
      expect(
        mock.history.get.some((request) => request.url === '/v1/me/provider/work-area-change'),
      ).toBe(true),
    );
    await waitFor(() =>
      expect(screen.getByTestId('leaflet-map')).toHaveAttribute(
        'data-center',
        JSON.stringify([24.7136, 46.6753]),
      ),
    );
    expect(screen.getByTestId('provider-map-work-area')).toHaveTextContent('Riyadh');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Phase 6 — Pending skills (admin approval queue surface).
// Providers can apply for new categories; until an admin approves,
// the row appears on /v1/me/provider/profile under
// `pendingCategories` and the Skills section renders it with a
// dashed-border, faded pill carrying a Clock icon and a
// "Pending Admin Approval" tooltip.
// ─────────────────────────────────────────────────────────────────────────────

const MOCK_PENDING_CATEGORY = {
  id: 'c-pending-1',
  slug: 'painting',
  labelEn: 'Painting',
  labelAr: 'دهان',
  icon: 'brush',
};

describe('ProviderApp — pending skills (admin approval queue)', () => {
  it('renders a dashed-border pill with a Clock icon and "Pending Admin Approval" title', async () => {
    mock.onGet('/v1/auth/session').reply(200, MOCK_ME);
    mock.onGet('/v1/me/provider/profile').reply(200, {
      profile: { ...MOCK_PROFILE, pendingCategories: [MOCK_PENDING_CATEGORY] },
    });

    renderProvider();
    await openProfileTab();

    // The pending pill is the only element labelled "Pending approval"
    // (aria-label) — that's the canonical handle for the assertion.
    const pendingPill = await screen.findByLabelText(/^pending approval$/i);
    expect(pendingPill).toHaveTextContent('Painting');
    expect(pendingPill).toHaveAttribute('title', 'Pending Admin Approval');
    expect(pendingPill).toHaveClass('border-dashed');
    expect(pendingPill).toHaveClass('cursor-help');
    // The Clock icon is hidden from AT (aria-hidden) but present in DOM.
    const clockIcon = pendingPill.querySelector('svg');
    expect(clockIcon).not.toBeNull();
  });

  it('renders approved categories alongside pending ones (single flex row, both visible)', async () => {
    mock.onGet('/v1/auth/session').reply(200, MOCK_ME);
    mock.onGet('/v1/me/provider/profile').reply(200, {
      profile: { ...MOCK_PROFILE, pendingCategories: [MOCK_PENDING_CATEGORY] },
    });

    renderProvider();
    await openProfileTab();

    // Approved categories from MOCK_PROFILE — rendered without the
    // dashed-border / pending affordance.
    await waitFor(() => expect(screen.getByText('Plumbing')).toBeInTheDocument());
    expect(screen.getByText('Electrical')).toBeInTheDocument();
    // Pending category — coexists with the approved ones.
    expect(screen.getByText('Painting')).toBeInTheDocument();
    // Empty-state copy must NOT appear when at least one pill renders.
    expect(screen.queryByText(/no skills added yet|لم تضف مهارات بعد/i)).toBeNull();
  });

  it('uses the Arabic copy for the pending tooltip when lang is ar', async () => {
    mock.onGet('/v1/auth/session').reply(200, MOCK_ME);
    mock.onGet('/v1/me/provider/profile').reply(200, {
      profile: { ...MOCK_PROFILE, pendingCategories: [MOCK_PENDING_CATEGORY] },
    });

    renderProvider();
    // The LangToggle lives on the top-bar, which is hidden on the
    // default Live Jobs tab. Switch to Profile first so the toggle
    // is mountable, then flip to Arabic, then assert the localised
    // pending tooltip copy.
    await openProfileTab();
    const langToggle = await screen.findByRole('button', { name: /switch language/i });
    fireEvent.click(langToggle);

    const pendingPill = await screen.findByLabelText(/في انتظار موافقة الإدارة/);
    expect(pendingPill).toHaveAttribute('title', 'في انتظار موافقة الإدارة');
  });

  it('treats pendingCategories as [] when the wire omits the field', async () => {
    // Backend slices that pre-date the approval queue do not emit
    // `pendingCategories`. The frontend must render the same as if the
    // field were an empty array (no pending pills, approved list intact).
    mock.onGet('/v1/auth/session').reply(200, MOCK_ME);
    mock.onGet('/v1/me/provider/profile').reply(200, { profile: MOCK_PROFILE });

    renderProvider();
    await openProfileTab();

    await waitFor(() => expect(screen.getByText('Plumbing')).toBeInTheDocument());
    expect(screen.queryByLabelText(/^pending approval$/i)).toBeNull();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Phase 6 — Job Detail overlay.
// LiveJobsScreen tap surfaces (bottom-sheet card body, marker popup
// CTA) now route through a JobDetailOverlay before the BiddingModal.
// The overlay surfaces the request context (service / description /
// distance / budget / seeker / urgency); its "Place Bid" CTA is what
// actually opens the BiddingModal.
//
// Wire-data caveat verified by these tests: distance / budget / seeker
// are NOT on the Sprint 5.2 ProviderAvailableRequestSummary contract.
// The adapter blanks them; the overlay must render "—" rather than
// fake values for those rows.
// ─────────────────────────────────────────────────────────────────────────────

describe('ProviderApp — Phase 6 Job Detail overlay', () => {
  function mockBaseFlow() {
    mock.onGet('/v1/auth/session').reply(200, MOCK_ME);
    mock.onGet('/v1/me/provider/profile').reply(200, { profile: MOCK_PROFILE });
    mock.onGet('/v1/provider/available-requests').reply(200, {
      items: [SAMPLE_AVAILABLE_REQUEST],
      nextCursor: null,
    });
  }

  it('opens a job notification from the eligible feed without starting a bid', async () => {
    mockBaseFlow();
    renderProvider('/provider/requests/r1');
    const overlay = await screen.findByTestId('job-detail-overlay');
    expect(overlay).toHaveTextContent('Pipe leak under kitchen sink');
    expect(mock.history.post.filter((req) => req.url === '/v1/provider/bids')).toHaveLength(0);
    fireEvent.click(screen.getByTestId('job-detail-close'));
    await waitFor(() => expect(screen.queryByTestId('job-detail-overlay')).toBeNull());
  });

  it('does not open a different job when the linked job is no longer available', async () => {
    mockBaseFlow();
    vi.mocked(toast.info).mockClear();
    renderProvider('/provider/requests/unavailable');
    await waitFor(() =>
      expect(toast.info).toHaveBeenCalledWith(
        expect.stringMatching(/request is currently unavailable|تعذّر فتح هذا الطلب/),
      ),
    );
    expect(mock.history.get.some((req) => req.params?.ids === 'unavailable')).toBe(true);
    expect(screen.queryByTestId('job-detail-overlay')).toBeNull();
    expect(mock.history.post.filter((req) => req.url === '/v1/provider/bids')).toHaveLength(0);
  });

  it.each(['SYP', 'SAR'])(
    'quotes a Syrian request in its recorded %s currency independently of provider defaults',
    async (currency) => {
      mockBaseFlow();
      mock.onGet('/v1/me/provider/profile').reply(200, {
        profile: {
          ...MOCK_PROFILE,
          serviceAreaCity: 'Aleppo',
          serviceAreaCountryCode: 'SY',
          serviceAreaLat: 36.2,
          serviceAreaLng: 37.16,
          pricing: { status: 'AVAILABLE', countryCode: 'SY', currency: 'SYP', amountScale: 2 },
        },
      });
      mock.onGet('/v1/provider/available-requests').reply(200, {
        items: [{ ...SAMPLE_AVAILABLE_REQUEST, currency, amountScale: 2 }],
        nextCursor: null,
      });
      mock.onPost('/v1/provider/bids').reply(201, { bid: { id: 'submitted-bid' } });
      renderProvider();
      fireEvent.click(await screen.findByTestId('pull-up-control'));
      fireEvent.click(await screen.findByTestId('job-card-r1'));
      fireEvent.click(await screen.findByTestId('job-detail-place-bid'));
      const price = await screen.findByRole('textbox', {
        name: `Your total price for the job (${currency})`,
      });
      fireEvent.change(price, { target: { value: '150.50' } });
      fireEvent.click(screen.getByRole('button', { name: '30 min', exact: true }));
      fireEvent.click(screen.getByRole('button', { name: 'Send Offer', exact: true }));
      await waitFor(() =>
        expect(
          mock.history.post.filter((request) => request.url === '/v1/provider/bids'),
        ).toHaveLength(1),
      );
      const sent = mock.history.post.find((request) => request.url === '/v1/provider/bids');
      expect(JSON.parse(sent!.data)).toMatchObject({
        amountDecimal: '150.50',
        currency,
        pricingType: 'FIXED',
      });
    },
  );

  it.each([
    ['WORK_AREA_REVIEW_REQUIRED', 'Review work area', '/provider/profile/work-area'],
    ['ACTIVE_BID_EXISTS', 'My bids', '/provider/bids'],
  ])(
    'handles %s with the right recovery route and retains the quote',
    async (reason, action, href) => {
      localStorage.setItem('hsm.lang', 'en');
      mockBaseFlow();
      mock
        .onPost('/v1/provider/bids')
        .reply(409, { error: { code: 'CONFLICT', details: { reason } } });
      renderProvider();
      fireEvent.click(await screen.findByTestId('pull-up-control'));
      fireEvent.click(await screen.findByTestId('job-card-r1'));
      fireEvent.click(await screen.findByTestId('job-detail-place-bid'));
      fireEvent.click(await screen.findByRole('radio', { name: 'Hourly rate' }));
      await waitFor(() => expect(screen.getByText('Estimated work duration')).toBeVisible());
      const price = screen.getByRole('textbox', { name: 'Your hourly rate (SAR)' });
      fireEvent.change(price, { target: { value: '0' } });
      fireEvent.blur(price);
      fireEvent.click(screen.getByRole('button', { name: '2 hours' }));
      const submit = screen.getByRole('button', { name: 'Send Offer' });
      expect(submit).toBeDisabled();
      expect(screen.getByText(/Enter an amount/)).toBeVisible();
      fireEvent.change(price, { target: { value: '١٢٫٥٠' } });
      fireEvent.click(submit);
      expect(await screen.findByRole('link', { name: action })).toHaveAttribute('href', href);
      expect(submit).toBeDisabled();
      expect(price).toHaveValue('١٢٫٥٠');
      expect(screen.queryByText(/Offer sent/)).toBeNull();
      const posts = mock.history.post.filter((req) => req.url === '/v1/provider/bids');
      expect(posts).toHaveLength(1);
      expect(JSON.parse(posts[0].data)).toMatchObject({
        amountDecimal: '12.50',
        pricingType: 'HOURLY',
        responseTimeMinutes: 120,
      });
    },
  );

  it('does not silently price a request from an older API in SAR when quote metadata is absent', async () => {
    mockBaseFlow();
    mock.onGet('/v1/provider/available-requests').reply(200, {
      items: [{ ...SAMPLE_AVAILABLE_REQUEST, currency: undefined, amountScale: undefined }],
      nextCursor: null,
    });
    renderProvider();
    fireEvent.click(await screen.findByTestId('pull-up-control'));
    fireEvent.click(await screen.findByTestId('job-card-r1'));
    fireEvent.click(await screen.findByTestId('job-detail-place-bid'));
    expect(
      await screen.findByText(/Quote currency is unavailable for this request/),
    ).toHaveAttribute('role', 'alert');
    expect(screen.getByRole('button', { name: 'Send Offer', exact: true })).toBeDisabled();
    expect(mock.history.post.filter((request) => request.url === '/v1/provider/bids')).toHaveLength(
      0,
    );
  });

  it('clicking a bottom-sheet card opens the JobDetailOverlay with the request copy', async () => {
    mockBaseFlow();
    renderProvider();

    // Open the bottom sheet first; the cards live inside it.
    const dragHandle = await screen.findByRole('button', {
      name: /pull up to see requests|اسحب للأعلى لرؤية الطلبات/i,
    });
    fireEvent.click(dragHandle);

    // The card uses role=button + aria-label = service name (English).
    const card = await screen.findByTestId('job-card-r1');
    fireEvent.click(card);

    // Overlay mounts with the request's service + description.
    const overlay = await screen.findByTestId('job-detail-overlay');
    expect(overlay).toHaveTextContent('Plumbing');
    expect(overlay).toHaveTextContent('Pipe leak under kitchen sink');
    // The BiddingModal must NOT yet be open — overlay sits between
    // feed and bidding.
    expect(screen.queryByText(/submit offer|تقديم عرض/i)).toBeNull();
  });

  it('clicking the marker popup CTA opens the JobDetailOverlay (NOT the BiddingModal directly)', async () => {
    mockBaseFlow();
    renderProvider();

    // The mocked react-leaflet Popup renders its children eagerly
    // (no open-on-click affordance under the test stub), so the CTA
    // is reachable directly.
    const popupCta = await screen.findByRole('button', { name: /place bid|قدم عرض/i });
    fireEvent.click(popupCta);

    expect(await screen.findByTestId('job-detail-overlay')).toBeInTheDocument();
    expect(screen.queryByText(/submit offer|تقديم عرض/i)).toBeNull();
  });

  it('the overlay\'s "Place Bid" CTA closes the overlay and opens the BiddingModal', async () => {
    mockBaseFlow();
    renderProvider();

    const popupCta = await screen.findByRole('button', { name: /place bid|قدم عرض/i });
    fireEvent.click(popupCta);

    // Overlay open.
    const overlayBidBtn = await screen.findByTestId('job-detail-place-bid');
    fireEvent.click(overlayBidBtn);

    // Overlay closed AND BiddingModal mounted (its title is "Submit Offer").
    await waitFor(() => expect(screen.queryByTestId('job-detail-overlay')).toBeNull());
    expect(screen.getByText(/submit offer|تقديم عرض/i)).toBeInTheDocument();
    // R14 — the offer form no longer shows a "Budget:" note with nothing
    // after it; the seeker never states a budget.
    expect(document.body.textContent).not.toMatch(/Budget|ميزانية/i);
  });

  it('hides budget and blank seeker tiles and explicitly labels unavailable distance', async () => {
    mockBaseFlow();
    renderProvider();

    // Open overlay via the popup CTA so we land in the overlay context.
    const popupCta = await screen.findByRole('button', { name: /place bid|قدم عرض/i });
    fireEvent.click(popupCta);

    const overlay = await screen.findByTestId('job-detail-overlay');
    expect(overlay).toHaveTextContent(/Distance unavailable|المسافة غير متاحة/);
    expect(overlay).not.toHaveTextContent(/\b0 km/);
    expect(overlay.textContent).not.toMatch(/Budget|الميزانية/i);
    expect(overlay.textContent).not.toMatch(/\bSeeker\b|صاحب الطلب/i);
  });

  it('the overlay close button dismisses without opening the BiddingModal', async () => {
    mockBaseFlow();
    renderProvider();

    const popupCta = await screen.findByRole('button', { name: /place bid|قدم عرض/i });
    fireEvent.click(popupCta);

    const closeBtn = await screen.findByTestId('job-detail-close');
    fireEvent.click(closeBtn);

    await waitFor(() => expect(screen.queryByTestId('job-detail-overlay')).toBeNull());
    expect(screen.queryByText(/submit offer|تقديم عرض/i)).toBeNull();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Sprint 7.0 — Live Jobs floating job-count badge + new-job toast.
// The badge that sits inside the "Pull up to see requests" pill should
// reflect what the operator will see when they pull the bottom sheet
// up — i.e. activeReqs after the all/pending/bidding filter is
// applied. The earlier shape rendered the count of `pending` rows
// regardless of filter, which drifted from the sheet contents.
// ─────────────────────────────────────────────────────────────────────────────

describe('ProviderApp — Sprint 7.0 floating job-count badge', () => {
  it('badge reflects filteredReqs.length, not activeReqs pending count', async () => {
    mock.onGet('/v1/auth/session').reply(200, MOCK_ME);
    mock.onGet('/v1/me/provider/profile').reply(200, { profile: MOCK_PROFILE });
    // Two pending, one bidding — under filter='all' the badge must
    // show 3 (the bottom-sheet card count), NOT 2 (the pending count).
    mock.onGet('/v1/provider/available-requests').reply(200, {
      items: [
        { ...SAMPLE_AVAILABLE_REQUEST, id: 'r1' },
        { ...SAMPLE_AVAILABLE_REQUEST, id: 'r2' },
        { ...SAMPLE_AVAILABLE_REQUEST, id: 'r3', bidsCount: 2 },
      ],
      nextCursor: null,
    });

    renderProvider();

    // findByTestId resolves on first render — when filteredReqs is
    // still empty (the feed hasn't landed). Wait for the data to
    // settle before asserting.
    const badge = await screen.findByTestId('job-count-badge');
    await waitFor(() => expect(badge.textContent?.trim()).toBe('3'));
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Sprint 7.13 — the floating "pull up" control must never cover a
// primary action. It sits at z-[1000] (above Leaflet popups), which is
// ABOVE the detail overlay / bidding modal (z-40); so it has to be
// hidden whenever a blocking surface is open, or it floats over the
// request detail and covers the Place Bid CTA.
// ─────────────────────────────────────────────────────────────────────────────

describe('ProviderApp — Sprint 7.13 pull-up control does not cover Place Bid', () => {
  function mockBaseFlow() {
    mock.onGet('/v1/auth/session').reply(200, MOCK_ME);
    mock.onGet('/v1/me/provider/profile').reply(200, { profile: MOCK_PROFILE });
    mock.onGet('/v1/provider/available-requests').reply(200, {
      items: [SAMPLE_AVAILABLE_REQUEST],
      nextCursor: null,
    });
  }

  it('shows the pull-up control when the map is idle (no overlay open)', async () => {
    mockBaseFlow();
    renderProvider();
    expect(await screen.findByTestId('pull-up-control')).toBeInTheDocument();
  });

  it('hides the pull-up control when the bottom sheet is open', async () => {
    mockBaseFlow();
    renderProvider();
    const control = await screen.findByTestId('pull-up-control');
    fireEvent.click(control);
    await waitFor(() => expect(screen.queryByTestId('pull-up-control')).toBeNull());
  });

  it('hides the pull-up control when the request-detail overlay is open', async () => {
    mockBaseFlow();
    renderProvider();
    // Open the detail overlay via the marker popup CTA.
    const popupCta = await screen.findByRole('button', { name: /place bid|قدم عرض/i });
    fireEvent.click(popupCta);
    await screen.findByTestId('job-detail-overlay');
    expect(screen.queryByTestId('pull-up-control')).toBeNull();
  });

  it('hides the pull-up control when the bidding modal is open, keeping Place Bid usable', async () => {
    mockBaseFlow();
    renderProvider();
    const popupCta = await screen.findByRole('button', { name: /place bid|قدم عرض/i });
    fireEvent.click(popupCta);
    // The overlay's Place Bid CTA is reachable (not covered) and opens
    // the bidding modal.
    const overlayBidBtn = await screen.findByTestId('job-detail-place-bid');
    fireEvent.click(overlayBidBtn);
    await screen.findByText(/submit offer|تقديم عرض/i);
    expect(screen.queryByTestId('pull-up-control')).toBeNull();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Sprint 7.0 — "New job nearby" toast (cache-subscribe pattern).
// LiveJobsScreen tracks the previously-seen request ids and fires a
// success toast whenever the next available-requests refetch lands an
// id that wasn't in the prior set. The first successful fetch is the
// initial baseline and must NOT toast. (`toast` is mocked at the top
// of this file alongside the other module-scope mocks.)
// ─────────────────────────────────────────────────────────────────────────────

describe('ProviderApp — Sprint 7.0 new-job toast', () => {
  beforeEach(() => {
    (toast.success as unknown as { mockClear: () => void }).mockClear();
  });

  it('does NOT toast on the initial available-requests fetch', async () => {
    mock.onGet('/v1/auth/session').reply(200, MOCK_ME);
    mock.onGet('/v1/me/provider/profile').reply(200, { profile: MOCK_PROFILE });
    mock.onGet('/v1/provider/available-requests').reply(200, {
      items: [SAMPLE_AVAILABLE_REQUEST],
      nextCursor: null,
    });

    renderProvider();

    // Wait for the feed to settle.
    await screen.findByTestId('leaflet-marker');
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('toasts when a refetch lands a new request id', async () => {
    mock.onGet('/v1/auth/session').reply(200, MOCK_ME);
    mock.onGet('/v1/me/provider/profile').reply(200, { profile: MOCK_PROFILE });
    // First fetch: r1 only. Second fetch (same endpoint, different
    // payload): r1 + r2. The second response is what
    // queryClient.refetchQueries lands.
    let call = 0;
    mock.onGet('/v1/provider/available-requests').reply(() => {
      call += 1;
      if (call === 1) {
        return [200, { items: [SAMPLE_AVAILABLE_REQUEST], nextCursor: null }];
      }
      return [
        200,
        {
          items: [
            SAMPLE_AVAILABLE_REQUEST,
            {
              ...SAMPLE_AVAILABLE_REQUEST,
              id: 'r2',
              location: { ...SAMPLE_AVAILABLE_REQUEST.location, lat: 24.8112, lng: 46.6298 },
            },
          ],
          nextCursor: null,
        },
      ];
    });

    renderProvider();

    // First fetch settles — baseline established, no toast.
    await waitFor(() => expect(screen.getAllByTestId('leaflet-marker')).toHaveLength(1));
    expect(toast.success).not.toHaveBeenCalled();

    // Force a refetch via the queryClient. The provider feed key uses
    // the canonical `providerQueryKeys.availableRequests.list({})`
    // shape — refetching the root invalidates every variant.
    await qc.refetchQueries({ queryKey: ['provider', 'available-requests'] });

    await waitFor(() => expect(screen.getAllByTestId('leaflet-marker')).toHaveLength(2));
    expect(toast.success).toHaveBeenCalledWith('New job nearby!');
  });
});

describe('ProviderApp — complete available request history', () => {
  beforeEach(() => {
    vi.mocked(toast.success).mockClear();
  });

  it('keeps results open when the first click precedes passive mount effects', async () => {
    qc.setQueryData(providerQueryKeys.profile.get(), { profile: MOCK_PROFILE });
    mock.onGet('/v1/provider/available-requests').reply(200, {
      items: [SAMPLE_AVAILABLE_REQUEST],
      nextCursor: null,
    });
    function OpenResultsOnMount() {
      // Reproduce a click as soon as the enabled control is committed, before
      // the screen's passive effects run. No second click may be needed.
      useLayoutEffect(() => {
        fireEvent.click(screen.getByTestId('pull-up-control'));
      }, []);
      return <LiveJobsScreen />;
    }
    render(
      <MemoryRouter>
        <QueryClientProvider client={qc}>
          <LanguageProvider>
            <OpenResultsOnMount />
          </LanguageProvider>
        </QueryClientProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByTestId('job-card-r1')).toBeInTheDocument();
    expect(screen.queryByTestId('pull-up-control')).toBeNull();
    expect(screen.getByTestId('provider-requests-end')).toHaveTextContent(
      'All available requests shown',
    );
    expect(toast.success).not.toHaveBeenCalled();
  });

  it.each(['en', 'ar'] as const)(
    'loads the 21st request with retry, focus and terminal proof in %s',
    async (lang) => {
      localStorage.setItem('hsm.lang', lang);
      mock.onGet('/v1/auth/session').reply(200, MOCK_ME);
      mock.onGet('/v1/me/provider/profile').reply(200, { profile: MOCK_PROFILE });
      const first = Array.from({ length: 20 }, (_, i) => ({
        ...SAMPLE_AVAILABLE_REQUEST,
        id: `paged-${i}`,
      }));
      let attempts = 0;
      mock.onGet('/v1/provider/available-requests').reply(({ params }) => {
        if (!params.cursor) return [200, { items: first, nextCursor: 'scan-20' }];
        attempts += 1;
        return attempts === 1
          ? [503, {}]
          : [200, { items: [{ ...SAMPLE_AVAILABLE_REQUEST, id: 'paged-20' }], nextCursor: null }];
      });
      renderProvider();
      fireEvent.click(await screen.findByTestId('pull-up-control'));
      await waitFor(() => expect(screen.getAllByTestId(/^job-card-paged-/)).toHaveLength(20));
      expect(screen.getByTestId('provider-requests-count')).toHaveTextContent('20');
      fireEvent.click(screen.getByTestId('provider-requests-load-more'));
      await screen.findByRole('alert');
      expect(screen.getAllByTestId(/^job-card-paged-/)).toHaveLength(20);
      expect(screen.queryByTestId('provider-requests-end')).toBeNull();
      const retry = screen.getByTestId('provider-requests-load-more');
      expect(retry).toHaveTextContent(lang === 'ar' ? 'إعادة المحاولة' : 'Try again');
      fireEvent.click(retry);
      await waitFor(() => expect(screen.getAllByTestId(/^job-card-paged-/)).toHaveLength(21));
      await waitFor(() => expect(screen.getByTestId('job-card-paged-20')).toHaveFocus());
      expect(screen.getByTestId('provider-requests-end')).toHaveTextContent(
        lang === 'ar' ? 'تم عرض كل الطلبات المتاحة' : 'All available requests shown',
      );
      expect(screen.queryByTestId('provider-requests-load-more')).toBeNull();
      expect(screen.getByTestId('provider-requests-count')).toHaveTextContent('21');
      expect(toast.success).not.toHaveBeenCalled();
      expect(
        mock.history.get
          .filter((r) => r.url === '/v1/provider/available-requests')
          .map((r) => r.params.cursor),
      ).toEqual([undefined, 'scan-20', 'scan-20']);
    },
  );

  it('keeps an empty scan page actionable until the server reaches the actual end', async () => {
    mock.onGet('/v1/auth/session').reply(200, MOCK_ME);
    mock.onGet('/v1/me/provider/profile').reply(200, { profile: MOCK_PROFILE });
    mock
      .onGet('/v1/provider/available-requests')
      .reply(({ params }) =>
        params.cursor
          ? [200, { items: [SAMPLE_AVAILABLE_REQUEST], nextCursor: null }]
          : [200, { items: [], nextCursor: 'scan-without-match' }],
      );
    renderProvider();
    fireEvent.click(await screen.findByTestId('pull-up-control'));
    await screen.findByText('No matching jobs in the loaded results. Load more to continue.');
    expect(screen.queryByText('No jobs right now')).toBeNull();
    expect(screen.queryByTestId('provider-requests-end')).toBeNull();
    fireEvent.click(screen.getByTestId('provider-requests-load-more'));
    await screen.findByTestId('job-card-r1');
    expect(screen.getByTestId('provider-requests-end')).toHaveTextContent(
      'All available requests shown',
    );
    expect(toast.success).not.toHaveBeenCalled();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Sprint 7.14 — the provider notifications drawer must stay INSIDE the
// provider app shell (430px phone frame), not escape to the full browser
// viewport. The regression guard asserts the panel is `absolute`
// (bounded by the now-`relative` shell root) and never `fixed`.
// ─────────────────────────────────────────────────────────────────────────────
describe('ProviderApp — Sprint 7.14 notifications drawer bounds', () => {
  function mockBase() {
    mock.onGet('/v1/auth/session').reply(200, MOCK_ME);
    mock.onGet('/v1/me/provider/profile').reply(200, { profile: MOCK_PROFILE });
    mock.onGet('/v1/me/notifications').reply(200, { items: [], nextCursor: null });
    mock.onGet('/v1/me/notifications/unread-count').reply(200, { count: 0 });
    mock.onPost('/v1/me/notifications/read-all').reply(200, { updated: 0 });
  }

  it('opens the drawer with shell-bounded (absolute, not fixed) positioning', async () => {
    mockBase();
    renderProvider();
    await openProfileTab();
    fireEvent.click(await screen.findByRole('button', { name: /open notifications/i }));
    const dialog = await screen.findByRole('dialog', { name: /notifications|الإشعارات/i });
    // The panel must be absolutely positioned within the shell — never
    // fixed against the viewport (that's the bug this fixes).
    expect(dialog.className).toContain('absolute');
    expect(dialog.className).not.toContain('fixed');
  });

  it('closes the drawer via the close button', async () => {
    mockBase();
    renderProvider();
    await openProfileTab();
    fireEvent.click(await screen.findByRole('button', { name: /open notifications/i }));
    await screen.findByRole('dialog', { name: /notifications|الإشعارات/i });
    fireEvent.click(screen.getByRole('button', { name: /^close$/i }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: /notifications|الإشعارات/i })).toBeNull(),
    );
  });
});
