// ─────────────────────────────────────────────────────────────────────────────
// Experience-aware auth theming + post-auth routing.
//
// The marketplace exposes three apps under a single web origin (Seeker /
// Provider / Admin) but a single `/login` URL. Before this module, the
// login screen was visually Seeker-only and the post-auth redirect was
// "use the saved intent or fall back to /home", which produced a wrong
// mental model when a user clicked the Provider card on /select and
// then saw orange Seeker branding on the login screen.
//
// This module is the single source of truth for two questions every
// auth surface has to answer:
//
//   1. "Which app's theme should I render?" — `resolveAuthExperience()`
//   2. "Where should I land the user after a successful auth flow?" —
//      `resolvePostAuthDestination()`
//
// Theming applies the SELECTED app's visual identity. It is purely a
// UX hint; it never changes which auth backend is called.
//
// Routing applies a clear precedence:
//
//   A. explicit returnTo (sanitised) — wins over everything; preserves
//      the deep-link the user was bounced off of.
//   B. recorded launcher intent (sessionStorage) — wins over role
//      guessing because the user told us which app they want.
//   C. role inference — only when no signal exists. Multi-role users
//      land on /select rather than letting the platform pick wrong.
//
// Roles are AUTHORIZATION; the destination is UX. Provider routes still
// require the `provider` role at the API layer; Admin routes still
// require `admin`. This module does not weaken any guard.
// ─────────────────────────────────────────────────────────────────────────────

import { type IntendedApp, INTENDED_APP_PATHS, getIntendedApp } from './intended-app';
import { sanitizeAuthReturnTo } from './auth-return-to';

// Preserve the public auth API while eager route guards import routing alone.
export {
  resolvePostAuthDestination,
  SELECT_PATH,
  type ResolveDestinationInput,
} from './auth-destination';

export type AuthExperienceId = IntendedApp;

// One experience = the per-app theme + post-auth path. Tailwind class
// strings are stored here (not inline styles) so the existing visual
// language — gradients, hover, ring, chip bg — keeps the same tokens
// the app shells use.
export interface AuthExperience {
  id: AuthExperienceId;
  // The path the user lands on after a successful auth flow when no
  // explicit returnTo was provided.
  path: string;
  // Hero gradient for the LoginScreen + SignUpScreen heroes. The
  // existing layout uses `bg-gradient-to-br from-X via-Y to-Z`; we
  // stop at the `from-…/via-…/to-…` triplet so the consumer composes
  // the rest of the class string.
  gradient: string;
  // Inline shadow tint paired with the hero icon container. Mirrors
  // the existing `shadow-xl shadow-orange-900/20` style — kept as a
  // class string so per-experience tints replace it cleanly.
  heroShadow: string;
  // Accent hex used in the SignUpScreen step indicator label colour
  // (rendered as inline `style.color`).
  accentHex: string;
  // Class strings applied to chip / link / focus surfaces that used
  // amber-* directly. Each entry maps to the same visual role across
  // experiences.
  classes: {
    // Solid accent fill — used for primary toggles, step-indicator
    // filled circles, agreement-check fills. Pairs with `text-white`.
    accentBg: string;
    // Border-equivalent of accentBg (e.g. `border-amber-500`) — kept
    // as a separate field so the OTP active state can render the
    // border without string-manipulating the bg utility.
    accentBorder: string;
    // The inverse — soft tint background, used for icon haloes
    // (`bg-amber-100`) and accent banners (`bg-amber-50`).
    softBg: string;
    softBorder: string;
    // Strong text colour for inline links (the "Sign up" / "Forgot" /
    // "Resend" anchors).
    accentText: string;
    // Step-indicator ring colour for the active step.
    activeRing: string;
    // Accessible field and action focus colours shared by auth controls.
    focusRing: string;
    focusOutline: string;
    // Step-indicator connector for completed steps.
    activeConnector: string;
    // Chip / icon backgrounds inside the SignUp wizard.
    iconChipBg: string;
    iconChipText: string;
  };
  // Brand strings rendered in the auth hero. We do NOT change the
  // backend — this is purely the "which app are you logging into"
  // headline.
  brand: {
    title: string;
    subtitle: string;
    ar?: { title: string; subtitle: string };
  };
}

// Preserve the customer and professional colours throughout authentication.
export const AUTH_EXPERIENCES: Readonly<Record<AuthExperienceId, AuthExperience>> = Object.freeze({
  seeker: {
    id: 'seeker',
    path: INTENDED_APP_PATHS.seeker,
    gradient: 'from-amber-500 via-amber-500 to-orange-600',
    heroShadow: 'shadow-orange-900/20',
    accentHex: '#F59E0B',
    classes: {
      accentBg: 'bg-amber-500',
      accentBorder: 'border-amber-500',
      softBg: 'bg-amber-50',
      softBorder: 'border-amber-100',
      accentText: 'text-amber-700',
      activeRing: 'ring-amber-200',
      focusRing: 'focus:ring-amber-600',
      focusOutline: 'focus-visible:outline-amber-600',
      activeConnector: 'bg-amber-300',
      iconChipBg: 'bg-amber-100',
      iconChipText: 'text-amber-600',
    },
    brand: {
      title: 'BAmrak',
      subtitle: 'Home Services Marketplace',
      ar: { title: 'بأمرك', subtitle: 'للخدمات والصيانة المنزلية' },
    },
  },
  provider: {
    id: 'provider',
    path: INTENDED_APP_PATHS.provider,
    gradient: 'from-blue-600 via-indigo-600 to-purple-700',
    heroShadow: 'shadow-indigo-900/30',
    accentHex: '#4F46E5',
    classes: {
      accentBg: 'bg-blue-600',
      accentBorder: 'border-blue-600',
      softBg: 'bg-blue-50',
      softBorder: 'border-blue-100',
      accentText: 'text-blue-600',
      activeRing: 'ring-blue-200',
      focusRing: 'focus:ring-blue-600',
      focusOutline: 'focus-visible:outline-blue-600',
      activeConnector: 'bg-blue-300',
      iconChipBg: 'bg-blue-100',
      iconChipText: 'text-blue-600',
    },
    brand: {
      title: 'BAmrak',
      subtitle: 'Professional workspace',
      ar: { title: 'بأمرك', subtitle: 'مساحة المهني لإدارة الطلبات والعروض والحجوزات' },
    },
  },
  admin: {
    id: 'admin',
    path: INTENDED_APP_PATHS.admin,
    gradient: 'from-slate-700 via-slate-800 to-slate-900',
    heroShadow: 'shadow-slate-900/40',
    accentHex: '#475569',
    classes: {
      accentBg: 'bg-slate-700',
      accentBorder: 'border-slate-700',
      softBg: 'bg-slate-100',
      softBorder: 'border-slate-200',
      accentText: 'text-slate-700',
      activeRing: 'ring-slate-300',
      focusRing: 'focus:ring-slate-600',
      focusOutline: 'focus-visible:outline-slate-600',
      activeConnector: 'bg-slate-400',
      iconChipBg: 'bg-slate-100',
      iconChipText: 'text-slate-700',
    },
    brand: {
      title: 'BAmrak Admin',
      subtitle: 'Platform Control',
      ar: { title: 'بأمرك', subtitle: 'لوحة الإدارة' },
    },
  },
});

// The historical Seeker default. Returned when no signal exists.
export const DEFAULT_EXPERIENCE_ID: AuthExperienceId = 'seeker';

// ─── Resolver: which experience should I theme this auth surface as? ─────────

export interface ResolveExperienceInput {
  // Explicit override — usually `location.state.app` when an internal
  // navigation is sure of the experience. Strongest signal.
  explicit?: AuthExperienceId | null | undefined;
  // The returnTo path the user came from (post-login destination).
  // Mapped to an experience by prefix match: /home → seeker, /provider
  // → provider, /admin → admin.
  returnTo?: string | null | undefined;
  // The launcher intent recorded when the user clicked an app card on
  // /select. Falls back to `getIntendedApp()` from sessionStorage when
  // not provided.
  intentApp?: AuthExperienceId | null | undefined;
}

function isAuthExperienceId(value: unknown): value is AuthExperienceId {
  return value === 'seeker' || value === 'provider' || value === 'admin';
}

export function getExperienceForReturnTo(
  returnTo: string | null | undefined,
): AuthExperienceId | null {
  const safe = sanitizeAuthReturnTo(returnTo);
  if (!safe) return null;
  // Query strings and anchors must not turn a Provider/Admin deep link into
  // a Seeker-themed login. Use the same origin/normalization boundary.
  const pathname = new URL(safe, 'https://hsm.invalid').pathname;
  if (pathname === '/' || pathname === '/home' || pathname.startsWith('/home/')) return 'seeker';
  if (pathname === '/provider' || pathname.startsWith('/provider/')) return 'provider';
  if (pathname === '/admin' || pathname.startsWith('/admin/')) return 'admin';
  return null;
}

export function getExperienceForIntendedApp(): AuthExperienceId | null {
  const app = getIntendedApp();
  return isAuthExperienceId(app) ? app : null;
}

// Single entry point auth pages call. Precedence: explicit > returnTo
// > intentApp > sessionStorage intent > seeker default.
export function resolveAuthExperience(input: ResolveExperienceInput = {}): AuthExperience {
  if (isAuthExperienceId(input.explicit)) {
    return AUTH_EXPERIENCES[input.explicit];
  }
  const fromReturnTo = getExperienceForReturnTo(input.returnTo ?? null);
  if (fromReturnTo) return AUTH_EXPERIENCES[fromReturnTo];
  if (isAuthExperienceId(input.intentApp)) return AUTH_EXPERIENCES[input.intentApp];
  const fromStorage = getExperienceForIntendedApp();
  if (fromStorage) return AUTH_EXPERIENCES[fromStorage];
  return AUTH_EXPERIENCES[DEFAULT_EXPERIENCE_ID];
}
