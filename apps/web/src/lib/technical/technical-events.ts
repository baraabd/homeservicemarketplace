import type {
  TECHNICAL_APPLICATION_HEADER as SHARED_APPLICATION_HEADER,
  TechnicalApplication,
  TechnicalIncidentReportRequest,
  TechnicalOnboardingStep,
} from '@homeservicemarketplace/contracts';

// This metadata boundary is loaded before sign-in. Keep runtime constants local
// and bind their shape to shared types without importing the CommonJS barrel.
export const TECHNICAL_APPLICATION_HEADER =
  'X-HSM-Application' satisfies typeof SHARED_APPLICATION_HEADER;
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
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.length > 2048) return null;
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

/** Fixed UI context, independent of roles and never used to authorize a request. */
export function currentTechnicalApplication(
  pathname = window.location.pathname,
): TechnicalApplication {
  if (/^\/admin(?:\/|$)/u.test(pathname)) return 'ADMIN';
  if (/^\/technical(?:\/|$)/u.test(pathname)) return 'TECHNICAL';
  if (/^\/provider(?:\/|$)/u.test(pathname)) return 'PROVIDER';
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

/** Server responses are recorded server-side; this only observes missing transport replies. */
export function captureTechnicalTransportFailure(input: {
  url?: string;
  code?: string;
  method?: string;
  application?: unknown;
  hasResponse: boolean;
  cancelled: boolean;
}): void {
  if (input.hasResponse || input.cancelled || !input.url) return;
  const route = technicalRoute(input.url);
  if (!route) return;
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
    onboardingStep: currentOnboardingStep(window.location.pathname),
  });
}

/** Browser extensions and third-party scripts are not application incidents. */
export function isApplicationScript(source: string): boolean {
  try {
    const url = new URL(source, window.location.origin);
    return (
      url.origin === window.location.origin &&
      /^\/(?:assets|src)\//u.test(url.pathname) &&
      !/(?:^|\/)(?:classifier|content)\.js$/iu.test(url.pathname)
    );
  } catch {
    return false;
  }
}

export function captureTechnicalRenderFailure(): void {
  const route = technicalRoute(window.location.pathname);
  if (route)
    emitTechnicalFailure({
      source: 'FRONTEND',
      code: 'CLIENT_RUNTIME_ERROR',
      route,
      operation: 'page_render',
      onboardingStep: currentOnboardingStep(window.location.pathname),
    });
}
