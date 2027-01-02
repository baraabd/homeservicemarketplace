import { deviceLogoutPending, forgetSession } from '../runtime/session';
import { attachTechnicalMonitoring } from './technical/technical-monitoring';
import { attachCredentialFreeMonitoring } from './technical/technical-guest';
import { isPrimaryAdmin } from './admin/primary-admin';
import { isStaffSession } from './staff-access';
import { isTechnicalOnlySession } from './technical-access';
import { monitorQueryFailures } from './technical/technical-handled';
import {
  createContext,
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query';
import { CanceledError, isCancel, type AxiosError } from 'axios';
import type { MeResponse, OtpChallengeResponse } from '@homeservicemarketplace/contracts';
import * as authApi from './auth-api';
import { accessWindow } from './auth-access-window';
import { api, getCsrfToken } from './api';
import { clearIntendedApp } from './intended-app';
import { clearAuthSession, clearPreviousAccountData } from './auth-session-reset';
import {
  AUTH_BOUNDARY_KEY,
  authRequestScope,
  hasUnconfirmedLogout,
  isLocallySignedOut,
  recordLocalLogout,
  recordSessionEnded,
} from './auth-session-boundary';
// Keep authenticated transport, polling and renewal out of the public selector.
// Its startup must also work in workspaces with a legacy CommonJS Vite config.
const OwnerApprovalDialog = lazy(() => import('../app/features/passkeys/OwnerApprovalDialog'));
const SessionRealtime = lazy(() => import('./realtime/SessionRealtime'));

// ─── Query client factory ────────────────────────────────────────────────────
//
// Sprint 7.x — auth-aware defaults:
//   - retry: false (queries + mutations). 401/403/404 must NEVER be
//     retried inside React Query — the axios interceptor (api.ts:67)
//     already coalesces concurrent 401s into ONE /v1/auth/refresh
//     attempt and either succeeds (the failed request is retried via
//     `config._retry = true`) or dispatches `auth:session-expired` so
//     the auth-provider purges protected queries. A React Query retry
//     on top of that would only flood the network log without changing
//     the outcome. 5xx / network errors are also not retried so the UI
//     shows the safe error copy promptly instead of spinning twice.
//   - The authenticated realtime bridge owns foreground recovery. A
//     resource can still opt into a stricter check for its own permissions.
// Why a factory (not a module-level singleton):
//   The earlier design exported a single QueryClient instance for the
//   whole module. Vitest workers reuse module imports across test
//   files, so a stale /me query left over from one routing test could
//   feed `auth-provider.tsx` a phantom 200 in the next file's
//   `beforeEach` — a classic singleton-trap CI flake. Making the
//   client per-component (via `useState` below) gives every Vitest
//   render its own cache by construction, eliminating the leak class
//   without per-test `queryClient.clear()` plumbing.
export function createAuthQueryClient(): QueryClient {
  const client = new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 5 * 60 * 1000, // 5 min
        retry: false,
        refetchOnWindowFocus: false,
      },
      mutations: {
        // Do not defer writes (especially bookings, payments or deletion)
        // for automatic replay on reconnect. The API client fails offline.
        networkMode: 'always',
        retry: false,
      },
    },
  });
  monitorQueryFailures(client);
  return client;
}

// ─── Auth context ────────────────────────────────────────────────────────────
interface AuthContextValue {
  user: MeResponse | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  // True when /me last resolved with a non-auth error (network, 5xx). The
  // cached user (if any) is still rendered; UI can surface a degraded banner.
  isDegraded: boolean;
  /** Ephemeral recovery reason after an authenticated session is refused. */
  sessionExpired: boolean;
  // Login and register no longer produce a session directly — they return
  // an OTP challenge envelope and the UI must route to the OTP entry step.
  // The session is only issued by verifyOtp() below.
  login: (data: authApi.LoginInput) => Promise<OtpChallengeResponse>;
  register: (data: authApi.RegisterInput) => Promise<OtpChallengeResponse>;
  verifyOtp: (challengeId: string, code: string, signup?: authApi.SignupDetails) => Promise<void>;
  resendOtp: (challengeId: string) => Promise<authApi.OtpResendResponse>;
  logout: () => Promise<void>;
  logoutState: 'idle' | 'pending' | 'confirmed' | 'unconfirmed';
}

const AuthContext = createContext<AuthContextValue | null>(null);

// A transient /me failure (network / 5xx) MUST NOT flip the user to logged-out.
// We distinguish 401 (genuine "not authenticated" → null) from everything else
// (rethrow → TanStack Query marks as error, retries with backoff, preserves
// last-known user in `data`).
function isUnauthorized(err: unknown): boolean {
  const status = (err as AxiosError | undefined)?.response?.status;
  return status === 401;
}

// ─── Inner provider (needs QueryClient in scope) ─────────────────────────────
function AuthProviderInner({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const logoutFlight = useRef<Promise<void> | null>(null);
  const authIntent = useRef(0);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [logoutState, setLogoutState] = useState<AuthContextValue['logoutState']>(() =>
    hasUnconfirmedLogout() ? 'unconfirmed' : 'idle',
  );

  const {
    data: user,
    isLoading,
    isError,
  } = useQuery<MeResponse | null>({
    queryKey: ['auth', 'me'],
    queryFn: async ({ signal }) => {
      if (isLocallySignedOut()) return null;
      const scope = authRequestScope();
      try {
        const session = await authApi.getSession(signal);
        if (signal.aborted || scope !== authRequestScope()) {
          throw new CanceledError('Authentication changed before session restoration finished');
        }
        const previousId = qc.getQueryData<MeResponse | null>(['auth', 'me'])?.id;
        if (session === null && deviceLogoutPending()) {
          // A denied localStorage write can lose the non-sensitive notice
          // across restarts. The native vault still requires sign-out retry.
          recordLocalLogout();
          setLogoutState('unconfirmed');
        } else if (session === null && previousId) {
          // A verified transition from a known user to anonymous must purge
          // private caches just like a refused protected request. A fresh
          // guest has no cached identity and never emits an expiry event.
          window.dispatchEvent(new Event('auth:session-expired'));
        } else if (previousId && session && session.id !== previousId) {
          // A foreground recheck can observe a different account even if the
          // storage event was missed. Purge before publishing the identity.
          clearPreviousAccountData(qc);
        }
        return session;
      } catch (err) {
        if (isUnauthorized(err)) return null;
        throw err;
      }
    },
    // Retry non-401 failures a couple of times with backoff; 401 is final.
    retry: (failureCount, err) => !isCancel(err) && !isUnauthorized(err) && failureCount < 2,
    retryDelay: (attempt) => Math.min(1000 * 2 ** attempt, 5000),
  });

  const technicalUser = isTechnicalOnlySession(user?.roles);
  const staffUser = isStaffSession(user?.roles);
  const isolated = technicalUser || staffUser;
  // Attach before child effects can fail their first request. A change of
  // identity disposes the previous observer and its pending diagnostics.
  useLayoutEffect(() => {
    if (isolated) return;
    const detachAuth = attachCredentialFreeMonitoring(user?.id ? 'authenticated' : 'guest');
    const detachApp = user?.id ? attachTechnicalMonitoring() : undefined;
    return () => {
      detachAuth();
      detachApp?.();
    };
  }, [user?.id, isolated]);

  // Session creation already saves the chosen app language. Explicit
  // changes apply to future mail without waiting for another login.
  useEffect(() => {
    if (!user?.id || isolated) return;
    const scope = authRequestScope();
    let pending = Promise.resolve();
    const onLanguageChange = (event: Event) => {
      const locale = (event as CustomEvent<unknown>).detail;
      if (locale !== 'en' && locale !== 'ar') return;
      pending = pending
        .then(async () => {
          if (scope !== authRequestScope() || isLocallySignedOut()) return;
          await api.put('/v1/me/notifications/mail-locale', { locale });
        })
        .catch(() => {
          // A temporary outage must not block the UI. Next login syncs again.
        });
    };
    window.addEventListener('bamrak:language-changed', onLanguageChange);
    return () => window.removeEventListener('bamrak:language-changed', onLanguageChange);
  }, [isolated, user?.id]);

  // Listen for the session-expired event from the 401 interceptor.
  // Flip the auth observer to null so the UI immediately reflects "logged
  // out", then drop every OTHER user-scoped query so no stale data survives
  // into the next session. (qc.clear() would destroy the auth observer
  // itself — along with its React subscription — so we can't use it here.)
  useEffect(() => {
    const handler = () => {
      // Capture the reason before purging identity. Anonymous bootstrap and
      // explicit logout must continue to use the ordinary sign-in flow.
      if (qc.getQueryData<MeResponse | null>(['auth', 'me'])?.id && !logoutFlight.current)
        setSessionExpired(true);
      authIntent.current += 1;
      // An anonymous /me result is not a failed user-requested logout. Keep
      // restoration blocked without inventing an unconfirmed sign-out banner.
      // A genuine pending/failed logout remains conservative until its reply.
      if (!hasUnconfirmedLogout()) {
        recordSessionEnded();
        void forgetSession().catch(() => undefined);
        setLogoutState('idle');
      }
      void clearAuthSession(qc).catch(() => undefined);
    };
    const resetHandler = () => {
      void forgetSession().catch(() => undefined);
      setSessionExpired(false);
      authIntent.current += 1;
      setLogoutState('confirmed');
      clearIntendedApp();
      void clearAuthSession(qc).catch(() => undefined);
    };
    window.addEventListener('auth:session-expired', handler);
    window.addEventListener('auth:credentials-reset', resetHandler);
    return () => {
      window.removeEventListener('auth:session-expired', handler);
      window.removeEventListener('auth:credentials-reset', resetHandler);
    };
  }, [qc]);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== AUTH_BOUNDARY_KEY) return;
      setSessionExpired(false);
      authIntent.current += 1;
      setLogoutState(hasUnconfirmedLogout() ? 'unconfirmed' : 'idle');
      void (async () => {
        await clearAuthSession(qc);
        // A peer's event never supplies an identity. Only a fresh server /me
        // may restore it; an older queued event cannot override newer logout.
        if (!isLocallySignedOut())
          await qc.refetchQueries({ queryKey: ['auth', 'me'], exact: true });
      })().catch(() => undefined);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [qc]);

  const completeSignIn = useCallback(
    async (authenticate: () => Promise<void>) => {
      // A previous logout must finish (or time out) before a new cookie-
      // issuing call; its delayed response must not clear the new login.
      await logoutFlight.current;
      const intent = ++authIntent.current;
      await authenticate();
      if (intent !== authIntent.current) throw new Error('The sign-in attempt was cancelled');
      await clearAuthSession(qc);
      if (intent !== authIntent.current) throw new Error('The sign-in attempt was cancelled');
      setLogoutState('idle');
      await qc.refetchQueries({ queryKey: ['auth', 'me'], exact: true }, { throwOnError: true });
      if (!qc.getQueryData<MeResponse | null>(['auth', 'me'])) {
        throw new Error('The session could not be confirmed. Please sign in again.');
      }
      setSessionExpired(false);
    },
    [qc],
  );

  const verifyOtp = useCallback(
    (challengeId: string, code: string, signup?: authApi.SignupDetails) =>
      completeSignIn(() => authApi.verifyOtp(challengeId, code, signup)),
    [completeSignIn],
  );

  const doLogout = useCallback(async () => {
    if (logoutFlight.current) return logoutFlight.current;
    setSessionExpired(false);
    const intent = ++authIntent.current;
    // Snapshot before recordLocalLogout invalidates the access window and
    // marks every sign-out as pending, including the first attempt.
    const recovery =
      hasUnconfirmedLogout() || Date.now() >= (accessWindow(getCsrfToken())?.expiresAt ?? Infinity);
    recordLocalLogout();
    void import('../app/features/guest-request/draft')
      .then(({ deleteDraft }) => deleteDraft())
      .catch(() => undefined);
    clearIntendedApp();
    setLogoutState('pending');
    const operation = (async () => {
      // Hide private state first, even if the server never responds.
      const clearing = clearAuthSession(qc);
      try {
        if (intent !== authIntent.current) return;
        await Promise.all([clearing, authApi.logout(recovery ? 'recovery' : 'normal')]);
        if (intent === authIntent.current) {
          recordSessionEnded();
          setLogoutState('confirmed');
        }
      } catch {
        // Local logout is not a claim that a server session was revoked.
        if (intent === authIntent.current) setLogoutState('unconfirmed');
      }
    })();
    logoutFlight.current = operation;
    try {
      await operation;
    } finally {
      if (logoutFlight.current === operation) logoutFlight.current = null;
    }
  }, [qc]);

  return (
    <AuthContext.Provider
      value={{
        user: user ?? null,
        isLoading,
        isAuthenticated: !!user,
        isDegraded: isError && !!user,
        sessionExpired,
        // Module exports are already stable. These requests return a challenge,
        // not session cookies; only verifyOtp coordinates session state below.
        login: authApi.login,
        register: authApi.register,
        verifyOtp,
        resendOtp: authApi.resendOtp,
        logout: doLogout,
        logoutState,
      }}
    >
      {user?.id && isPrimaryAdmin(user) && !isError && logoutState !== 'pending' && (
        <Suspense fallback={null}>
          <OwnerApprovalDialog key={user.id} />
        </Suspense>
      )}
      {user?.id && !staffUser && (
        <Suspense fallback={null}>
          <SessionRealtime userId={user.id} technicalOnly={technicalUser} />
        </Suspense>
      )}
      {children}
    </AuthContext.Provider>
  );
}

// ─── Outer provider wraps with QueryClientProvider ────────────────────────────
//
// `client` is an escape hatch for tests — pass a freshly-constructed
// QueryClient per render and the auth provider is fully isolated. In
// production the optional prop is omitted and `useState` constructs
// exactly one QueryClient for the lifetime of the AuthProvider mount,
// matching the singleton's previous behaviour without exporting one.
export function AuthProvider({ children, client }: { children: ReactNode; client?: QueryClient }) {
  // useState's lazy initialiser runs ONCE per mount even if React
  // re-renders the provider — the function is `() => createAuthQueryClient()`
  // not `createAuthQueryClient()`, so we don't reconstruct a cache on
  // every prop update.
  const [internal] = useState(() => createAuthQueryClient());
  const qc = client ?? internal;
  return (
    <QueryClientProvider client={qc}>
      <AuthProviderInner>{children}</AuthProviderInner>
    </QueryClientProvider>
  );
}

// ─── Hook ────────────────────────────────────────────────────────────────────
export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}

/** Shared headers can also appear on public session-recovery screens. */
export function SignOutAction({
  children,
}: {
  children: (logout: AuthContextValue['logout']) => ReactNode;
}) {
  const session = useContext(AuthContext);
  return session?.isAuthenticated ? children(session.logout) : null;
}
