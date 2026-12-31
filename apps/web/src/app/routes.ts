import { nativeRuntime } from '../runtime/environment';
import { createBrowserRouter, redirect } from 'react-router';
import { appEntry } from './features/landing/app-entry';
import { Root } from './Root';
import { CUSTOMER_ROUTES } from './components/home/home-paths';
import { RequireAuth, RequireAdmin, RequireTechnical, GuestOnly } from '../lib/route-guards';
import { lazyPage } from './lazy-page';

// Authenticated deep links skip the public selector. Each experience loads
// only when its existing guard permits it to mount. Keep these wrappers stable:
// the four seeker tab paths share one component, and onboarding keeps its
// autosave layout above the hub/task routes throughout navigation.
const AppSelector = lazyPage(() =>
  import('./pages/AppSelector').then((module) => ({ default: module.AppSelector })),
);
const DisputesPage = lazyPage(
  () => import('./pages/DisputesPage').then((module) => ({ default: module.DisputesPage })),
  { standalone: true },
);
const CertifiedDirectoryPage = lazyPage(
  () => import('./features/certified-directory/CertifiedDirectoryAndDirectBooking'),
);
const ExploreLayout = lazyPage(() => import('./features/guest-request/ExploreLayout'));
const GuestHome = lazyPage(() => import('./features/explore/GuestHome'));
const GuestProvider = lazyPage(() => import('./features/explore/GuestProvider'));
const HomePage = lazyPage(() =>
  import('./pages/HomePage').then((module) => ({ default: module.HomePage })),
);
const ProviderPage = lazyPage(() =>
  import('./pages/ProviderPage').then((module) => ({ default: module.ProviderPage })),
);
const StorePage = lazyPage(() => import('./features/annual-plans/StorePage'), { standalone: true });
const AnnualPlanPage = lazyPage(
  () =>
    import('./features/annual-plans/PlanCheckoutShamCashScreen').then((module) => ({
      default: module.PlanCheckoutShamCashScreen,
    })),
  { standalone: true },
);
const MyPlanPage = lazyPage(
  () => import('./features/subscriptions').then((module) => ({ default: module.MyPlanScreen })),
  { standalone: true },
);
const AdminPage = lazyPage(
  () => import('./pages/AdminPage').then((module) => ({ default: module.AdminPage })),
  { standalone: true },
);
const TechnicalLoginPage = lazyPage(
  () =>
    import('./features/technical-monitor/TechnicalPortal').then((module) => ({
      default: module.TechnicalLoginPage,
    })),
  { standalone: true },
);
const TechnicalPortalPage = lazyPage(
  () =>
    import('./features/technical-monitor/TechnicalPortal').then((module) => ({
      default: module.TechnicalPortalPage,
    })),
  { standalone: true },
);
const AdminFinancialOperations = lazyPage(
  () =>
    import('./features/financial-operations').then((module) => ({
      default: module.AdminFinancialOperations,
    })),
  { standalone: true },
);
const ProviderFinancialHistory = lazyPage(
  () =>
    import('./features/financial-operations').then((module) => ({
      default: module.ProviderFinancialHistory,
    })),
  { standalone: true },
);
const LoginPage = lazyPage(() =>
  import('./pages/AuthPages').then((module) => ({ default: module.LoginPage })),
);
const ProviderSessionExpiredPage = lazyPage(() =>
  import('./pages/ProviderSessionExpiredPage').then((module) => ({
    default: module.ProviderSessionExpiredPage,
  })),
);
const SignUpPage = lazyPage(() =>
  import('./pages/AuthPages').then((module) => ({ default: module.SignUpPage })),
);
const ForgotPasswordPage = lazyPage(() =>
  import('./pages/AuthPages').then((module) => ({ default: module.ForgotPasswordPage })),
);
const CheckEmailPage = lazyPage(() => import('./pages/CheckEmailPage'));
const VerifyEmailPage = lazyPage(() =>
  import('./pages/VerifyEmailPage').then((module) => ({ default: module.VerifyEmailPage })),
);
// K02 — public Arabic/English legal, operator, contact and subscription
// pages. No guard: they must open signed out, on a direct link and on reload.
const LegalPage = lazyPage(() =>
  import('./features/legal/routes/LegalPage').then((module) => ({ default: module.LegalPage })),
);
const ResetPasswordPage = lazyPage(() => import('./pages/ResetPasswordPage'));
const ProviderOnboardingHubPage = lazyPage(() =>
  import('./pages/ProviderOnboardingPage').then((module) => ({
    default: module.ProviderOnboardingHubPage,
  })),
);
const ProviderOnboardingTaskPage = lazyPage(() =>
  import('./pages/ProviderOnboardingPage').then((module) => ({
    default: module.ProviderOnboardingTaskPage,
  })),
);
const ProviderOnboardingLayout = lazyPage(() =>
  import('./pages/ProviderOnboardingPage').then((module) => ({
    default: module.ProviderOnboardingLayout,
  })),
);
// K06 — routed support for both apps; see pages/SupportPage.tsx.
const CustomerSupportPage = lazyPage(() =>
  import('./pages/SupportPage').then((module) => ({ default: module.CustomerSupportPage })),
);
const ProviderSupportPage = lazyPage(() =>
  import('./pages/SupportPage').then((module) => ({ default: module.ProviderSupportPage })),
);
const ProviderVerificationPage = lazyPage(() =>
  import('./pages/ProviderVerificationPage').then((module) => ({
    default: module.ProviderVerificationPage,
  })),
);
const ManualPaymentPage = lazyPage(() =>
  import('./features/manual-payments/ManualPaymentScreen').then((module) => ({
    default: module.ManualPaymentPage,
  })),
);

// ─── Router ───────────────────────────────────────────────────────────────────
//
// Sprint 5.1.1 patch 2: /admin used to mount as a top-level public route,
// which made the admin dashboard accessible to anyone who knew the path.
// It now sits under RequireAdmin (which itself wraps RequireAuth + role
// check) and lives at the top level so it can opt out of the phone-shell
// container the Root layout enforces. Unauthenticated visitors get
// /login themed Admin + returnTo=/admin; authenticated non-admins see
// the AdminAccessRequired surface; admins see the dashboard.
const installedEntry = appEntry(import.meta.env.VITE_APP_SURFACE);
export const router = createBrowserRouter([
  { path: 'technical/login', Component: TechnicalLoginPage },
  {
    Component: RequireTechnical,
    children: [
      { path: 'technical/realtime', Component: TechnicalPortalPage },
      { path: 'technical/incidents', Component: TechnicalPortalPage },
      { path: 'technical/incidents/:incidentId', Component: TechnicalPortalPage },
      { path: 'technical', loader: () => redirect('/technical/incidents') },
    ],
  },
  // ── Admin (full-width, no phone container, role-gated) ───────────────────
  {
    Component: RequireAdmin,
    children: [
      { path: 'admin/financial-operations', Component: AdminFinancialOperations },
      { path: 'admin/*', Component: AdminPage },
    ],
  },

  {
    path: '/',
    Component: Root,
    children: [
      installedEntry
        ? {
            index: true,
            loader: ({ request }) => redirect(installedEntry + new URL(request.url).search),
          }
        : { index: true, Component: AppSelector },

      // ── Public ──────────────────────────────────────────────────────
      {
        path: 'r/:surface?/:slug',
        loader: async ({ request, params }) => {
          const { smartDestination } = await import('../lib/tracking/resolve');
          return redirect(await smartDestination(params.slug, params.surface, request));
        },
      },
      {
        path: 'open',
        loader: async ({ request }) => {
          const { installedRoute } = await import('../runtime/links');
          const path = new URL(request.url).searchParams.get('path');
          return redirect(installedRoute(path, import.meta.env.VITE_APP_SURFACE) ?? '/select');
        },
      },
      { path: 'select', Component: AppSelector },
      ...['apps/customer', 'apps/professional'].map((path) => ({
        path,
        Component: lazyPage(() => import('./features/landing/AppGuidePage')),
      })),
      { path: 'cities/*', Component: lazyPage(() => import('./features/landing/local/LocalPage')) },
      ...['about', 'press', 'faq', 'guides'].map((path) => ({
        path,
        Component: lazyPage(() => import('./features/landing/InformationPage')),
      })),
      { path: 'tools/:slug?', Component: lazyPage(() => import('./features/landing/ToolsPage')) },
      {
        path: 'services/:slug',
        Component: lazyPage(() => import('./features/landing/PublicService')),
      },
      {
        path: 'explore',
        Component: ExploreLayout,
        children: [
          { index: true, Component: GuestHome },
          { path: 'pro', Component: GuestProvider },
          { path: 'directory', Component: CertifiedDirectoryPage },
          { path: 'directory/:handle', Component: CertifiedDirectoryPage },
        ],
      },
      // Email-link landing pages — must be reachable whether the user is
      // logged in or not (e.g. opening the link on a different device).
      { path: 'verify-email', Component: VerifyEmailPage },
      { path: 'reset-password', Component: ResetPasswordPage },
      { path: 'legal/:page', Component: LegalPage },

      // ── Guest-only (redirect to /home if already authed) ────────────
      {
        Component: GuestOnly,
        children: [
          { path: 'login', Component: LoginPage },
          { path: 'provider/session-expired', Component: ProviderSessionExpiredPage },
          { path: 'signup', Component: SignUpPage },
          { path: 'forgot-password', Component: ForgotPasswordPage },
          { path: 'check-email', Component: CheckEmailPage },
        ],
      },

      // ── Authenticated ───────────────────────────────────────────────
      {
        Component: RequireAuth,
        children: [
          // Retain the same call session across these full-width destinations.
          // Their existing guards and API ownership checks are independent of work access.
          { path: 'disputes/*', Component: DisputesPage, handle: { standalone: true } },
          {
            path: 'provider/annual-plans',
            Component: nativeRuntime ? StorePage : AnnualPlanPage,
            handle: { standalone: true },
          },
          {
            path: 'provider/financial-history',
            Component: ProviderFinancialHistory,
            handle: { standalone: true },
          },
          { path: 'home', Component: HomePage },
          ...Object.values(CUSTOMER_ROUTES).map((path) => ({ path, Component: HomePage })),
          { path: 'home/directory', Component: CertifiedDirectoryPage },
          { path: 'home/directory/:handle', Component: CertifiedDirectoryPage },
          { path: 'home/bookings', Component: HomePage },
          { path: 'home/messages', Component: HomePage },
          { path: 'home/messages/:conversationId', Component: HomePage },
          { path: 'home/profile', Component: HomePage },
          { path: 'home/support', Component: CustomerSupportPage },
          // K06 — outside the workspace splat and its status gate, like onboarding:
          // a provider denied work access must still be able to reach support.
          { path: 'provider/support', Component: ProviderSupportPage },
          {
            path: 'provider/invitation',
            Component: lazyPage(() => import('./features/programs/Invitation')),
          },
          // Applicants must be able to provide identity evidence before the
          // workspace becomes active. The API owns eligibility and actions.
          { path: 'provider/verification', Component: ProviderVerificationPage },
          // Payment ownership, receipt access and available actions are checked
          // by the API independently of current provider workspace access.
          { path: 'provider/manual-payments/:paymentIntentId', Component: ManualPaymentPage },
          // Sprint 9B.16 — the V2 onboarding surface. Full-screen, so it is a
          // ROUTE rather than a tab inside ProviderApp: the task the provider
          // is on has to survive a reload and a login round-trip, and tab
          // state in a component survives neither. Both paths bounce to
          // /provider while the flag is off.
          //
          // Declared BEFORE the workspace splat below. Static segments outrank
          // a splat in React Router's ranking either way, so this is for the
          // reader rather than the matcher — but it also keeps onboarding
          // OUTSIDE the workspace status gate, which matters: that gate sends
          // a non-ACTIVE provider to /provider/status, and onboarding is the
          // one place such a provider must still be able to reach.
          //
          // Sprint 9B.28 — both paths now sit under a LAYOUT route whose only
          // job is to mount the autosave coordinator above them. Moving
          // between the hub and a task, or between two tasks, must not unmount
          // the write queue: the previous design put one autosave instance
          // inside each task component, so leaving a task destroyed the timer
          // holding the edit that leaving was supposed to save.
          {
            path: 'provider/onboarding',
            Component: ProviderOnboardingLayout,
            children: [
              { index: true, Component: ProviderOnboardingHubPage },
              { path: ':taskId', Component: ProviderOnboardingTaskPage },
            ],
          },

          // Mode B — the workspace owns its own routes (jobs / bids /
          // messages / wallet / profile / status) beneath this splat, for the
          // same reason onboarding got routes above: a screen held in
          // component state survives neither a reload nor a login round-trip,
          // and cannot be linked to at all. Kept as a splat rather than
          // spelled out here so the workspace stays one mountable unit.
          // Subscription billing stays separate from verification/work-access
          // routing. The real money API enforces current provider permissions.
          { path: 'provider/my-plan', Component: MyPlanPage },
          { path: 'provider/*', Component: ProviderPage },
        ],
      },

      { path: '*', loader: () => redirect('/select') },
    ],
  },
]);
