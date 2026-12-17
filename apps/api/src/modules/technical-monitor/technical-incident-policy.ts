import { createHash, randomUUID } from 'node:crypto';
import {
  TECHNICAL_APPLICATIONS,
  TECHNICAL_ERROR_CODES,
  TECHNICAL_ERROR_TYPES,
  TECHNICAL_HTTP_METHODS,
  TECHNICAL_SCRIPTS,
  TECHNICAL_ONBOARDING_STEPS,
  TECHNICAL_OPERATIONS,
  type TechnicalApplication,
  type TechnicalErrorCode,
  type TechnicalIncidentDiagnostics,
  type TechnicalIncidentPriority,
  type TechnicalOnboardingStep,
  type TechnicalOperation,
} from '@homeservicemarketplace/contracts';
import { isSafeCorrelationId } from '../../infrastructure/telemetry/trace-context';

const ROUTE_SEGMENTS = new Set([
  'v1',
  'auth',
  'login',
  'register',
  'disputes',
  'signup',
  'verify-email',
  'forgot-password',
  'check-email',
  'reset-password',
  'select',
  'manual-payments',
  'my-plan',
  'financial-operations',
  'financial-history',
  'technical-team',
  'verify-otp',
  'resend-otp',
  'refresh',
  'logout',
  'session',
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
  'annual-plans',
  'plans',
  'invoices',
  'refunds',
  'settings',
  'dashboard',
  'stats',
  'health',
  'ready',
  'live',
  'request-intake',
  'request-intakes',
  'request-attachments',
  'assist',
  'discard',
  'templates',
  'finalize',
  'intake',
  'catalog',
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
  'hub',
  'status',
  'feedback',
  'user',
  'users',
  'technical',
  'incidents',
  'report',
  'accounts',
  'assignees',
]);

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
  input: TechnicalFailureInput,
  route: string,
  onboardingStep: TechnicalOnboardingStep | null,
): TechnicalOperation | null {
  const method = input.method?.toUpperCase();
  const post = method === undefined || method === 'POST';
  if (post && /^\/v1\/me\/request-intakes\/[^/]+\/assist$/.test(route))
    return 'request_intake_assist';
  if (post && /^\/v1\/me\/request-intakes\/[^/]+\/review$/.test(route))
    return 'request_intake_review';
  if (
    (method === 'POST' && route === '/v1/me/request-intakes') ||
    (method === 'PATCH' && /^\/v1\/me\/request-intakes\/[^/]+$/.test(route))
  )
    return 'request_intake_save';
  if (method === 'POST' && route === '/v1/me/requests') return 'request_publish';
  if (post && route === '/v1/media/request-attachments/finalize') return 'request_media_confirm';
  if (
    (method === undefined || method === 'PUT') &&
    route === '/v1/media/request-attachments/upload'
  )
    return 'request_media_upload';
  if ((method === undefined || method === 'PUT') && route === '/v1/media/uploads/portfolio')
    return 'portfolio_upload';
  if (method === 'POST' && route === '/v1/me/provider/portfolio') return 'portfolio_save';
  if (post && route === '/v1/media/presigned-url') {
    if (input.mediaPurpose === 'portfolio' || onboardingStep === 'PORTFOLIO')
      return 'portfolio_upload';
    if (input.mediaPurpose === 'request') return 'request_media_upload';
  }
  return null;
}

const OPERATION_TITLES: Record<TechnicalOperation, string> = {
  portfolio_upload: 'تعذر رفع صور أعمال المهني',
  portfolio_save: 'تعذر حفظ معرض أعمال المهني',
  availability_save: 'تعذر حفظ أوقات عمل المهني',
  public_profile_save: 'تعذر حفظ الملف العام للمهني',
  onboarding_save: 'تعذر حفظ بيانات تسجيل المهني',
  onboarding_submit: 'تعذر إرسال تسجيل المهني للمراجعة',
  api_request: 'خطأ تقني في الاتصال بالخدمة',
  page_render: 'تعذر عرض صفحة التطبيق',
  request_intake_save: 'تعذر حفظ وصف الطلب',
  request_intake_assist: 'تعذر تشغيل المساعد الذكي للطلب',
  request_intake_review: 'تعذر مراجعة وصف الطلب',
  request_publish: 'تعذر نشر طلب الخدمة',
  request_media_upload: 'تعذر رفع صور الطلب',
  request_media_confirm: 'تعذر تأكيد رفع صور الطلب',
};

function failureTitle(
  route: string,
  operation: TechnicalOperation | null,
  onboardingStep: TechnicalOnboardingStep | null,
): string {
  // This route is shared by requests, portfolio and avatar uploads. Keep the
  // grouped incident title correct when the outage affects several surfaces.
  if (route === '/v1/media/presigned-url') return 'تعذر تجهيز رفع الصور والوسائط';
  if (operation && operation !== 'api_request') return OPERATION_TITLES[operation];
  if (/^\/v1\/me\/request-intakes(?:\/|$)/.test(route)) return 'تعذر معالجة مسودة الطلب';
  if (/^\/v1\/media\/uploads(?:\/|$)/.test(route)) return 'تعذر رفع الوسائط';
  return onboardingStep ? 'تعطل في تسجيل المهني' : 'خطأ تقني';
}

export function sanitizeFailure(input: TechnicalFailureInput) {
  const route = sanitizeIncidentRoute(input.route);
  if (!route || route.startsWith('/v1/technical/') || route.startsWith('/technical/incidents'))
    return null;
  const code: TechnicalErrorCode = (TECHNICAL_ERROR_CODES as readonly string[]).includes(input.code)
    ? (input.code as TechnicalErrorCode)
    : 'INTERNAL_ERROR';
  const onboardingStep = (TECHNICAL_ONBOARDING_STEPS as readonly string[]).includes(
    input.onboardingStep ?? '',
  )
    ? (input.onboardingStep as TechnicalOnboardingStep)
    : null;
  const operation =
    inferOperation(input, route, onboardingStep) ??
    ((TECHNICAL_OPERATIONS as readonly string[]).includes(input.operation ?? '')
      ? (input.operation as TechnicalOperation)
      : null);
  const diagnostics = sanitizeDiagnostics(input.diagnostics, input.method);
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
  const fingerprint = createHash('sha256')
    .update(JSON.stringify(scanner ? [route, code, 'receipt-scanner'] : [route, code]))
    .digest('hex');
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
  const step = occurrence.onboardingStep;
  if (taskId === 'PORTFOLIO') {
    const matches = step === 'PORTFOLIO' || /\/(?:portfolio|media)(?:\/|$)/.test(route);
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
