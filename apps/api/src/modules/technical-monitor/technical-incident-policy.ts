import { createHash, randomUUID } from 'node:crypto';
import {
  TECHNICAL_APPLICATIONS,
  TECHNICAL_ERROR_CODES,
  TECHNICAL_ERROR_TYPES,
  TECHNICAL_HTTP_METHODS,
  TECHNICAL_SCRIPTS,
  TECHNICAL_ONBOARDING_STEPS,
  TECHNICAL_OPERATIONS,
  TECHNICAL_OPERATION_TITLES,
  TECHNICAL_ROUTE_SEGMENTS,
  TECHNICAL_ROUTE_OPERATIONS,
  type TechnicalApplication,
  type TechnicalErrorCode,
  type TechnicalIncidentDiagnostics,
  type TechnicalIncidentPriority,
  type TechnicalOnboardingStep,
  type TechnicalOperation,
} from '@homeservicemarketplace/contracts';
import { isSafeCorrelationId } from '../../infrastructure/telemetry/trace-context';

const ROUTE_SEGMENTS = new Set<string>(TECHNICAL_ROUTE_SEGMENTS);

export interface TechnicalFailureInput {
  source: 'SERVER' | 'FRONTEND';
  application?: unknown;
  code: string;
  route: string;
  /** Server context used only for fixed operation inference, never persisted verbatim. */
  method?: string;
  mediaPurpose?: 'request' | 'portfolio' | 'avatar';
  actorUserId?: string | null;
  operation?: string;
  onboardingStep?: string;
  statusCode?: number;
  requestId?: string;
  release?: string;
  diagnosticCode?: string;
  diagnostics?: unknown;
}

/** Values outside known static route vocabulary become placeholders, including IDs. */
export function sanitizeIncidentRoute(raw: string): string | null {
  if (typeof raw !== 'string' || raw.length > 2048 || !raw.startsWith('/') || raw.startsWith('//'))
    return null;
  if (
    /^(?:chrome|moz|safari)-extension:/i.test(raw) ||
    /(?:classifier|content)\.js|SyncroRedux/i.test(raw)
  )
    return null;
  const path = raw.split(/[?#]/, 1)[0];
  // Signed local PUTs contain an opaque owner and object key. Report the same
  // logical upload operation as the browser, never the signed object location.
  if (/^\/v1\/media\/uploads\/requests(?:\/|$)/.test(path))
    return '/v1/media/request-attachments/upload';
  if (/^\/v1\/media\/uploads\/portfolio(?:-staging)?(?:\/|$)/.test(path))
    return '/v1/media/uploads/portfolio';
  if (/^\/v1\/media\/uploads\/avatars?(?:\/|$)/.test(path)) return '/v1/media/uploads/avatar';
  return (
    '/' +
    path
      .split('/')
      .filter(Boolean)
      .slice(0, 12)
      .map((part) => (ROUTE_SEGMENTS.has(part) ? part : ':id'))
      .join('/')
  );
}

/** A diagnostic label cannot confer a role, permission or authenticated identity. */
export function normalizeTechnicalApplication(value: unknown): TechnicalApplication {
  return typeof value === 'string' && (TECHNICAL_APPLICATIONS as readonly string[]).includes(value)
    ? (value as TechnicalApplication)
    : 'UNKNOWN';
}

export function resolveTechnicalApplication(
  value: unknown,
  route: string,
  onboardingStep?: string | null,
  mediaPurpose?: TechnicalFailureInput['mediaPurpose'],
  page?: string,
): TechnicalApplication {
  const explicit = normalizeTechnicalApplication(value);
  if (explicit !== 'UNKNOWN') return explicit;
  if (page) {
    const screen = resolveTechnicalApplication(undefined, page);
    if (screen !== 'UNKNOWN') return screen;
  }
  if (route === '/v1/media/uploads/portfolio') return 'PROVIDER';
  if (/^\/(?:v1\/)?admin(?:\/|$)/.test(route)) return 'ADMIN';
  if (/^\/v1\/technical\/accounts(?:\/|$)/.test(route)) return 'ADMIN';
  if (/^\/(?:v1\/)?technical(?:\/|$)/.test(route)) return 'TECHNICAL';
  if (/^\/(?:v1\/(?:me\/)?)?provider(?:\/|$)/.test(route)) return 'PROVIDER';
  if (
    /^\/v1\/me\/(?:request-intakes|requests)(?:\/|$)/.test(route) ||
    route === '/v1/media/request-attachments/upload' ||
    route === '/v1/media/request-attachments/finalize' ||
    /^\/home(?:\/|$)/.test(route)
  )
    return 'SEEKER';
  if ((TECHNICAL_ONBOARDING_STEPS as readonly string[]).includes(onboardingStep ?? ''))
    return 'PROVIDER';
  if (route === '/v1/media/presigned-url') {
    if (mediaPurpose === 'portfolio') return 'PROVIDER';
    if (mediaPurpose === 'request') return 'SEEKER';
  }
  return 'UNKNOWN';
}

export const RECEIPT_SCANNER_DIAGNOSTICS = {
  DISABLED: 'RECEIPT_SCANNER_DISABLED',
  UNAVAILABLE: 'RECEIPT_SCANNER_UNAVAILABLE',
  TIMEOUT: 'RECEIPT_SCANNER_TIMEOUT',
} as const;

/** Only authored, bounded fault categories are useful outside server logs. */
export function sanitizeServerDiagnosticCode(value: unknown): string | null {
  return typeof value === 'string' &&
    [
      ...Object.values(RECEIPT_SCANNER_DIAGNOSTICS),
      'MARKET_REGISTRY_MISSING',
      'NO_POLICY_IN_FORCE',
      'MEDIA_STORAGE_MISCONFIGURED',
      'MEDIA_STORAGE_ACCESS_DENIED',
      'MEDIA_STORAGE_UNAVAILABLE',
      'DATABASE_SCHEMA_MISMATCH',
      'DATABASE_UNAVAILABLE',
      'UPSTREAM_TIMEOUT',
      'CONNECTION_REFUSED',
    ].includes(value)
    ? value
    : null;
}

function allowed<T extends string>(values: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && (values as readonly string[]).includes(value);
}

function bounded(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

/** Rebuild the object on both write and read. Never spread a raw header, client DTO or JSON row. */
export function sanitizeDiagnostics(
  raw: unknown,
  serverMethod?: string,
): TechnicalIncidentDiagnostics | undefined {
  const values =
    raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const safe: TechnicalIncidentDiagnostics = {};
  const method = serverMethod?.toUpperCase() ?? values.method;
  if (allowed(TECHNICAL_HTTP_METHODS, method)) safe.method = method;
  if (bounded(values.durationMs, 0, 600000)) safe.durationMs = values.durationMs;
  if (typeof values.page === 'string') {
    const page = sanitizeIncidentRoute(values.page);
    if (page && page.length <= 240) safe.page = page;
  }
  if (allowed(TECHNICAL_ERROR_TYPES, values.errorType)) safe.errorType = values.errorType;
  if (allowed(TECHNICAL_SCRIPTS, values.script)) safe.script = values.script;
  if (bounded(values.line, 1, 10000000)) safe.line = values.line;
  if (bounded(values.column, 1, 10000000)) safe.column = values.column;
  if (typeof values.online === 'boolean') safe.online = values.online;
  return Object.keys(safe).length ? safe : undefined;
}

function inferOperation(
  route: string,
  method: TechnicalIncidentDiagnostics['method'],
  mediaPurpose: TechnicalFailureInput['mediaPurpose'],
  onboardingStep: TechnicalOnboardingStep | null,
): TechnicalOperation | null {
  const exact = TECHNICAL_ROUTE_OPERATIONS[`${method} ${route}`];
  if (exact) return exact;
  // Older clients supplied only a route for a small set of write-only operations.
  if (!method) {
    if (route.startsWith('/v1/media/uploads/') || route === '/v1/media/request-attachments/upload')
      return TECHNICAL_ROUTE_OPERATIONS[`PUT ${route}`] ?? null;
    if (route.endsWith('/assist') || route.endsWith('/review') || route.endsWith('/finalize'))
      return TECHNICAL_ROUTE_OPERATIONS[`POST ${route}`] ?? null;
  }
  if ((!method || method === 'POST') && route === '/v1/media/presigned-url') {
    if (mediaPurpose === 'portfolio' || onboardingStep === 'PORTFOLIO') return 'portfolio_upload';
    if (mediaPurpose === 'request') return 'request_media_upload';
    if (mediaPurpose === 'avatar') return 'avatar_upload';
  }
  return null;
}

function failureTitle(
  route: string,
  operation: TechnicalOperation | null,
  onboardingStep: TechnicalOnboardingStep | null,
): string {
  // This route is shared by requests, portfolio and avatar uploads. Keep the
  // grouped incident title correct when the outage affects several surfaces.
  if (route === '/v1/media/presigned-url') return 'تعذر تجهيز رفع الصور والوسائط';
  if (operation && operation !== 'api_request') return TECHNICAL_OPERATION_TITLES[operation].ar;
  if (/^\/v1\/me\/request-intakes(?:\/|$)/.test(route)) return 'تعذر معالجة مسودة الطلب';
  if (/^\/v1\/media\/uploads(?:\/|$)/.test(route)) return 'تعذر رفع الوسائط';
  return onboardingStep ? 'تعطل في تسجيل المهني' : 'خطأ تقني';
}

export function sanitizeFailure(input: TechnicalFailureInput) {
  const route = sanitizeIncidentRoute(input.route);
  if (!route || /^\/(?:v1\/)?technical\/incidents(?:\/|$)/u.test(route)) return null;
  const code: TechnicalErrorCode = (TECHNICAL_ERROR_CODES as readonly string[]).includes(input.code)
    ? (input.code as TechnicalErrorCode)
    : 'INTERNAL_ERROR';
  const onboardingStep = (TECHNICAL_ONBOARDING_STEPS as readonly string[]).includes(
    input.onboardingStep ?? '',
  )
    ? (input.onboardingStep as TechnicalOnboardingStep)
    : null;
  const diagnostics = sanitizeDiagnostics(input.diagnostics, input.method);
  const operation =
    inferOperation(route, diagnostics?.method, input.mediaPurpose, onboardingStep) ??
    ((TECHNICAL_OPERATIONS as readonly string[]).includes(input.operation ?? '')
      ? (input.operation as TechnicalOperation)
      : null);
  const application = resolveTechnicalApplication(
    input.application,
    route,
    onboardingStep,
    input.mediaPurpose,
    diagnostics?.page,
  );
  const requestId = isSafeCorrelationId(input.requestId) ? input.requestId! : null;
  const statusCode =
    Number.isInteger(input.statusCode) && input.statusCode! >= 500 && input.statusCode! <= 599
      ? input.statusCode!
      : null;
  const release = input.release && /^[a-f0-9]{7,64}$/i.test(input.release) ? input.release : null;
  const diagnosticCode =
    input.source === 'SERVER' ? sanitizeServerDiagnosticCode(input.diagnosticCode) : null;
  // Keep the scanner outage separate from other errors on the payments route.
  // All replicas observing a given cause share a single event per five minutes.
  const scanner = diagnosticCode?.startsWith('RECEIPT_SCANNER_');
  // A page can fail while reading or writing. Keep each actionable operation
  // separate without creating groups from user IDs or arbitrary coordinates.
  const group = [route, code];
  if (scanner) group.push('receipt-scanner');
  else if (code === 'CLIENT_RUNTIME_ERROR' && operation && operation !== 'page_render')
    group.push(operation);
  const fingerprint = createHash('sha256').update(JSON.stringify(group)).digest('hex');
  const event = scanner
    ? [diagnosticCode, Math.floor(Date.now() / 300_000)]
    : [input.actorUserId ?? null, requestId ?? randomUUID()];
  const eventKey = createHash('sha256').update(JSON.stringify(event)).digest('hex');
  const priority: TechnicalIncidentPriority =
    onboardingStep || route.includes('/provider/onboarding') ? 'CRITICAL' : 'HIGH';
  const title = scanner
    ? `تعطل الفحص الآلي لإيصالات الباقات السنوية · ${code}`
    : `${failureTitle(route, operation, onboardingStep)} · ${code}`;
  return {
    route,
    coalesceBy: scanner ? diagnosticCode : null,
    application,
    code,
    onboardingStep,
    operation,
    requestId,
    statusCode,
    release,
    diagnosticCode,
    diagnostics,
    fingerprint,
    eventKey,
    priority,
    title,
  };
}

/** Staff notes are bounded and common secret/contact forms are removed at the write boundary. */
export function sanitizeIncidentNote(value: string | undefined): string | null {
  if (!value) return null;
  return (
    Array.from(value)
      .filter(
        (character) => character.charCodeAt(0) >= 32 || ['\t', '\n', '\r'].includes(character),
      )
      .join('')
      .replace(/\bBearer\s+[^\s]+/gi, '[محجوب]')
      .replace(
        /\b(?:password|token|secret|authorization|cookie|api[-_]?key)\s*[:=]\s*[^\s,;]+/gi,
        '[محجوب]',
      )
      .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[بريد محجوب]')
      .replace(/https?:\/\/[^\s]+/gi, '[رابط محجوب]')
      .replace(/\+?\d[\d\s()-]{7,}\d/g, '[رقم محجوب]')
      .trim()
      .slice(0, 1000) || null
  );
}

export function canDeferFromOccurrence(
  taskId: string,
  occurrence: {
    source: string;
    statusCode: number | null;
    onboardingStep: string | null;
    operation: string | null;
  },
  route: string,
  code: string,
): boolean {
  if (taskId === 'PORTFOLIO') {
    // A failed map lookup or avatar upload on the same screen is unrelated.
    const portfolio =
      occurrence.operation === 'portfolio_upload' || occurrence.operation === 'portfolio_save';
    const matches =
      (portfolio || (!occurrence.operation && occurrence.onboardingStep === 'PORTFOLIO')) &&
      [
        '/v1/media/presigned-url',
        '/v1/media/uploads/portfolio',
        '/v1/media/uploads/:id',
        '/v1/me/provider/portfolio',
      ].includes(route);
    return (
      matches &&
      ((occurrence.source === 'SERVER' && (occurrence.statusCode ?? 0) >= 500) ||
        (occurrence.source === 'FRONTEND' &&
          (['NETWORK_ERROR', 'UPLOAD_NETWORK_ERROR'].includes(code) ||
            (code === 'DEPENDENCY_UNAVAILABLE' && (occurrence.statusCode ?? 0) >= 500))))
    );
  }
  if (occurrence.source !== 'SERVER' || (occurrence.statusCode ?? 0) < 500) return false;
  if (taskId === 'WORKING_HOURS') return route === '/v1/me/provider/onboarding/steps/AVAILABILITY';
  if (taskId === 'PUBLIC_PROFILE') return route === '/v1/me/provider/onboarding/steps/PROFILE';
  return false;
}
