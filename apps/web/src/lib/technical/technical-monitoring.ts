import type {
  TechnicalIncidentDiagnostics,
  TechnicalIncidentReportRequest,
  TechnicalOnboardingStep,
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
  observeRenderFailures,
  technicalRoute,
  type TechnicalFailureEvent,
} from './technical-events';
import { runtimeDiagnostics, transportDiagnostics } from './technical-diagnostics';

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

// This observer also starts on the public selector after session restoration.
// Keep its runtime independent of the server's CommonJS contracts barrel. The
// exhaustive records make a changed shared union require an explicit review of
// this browser metadata boundary; only own keys are accepted from CustomEvents.
const ONBOARDING_STEPS = {
  BASIC_INFO: true,
  SERVICES: true,
  WORK_AREA: true,
  WORKING_HOURS: true,
  PORTFOLIO: true,
  PUBLIC_PROFILE: true,
  REVIEW_SUBMISSION: true,
  IDENTITY: true,
  LOCATION: true,
  SPECIALTIES: true,
  EXPERIENCE: true,
  AVAILABILITY: true,
  PROFILE: true,
  CONSENT: true,
  REVIEW: true,
} as const satisfies Record<TechnicalOnboardingStep, true>;
const OPERATIONS = {
  portfolio_upload: true,
  portfolio_save: true,
  availability_save: true,
  public_profile_save: true,
  onboarding_save: true,
  onboarding_submit: true,
  api_request: true,
  page_render: true,
  request_intake_save: true,
  request_intake_assist: true,
  request_intake_review: true,
  request_publish: true,
  request_media_upload: true,
  request_media_confirm: true,
} as const satisfies Record<TechnicalOperation, true>;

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
    let delivered = false;
    try {
      const report = pending[0];
      await api.post('/v1/technical/incidents/report', report, {
        timeout: 5000,
        signal: controller.signal,
      });
      if (currentFlight()) {
        pending.shift();
        delivered = true;
      }
    } catch (failure) {
      if (
        currentFlight() &&
        isAxiosError(failure) &&
        failure.response &&
        [400, 403, 404, 422].includes(failure.response.status)
      )
        pending.shift();
      // The next online/timer event retries a bounded metadata item. Never report
      // the reporting endpoint, expose its failure, or interfere with navigation.
    } finally {
      // A late completion from the departing document must not consume a
      // restored page's queue or release its newer request's send lock.
      if (controller === abort) {
        sending = false;
        if (delivered && pending.length) void flush();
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
      Object.prototype.hasOwnProperty.call(OPERATIONS, candidate.operation)
        ? candidate.operation === 'api_request'
          ? technicalOperation(route, diagnostics.method)
          : candidate.operation
        : undefined;
    const onboardingStep =
      typeof candidate.onboardingStep === 'string' &&
      Object.prototype.hasOwnProperty.call(ONBOARDING_STEPS, candidate.onboardingStep)
        ? candidate.onboardingStep
        : undefined;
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
      queue(detail, transportDiagnostics(detail));
  };
  const reportRuntime = (error: unknown, source: 'boundary' | 'rejection' | ErrorEvent) => {
    if (!current()) return;
    const diagnostics = runtimeDiagnostics(error, source);
    if (!diagnostics?.page) return;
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
  const detachBoundary = observeRenderFailures((error) => reportRuntime(error, 'boundary'));
  const runtimeError = (event: ErrorEvent) => reportRuntime(event.error, event);
  const rejection = (event: PromiseRejectionEvent) => reportRuntime(event.reason, 'rejection');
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
  window.addEventListener('error', runtimeError);
  window.addEventListener('unhandledrejection', rejection);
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
    detachBoundary();
    cancelResumeFrame();
    abort.abort();
    pending.length = 0;
    seen.clear();
    window.clearInterval(timer);
    window.removeEventListener(TECHNICAL_FAILURE_EVENT, reportFailure);
    window.removeEventListener('error', runtimeError);
    window.removeEventListener('unhandledrejection', rejection);
    window.removeEventListener('online', retry);
    window.removeEventListener('beforeunload', suspend);
    window.removeEventListener('pagehide', pagehide);
    window.removeEventListener('pageshow', pageshow);
    window.removeEventListener('pointerdown', continuedInteraction, true);
    window.removeEventListener('keydown', continuedInteraction, true);
  };
}
