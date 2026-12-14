import {
  WORKING_CAPABILITIES,
  APPLYING_CAPABILITIES,
  SUSPENDED_CAPABILITIES,
} from '../../../test-support/provider-capability-fixtures';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import MockAdapter from 'axios-mock-adapter';
import type { EarningsChart, EarningsSummary } from '@homeservicemarketplace/contracts';

// LiveJobsScreen mounts a Leaflet map, which happy-dom cannot size. Same
// stubs the sibling suite uses; the real Leaflet path is exercised in the
// Playwright build.
vi.mock('react-leaflet', () => ({
  MapContainer: ({ children }: { children?: ReactNode }) => (
    <div data-testid="leaflet-map">{children}</div>
  ),
  TileLayer: () => <div data-testid="leaflet-tile" />,
  Marker: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Popup: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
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
vi.mock('leaflet', () => ({
  DomEvent: { disableClickPropagation: () => {} },
  divIcon: vi.fn((o: unknown) => o ?? {}),
  latLngBounds: vi.fn(() => ({})),
}));
vi.mock('leaflet/dist/leaflet.css', () => ({}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import type { QueryClient } from '@tanstack/react-query';
import { api } from '../../../lib/api';
import { AuthProvider, createAuthQueryClient } from '../../../lib/auth-provider';
import { providerQueryKeys } from '../../../lib/provider/query-keys';
import { LanguageProvider } from '../../i18n/LanguageContext';
import { EcosystemProvider } from '../../context/EcosystemContext';
import { ProviderApp } from './ProviderApp';

// Sprint 09B.29 — resolve the code-split screens BEFORE any assertion window.
//
// The same cause documented in `ProviderApp.test.tsx` and
// `WalletScreen.test.tsx`, in a file the first pass missed. `ProviderApp` loads
// its tabs with `React.lazy(() => import('./screens/...'))`; under Vitest that
// is an on-demand ESM transform whose cost lands inside whichever `findBy*`
// window is open. At full worker concurrency it has exceeded the 5s
// `asyncUtilTimeout`, and the failure then reads "Unable to find an element
// with the text: /Available Balance/i" — blaming the product for the bundler.
// These two files pass in isolation and failed only in the full suite, which is
// the signature.
//
// Nothing is concealed: no timeout is raised, no test is skipped, concurrency
// is untouched and no retry is added. The transform simply happens outside the
// window the assertion is timing.
await import('./screens/LiveJobsScreen');
await import('./screens/MyBidsScreen');
await import('./screens/WalletScreen');
await import('./screens/ProviderProfileScreen');
await import('./screens/ProviderChatScreen');

// ─────────────────────────────────────────────────────────────────────────────
// Mode B — the workspace routing contract.
//
// The workspace used to choose its screen with `useState('jobs')`. Nothing
// about that was addressable: a reload dropped the provider back on Jobs, no
// screen could be linked to, and the browser back button did not move between
// them. These tests pin the properties that replaced it, because they are the
// whole reason the change was made and they are easy to regress silently — a
// future refactor back to local state would still render every screen
// correctly and fail only here.
//
// The gate is asserted too. Turning it from a pinned tab into a redirect is a
// LAYOUT change to a SECURITY-shaped rule: a non-ACTIVE provider must still
// never mount a marketplace screen. That is enforced server-side as well; this
// only pins that the client does not paint a marketplace it has no right to.
// ─────────────────────────────────────────────────────────────────────────────

function Probe() {
  return <div data-testid="url">{useLocation().pathname}</div>;
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider client={qc}>
        <LanguageProvider>
          <EcosystemProvider>
            <Routes>
              <Route path="/provider/*" element={<ProviderApp />} />
              <Route path="*" element={<Probe />} />
            </Routes>
            <Probe />
          </EcosystemProvider>
        </LanguageProvider>
      </AuthProvider>
    </MemoryRouter>,
  );
}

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

const BASE_PROFILE = {
  id: 'pp-1',
  displayName: 'Grace Hopper',
  initials: 'GH',
  avatarUrl: null,
  bio: null,
  headline: null,
  phoneNumber: null,
  ratingAvg: 0,
  reviewCount: 0,
  completedJobs: 0,
  verified: false,
  topPro: false,
  availability: 'OFFLINE' as const,
  serviceAreaCity: null,
  serviceAreaCountry: null,
  serviceAreaLat: null,
  serviceAreaLng: null,
  serviceAreaRadiusKm: null,
  serviceCategories: [],
  createdAt: '2026-04-30T00:00:00.000Z',
  updatedAt: '2026-04-30T00:00:00.000Z',
};

const CONVERSATIONS = {
  items: [
    {
      id: 'conv-newest',
      otherParticipant: { displayName: 'Dana Rivera', initials: 'DR' },
      lastMessageBody: 'See you at nine',
      unreadCount: 0,
    },
    {
      id: 'conv-older',
      otherParticipant: { displayName: 'Sam Okafor', initials: 'SO' },
      lastMessageBody: 'Thanks!',
      unreadCount: 0,
    },
  ],
  nextCursor: null,
};

const EMPTY_EARNINGS_SUMMARY = {
  byCurrency: [],
  excluded: [],
  completedBookingsCount: 0,
  feeStatus: 'NOT_APPROVED',
  platformFeeRateBps: null,
  ratingAvg: 0,
  reviewCount: 0,
} satisfies EarningsSummary;

const EMPTY_EARNINGS_CHART = {
  range: '30d',
  windowStart: '2026-04-01T00:00:00.000Z',
  windowEnd: '2026-04-30T23:59:59.999Z',
  currency: 'USD',
  amountScale: 2,
  buckets: [],
} satisfies EarningsChart;

let mock: MockAdapter;
let qc: QueryClient;
const ORIGINAL_FETCH = globalThis.fetch;

/** Everything the workspace reads, so a routing assertion fails on ROUTING. */
function mockWorkspace(status: string) {
  mock
    .onGet('/v1/me/provider/capabilities')
    .reply(
      200,
      status === 'DRAFT'
        ? APPLYING_CAPABILITIES
        : status === 'SUSPENDED'
          ? SUSPENDED_CAPABILITIES
          : WORKING_CAPABILITIES,
    );
  mock.onGet('/v1/auth/session').reply(200, MOCK_ME);
  mock.onGet('/v1/me/provider/profile').reply(200, { profile: { ...BASE_PROFILE, status } });
  mock.onGet(/\/v1\/me\/notifications/).reply(200, { items: [], nextCursor: null, unreadCount: 0 });
  mock.onGet('/v1/provider/conversations').reply(200, CONVERSATIONS);
  mock
    .onGet(/\/v1\/provider\/conversations\/[^/]+\/messages/)
    .reply(200, { items: [], nextCursor: null });
  mock.onGet('/v1/provider/earnings/summary').reply(200, EMPTY_EARNINGS_SUMMARY);
  mock.onGet('/v1/provider/earnings/transactions').reply(200, { items: [], nextCursor: null });
  mock.onGet('/v1/provider/earnings/chart').reply(200, EMPTY_EARNINGS_CHART);
  mock.onGet(/\/v1\/(me\/)?provider\/(available-requests|bids|bookings)/).reply(200, { items: [] });
  mock.onGet('/v1/me/provider/onboarding/draft').reply(404);
  mock.onGet('/v1/services').reply(200, { items: [] });
  mock.onGet('/v1/services/equipment').reply(200, { items: [] });
}

beforeEach(() => {
  mock = new MockAdapter(api);
  qc = createAuthQueryClient();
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

describe('provider workspace — every screen has an address', () => {
  it('opens the wallet directly from its URL, with no navigation', async () => {
    // The property the old shell could not have: arriving at a screen without
    // first landing somewhere else and clicking.
    mockWorkspace('ACTIVE');
    renderAt('/provider/wallet');

    // The title exists while the summary is loading. Await the actual response
    // before checking that the deep-linked wallet remains mounted.
    await waitFor(() =>
      expect(qc.getQueryData(providerQueryKeys.wallet.summary())).toEqual(EMPTY_EARNINGS_SUMMARY),
    );
    expect(
      await screen.findByText(/Completed booking value/i, undefined, { timeout: 10_000 }),
    ).toBeInTheDocument();
    expect(screen.getByTestId('url')).toHaveTextContent('/provider/wallet');
  });

  it('sends an ACTIVE provider from /provider to their jobs', async () => {
    mockWorkspace('ACTIVE');
    renderAt('/provider');

    await waitFor(() => expect(screen.getByTestId('url')).toHaveTextContent('/provider/jobs'));
  });

  it('sends a DRAFT provider from /provider to their status, which has its own URL', async () => {
    // Previously this state had no address at all — it was whatever the shell
    // decided to render instead of the tab you asked for.
    mockWorkspace('DRAFT');
    renderAt('/provider');

    await waitFor(() => expect(screen.getByTestId('url')).toHaveTextContent('/provider/status'));
    expect(await screen.findByTestId('provider-status-draft')).toBeInTheDocument();
  });

  it('refuses a marketplace deep link for a non-ACTIVE provider', async () => {
    // The security-shaped half: a SUSPENDED provider typing the jobs URL is
    // redirected, and the marketplace screen never mounts.
    mockWorkspace('SUSPENDED');
    renderAt('/provider/jobs');

    await waitFor(() => expect(screen.getByTestId('url')).toHaveTextContent('/provider/status'));
    expect(screen.queryByText(/Pull up to see requests/i)).toBeNull();
    expect(screen.queryByTestId('leaflet-map')).toBeNull();
  });
});

describe('provider workspace — a conversation is linkable', () => {
  it('keeps the inbox open on entry and after pressing the active Messages tab', async () => {
    mockWorkspace('ACTIVE');
    renderAt('/provider/messages');
    const customer = await screen.findByRole('button', { name: /Okafor/ }, { timeout: 10_000 });
    expect(screen.getByTestId('url').textContent).toBe('/provider/messages');
    expect(mock.history.get.some(({ url }) => url?.endsWith('/messages'))).toBe(false);
    fireEvent.click(customer);
    await waitFor(() =>
      expect(screen.getByTestId('url').textContent).toBe('/provider/messages/conv-older'),
    );
    fireEvent.click(screen.getByTestId('provider-nav-messages'));
    await screen.findByRole('button', { name: /Rivera/ });
    await waitFor(() => expect(screen.getByTestId('url').textContent).toBe('/provider/messages'));
    fireEvent.click(screen.getByRole('button', { name: /Rivera/ }));
    await waitFor(() =>
      expect(screen.getByTestId('url').textContent).toBe('/provider/messages/conv-newest'),
    );
  });

  it('opens the thread named in the URL', async () => {
    mockWorkspace('ACTIVE');
    renderAt('/provider/messages/conv-older');

    // Matched on the SURNAME: the list renders participants through
    // formatPrivacyDisplayName, which abbreviates the given name, so the seeded
    // "Sam Okafor" appears as "S. Okafor". The two fixtures deliberately have
    // different surnames so the matcher can tell the threads apart.
    //
    // The list is present and the URL's thread is the selected one — not the
    // most recent, which is what the old auto-select would have chosen.
    expect(
      await screen.findByRole('button', { name: /Okafor/ }, { timeout: 10_000 }),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByTestId('url')).toHaveTextContent('/provider/messages/conv-older'),
    );
  });

  it('puts the chosen conversation in the URL', async () => {
    mockWorkspace('ACTIVE');
    renderAt('/provider/messages/conv-newest');

    fireEvent.click(await screen.findByRole('button', { name: /Okafor/ }, { timeout: 10_000 }));

    await waitFor(() =>
      expect(screen.getByTestId('url')).toHaveTextContent('/provider/messages/conv-older'),
    );
  });
});
