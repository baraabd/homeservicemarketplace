import type {
  TECHNICAL_APPLICATION_HEADER as SHARED_APPLICATION_HEADER,
  TECHNICAL_PAGE_HEADER as SHARED_PAGE_HEADER,
  TechnicalIncidentReportRequest,
  TechnicalOnboardingStep,
  TechnicalOperation,
} from '@homeservicemarketplace/contracts';
import { currentTechnicalApplication, technicalApplication } from './technical-application';
import { signalAuthTransportFailure } from './technical-startup';

// This metadata boundary is loaded before sign-in. Keep runtime constants local
// and bind their shape to shared types without importing the CommonJS barrel.
export const TECHNICAL_APPLICATION_HEADER =
  'X-HSM-Application' satisfies typeof SHARED_APPLICATION_HEADER;
export const TECHNICAL_PAGE_HEADER = 'X-HSM-Page' satisfies typeof SHARED_PAGE_HEADER;

export {
  currentTechnicalApplication,
  technicalApplication,
  bindAuthApplication,
} from './technical-application';

export const TECHNICAL_FAILURE_EVENT = 'hsm:technical-failure';
interface TechnicalMetadata {
  segments: readonly string[];
  operations: readonly TechnicalOperation[];
  steps: readonly TechnicalOnboardingStep[];
  routes: Readonly<Record<string, TechnicalOperation>>;
}
declare const __HSM_DIAGNOSTICS__: TechnicalMetadata;
// An older development config may omit the metadata. Fail closed: no
// unreviewed route components, operations or onboarding values can escape.
export const technicalMetadata: TechnicalMetadata =
  typeof __HSM_DIAGNOSTICS__ === 'undefined'
    ? { segments: [], operations: [], steps: [], routes: {} }
    : __HSM_DIAGNOSTICS__;
const SEGMENTS = new Set(technicalMetadata.segments);
const ONBOARDING_STEPS = new Set<string>(technicalMetadata.steps);

/** Redact identifiers and discard every query/hash before data leaves the browser. */
export function technicalRoute(raw: string): string | null {
  if (typeof raw !== 'string' || !raw.startsWith('/') || raw.startsWith('//')) return null;
  const path = raw.split(/[?#]/u, 1)[0];
  if (
    path.length > 2048 ||
    /^\/(?:v1\/)?(?:technical(?!\/accounts(?:\/|$))|auth)(?:\/|$)/u.test(path) ||
    path.includes('technical-errors')
  )
    return null;
  if (/^\/v1\/media\/uploads\/requests(?:\/|$)/u.test(path))
    return '/v1/media/request-attachments/upload';
  if (/^\/v1\/media\/uploads\/portfolio(?:-staging)?(?:\/|$)/u.test(path))
    return '/v1/media/uploads/portfolio';
  if (/^\/v1\/media\/uploads\/avatars?(?:\/|$)/u.test(path)) return '/v1/media/uploads/avatar';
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

export interface TechnicalFailureEvent extends TechnicalIncidentReportRequest {
  method?: string;
}

export function emitTechnicalFailure(detail: TechnicalFailureEvent): void {
  window.dispatchEvent(new CustomEvent<TechnicalFailureEvent>(TECHNICAL_FAILURE_EVENT, { detail }));
}

export function technicalDuration(startedAt: number): number {
  return Math.max(0, Math.min(600_000, Math.round(performance.now() - startedAt)));
}

/** The API records its own responses. Observe transport and upstream gateway failures. */
export function captureTechnicalTransportFailure(input: {
  url?: string;
  code?: string;
  gatewayStatus?: number;
  operation?: TechnicalFailureEvent['operation'];
  method?: string;
  application?: unknown;
  page?: string | null;
  startedAt?: number;
  hasResponse: boolean;
  cancelled: boolean;
}): void {
  if (input.cancelled || !input.url) return;
  const status = input.gatewayStatus;
  const gateway =
    input.hasResponse &&
    status !== undefined &&
    Number.isInteger(status) &&
    status >= 500 &&
    status <= 599;
  if (input.hasResponse && !gateway) return;
  if (/^\/v1\/auth\//u.test(input.url)) {
    const session = /^\/v1\/auth\/(?:session|refresh)(?:[?#]|$)/u.test(input.url);
    signalAuthTransportFailure(input.application, session ? 'session' : 'auth');
    return;
  }
  // Sign-up also needs the public consent policy. Authenticated requests
  // retain the ordinary route-aware observer for this same endpoint.
  if (input.url === '/v1/legal/documents')
    signalAuthTransportFailure(input.application, 'signup-policy');
  const route = technicalRoute(input.url);
  if (!route) return;
  const page = input.page === undefined ? technicalRoute(window.location.pathname) : input.page;
  emitTechnicalFailure({
    source: 'FRONTEND',
    application: technicalApplication(input.application) ?? currentTechnicalApplication(),
    code: gateway
      ? 'DEPENDENCY_UNAVAILABLE'
      : input.code === 'ECONNABORTED' || input.code === 'ETIMEDOUT'
        ? 'REQUEST_TIMEOUT'
        : 'NETWORK_ERROR',
    statusCode: gateway ? status : undefined,
    route,
    operation: input.operation ?? 'api_request',
    method: input.method,
    onboardingStep: page ? currentOnboardingStep(page) : undefined,
    diagnostics: {
      page: page ?? undefined,
      durationMs: input.startedAt === undefined ? undefined : technicalDuration(input.startedAt),
    },
  });
}

// Keep caught exceptions in-process. Raw errors must never be attached to a
// CustomEvent, even temporarily. Only the active observer parses them.
const renderObservers = new Set<(error: unknown) => void>();
export function observeRenderFailures(observer: (error: unknown) => void) {
  renderObservers.add(observer);
  return () => renderObservers.delete(observer);
}

export function captureTechnicalRenderFailure(error: unknown): void {
  for (const observer of renderObservers) observer(error);
}
