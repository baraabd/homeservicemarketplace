import { createHash, randomUUID } from 'node:crypto';
import {
  TECHNICAL_ERROR_CODES,
  TECHNICAL_ONBOARDING_STEPS,
  TECHNICAL_OPERATIONS,
  type TechnicalErrorCode,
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
  code: string;
  route: string;
  actorUserId?: string | null;
  operation?: string;
  onboardingStep?: string;
  statusCode?: number;
  requestId?: string;
  release?: string;
  diagnosticCode?: string;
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
  const operation = (TECHNICAL_OPERATIONS as readonly string[]).includes(input.operation ?? '')
    ? (input.operation as TechnicalOperation)
    : null;
  const requestId = isSafeCorrelationId(input.requestId) ? input.requestId! : null;
  const statusCode =
    Number.isInteger(input.statusCode) && input.statusCode! >= 500 && input.statusCode! <= 599
      ? input.statusCode!
      : null;
  const release = input.release && /^[a-f0-9]{7,64}$/i.test(input.release) ? input.release : null;
  const diagnosticCode =
    input.source === 'SERVER' &&
    [
      'MEDIA_STORAGE_MISCONFIGURED',
      'MEDIA_STORAGE_ACCESS_DENIED',
      'MEDIA_STORAGE_UNAVAILABLE',
    ].includes(input.diagnosticCode ?? '')
      ? input.diagnosticCode!
      : null;
  const fingerprint = createHash('sha256')
    .update(JSON.stringify([route, code]))
    .digest('hex');
  const eventKey = createHash('sha256')
    .update(JSON.stringify([input.actorUserId ?? null, requestId ?? randomUUID()]))
    .digest('hex');
  const priority: TechnicalIncidentPriority =
    onboardingStep || route.includes('/provider/onboarding') ? 'CRITICAL' : 'HIGH';
  const title = `${onboardingStep ? 'تعطل في تسجيل المهني' : 'خطأ تقني'} · ${code}`;
  return {
    route,
    code,
    onboardingStep,
    operation,
    requestId,
    statusCode,
    release,
    diagnosticCode,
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
