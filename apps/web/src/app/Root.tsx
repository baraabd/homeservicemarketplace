import { getChoice, observeChoice } from '../lib/tracking/consent';
import { nativeRuntime } from '../runtime/environment';
import { isDedicatedSession, isStaffSession } from '../lib/staff-access';
import { RuntimeLinks } from '../runtime/RuntimeLinks';
import { isOffline as offlineSnapshot, observeConnectivity } from '../runtime/connectivity';
import { NEIGHBORHOOD_REQUEST } from '../runtime/neighborhood-route';
import {
  RequestEntryContext,
  createRequestEntryChannel,
  type AccountDraft,
} from './features/landing/request-entry';
import { CUSTOMER_ROUTES } from './components/home/home-paths';
import { lazy, Suspense, useState, useEffect, useSyncExternalStore } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  generatePath,
  Navigate,
  Outlet,
  useLocation,
  useMatches,
  useNavigate,
  useNavigation,
  useOutletContext,
} from 'react-router';
import { AsyncBoundary } from './AsyncBoundary';
import { ASYNC_COPY } from './async-copy';
import { buttonVariants } from './components/ui/button-variants';
import { Toaster } from './components/ui/sonner';
import { LanguageProvider, useLang } from './i18n/LanguageContext';
import { EcosystemProvider } from './context/EcosystemContext';
import { useAuth } from '../lib/auth-provider';
import { VoiceCallProvider } from './features/voice/VoiceCallProvider';
import { deriveDisplayName } from '../lib/use-auth-identity';
import { useIdentityState } from '../lib/use-identity-state';
import { AUTH_BOUNDARY_KEY } from '../lib/auth-session-boundary';
import type { RequestIntakeRecovery } from './features/request-intake/useRequestIntake';
import { AuthSessionNotice } from './components/auth/AuthSessionNotice';
import { setRealtimeLang } from '../lib/realtime/realtime-i18n';
import { setRealtimeNavigator } from '../lib/realtime/realtime-navigator';
import { setRealtimeExperience } from '../lib/realtime/realtime-experience';
import './styles/toast-theme.css';

// The optional collector must never block navigation, even if its chunk is unavailable.
const TrackingBridge = lazy(() =>
  import('./features/tracking/TrackingBridge').catch(() => ({ default: () => null })),
);

function ConsentedTracking({ account }: { account?: string }) {
  const choice = useSyncExternalStore(observeChoice, getChoice);
  if (!choice.analytics) return null;
  return (
    <Suspense fallback={null}>
      <TrackingBridge account={account} choice={choice} />
    </Suspense>
  );
}

// The reconnection toast is only needed after connectivity returns. A slow
// notice chunk must never suspend the form or discard the current draft.
const Snackbar = lazy(() =>
  import('./components/ds/Snackbar').then(({ Snackbar }) => ({ default: Snackbar })),
);

const JobWizardModal = lazy(() =>
  import('./components/wizard/JobWizardModal').then((module) => ({
    default: module.JobWizardModal,
  })),
);
const RequestRecoveryNotice = lazy(() => import('./features/request-intake/RequestRecoveryNotice'));

// A nonmodal notice keeps the page usable while the requested form loads.
// Dismissal clears only the open intent; it does not claim to cancel import().
function WizardLoadNotice({
  open,
  onClose,
  failed = false,
}: {
  open: boolean;
  onClose: () => void;
  failed?: boolean;
}) {
  const { lang, dir } = useLang();
  const copy = ASYNC_COPY[lang];
  if (!open) return null;
  return (
    <aside
      className="absolute inset-x-4 bottom-24 z-50 space-y-3 rounded-lg border border-border bg-background p-4 text-foreground shadow-lg"
      lang={lang}
      dir={dir}
    >
      <div role={failed ? 'alert' : 'status'}>
        <p>{failed ? copy.wizardError : copy.loadingWizard}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {failed && (
          <button
            type="button"
            data-slot="button"
            className={buttonVariants({ className: 'min-h-11' })}
            onClick={() => window.location.reload()}
          >
            {copy.reloadPage}
          </button>
        )}
        <button
          type="button"
          data-slot="button"
          className={buttonVariants({ variant: 'outline', className: 'min-h-11' })}
          onClick={onClose}
        >
          {copy.close}
        </button>
      </div>
    </aside>
  );
}

// ─── Shared outlet-context type ───────────────────────────────────────────────
export interface DirectRequestTarget {
  handle: string;
  name: string;
  queued: boolean;
}

export interface RootContext {
  guestNotice?: React.ReactNode;
  isOffline: boolean;
  // `categoryId` is the backend ServiceCategory.id when the wizard is
  // opened from a real catalog tile; null when opened from the
  // free-form CTAs (search bar, "Post a new job" etc.) so the
  // resulting request is created with customServiceText.
  openWizard: (
    service: string,
    categoryId?: string | null,
    target?: DirectRequestTarget,
    notes?: string,
    resume?: AccountDraft,
  ) => void;
}

export function useRootContext() {
  return useOutletContext<RootContext>();
}

// ─── Inner layout (needs lang context) ───────────────────────────────────────
function RootInner() {
  const { lang, dir, darkMode } = useLang();

  const isOffline = useSyncExternalStore(observeConnectivity, offlineSnapshot);
  const [reconnected, setReconnected] = useState(false);
  useEffect(() => observeConnectivity(() => setReconnected(!offlineSnapshot())), []);
  const { user, logoutState } = useAuth();
  // Legacy shared accounts may publish without a customer claim. Only an
  // explicit revocation closes the form and prevents draft recovery.
  const canPost = user?.customerRoleRevoked !== true;
  // Survives expiry's anonymous interval, but never a different account or
  // deliberate sign-out. The payload exists only in this mounted tab.
  const [recovery, setRecovery] = useState<
    (RequestIntakeRecovery & { service: string; target?: DirectRequestTarget }) | null
  >(null);
  const [wizard, setWizard] = useIdentityState<{
    open: boolean;
    loaded: boolean;
    initialNotes?: string;
    resumeId?: string;
    service: string;
    categoryId: string | null;
    recovery?: RequestIntakeRecovery | null;
    target?: DirectRequestTarget;
  }>(canPost && user ? user.id : 'signed-out', {
    open: false,
    loaded: false,
    service: 'General',
    categoryId: null,
  });

  const location = useLocation();
  const navigation = useNavigation();
  const standalone = useMatches().some(
    ({ handle }) =>
      typeof handle === 'object' &&
      handle !== null &&
      'standalone' in handle &&
      handle.standalone === true,
  );
  const showRequestUI = canPost && location.pathname.startsWith('/home');
  const isSelect = location.pathname === '/select' || isPublicLanding(location.pathname);
  // K02 — public policy pages read on a full-width, readable column.
  const isLegal = location.pathname.startsWith('/legal/');
  const isProvider =
    location.pathname.startsWith('/provider') || location.pathname === '/explore/pro';
  const isLoading = navigation.state === 'loading';

  if (
    recovery &&
    ((logoutState && logoutState !== 'idle') || (user && recovery.ownerId !== user.id))
  )
    setRecovery(null);
  useEffect(() => {
    const clear = () => setRecovery(null);
    const changed = (event: StorageEvent) => {
      if (event.key === AUTH_BOUNDARY_KEY) clear();
    };
    window.addEventListener('auth:credentials-reset', clear);
    window.addEventListener('storage', changed);
    return () => {
      window.removeEventListener('auth:credentials-reset', clear);
      window.removeEventListener('storage', changed);
    };
  }, []);

  // Sprint 7.12 — bridge the active experience to realtime-experience
  // so the side-effects dispatcher (mounted above Router by
  // AuthProvider) renders toasts with the correct brand variant.
  // Provider routes → 'provider' (blue). Everything else → 'seeker'
  // (orange/amber). The bridge runs in an effect so the write
  // happens on every navigation; the read site is a pure function
  // call from any callsite.
  useEffect(() => {
    setRealtimeExperience(isProvider ? 'provider' : 'seeker');
  }, [isProvider]);

  // Sprint 7.5.1 — bridge the active language into the framework-
  // independent realtime-i18n module so the side-effects dispatcher
  // (mounted by AuthProvider, OUTSIDE LanguageProvider) can localise
  // toast copy without calling useLang(). The bridge runs in an
  // effect so the write happens at mount time and on every flip;
  // the read site is a pure function call from any callsite.
  useEffect(() => {
    setRealtimeLang(lang === 'ar' ? 'ar' : 'en');
  }, [lang]);

  // Sprint 7.10 — same bridge pattern for navigation. The side-
  // effects dispatcher needs to navigate when the user clicks a
  // toast's action button, but the dispatcher is mounted ABOVE the
  // Router (AuthProvider scope). RootInner sits INSIDE the Router,
  // so `useNavigate()` works here; we register the navigator in a
  // module-level holder that the toast onClick reads via
  // `getRealtimeNavigator()`. Cleanup on unmount clears the holder
  // so a logged-out app doesn't navigate from a stale toast.
  const navigate = useNavigate();
  useEffect(() => {
    setRealtimeNavigator((deepLink) => navigate(deepLink));
    return () => setRealtimeNavigator(null);
  }, [navigate]);

  const openWizard = (
    service: string,
    categoryId: string | null = null,
    target?: DirectRequestTarget,
    initialNotes?: string,
    resume?: AccountDraft,
  ) => {
    if (!canPost || (resume && resume.ownerId !== user?.id)) return;
    setWizard({
      service,
      categoryId,
      open: true,
      loaded: true,
      target,
      initialNotes,
      resumeId: resume?.id,
    });
  };
  const closeWizard = () => setWizard((value) => ({ ...value, open: false }));
  const resumeRecovery = () => {
    if (!canPost || !user || recovery?.ownerId !== user.id) return;
    setWizard({
      service: recovery.service,
      categoryId: recovery.categoryId,
      target: recovery.target,
      open: true,
      loaded: true,
      recovery,
    });
    setRecovery(null);
  };
  const recoveryFallback = (
    <button
      type="button"
      data-slot="button"
      className={buttonVariants({ className: 'm-4 min-h-11' })}
      onClick={resumeRecovery}
    >
      {lang === 'ar' ? 'استئناف الطلب غير المكتمل' : 'Resume unfinished request'}
    </button>
  );
  const ctx: RootContext = { isOffline, openWizard };
  if (standalone) return <Outlet context={ctx} />;

  const fontFamily =
    lang === 'ar'
      ? "'Cairo', 'Inter', sans-serif"
      : "'Inter', -apple-system, BlinkMacSystemFont, sans-serif";

  // ── Provider: full-screen, no phone shell ─────────────────────────────────
  //
  // The provider workspace manages its own responsive layout.
  if (isProvider) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-900" style={{ fontFamily }} dir={dir}>
        <AuthSessionNotice />
        <Outlet context={ctx} />
        <Toaster
          position="top-center"
          richColors
          closeButton
          toastOptions={{ className: 'hsm-toast hsm-toast--provider' }}
        />
      </div>
    );
  }

  // ── Public legal pages: full-screen, no phone shell (K02) ─────────────────
  if (isLegal) {
    return (
      <div className={darkMode ? 'dark' : undefined} style={{ fontFamily }} dir={dir}>
        <AuthSessionNotice />
        <Outlet context={ctx} />
      </div>
    );
  }

  // ── App selector: full-screen, no phone shell ─────────────────────────────
  if (isSelect) {
    return (
      <>
        <AuthSessionNotice />
        <Outlet context={ctx} />
        <Toaster
          position="top-center"
          richColors
          closeButton
          // Sprint 7.12 — even outside the phone shell, constrain
          // the toast width so the variant tokens land on the same
          // visual surface as the in-shell mount.
          className="hsm-toaster-shell"
          toastOptions={{ className: 'hsm-toast hsm-toast--seeker' }}
        />
      </>
    );
  }

  return (
    <div
      className="min-h-screen flex items-start justify-center"
      style={{ background: darkMode ? '#172036' : '#f0f5fb' }}
    >
      {/* Phone container. Clipped, not scrollable: the closed wizard sheet
          sits below it, and a scrollable shell would follow keyboard focus
          and slide the whole app up with no way back (R11). */}
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          // Keep the routed form and OTP state mounted when its language changes.
          key="phone-shell"
          dir={dir}
          className={`relative w-full flex flex-col overflow-clip shadow-2xl transition-colors duration-300 ${darkMode ? 'dark bg-slate-900' : 'bg-white'}`}
          style={{
            maxWidth:
              location.pathname === '/explore' || location.pathname === '/home' ? '760px' : '430px',
            minHeight: 'var(--app-height, 100svh)',
            fontFamily,
            boxShadow: '0 0 0 1px rgba(255,255,255,0.08), 0 32px 80px rgba(0,0,0,0.6)',
          }}
          initial={{ opacity: 0, scale: 0.98 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.98 }}
          transition={{ duration: 0.2, ease: 'easeInOut' }}
        >
          <div
            className="flex-1 flex flex-col transition-opacity duration-150"
            style={{ opacity: isLoading ? 0.5 : 1 }}
          >
            <AuthSessionNotice />
            {showRequestUI && user && recovery?.ownerId === user.id && (
              <AsyncBoundary loading={recoveryFallback} error={recoveryFallback}>
                <RequestRecoveryNotice
                  onDiscard={() => setRecovery(null)}
                  onResume={resumeRecovery}
                />
              </AsyncBoundary>
            )}
            <Outlet context={ctx} />
          </div>

          {showRequestUI && wizard.loaded && user && (
            <AsyncBoundary
              key={user.id}
              loading={<WizardLoadNotice open={wizard.open} onClose={closeWizard} />}
              error={<WizardLoadNotice open={wizard.open} onClose={closeWizard} failed />}
            >
              <JobWizardModal
                key={wizard.target?.handle ?? 'public'}
                initialNotes={wizard.initialNotes}
                resumeId={wizard.resumeId}
                onViewRequest={(requestId) => {
                  setWizard((value) => ({
                    ...value,
                    open: false,
                    loaded: false,
                    initialNotes: undefined,
                  }));
                  navigate(generatePath(CUSTOMER_ROUTES.bids, { requestId, bidId: null }));
                }}
                target={wizard.target}
                onDirectComplete={() => navigate('/home')}
                service={wizard.service}
                categoryId={wizard.categoryId}
                ownerId={user.id}
                recovery={wizard.recovery}
                onRecoveryConsumed={() => setWizard((value) => ({ ...value, recovery: null }))}
                onSessionExpired={(value) => {
                  if (value.ownerId === user.id)
                    setRecovery({ ...value, service: wizard.service, target: wizard.target });
                }}
                requester={{
                  displayName: deriveDisplayName(user),
                  isProvider: user.roles?.includes('provider') ?? false,
                }}
                isOpen={wizard.open}
                onClose={closeWizard}
              />
            </AsyncBoundary>
          )}
        </motion.div>
      </AnimatePresence>
      {reconnected && !isOffline && (
        <AsyncBoundary loading={null} error={null}>
          <Snackbar
            visible
            variant="success"
            message={lang === 'ar' ? 'عاد الاتصال بالإنترنت' : 'You’re back online'}
            onDismiss={() => setReconnected(false)}
            duration={5000}
          />
        </AsyncBoundary>
      )}
      {/* Sprint 7.x — toast surface used for graceful error handling
          (e.g. 409 on duplicate bid). Mounted once at the Root so any
          screen can call sonner's `toast.*` helpers without per-screen
          wiring.
          Sprint 7.12 — bounded to the phone-shell width via the
          `hsm-toaster-shell` viewport class so Provider toasts (and
          Seeker toasts on wide viewports) never overflow outside the
          app frame. The `hsm-toast--seeker` default flips to
          `hsm-toast--provider` per-emit via the side-effects
          dispatcher (the `experience` bridge picks the right variant
          for each toast). */}
      <Toaster
        position="top-center"
        richColors
        closeButton
        className="hsm-toaster-shell"
        toastOptions={{ className: 'hsm-toast hsm-toast--seeker' }}
      />
    </div>
  );
}

// First visits to the search documents should retain their pre-rendered Arabic
// language. LanguageProvider always gives an explicit stored preference priority.
function isPublicLanding(path: string) {
  return (
    path === '/' ||
    path.startsWith(NEIGHBORHOOD_REQUEST) ||
    /^\/(?:cities|about|press|faq|guides|tools|services|apps)(?:\/|$)/.test(path)
  );
}

// ─── Public Root ─────────────────────────────────────────────────────────────
function WebAccountNotice() {
  const { lang, toggleLang } = useLang();
  const { logout, logoutState } = useAuth();
  const ar = lang === 'ar';
  return (
    <main className="mx-auto max-w-lg p-6 text-slate-950">
      <h1 className="my-4 text-xl font-bold">{ar ? 'حساب عمل' : 'Work account'}</h1>
      <p>
        {ar
          ? 'استخدم متصفح الويب للدخول إلى مساحة العمل. للعودة إلى التطبيق، سجّل الدخول بحساب العميل أو المهني.'
          : 'Open your workspace in a web browser. Use a customer or provider account in this app.'}
      </p>
      <button
        className="my-5 rounded-xl bg-slate-900 p-3 text-white"
        disabled={logoutState === 'pending'}
        onClick={() => void logout()}
      >
        {ar ? 'تسجيل الخروج' : 'Sign out'}
      </button>
      <button className="p-3" onClick={toggleLang}>
        {ar ? 'English' : 'العربية'}
      </button>
    </main>
  );
}

export function Root() {
  const { user } = useAuth();
  const [entry] = useIdentityState(user?.id ?? 'guest', createRequestEntryChannel());
  const { pathname } = useLocation();
  // Decide before mounting voice, push, marketplace requests or analytics.
  if (nativeRuntime && isDedicatedSession(user?.roles))
    return (
      <LanguageProvider fallback="ar">
        <WebAccountNotice />
      </LanguageProvider>
    );
  if (isStaffSession(user?.roles)) return <Navigate replace to="/staff" />;
  return (
    <LanguageProvider fallback={isPublicLanding(pathname) ? 'ar' : 'en'}>
      <EcosystemProvider identityKey={user?.id ?? 'signed-out'}>
        <VoiceCallProvider enabled={!!user}>
          <RequestEntryContext.Provider value={entry}>
            <RuntimeLinks />
            <ConsentedTracking account={user?.id} />
            <RootInner />
          </RequestEntryContext.Provider>
        </VoiceCallProvider>
      </EcosystemProvider>
    </LanguageProvider>
  );
}
