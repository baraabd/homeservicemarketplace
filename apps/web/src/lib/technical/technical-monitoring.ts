import {
  TECHNICAL_ONBOARDING_STEPS,
  TECHNICAL_OPERATIONS,
  type TechnicalIncidentReportRequest,
} from '@homeservicemarketplace/contracts';
import { isAxiosError } from 'axios';
import { api } from '../api';
import { authRequestScope, isLocallySignedOut } from '../auth-session-boundary';
import {
  TECHNICAL_FAILURE_EVENT,
  currentOnboardingStep,
  isApplicationScript,
  technicalRoute,
} from './technical-events';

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

  const queue = (candidate: TechnicalIncidentReportRequest) => {
    if (!current()) return;
    const route = technicalRoute(candidate.route);
    if (!route) return;
    const now = Date.now();
    for (const [key, time] of seen) if (now - time >= DUPLICATE_WINDOW) seen.delete(key);
    const key = `${candidate.code}:${route}:${candidate.onboardingStep ?? ''}`;
    if (seen.has(key) || pending.length >= MAX_PENDING || seen.size >= 100) return;
    seen.set(key, now);
    // No arbitrary CustomEvent fields may travel to the server.
    pending.push({
      source: 'FRONTEND',
      code: candidate.code,
      route,
      operation:
        candidate.operation && TECHNICAL_OPERATIONS.includes(candidate.operation)
          ? candidate.operation
          : undefined,
      onboardingStep:
        candidate.onboardingStep && TECHNICAL_ONBOARDING_STEPS.includes(candidate.onboardingStep)
          ? candidate.onboardingStep
          : undefined,
      requestId: crypto.randomUUID(),
    });
    void flush();
  };

  const reportFailure = (event: Event) => {
    const detail = (event as CustomEvent<TechnicalIncidentReportRequest>).detail;
    if (
      detail &&
      [
        'NETWORK_ERROR',
        'REQUEST_TIMEOUT',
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
