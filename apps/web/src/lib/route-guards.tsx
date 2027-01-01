import { Navigate, Outlet, useLocation, useOutletContext } from 'react-router';
import { useAuth } from './auth-provider';
import { getIntendedApp } from './intended-app';
import { resolvePostAuthDestination } from './auth-destination';
import { sanitizeAuthReturnTo, selectAuthReturnTo } from './auth-return-to';
import { lazyPage } from '../app/lazy-page';
import { isStaffSession } from './staff-access';
import { isTechnicalOnlySession } from './technical-access';

// The denial view is needed only after RequireAdmin has refused dashboard access.
const AdminAccessRequired = lazyPage(
  () =>
    import('../app/components/admin/AdminAccessRequired').then((module) => ({
      default: module.AdminAccessRequired,
    })),
  { standalone: true },
);
const TechnicalAccessRequired = lazyPage(
  () =>
    import('../app/features/technical-monitor/TechnicalAccessRequired').then((module) => ({
      default: module.TechnicalAccessRequired,
    })),
  { standalone: true },
);

// ─── Loading spinner ─────────────────────────────────────────────────────────
function AuthLoadingScreen() {
  return (
    <div className="flex items-center justify-center" style={{ minHeight: '100svh' }}>
      <div className="w-8 h-8 border-3 border-amber-500 border-t-transparent rounded-full animate-spin" />
    </div>
  );
}

// Preserve the full target path (pathname + search + hash) so deep-link
// query params and anchors survive the login round-trip.
function fullTarget(pathname: string, search: string, hash: string): string {
  return `${pathname}${search}${hash}`;
}

// react-router's outlet context is scoped to the nearest <Outlet>, so a bare
// <Outlet /> inside an intermediate layout route (like these guards) silently
// drops the parent's context. Grandchildren calling useOutletContext() then
// receive undefined — which is how HomePage used to crash with "Cannot
// destructure property 'isOffline' of 'useRootContext(...)' as it is
// undefined". Forward whatever the parent passed us so guards behave as
// transparent wrappers, not context sinks. Typed as unknown because guards
// are generic and must not couple to any particular parent's context shape.
function ForwardingOutlet() {
  const parentCtx = useOutletContext<unknown>();
  return <Outlet context={parentCtx} />;
}

// Private route trees remount on identity change so component-local drafts
// and media previews cannot remain mounted for a different account.
// ─── RequireAuth ─────────────────────────────────────────────────────────────
// Wraps routes that need authentication. Behavior:
//   - isLoading (no cached user yet) → spinner.
//   - isAuthenticated → render children. isDegraded may still be true; consumer
//     UI can surface a banner without forcing a logout round-trip.
//   - !isAuthenticated → redirect to /login preserving the intended URL.
export function RequireAuth() {
  const { isAuthenticated, isLoading, user, sessionExpired } = useAuth();
  const location = useLocation();

  if (isLoading) return <AuthLoadingScreen />;
  if (isStaffSession(user?.roles)) return <Navigate to="/staff" replace />;
  if (!isAuthenticated) {
    const returnTo = fullTarget(location.pathname, location.search, location.hash);
    if (sessionExpired && /^\/provider\/onboarding(?:\/|$)/u.test(location.pathname)) {
      const target = sanitizeAuthReturnTo(returnTo) ?? '/provider/onboarding';
      return (
        <Navigate to={`/provider/session-expired?returnTo=${encodeURIComponent(target)}`} replace />
      );
    }
    return <Navigate to="/login" state={{ returnTo }} replace />;
  }
  if (isTechnicalOnlySession(user?.roles)) return <Navigate to="/technical/incidents" replace />;
  return <ForwardingOutlet key={user?.id} />;
}

export function RequireTechnical() {
  const { isAuthenticated, isLoading, user } = useAuth();
  const location = useLocation();
  if (isLoading) return <AuthLoadingScreen />;
  if (isStaffSession(user?.roles)) return <Navigate to="/staff" replace />;
  if (!isAuthenticated) {
    return (
      <Navigate
        to="/technical/login"
        state={{ returnTo: fullTarget(location.pathname, location.search, location.hash) }}
        replace
      />
    );
  }
  if (!user?.roles.includes('technical')) {
    return <TechnicalAccessRequired />;
  }
  return <ForwardingOutlet key={user.id} />;
}

// ─── GuestOnly ───────────────────────────────────────────────────────────────
// Wraps auth pages (login, signup). If already authenticated, redirect to the
// strongest available destination signal:
//   returnTo (router state) > intent (sessionStorage) > role inference > /home.
// This is the same precedence the LoginPage/SignUpPage post-OTP flow applies,
// so a refresh on /login while already-authed lands the user in the same
// place clicking Confirm would have.
export function GuestOnly() {
  const { isAuthenticated, isLoading, user } = useAuth();
  const location = useLocation();

  if (isLoading) return <AuthLoadingScreen />;
  if (isStaffSession(user?.roles)) return <Navigate to="/staff" replace />;
  if (isAuthenticated) {
    const stateReturnTo = (location.state as { returnTo?: string } | null)?.returnTo;
    const queryReturnTo = new URLSearchParams(location.search).get('returnTo');
    // A direct /login?returnTo=... has no router state. Resolve both channels
    // through the same local-origin sanitizer so this guard and LoginPage make
    // the same decision during the post-OTP authenticated rerender.
    const returnTo = selectAuthReturnTo(stateReturnTo, queryReturnTo);
    const dest = resolvePostAuthDestination({
      returnTo,
      intentApp: getIntendedApp(),
      userRoles: user?.roles ?? null,
    });
    return <Navigate to={dest} replace />;
  }
  return <ForwardingOutlet />;
}

// ─── RequireAdmin ────────────────────────────────────────────────────────────
// Sprint 5.1.1 patch 2: the Admin route was previously mounted at the
// top of the router OUTSIDE any guard, which meant `/admin` was publicly
// accessible. This wrapper:
//   • redirects unauthenticated users to /login with the Admin theme +
//     returnTo=/admin so they come back here after login,
//   • renders an "access required" screen for authenticated non-admin
//     users (no silent /home fallback — that would either confuse the
//     user or leak that admin exists),
//   • lets admins through.
//
// Authorization remains the backend's responsibility. This guard only
// gates the UI shell; admin-only API calls will still 403 if the role
// is missing.
export function RequireAdmin() {
  const { isAuthenticated, isLoading, user } = useAuth();
  const location = useLocation();

  if (isLoading) return <AuthLoadingScreen />;
  if (isStaffSession(user?.roles)) return <Navigate to="/staff" replace />;
  if (!isAuthenticated) {
    const returnTo = fullTarget(location.pathname, location.search, location.hash);
    // state.app='admin' so /login resolves the Admin theme on the
    // first render — no flash of the default Seeker theme.
    return <Navigate to="/login" state={{ returnTo, app: 'admin' }} replace />;
  }
  const roles = user?.roles ?? [];
  if (!roles.includes('admin')) {
    return <AdminAccessRequired />;
  }
  return <ForwardingOutlet key={user?.id} />;
}
