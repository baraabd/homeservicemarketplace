import {
  TECHNICAL_ONBOARDING_STEPS,
  TECHNICAL_OPERATIONS,
  TECHNICAL_APPLICATIONS,
  type TechnicalIncidentReportRequest,
  type TechnicalOperation,
} from '@homeservicemarketplace/contracts';
import { isAxiosError } from 'axios';
import { api } from '../api';
import { authRequestScope, isLocallySignedOut } from '../auth-session-boundary';
import {
  TECHNICAL_FAILURE_EVENT,
  currentOnboardingStep,
  currentTechnicalApplication,
  isApplicationScript,
  technicalRoute,
  type TechnicalFailureEvent,
} from './technical-events';

export function technicalOperation(route: string, method?: string): TechnicalOperation {
  if (route.startsWith('/v1/me/request-intakes')) {
    if (route.endsWith('/assist')) return 'request_intake_assist';
    if (route.endsWith('/review')) return 'request_intake_review';
    if (['post', 'patch'].includes(method?.toLowerCase() ?? '')) return 'request_intake_save';
  }
  if (['/v1/requests', '/v1/me/requests'].includes(route) && method?.toLowerCase() === 'post')
    return 'request_publish';
  if (route === '/v1/media/request-attachments/finalize') return 'request_media_confirm';
  if (route === '/v1/media/presigned-url' || route === '/v1/media/request-attachments/upload')
    return 'request_media_upload';
  return 'api_request';
}

const MAX_PENDING = 20;
const DUPLICATE_WINDOW = 60_000;

/**
 * One bounded observer per authenticated identity. Only fixed diagnostic metadata
 * enters the in-memory queue; logout discards it. Reporting never delays user work.
 */
export function attachTechnicalMonitoring(): () => void {
  const scope = authRequestScope();
  const pending: TechnicalIncidentReportRequest[] = [];
  const seen = new Map<string, number>();
  let active = true;
  let sending = false;
  const abort = new AbortController();
  const current = () => active && scope === authRequestScope() && !isLocallySignedOut();

  const flush = async () => {
    if (sending || !current() || navigator.onLine === false || pending.length === 0) return;
    sending = true;
    let delivered = false;
    try {
      const report = pending[0];
      await api.post('/v1/technical/incidents/report', report, {
        timeout: 5000,
        signal: abort.signal,
      });
      if (current()) {
        pending.shift();
        delivered = true;
      }
    } catch (failure) {
      if (
        current() &&
        isAxiosError(failure) &&
        failure.response &&
        [400, 403, 404, 422].includes(failure.response.status)
      )
        pending.shift();
      // The next online/timer event retries a bounded metadata item. Never report
      // the reporting endpoint, expose its failure, or interfere with navigation.
    } finally {
      sending = false;
      if (delivered && pending.length) void flush();
    }
  };

  const queue = (candidate: TechnicalFailureEvent) => {
    if (!current()) return;
    const route = technicalRoute(candidate.route);
    if (!route) return;
    const now = Date.now();
    for (const [key, time] of seen) if (now - time >= DUPLICATE_WINDOW) seen.delete(key);
    const application =
      candidate.application && TECHNICAL_APPLICATIONS.includes(candidate.application)
        ? candidate.application
        : currentTechnicalApplication();
    const operation =
      candidate.operation && TECHNICAL_OPERATIONS.includes(candidate.operation)
        ? candidate.operation === 'api_request'
          ? technicalOperation(route, candidate.method)
          : candidate.operation
        : undefined;
    const onboardingStep =
      candidate.onboardingStep && TECHNICAL_ONBOARDING_STEPS.includes(candidate.onboardingStep)
        ? candidate.onboardingStep
        : undefined;
    const key = `${application}:${candidate.code}:${route}:${operation ?? ''}:${onboardingStep ?? ''}`;
    if (seen.has(key) || pending.length >= MAX_PENDING || seen.size >= 100) return;
    seen.set(key, now);
    // No arbitrary CustomEvent fields may travel to the server.
    pending.push({
      source: 'FRONTEND',
      application,
      code: candidate.code,
      route,
      operation,
      onboardingStep,
      requestId: crypto.randomUUID(),
      statusCode:
        Number.isInteger(candidate.statusCode) &&
        candidate.statusCode! >= 500 &&
        candidate.statusCode! <= 599
          ? candidate.statusCode
          : undefined,
    });
    void flush();
  };

  const reportFailure = (event: Event) => {
    const detail = (event as CustomEvent<TechnicalFailureEvent>).detail;
    if (
      detail &&
      [
        'NETWORK_ERROR',
        'REQUEST_TIMEOUT',
        'UPLOAD_NETWORK_ERROR',
        'UPLOAD_FAILED',
        'CLIENT_RUNTIME_ERROR',
        'CLIENT_UNHANDLED_REJECTION',
      ].includes(detail.code)
    )
      queue(detail);
  };
  const runtimeError = (event: ErrorEvent) => {
    if (!isApplicationScript(event.filename)) return;
    queue({
      source: 'FRONTEND',
      code: 'CLIENT_RUNTIME_ERROR',
      route: window.location.pathname,
      operation: 'page_render',
      onboardingStep: currentOnboardingStep(window.location.pathname),
    });
  };
  const rejection = (event: PromiseRejectionEvent) => {
    // Inspect provenance only. Neither message nor stack is retained or transmitted.
    const stack = event.reason instanceof Error ? (event.reason.stack ?? '') : '';
    if (/(?:chrome|moz|safari)-extension:|SyncroRedux|\b(?:classifier|content)\.js/iu.test(stack))
      return;
    const sources = stack.match(/https?:\/\/[^\s)]+/gu) ?? [];
    if (!sources.some(isApplicationScript)) return;
    queue({
      source: 'FRONTEND',
      code: 'CLIENT_UNHANDLED_REJECTION',
      route: window.location.pathname,
      operation: 'page_render',
      onboardingStep: currentOnboardingStep(window.location.pathname),
    });
  };
  const retry = () => {
    void flush();
  };
  window.addEventListener(TECHNICAL_FAILURE_EVENT, reportFailure);
  window.addEventListener('error', runtimeError);
  window.addEventListener('unhandledrejection', rejection);
  window.addEventListener('online', retry);
  const timer = window.setInterval(retry, 30_000);
  return () => {
    active = false;
    abort.abort();
    pending.length = 0;
    seen.clear();
    window.clearInterval(timer);
    window.removeEventListener(TECHNICAL_FAILURE_EVENT, reportFailure);
    window.removeEventListener('error', runtimeError);
    window.removeEventListener('unhandledrejection', rejection);
    window.removeEventListener('online', retry);
  };
}
