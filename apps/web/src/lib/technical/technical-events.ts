import type {
  TECHNICAL_APPLICATION_HEADER as SHARED_APPLICATION_HEADER,
  TECHNICAL_PAGE_HEADER as SHARED_PAGE_HEADER,
  TechnicalApplication,
  TechnicalIncidentReportRequest,
  TechnicalOnboardingStep,
} from '@homeservicemarketplace/contracts';
import { getIntendedApp, type IntendedApp } from '../intended-app';

// This metadata boundary is loaded before sign-in. Keep runtime constants local
// and bind their shape to shared types without importing the CommonJS barrel.
export const TECHNICAL_APPLICATION_HEADER =
  'X-HSM-Application' satisfies typeof SHARED_APPLICATION_HEADER;
export const TECHNICAL_PAGE_HEADER = 'X-HSM-Page' satisfies typeof SHARED_PAGE_HEADER;
const APPLICATIONS = {
  SEEKER: true,
  PROVIDER: true,
  ADMIN: true,
  TECHNICAL: true,
  UNKNOWN: true,
} as const satisfies Record<TechnicalApplication, true>;

export function technicalApplication(value: unknown): TechnicalApplication | undefined {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(APPLICATIONS, value)
    ? (value as TechnicalApplication)
    : undefined;
}

export const TECHNICAL_FAILURE_EVENT = 'hsm:technical-failure';
const SEGMENTS = new Set([
  'v1',
  'auth',
  'select',
  'login',
  'signup',
  'verify-email',
  'check-email',
  'forgot-password',
  'reset-password',
  'me',
  'provider',
  'providers',
  'onboarding',
  'draft',
  'step',
  'steps',
  'review',
  'submit',
  'submit-for-review',
  'withdraw',
  'profile',
  'portfolio',
  'media',
  'presigned-url',
  'complete',
  'confirm',
  'upload',
  'uploads',
  'download',
  'public',
  'private',
  'avatar',
  'images',
  'reorder',
  'working-hours',
  'availability',
  'services',
  'specialties',
  'categories',
  'equipment',
  'experience',
  'location',
  'identity',
  'work-area',
  'work-area-change',
  'verification',
  'evidence',
  'documents',
  'consent',
  'admin',
  'users',
  'technical-team',
  'disputes',
  'manual-payments',
  'my-plan',
  'financial-operations',
  'financial-history',
  'home',
  'requests',
  'jobs',
  'bids',
  'bookings',
  'notifications',
  'unread-count',
  'support',
  'tickets',
  'messages',
  'conversations',
  'addresses',
  'countries',
  'cities',
  'money',
  'subscriptions',
  'payments',
  'annual-plans',
  'plans',
  'invoices',
  'refunds',
  'settings',
  'dashboard',
  'stats',
  'request-intake',
  'request-intakes',
  'request-attachments',
  'finalize',
  'assist',
  'discard',
  'templates',
  'intake',
  'catalog',
  'hub',
  'status',
  'feedback',
  'BASIC_INFO',
  'SERVICES',
  'WORK_AREA',
  'WORKING_HOURS',
  'PORTFOLIO',
  'PUBLIC_PROFILE',
  'REVIEW_SUBMISSION',
  'IDENTITY',
  'LOCATION',
  'SPECIALTIES',
  'EXPERIENCE',
  'AVAILABILITY',
  'PROFILE',
  'CONSENT',
  'REVIEW',
  'PROVIDER_TYPE',
  'TERMS',
]);
const ONBOARDING_STEPS = new Set([
  'BASIC_INFO',
  'SERVICES',
  'WORK_AREA',
  'WORKING_HOURS',
  'PORTFOLIO',
  'PUBLIC_PROFILE',
  'REVIEW_SUBMISSION',
]);

/** Redact identifiers and discard every query/hash before data leaves the browser. */
export function technicalRoute(raw: string): string | null {
  if (typeof raw !== 'string' || !raw.startsWith('/') || raw.startsWith('//') || raw.length > 2048)
    return null;
  const path = raw.split(/[?#]/u, 1)[0];
  if (/^\/(?:v1\/)?(?:technical|auth)(?:\/|$)/u.test(path) || path.includes('technical-errors'))
    return null;
  return (
    '/' +
    path
      .split('/')
      .filter(Boolean)
      .slice(0, 12)
      .map((part) => (SEGMENTS.has(part) ? part : ':id'))
      .join('/')
  );
}

export function currentOnboardingStep(pathname: string): TechnicalOnboardingStep | undefined {
  const match = /^\/provider\/onboarding\/([A-Z_]+)(?:\/|$)/u.exec(pathname);
  return match && ONBOARDING_STEPS.has(match[1])
    ? (match[1] as TechnicalOnboardingStep)
    : undefined;
}

// Only the current branded auth screen may override a launcher choice.
// The return URL and any router state stay outside incident metadata.
let renderedAuthApp: IntendedApp | undefined;
export function bindAuthApplication(app: IntendedApp) {
  renderedAuthApp = app;
  return () => {
    renderedAuthApp = undefined;
  };
}

/** Fixed UI context, independent of roles and never used to authorize a request. */
export function currentTechnicalApplication(
  pathname = window.location.pathname,
): TechnicalApplication {
  if (/^\/admin(?:\/|$)/u.test(pathname)) return 'ADMIN';
  if (/^\/technical(?:\/|$)/u.test(pathname)) return 'TECHNICAL';
  if (/^\/provider(?:\/|$)/u.test(pathname)) return 'PROVIDER';
  // Only authentication screens follow the explicit app chosen in this tab.
  // A stale intent cannot label the shared selector or disputes workspace.
  if (
    /^\/(?:login|signup|verify-email|check-email|forgot-password|reset-password)\/?$/u.test(
      pathname,
    )
  )
    return technicalApplication((renderedAuthApp ?? getIntendedApp())?.toUpperCase()) ?? 'UNKNOWN';
  if (
    /^\/(?:home|requests|leads|jobs|bids|bookings|profile|notifications|support)(?:\/|$)/u.test(
      pathname,
    )
  )
    return 'SEEKER';
  return 'UNKNOWN';
}

export interface TechnicalFailureEvent extends TechnicalIncidentReportRequest {
  method?: string;
}

export function emitTechnicalFailure(detail: TechnicalFailureEvent): void {
  window.dispatchEvent(new CustomEvent<TechnicalFailureEvent>(TECHNICAL_FAILURE_EVENT, { detail }));
}

export function technicalDuration(startedAt: number): number {
  return Math.max(0, Math.min(600_000, Math.round(performance.now() - startedAt)));
}

/** Server responses are recorded server-side; this only observes missing transport replies. */
export function captureTechnicalTransportFailure(input: {
  url?: string;
  code?: string;
  method?: string;
  application?: unknown;
  page?: string | null;
  startedAt?: number;
  hasResponse: boolean;
  cancelled: boolean;
}): void {
  if (input.hasResponse || input.cancelled || !input.url) return;
  const route = technicalRoute(input.url);
  if (!route) return;
  const page = input.page === undefined ? technicalRoute(window.location.pathname) : input.page;
  emitTechnicalFailure({
    source: 'FRONTEND',
    application: technicalApplication(input.application) ?? currentTechnicalApplication(),
    code:
      input.code === 'ECONNABORTED' || input.code === 'ETIMEDOUT'
        ? 'REQUEST_TIMEOUT'
        : 'NETWORK_ERROR',
    route,
    operation: 'api_request',
    method: input.method,
    onboardingStep: page ? currentOnboardingStep(page) : undefined,
    diagnostics: {
      page: page ?? undefined,
      durationMs: input.startedAt === undefined ? undefined : technicalDuration(input.startedAt),
    },
  });
}

// Keep caught exceptions in-process. Raw errors must never be attached to a
// CustomEvent, even temporarily. Only the authenticated observer parses them.
const renderObservers = new Set<(error: unknown) => void>();
export function observeRenderFailures(observer: (error: unknown) => void) {
  renderObservers.add(observer);
  return () => renderObservers.delete(observer);
}

export function captureTechnicalRenderFailure(error: unknown): void {
  for (const observer of renderObservers) observer(error);
}
