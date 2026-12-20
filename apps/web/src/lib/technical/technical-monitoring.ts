import type {
  TechnicalIncidentDiagnostics,
  TechnicalIncidentReportRequest,
  TechnicalOperation,
} from '@homeservicemarketplace/contracts';
import { isAxiosError } from 'axios';
import { api } from '../api';
import { authRequestScope, isLocallySignedOut } from '../auth-session-boundary';
import {
  TECHNICAL_FAILURE_EVENT,
  currentOnboardingStep,
  currentTechnicalApplication,
  technicalApplication,
  technicalMetadata,
  technicalRoute,
  type TechnicalFailureEvent,
} from './technical-events';
import { observeHandledFailures } from './technical-handled';
import { observeRuntimeFailures } from './technical-runtime';
import { observeAssetFailures } from './technical-assets';
import { runtimeDiagnostics, transportDiagnostics } from './technical-diagnostics';

export function technicalOperation(route: string, method?: string): TechnicalOperation {
  // The uploader supplies an explicit operation for portfolio and avatar presigns.
  if (route === '/v1/media/presigned-url') return 'request_media_upload';
  return technicalMetadata.routes[`${method?.toUpperCase()} ${route}`] ?? 'api_request';
}

const MAX_PENDING = 20;
const DUPLICATE_WINDOW = 60_000;
const FAILURE_CODES = new Set([
  'NETWORK_ERROR',
  'REQUEST_TIMEOUT',
  'UPLOAD_NETWORK_ERROR',
  'UPLOAD_FAILED',
  'CLIENT_RUNTIME_ERROR',
  'CLIENT_UNHANDLED_REJECTION',
  'DEPENDENCY_UNAVAILABLE',
]);

function serverStatus(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= 500 && value <= 599
    ? value
    : undefined;
}

/**
 * One bounded observer per authenticated identity. Only fixed diagnostic metadata
 * enters the in-memory queue; logout discards it. Reporting never delays user work.
 */
export function attachTechnicalMonitoring(): () => void {
  const scope = authRequestScope();
  const pending: TechnicalIncidentReportRequest[] = [];
  const seen = new Map<string, number>();
  let active = true;
  let suspended = false;
  let hidden = false;
  let sending = false;
  let abort = new AbortController();
  let resumeFrame: number | undefined;
  let resumeRevision = 0;
  const current = () =>
    active && !suspended && scope === authRequestScope() && !isLocallySignedOut();

  const flush = async () => {
    if (sending || !current() || navigator.onLine === false || pending.length === 0) return;
    sending = true;
    const controller = abort;
    const currentFlight = () => controller === abort && current();
    let advance = false;
    try {
      const report = pending[0];
      await api.post('/v1/technical/incidents/report', report, {
        timeout: 5000,
        signal: controller.signal,
      });
      if (currentFlight()) {
        pending.shift();
        advance = true;
      }
    } catch (failure) {
      if (
        currentFlight() &&
        isAxiosError(failure) &&
        failure.response &&
        [400, 401, 403, 404, 422].includes(failure.response.status)
      ) {
        pending.shift();
        advance = true;
      }
      // The next online/timer event retries a bounded metadata item. Never report
      // the reporting endpoint, expose its failure, or interfere with navigation.
    } finally {
      // A late completion from the departing document must not consume a
      // restored page's queue or release its newer request's send lock.
      if (controller === abort) {
        sending = false;
        if (advance && pending.length) void flush();
      }
    }
  };

  const queue = (candidate: TechnicalFailureEvent, diagnostics: TechnicalIncidentDiagnostics) => {
    if (!current()) return;
    const route = technicalRoute(candidate.route);
    if (!route) return;
    const now = Date.now();
    for (const [key, time] of seen) if (now - time >= DUPLICATE_WINDOW) seen.delete(key);
    const application =
      technicalApplication(candidate.application) ?? currentTechnicalApplication();
    const operation =
      typeof candidate.operation === 'string' &&
      technicalMetadata.operations.includes(candidate.operation)
        ? candidate.operation === 'api_request'
          ? technicalOperation(route, diagnostics.method)
          : candidate.operation
        : undefined;
    const onboardingStep =
      typeof candidate.onboardingStep === 'string' &&
      technicalMetadata.steps.includes(candidate.onboardingStep)
        ? candidate.onboardingStep
        : undefined;
    const statusCode = serverStatus(candidate.statusCode);
    if (candidate.code === 'DEPENDENCY_UNAVAILABLE' && !statusCode) return;
    const key = [
      application,
      candidate.code,
      route,
      operation,
      onboardingStep,
      diagnostics.method,
      diagnostics.page,
      diagnostics.errorType,
      diagnostics.script,
      diagnostics.line,
      diagnostics.column,
      statusCode,
    ].join(':');
    if (seen.has(key) || pending.length >= MAX_PENDING || seen.size >= 100) return;
    seen.set(key, now);
    // No arbitrary CustomEvent fields may travel to the server.
    pending.push({
      source: 'FRONTEND',
      application,
      code: candidate.code,
      route,
      operation,
      diagnostics,
      onboardingStep,
      requestId: crypto.randomUUID?.(),
      statusCode,
    });
    void flush();
  };

  const reportFailure = (event: Event) => {
    const detail = (event as CustomEvent<TechnicalFailureEvent>).detail;
    if (detail && FAILURE_CODES.has(detail.code)) queue(detail, transportDiagnostics(detail));
  };
  // A caught query error can also surface at a render boundary or as a rejected
  // promise. Weak identity tracking ends with this observer's session.
  const reported = new WeakSet<object>();
  const reportRuntime = (error: unknown, source: 'boundary' | 'rejection' | ErrorEvent) => {
    if (!current()) return;
    const diagnostics = runtimeDiagnostics(error, source);
    if (!diagnostics?.page) return;
    if (error && typeof error === 'object') {
      if (reported.has(error)) return;
      reported.add(error);
    }
    queue(
      {
        source: 'FRONTEND',
        code: source === 'rejection' ? 'CLIENT_UNHANDLED_REJECTION' : 'CLIENT_RUNTIME_ERROR',
        route: diagnostics.page,
        operation: 'page_render',
        onboardingStep: currentOnboardingStep(diagnostics.page),
      },
      diagnostics,
    );
  };
  const detachRuntime = observeRuntimeFailures(reportRuntime);
  const detachHandled = observeHandledFailures(queue, reported);
  const detachAssets = observeAssetFailures(queue);
  const retry = () => {
    void flush();
  };
  const cancelResumeFrame = () => {
    resumeRevision += 1;
    if (resumeFrame !== undefined) window.cancelAnimationFrame(resumeFrame);
    resumeFrame = undefined;
  };
  const suspend = () => {
    // A departing document can reject its ordinary requests. Do not start a
    // diagnostic XHR from those rejections while the browser destroys the page.
    suspended = true;
    cancelResumeFrame();
    abort.abort();
  };
  const resume = () => {
    if (!active || !suspended || scope !== authRequestScope() || isLocallySignedOut()) return;
    cancelResumeFrame();
    suspended = false;
    abort = new AbortController();
    sending = false;
    void flush();
  };
  const pagehide = () => {
    hidden = true;
    suspend();
  };
  const pageshow = (event: PageTransitionEvent) => {
    if (!event.persisted) return;
    hidden = false;
    resume();
  };
  const continuedInteraction = (event: Event) => {
    // Canceling the browser's unsaved-work dialog has no reliable lifecycle
    // event. Trusted input can also reach the old document during an accepted
    // slow navigation. Wait for its next rendering opportunity before resuming;
    // WebKit suspends those callbacks while the accepted departure is pending.
    // A persisted pageshow is authoritative and can resume directly above.
    if (
      !event.isTrusted ||
      !active ||
      !suspended ||
      hidden ||
      document.visibilityState === 'hidden' ||
      resumeFrame !== undefined
    )
      return;
    const revision = resumeRevision;
    resumeFrame = window.requestAnimationFrame(() => {
      // Do not let a canceled older callback clear or reopen a newer attempt.
      if (revision !== resumeRevision) return;
      resumeFrame = undefined;
      if (hidden || document.visibilityState === 'hidden') return;
      resume();
    });
  };
  window.addEventListener(TECHNICAL_FAILURE_EVENT, reportFailure);
  window.addEventListener('online', retry);
  // WebKit can reject pending GETs before pagehide. Fence their diagnostics at
  // the earlier event without preventing navigation or requesting a dialog.
  window.addEventListener('beforeunload', suspend);
  window.addEventListener('pagehide', pagehide);
  window.addEventListener('pageshow', pageshow);
  window.addEventListener('pointerdown', continuedInteraction, true);
  window.addEventListener('keydown', continuedInteraction, true);
  const timer = window.setInterval(retry, 30_000);
  return () => {
    active = false;
    detachRuntime();
    detachHandled();
    detachAssets();
    cancelResumeFrame();
    abort.abort();
    pending.length = 0;
    seen.clear();
    window.clearInterval(timer);
    window.removeEventListener(TECHNICAL_FAILURE_EVENT, reportFailure);
    window.removeEventListener('online', retry);
    window.removeEventListener('beforeunload', suspend);
    window.removeEventListener('pagehide', pagehide);
    window.removeEventListener('pageshow', pageshow);
    window.removeEventListener('pointerdown', continuedInteraction, true);
    window.removeEventListener('keydown', continuedInteraction, true);
  };
}
