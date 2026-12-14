import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Link, MemoryRouter, Navigate, Route, Routes, useLocation } from 'react-router';
import MockAdapter from 'axios-mock-adapter';
import type { QueryClient } from '@tanstack/react-query';
import { api } from '../../../lib/api';
import { AuthProvider, createAuthQueryClient, useAuth } from '../../../lib/auth-provider';
import { RequireAuth } from '../../../lib/route-guards';
import { providerQueryKeys } from '../../../lib/provider/query-keys';
import { PROVIDER_ONBOARDING_V2_OVERRIDE_KEY } from '../../../lib/feature-flags';
import { LanguageProvider } from '../../i18n/LanguageContext';
import { EcosystemProvider } from '../../context/EcosystemContext';
import {
  APPLYING_CAPABILITIES,
  SUBMITTED_CAPABILITIES,
  WORKING_CAPABILITIES,
} from '../../../test-support/provider-capability-fixtures';
import { ProviderApp } from './ProviderApp';

vi.mock('./screens/LiveJobsScreen', () => ({
  LiveJobsScreen: () => <div>Working marketplace</div>,
}));
vi.mock('./screens/MyBidsScreen', () => ({ MyBidsScreen: () => <div>Working bids</div> }));
vi.mock('./screens/ProviderChatScreen', () => ({
  ProviderChatScreen: () => <div>Existing conversations</div>,
}));
vi.mock('./screens/WalletScreen', () => ({ WalletScreen: () => <div>Existing earnings</div> }));
vi.mock('./screens/ProviderBookingsScreen', () => ({
  ProviderBookingsScreen: ({ canTakeNewWork }: { canTakeNewWork: boolean }) => (
    <div>Existing bookings{canTakeNewWork ? '' : ' (no new work)'}</div>
  ),
}));
vi.mock('./screens/ProviderBookingDetailScreen', () => ({
  ProviderBookingDetailScreen: () => <div>One booking</div>,
}));
vi.mock('./screens/ProviderProfileScreen', () => ({
  ProviderProfileScreen: () => <div>Profile editor</div>,
}));
vi.mock('../../features/provider-onboarding-v2/components/ProviderStatusCentreScreen', () => ({
  ProviderStatusCentreScreen: () => <div>Application status centre</div>,
}));

const CAPS = '/v1/me/provider/capabilities';
const PROFILE = '/v1/me/provider/profile';
const ME = {
  id: 'provider-user',
  email: 'provider@example.com',
  firstName: 'Ada',
  lastName: 'Lovelace',
  status: 'ACTIVE',
  roles: ['customer', 'provider'],
  emailVerifiedAt: '2026-09-15T00:00:00Z',
  mfaEnabled: false,
};
const ACTIVE_PROFILE = {
  id: 'provider-profile',
  status: 'ACTIVE',
  displayName: 'Ada Lovelace',
  initials: 'AL',
  pendingCategories: [],
  serviceCategories: [],
};
let mock: MockAdapter;
let qc: QueryClient;

function LocationProbe() {
  return (
    <>
      <div data-testid="location">{useLocation().pathname}</div>
      <Link to="/provider/activate/">Visit activation</Link>
    </>
  );
}
function LoginProbe() {
  const { verifyOtp, isAuthenticated } = useAuth();
  return isAuthenticated ? (
    <Navigate to="/provider/jobs" replace />
  ) : (
    <button onClick={() => void verifyOtp('fixture-challenge', '123456')}>Finish sign in</button>
  );
}
function renderProvider(path = '/provider/jobs') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider client={qc}>
        <LanguageProvider>
          <EcosystemProvider>
            <Routes>
              <Route path="/login" element={<LoginProbe />} />
              <Route element={<RequireAuth />}>
                <Route path="/provider/onboarding" element={<div>Complete your application</div>} />
                <Route
                  path="/provider/verification"
                  element={<div>Identity verification destination</div>}
                />
                <Route path="/provider/*" element={<ProviderApp />} />
              </Route>
            </Routes>
            <LocationProbe />
          </EcosystemProvider>
        </LanguageProvider>
      </AuthProvider>
    </MemoryRouter>,
  );
}
beforeEach(() => {
  mock = new MockAdapter(api);
  qc = createAuthQueryClient();
  window.localStorage.setItem(PROVIDER_ONBOARDING_V2_OVERRIDE_KEY, 'true');
  mock.onGet('/v1/auth/session').reply(200, ME);
  mock.onGet(PROFILE).reply(200, { profile: ACTIVE_PROFILE });
  mock.onGet(/\/v1\/me\/notifications/).reply(200, { items: [], nextCursor: null, unreadCount: 0 });
});
afterEach(() => {
  mock.restore();
  qc.clear();
  window.localStorage.clear();
});

function expectNoWorkspace() {
  expect(screen.queryByText('Working marketplace')).toBeNull();
  expect(screen.queryByText('Working bids')).toBeNull();
  expect(screen.queryByText('Existing conversations')).toBeNull();
  expect(screen.queryByText('Existing earnings')).toBeNull();
  expect(screen.queryByTestId('provider-bottom-nav')).toBeNull();
}

describe('ProviderApp — canonical access survives navigation and authentication', () => {
  it.each([
    '/provider',
    '/provider/jobs',
    '/provider/bids',
    '/provider/messages/thread-1',
    '/provider/wallet',
    '/provider/profile',
    '/provider/status',
  ])(
    'returns ACTIVE legacy status with incomplete onboarding to its tasks from %s',
    async (path) => {
      mock.onGet(CAPS).reply(200, APPLYING_CAPABILITIES);
      renderProvider(path);
      expect(await screen.findByText('Complete your application')).toBeInTheDocument();
      expect(screen.getByTestId('location')).toHaveTextContent('/provider/onboarding');
      expectNoWorkspace();
    },
  );

  it('denies the same incomplete application with V2 off', async () => {
    window.localStorage.setItem(PROVIDER_ONBOARDING_V2_OVERRIDE_KEY, 'false');
    mock.onGet(CAPS).reply(200, APPLYING_CAPABILITIES);
    renderProvider();
    expect(await screen.findByRole('button', { name: /continue onboarding/i })).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/provider/status');
    expectNoWorkspace();
  });

  it.each([
    ['PENDING_REVIEW', 'SUBMITTED', SUBMITTED_CAPABILITIES],
    ['REJECTED', 'RETURNED', APPLYING_CAPABILITIES],
  ] as const)(
    'keeps identity documents reachable for %s with V2 off using the server capability',
    async (status, onboardingState, capabilities) => {
      window.localStorage.setItem(PROVIDER_ONBOARDING_V2_OVERRIDE_KEY, 'false');
      mock.onGet(PROFILE).reply(200, {
        profile: { ...ACTIVE_PROFILE, status, onboardingState },
      });
      mock.onGet(CAPS).reply(200, capabilities);
      renderProvider('/provider/status');
      const entry = await screen.findByRole('button', { name: 'Identity documents', exact: true });
      expectNoWorkspace();
      fireEvent.click(entry);
      expect(await screen.findByText('Identity verification destination')).toBeInTheDocument();
      expect(screen.getByTestId('location')).toHaveTextContent('/provider/verification');
      expectNoWorkspace();
    },
  );

  it.each(['PENDING_REVIEW', 'REJECTED'])(
    'does not infer verification access from legacy %s status with V2 off',
    async (status) => {
      window.localStorage.setItem(PROVIDER_ONBOARDING_V2_OVERRIDE_KEY, 'false');
      mock.onGet(PROFILE).reply(200, { profile: { ...ACTIVE_PROFILE, status } });
      mock.onGet(CAPS).reply(200, {
        allowed: ['VIEW_OWN_PROFILE', 'COMPLETE_ONBOARDING'],
        capabilities: [],
        primaryReason: 'AWAITING_REVIEW',
        nextActions: ['WAIT_FOR_REVIEW'],
      });
      renderProvider('/provider/status');
      expect(
        await screen.findByTestId(`provider-status-${status.toLowerCase()}`),
      ).toBeInTheDocument();
      expect(screen.queryByTestId('provider-status-verification')).toBeNull();
      expectNoWorkspace();
    },
  );

  it.each([
    ['true', 'SUSPENDED', 'VERIFY_IDENTITY', 'Renew identity verification'],
    ['false', 'SUSPENDED', 'WAIT_FOR_REVIEW', 'Track review'],
    ['true', 'ACTIVE', 'VERIFY_IDENTITY', 'Renew identity verification'],
  ])(
    'shows the permitted renewal step for V2 %s, legacy %s, %s',
    async (flag, status, step, name) => {
      window.localStorage.setItem(PROVIDER_ONBOARDING_V2_OVERRIDE_KEY, flag);
      mock.onGet(PROFILE).reply(200, {
        profile: { ...ACTIVE_PROFILE, status, onboardingState: 'ACCEPTED' },
      });
      mock.onGet(CAPS).reply(200, {
        allowed: ['VIEW_OWN_PROFILE', 'MANAGE_VERIFICATION', 'APPEAL_DECISION'],
        capabilities: [],
        primaryReason: 'PROVIDER_SUSPENDED',
        nextActions: [step, 'APPEAL_DECISION'],
      });
      renderProvider('/provider/jobs');
      const renew = await screen.findByRole('button', { name });
      expect(screen.getByText(/does not automatically lift the suspension/i)).toBeInTheDocument();
      expect(screen.getByTestId('provider-status-support')).toBeInTheDocument();
      expect(screen.queryByText('Application status centre')).toBeNull();
      expect(screen.queryByRole('button', { name: 'Identity documents' })).toBeNull();
      expectNoWorkspace();
      fireEvent.click(renew);
      expect(await screen.findByText('Identity verification destination')).toBeInTheDocument();
      expectNoWorkspace();
    },
  );

  it.each([
    [['VIEW_OWN_PROFILE'], ['VERIFY_IDENTITY']],
    [['VIEW_OWN_PROFILE', 'MANAGE_VERIFICATION'], ['APPEAL_DECISION']],
  ])(
    'withholds renewal unless both capability and next action agree (%j)',
    async (allowed, nextActions) => {
      mock.onGet(PROFILE).reply(200, { profile: { ...ACTIVE_PROFILE, status: 'SUSPENDED' } });
      mock.onGet(CAPS).reply(200, {
        allowed,
        capabilities: [],
        primaryReason: 'PROVIDER_SUSPENDED',
        nextActions,
      });
      renderProvider('/provider/status');
      expect(await screen.findByText('Account suspended')).toBeInTheDocument();
      expect(screen.queryByTestId('provider-status-verification')).toBeNull();
      expectNoWorkspace();
    },
  );

  it('does not request a forbidden provider profile before a new customer activates', async () => {
    mock.onGet('/v1/auth/session').reply(200, { ...ME, roles: ['customer'] });
    renderProvider('/provider');
    expect(
      await screen.findByRole('button', { name: 'Activate provider account' }),
    ).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/provider/activate');
    expect(mock.history.get.filter((request) => request.url === PROFILE)).toHaveLength(0);
    expect(mock.history.get.filter((request) => request.url === CAPS)).toHaveLength(0);
  });

  it.each([200, 403, 404])(
    'never reuses cached work capabilities when the profile is absent (HTTP %s)',
    async (status) => {
      qc.setQueryData(providerQueryKeys.capabilities.get(), WORKING_CAPABILITIES);
      mock.onGet(PROFILE).reply(status, status === 200 ? { profile: null } : { code: 'NOT_FOUND' });
      renderProvider();
      expect(
        await screen.findByRole('button', { name: 'Activate provider account' }),
      ).toBeInTheDocument();
      expect(screen.getByTestId('location')).toHaveTextContent('/provider/activate');
      expect(mock.history.get.filter((request) => request.url === CAPS)).toHaveLength(0);
      expectNoWorkspace();
    },
  );

  it.each(['/provider/activate', '/provider/activate/'])(
    'keeps %s mounted while the committed upgrade waits for verified session rotation',
    async (path) => {
      mock.onGet(PROFILE).reply(403);
      mock.onGet('/v1/auth/session').reply(200, { ...ME, roles: ['customer'] });
      mock.onPost('/v1/me/provider/upgrade').reply(() => {
        mock.onGet(PROFILE).reply(200, { profile: { ...ACTIVE_PROFILE, status: 'DRAFT' } });
        return [200, { profile: { ...ACTIVE_PROFILE, status: 'DRAFT' } }];
      });
      let finishRotation!: () => void;
      mock.onPost('/v1/auth/refresh').reply(
        () =>
          new Promise((resolve) => {
            finishRotation = () => {
              mock.onGet('/v1/auth/session').reply(200, ME);
              // Role synchronization deliberately verifies the protected
              // identity endpoint after rotation; bootstrap uses /session.
              mock.onGet('/v1/auth/me').reply(200, ME);
              resolve([200, {}]);
            };
          }),
      );
      mock.onGet(CAPS).reply(403);
      renderProvider(path);
      fireEvent.click(await screen.findByRole('button', { name: 'Activate provider account' }));
      expect(await screen.findByText('Preparing your provider account')).toBeInTheDocument();
      await waitFor(() => expect(finishRotation).toBeTypeOf('function'));
      expect(screen.getByTestId('location')).toHaveTextContent('/provider/activate');
      expect(mock.history.get.filter((request) => request.url === CAPS)).toHaveLength(0);
      expectNoWorkspace();
      await act(async () => {
        finishRotation();
      });
      expect(await screen.findByText('Complete your application')).toBeInTheDocument();
      expectNoWorkspace();
    },
  );

  it('rechecks access after an activation visit instead of reusing the previous workspace decision', async () => {
    mock.onGet(CAPS).reply(200, WORKING_CAPABILITIES);
    renderProvider();
    expect(await screen.findByText('Working marketplace')).toBeInTheDocument();
    let answer!: () => void;
    mock.onGet(CAPS).reply(
      () =>
        new Promise((resolve) => {
          answer = () => resolve([200, APPLYING_CAPABILITIES]);
        }),
    );
    fireEvent.click(screen.getByRole('link', { name: 'Visit activation' }));
    await waitFor(() => expect(answer).toBeTypeOf('function'));
    expect(screen.getByTestId('provider-shell-loading')).toBeInTheDocument();
    expect(screen.queryByText('Application status centre')).toBeNull();
    expectNoWorkspace();
    await act(async () => answer());
    expect(await screen.findByText('Complete your application')).toBeInTheDocument();
    expectNoWorkspace();
  });

  it('requires a fresh capability answer before rendering a cached ACTIVE workspace', async () => {
    qc.setQueryData(providerQueryKeys.capabilities.get(), WORKING_CAPABILITIES);
    let answer!: () => void;
    mock.onGet(CAPS).reply(
      () =>
        new Promise((resolve) => {
          answer = () => resolve([200, APPLYING_CAPABILITIES]);
        }),
    );
    renderProvider();
    await waitFor(() =>
      expect(mock.history.get.some((request) => request.url === CAPS)).toBe(true),
    );
    expectNoWorkspace();
    await act(async () => {
      answer();
    });
    expect(await screen.findByText('Complete your application')).toBeInTheDocument();
    expectNoWorkspace();
  });

  it.each([403, 500])(
    'fails closed on capability HTTP %s and exposes a real retry',
    async (status) => {
      qc.setQueryData(providerQueryKeys.capabilities.get(), WORKING_CAPABILITIES);
      mock.onGet(CAPS).reply(status, { message: 'internal details must stay private' });
      renderProvider();
      expect(await screen.findByRole('alert')).toHaveTextContent('Unable to check access');
      expect(screen.queryByText('internal details must stay private')).toBeNull();
      expectNoWorkspace();
      mock.onGet(CAPS).reply(200, APPLYING_CAPABILITIES);
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      expect(await screen.findByText('Complete your application')).toBeInTheDocument();
    },
  );

  it('removes an already mounted workspace when refreshed capabilities deny access', async () => {
    mock.onGet(CAPS).reply(200, WORKING_CAPABILITIES);
    renderProvider();
    expect(await screen.findByText('Working marketplace')).toBeInTheDocument();
    mock.onGet(CAPS).reply(200, APPLYING_CAPABILITIES);
    await act(async () => {
      await qc.invalidateQueries({ queryKey: providerQueryKeys.capabilities.get() });
    });
    expect(await screen.findByText('Complete your application')).toBeInTheDocument();
    expectNoWorkspace();
  });

  it.each([403, 404])(
    'does not keep working from cached data when the profile becomes unavailable (HTTP %s)',
    async (status) => {
      mock.onGet(CAPS).reply(200, WORKING_CAPABILITIES);
      renderProvider();
      expect(await screen.findByText('Working marketplace')).toBeInTheDocument();
      mock.onGet(PROFILE).reply(status, { code: 'NOT_FOUND' });
      await act(async () => {
        await qc.invalidateQueries({ queryKey: providerQueryKeys.profile.root });
      });
      expect(await screen.findByRole('alert')).toHaveTextContent('Unable to check access');
      expectNoWorkspace();
    },
  );

  it('does not retain cached work access after session expiry and another sign in', async () => {
    mock.onGet(CAPS).reply(200, WORKING_CAPABILITIES);
    renderProvider();
    expect(await screen.findByText('Working marketplace')).toBeInTheDocument();
    act(() => {
      window.dispatchEvent(new Event('auth:session-expired'));
    });
    expect(await screen.findByRole('button', { name: 'Finish sign in' })).toBeInTheDocument();
    expect(qc.getQueryData(providerQueryKeys.capabilities.get())).toBeUndefined();
    mock.onGet(CAPS).reply(200, APPLYING_CAPABILITIES);
    mock.onPost('/v1/auth/verify-otp').reply(200, {});
    fireEvent.click(screen.getByRole('button', { name: 'Finish sign in' }));
    expect(await screen.findByText('Complete your application')).toBeInTheDocument();
    expectNoWorkspace();
  });

  it('keeps a submitted application on status despite legacy ACTIVE and preview permission', async () => {
    mock.onGet(CAPS).reply(200, {
      ...APPLYING_CAPABILITIES,
      allowed: [
        'VIEW_OWN_PROFILE',
        'EDIT_OWN_PROFILE',
        'COMPLETE_ONBOARDING',
        'MANAGE_VERIFICATION',
        'PREVIEW_MARKETPLACE',
      ],
      primaryReason: 'AWAITING_REVIEW',
      nextActions: ['WAIT_FOR_REVIEW'],
    });
    renderProvider();
    expect(await screen.findByText('Application status centre')).toBeInTheDocument();
    expectNoWorkspace();
  });

  it('does not tell a legacy ACTIVE provider that work is enabled when V2 is off', async () => {
    window.localStorage.setItem(PROVIDER_ONBOARDING_V2_OVERRIDE_KEY, 'false');
    mock.onGet(CAPS).reply(200, {
      allowed: ['VIEW_OWN_PROFILE', 'EDIT_OWN_PROFILE', 'PREVIEW_MARKETPLACE'],
      capabilities: [],
      primaryReason: 'NO_WORK_ACCESS',
      nextActions: ['WAIT_FOR_REVIEW'],
    });
    renderProvider();
    expect(await screen.findByText('Work access is not active')).toBeInTheDocument();
    expect(screen.queryByText('You can now use the Provider app.')).toBeNull();
    expectNoWorkspace();
  });

  it.each(['/provider/wallet', '/provider/messages'])(
    'preserves a restricted provider’s existing obligations at %s without offering new work',
    async (path) => {
      mock.onGet(CAPS).reply(200, {
        allowed: ['VIEW_OWN_PROFILE', 'EDIT_OWN_PROFILE', 'MANAGE_BOOKINGS', 'VIEW_EARNINGS'],
        capabilities: [],
        primaryReason: 'PROVIDER_RESTRICTED',
        nextActions: ['APPEAL_DECISION'],
      });
      renderProvider(path);
      expect(
        await screen.findByText(
          path.endsWith('wallet') ? 'Existing earnings' : 'Existing conversations',
        ),
      ).toBeInTheDocument();
      expect(screen.queryByTestId('provider-nav-jobs')).toBeNull();
      expect(screen.queryByTestId('provider-nav-bids')).toBeNull();
      expect(screen.getByTestId('provider-nav-wallet')).toBeInTheDocument();
      expect(screen.getByTestId('provider-nav-messages')).toBeInTheDocument();
    },
  );

  // ── R17-E (E-5) — existing obligations are separate from new work ──────
  const RESTRICTED = {
    allowed: ['VIEW_OWN_PROFILE', 'EDIT_OWN_PROFILE', 'MANAGE_BOOKINGS', 'VIEW_EARNINGS'],
    capabilities: [],
    primaryReason: 'PROVIDER_RESTRICTED',
    nextActions: ['APPEAL_DECISION'],
  };

  it('lands a restricted provider on their bookings, with Bookings in the bar and no marketplace', async () => {
    mock.onGet(CAPS).reply(200, RESTRICTED);
    renderProvider('/provider');
    expect(await screen.findByText('Existing bookings (no new work)')).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/provider/bookings');
    expect(screen.getByTestId('provider-nav-bookings')).toBeInTheDocument();
    expect(screen.queryByTestId('provider-nav-jobs')).toBeNull();
    expect(screen.queryByTestId('provider-nav-bids')).toBeNull();
  });

  it.each(['/provider/jobs', '/provider/bids'])(
    'sends a restricted provider away from %s to their bookings',
    async (path) => {
      mock.onGet(CAPS).reply(200, RESTRICTED);
      renderProvider(path);
      expect(await screen.findByText('Existing bookings (no new work)')).toBeInTheDocument();
      expect(screen.queryByText('Working marketplace')).toBeNull();
      expect(screen.queryByText('Working bids')).toBeNull();
    },
  );

  it('opens a booking deep link (the BOOKING_CREATED notification target) for a restricted provider', async () => {
    mock.onGet(CAPS).reply(200, RESTRICTED);
    renderProvider('/provider/bookings/bk-1');
    expect(await screen.findByText('One booking')).toBeInTheDocument();
  });

  it('a working provider reaches bookings without a sixth tab in the bar', async () => {
    mock.onGet(CAPS).reply(200, WORKING_CAPABILITIES);
    renderProvider('/provider/bookings');
    expect(await screen.findByText('Existing bookings')).toBeInTheDocument();
    expect(screen.queryByTestId('provider-nav-bookings')).toBeNull();
    expect(screen.getByTestId('provider-nav-bids')).toBeInTheDocument();
  });

  it('opens the BID_ACCEPTED notification target /provider/bids/:bidId', async () => {
    mock.onGet(CAPS).reply(200, WORKING_CAPABILITIES);
    renderProvider('/provider/bids/bid-1');
    expect(await screen.findByText('Working bids')).toBeInTheDocument();
  });

  it('keeps bookings closed to a provider whose work access lapsed (server policy: no MANAGE_BOOKINGS)', async () => {
    mock.onGet(CAPS).reply(200, {
      allowed: [
        'VIEW_OWN_PROFILE',
        'EDIT_OWN_PROFILE',
        'MANAGE_VERIFICATION',
        'PREVIEW_MARKETPLACE',
      ],
      capabilities: [],
      primaryReason: 'NO_WORK_ACCESS',
      nextActions: ['WAIT_FOR_REVIEW'],
    });
    renderProvider('/provider/bookings/bk-1');
    expect(await screen.findByText('Application status centre')).toBeInTheDocument();
    expect(screen.queryByText('One booking')).toBeNull();
    expectNoWorkspace();
  });

  it('moves an open marketplace to bookings when a refetch says the provider was restricted', async () => {
    mock.onGet(CAPS).reply(200, WORKING_CAPABILITIES);
    renderProvider('/provider/jobs');
    expect(await screen.findByText('Working marketplace')).toBeInTheDocument();
    mock.onGet(CAPS).reply(200, RESTRICTED);
    await act(async () => {
      await qc.invalidateQueries({ queryKey: providerQueryKeys.capabilities.get() });
    });
    expect(await screen.findByText('Existing bookings (no new work)')).toBeInTheDocument();
    expect(screen.queryByText('Working marketplace')).toBeNull();
  });
});
