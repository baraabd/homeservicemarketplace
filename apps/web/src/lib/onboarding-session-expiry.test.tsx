import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import type { QueryClient } from '@tanstack/react-query';
import MockAdapter from 'axios-mock-adapter';
import { useEffect } from 'react';
import {
  MemoryRouter,
  Route,
  Routes,
  useLocation,
  useNavigate,
  type NavigateFunction,
} from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from './api';
import * as authApi from './auth-api';
import { AuthProvider, createAuthQueryClient, useAuth } from './auth-provider';
import { AUTH_BOUNDARY_KEY, authRequestScope, recordVerifiedLogin } from './auth-session-boundary';
import { GuestOnly, RequireAuth } from './route-guards';

vi.mock('./realtime/use-realtime-socket', () => ({ useRealtimeSocket: () => undefined }));
vi.mock('./realtime/notification-arrival-watcher', () => ({
  useNotificationArrivalWatcher: () => undefined,
}));

const PROVIDER = {
  id: 'provider-expiry-test',
  email: 'provider@example.test',
  firstName: 'Provider',
  lastName: 'Test',
  status: 'ACTIVE' as const,
  emailVerifiedAt: '2026-12-01T00:00:00.000Z',
  mfaEnabled: false,
  roles: ['provider' as const],
};
const HUB_PATH = '/v1/me/provider/onboarding/hub';
const DEEP_LINK = '/provider/onboarding/WORK_AREA?from=review#map';
const PRIVATE_QUERY = ['provider', 'onboarding', 'private-draft'];

let mock: MockAdapter;
let client: QueryClient;
let currentAuth: ReturnType<typeof useAuth> | undefined;
let navigate: NavigateFunction;

function AuthProbe() {
  const auth = useAuth();
  const navigateTo = useNavigate();
  const location = useLocation();
  useEffect(() => {
    currentAuth = auth;
    navigate = navigateTo;
  }, [auth, navigateTo]);
  return (
    <>
      <div data-testid="identity">{auth.user?.id ?? 'guest'}</div>
      <div data-testid="expired">{String(auth.sessionExpired)}</div>
      <div data-testid="pathname">{location.pathname}</div>
      <div data-testid="search">{location.search}</div>
      <div data-testid="hash">{location.hash}</div>
      <div data-testid="state-return-to">
        {(location.state as { returnTo?: string } | null)?.returnTo ?? ''}
      </div>
    </>
  );
}

function renderApp(path = DEEP_LINK) {
  return render(
    <AuthProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <AuthProbe />
        <Routes>
          <Route element={<GuestOnly />}>
            <Route path="/login" element={<div data-testid="login">Sign in</div>} />
            <Route
              path="/provider/session-expired"
              element={<div data-testid="public-recovery">Sign in again</div>}
            />
          </Route>
          <Route element={<RequireAuth />}>
            <Route
              path="/provider/onboarding/*"
              element={<div data-testid="private-onboarding">Private application</div>}
            />
            <Route
              path="/provider/onboarding-unrelated"
              element={<div data-testid="private-other">Another provider page</div>}
            />
          </Route>
        </Routes>
      </MemoryRouter>
    </AuthProvider>,
  );
}

async function expireAuthenticatedOnboarding() {
  await screen.findByTestId('private-onboarding');
  client.setQueryData(PRIVATE_QUERY, { ownerId: PROVIDER.id, privateNote: 'Do not retain' });
  await act(async () => {
    await api.get(HUB_PATH).catch(() => undefined);
  });
  await screen.findByTestId('public-recovery');
}

beforeEach(() => {
  currentAuth = undefined;
  mock = new MockAdapter(api);
  client = createAuthQueryClient();
  document.cookie = 'hsm_csrf=synthetic-expiry-test;path=/';
  mock.onGet('/v1/auth/session').reply(200, PROVIDER);
  mock.onPost('/v1/auth/refresh').reply(200);
  mock.onGet(HUB_PATH).reply(401, { error: { code: 'AUTH_TOKEN_EXPIRED' } });
});

afterEach(() => {
  cleanup();
  client.clear();
  mock.restore();
  document.cookie = 'hsm_csrf=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/';
});

describe('onboarding session recovery after the authenticated session ends', () => {
  it('does not let an earlier anonymous result expire a newly established account', async () => {
    renderApp();
    await screen.findByTestId('private-onboarding');
    let resolve!: (session: null) => void;
    const pending = new Promise<null>((done) => {
      resolve = done;
    });
    const read = vi.spyOn(authApi, 'getSession').mockReturnValueOnce(pending);
    const refetch = client.refetchQueries({ queryKey: ['auth', 'me'], exact: true });
    try {
      await waitFor(() => expect(read).toHaveBeenCalledOnce());
      const replacement = { ...PROVIDER, id: 'replacement-provider' };
      await act(async () => {
        recordVerifiedLogin();
        client.setQueryData(['auth', 'me'], replacement);
        client.setQueryData(PRIVATE_QUERY, { ownerId: replacement.id });
        resolve(null);
        await refetch;
      });
      expect(client.getQueryData(['auth', 'me'])).toEqual(replacement);
      await waitFor(() => expect(screen.getByTestId('identity')).toHaveTextContent(replacement.id));
      expect(screen.getByTestId('expired')).toHaveTextContent('false');
      expect(client.getQueryData(PRIVATE_QUERY)).toEqual({ ownerId: replacement.id });
      expect(screen.queryByTestId('public-recovery')).not.toBeInTheDocument();
    } finally {
      read.mockRestore();
    }
  });

  it('purges private state when all session cookies disappear and discovery returns anonymous', async () => {
    renderApp();
    await screen.findByTestId('private-onboarding');
    client.setQueryData(PRIVATE_QUERY, { ownerId: PROVIDER.id, privateNote: 'Do not retain' });
    const before = authRequestScope();
    const cookieRead = vi.spyOn(document, 'cookie', 'get').mockReturnValue('');
    mock.onGet('/v1/auth/session').reply(200, null);
    try {
      await act(async () => {
        await client.refetchQueries({ queryKey: ['auth', 'me'], exact: true });
      });
      await screen.findByTestId('public-recovery');
      expect(screen.getByTestId('identity')).toHaveTextContent('guest');
      expect(screen.getByTestId('expired')).toHaveTextContent('true');
      expect(client.getQueryData(PRIVATE_QUERY)).toBeUndefined();
      expect(authRequestScope()).not.toBe(before);
      expect(mock.history.post).toHaveLength(0);
    } finally {
      cookieRead.mockRestore();
    }
  });

  it('purges private state after one refresh and retry, then preserves the full task destination', async () => {
    renderApp();
    await expireAuthenticatedOnboarding();

    expect(screen.queryByTestId('private-onboarding')).not.toBeInTheDocument();
    expect(screen.getByTestId('identity')).toHaveTextContent('guest');
    expect(screen.getByTestId('expired')).toHaveTextContent('true');
    expect(client.getQueryData(['auth', 'me'])).toBeNull();
    expect(client.getQueryData(PRIVATE_QUERY)).toBeUndefined();
    expect(screen.getByTestId('pathname')).toHaveTextContent('/provider/session-expired');
    expect(
      new URLSearchParams(screen.getByTestId('search').textContent ?? '').get('returnTo'),
    ).toBe(DEEP_LINK);
    expect(mock.history.get.filter((request) => request.url === HUB_PATH)).toHaveLength(2);
    expect(mock.history.post.filter((request) => request.url === '/v1/auth/refresh')).toHaveLength(
      1,
    );
  });

  it('sends an initially anonymous visitor to ordinary login, even after a terminal retry401', async () => {
    mock.onGet('/v1/auth/session').reply(401);
    renderApp();

    await screen.findByTestId('login');
    expect(screen.queryByTestId('public-recovery')).not.toBeInTheDocument();
    expect(screen.getByTestId('expired')).toHaveTextContent('false');
    expect(screen.getByTestId('state-return-to')).toHaveTextContent(DEEP_LINK);
  });

  it.each([204, 503])(
    'keeps explicit logout on the ordinary login path (HTTP %i)',
    async (status) => {
      mock.onPost('/v1/auth/logout').reply(status);
      renderApp();
      await screen.findByTestId('private-onboarding');

      await act(async () => {
        await currentAuth!.logout();
      });

      await screen.findByTestId('login');
      expect(screen.queryByTestId('public-recovery')).not.toBeInTheDocument();
      expect(screen.getByTestId('expired')).toHaveTextContent('false');
      expect(screen.getByTestId('state-return-to')).toHaveTextContent(DEEP_LINK);
    },
  );

  it('clears the expiry marker after verified sign-in and returns to the original task', async () => {
    mock.onPost('/v1/auth/verify-otp').reply(200);
    renderApp();
    await expireAuthenticatedOnboarding();

    await act(async () => {
      await navigate(`/login?returnTo=${encodeURIComponent(DEEP_LINK)}`);
    });
    await screen.findByTestId('login');
    await act(async () => {
      await currentAuth!.verifyOtp('synthetic-challenge', '123456');
    });

    await screen.findByTestId('private-onboarding');
    expect(screen.getByTestId('identity')).toHaveTextContent(PROVIDER.id);
    expect(screen.getByTestId('expired')).toHaveTextContent('false');
    expect(screen.getByTestId('pathname')).toHaveTextContent('/provider/onboarding/WORK_AREA');
    expect(screen.getByTestId('search')).toHaveTextContent('?from=review');
    expect(screen.getByTestId('hash')).toHaveTextContent('#map');
    expect(client.getQueryData(PRIVATE_QUERY)).toBeUndefined();
  });

  it('does not classify a similarly prefixed protected route as onboarding recovery', async () => {
    renderApp('/provider/onboarding-unrelated?tab=work');
    await screen.findByTestId('private-other');
    await act(async () => {
      await api.get(HUB_PATH).catch(() => undefined);
    });

    await screen.findByTestId('login');
    expect(screen.queryByTestId('public-recovery')).not.toBeInTheDocument();
    expect(screen.getByTestId('state-return-to')).toHaveTextContent(
      '/provider/onboarding-unrelated?tab=work',
    );
  });

  it('clears the expiry marker when credentials are reset', async () => {
    renderApp();
    await expireAuthenticatedOnboarding();
    await act(async () => {
      window.dispatchEvent(new Event('auth:credentials-reset'));
    });
    await waitFor(() => expect(screen.getByTestId('expired')).toHaveTextContent('false'));
    await act(async () => {
      await navigate(DEEP_LINK);
    });

    await screen.findByTestId('login');
    expect(screen.queryByTestId('public-recovery')).not.toBeInTheDocument();
    expect(client.getQueryData(PRIVATE_QUERY)).toBeUndefined();
  });

  it('clears expiry on a peer identity change and accepts only the freshly verified server identity', async () => {
    renderApp();
    await expireAuthenticatedOnboarding();
    const newProvider = { ...PROVIDER, id: 'different-provider', email: 'second@example.test' };
    mock.onGet('/v1/auth/session').reply(200, newProvider);

    await act(async () => {
      recordVerifiedLogin();
      window.dispatchEvent(new StorageEvent('storage', { key: AUTH_BOUNDARY_KEY }));
    });

    await screen.findByTestId('private-onboarding');
    expect(screen.getByTestId('identity')).toHaveTextContent('different-provider');
    expect(screen.getByTestId('expired')).toHaveTextContent('false');
    expect(client.getQueryData(PRIVATE_QUERY)).toBeUndefined();
  });
});
