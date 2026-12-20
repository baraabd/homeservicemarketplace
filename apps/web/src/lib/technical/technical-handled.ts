import { isCancelledError, type QueryClient } from '@tanstack/react-query';
import type {
  TechnicalIncidentDiagnostics,
  TechnicalOperation,
} from '@homeservicemarketplace/contracts';
import { authRequestScope } from '../auth-session-boundary';
import { runtimeDiagnostics } from './technical-diagnostics';
import {
  currentOnboardingStep,
  currentTechnicalApplication,
  technicalDuration,
  technicalRoute,
  type TechnicalFailureEvent,
} from './technical-events';

type Observer = (failure: TechnicalFailureEvent, diagnostics: TechnicalIncidentDiagnostics) => void;
const observers = new Map<Observer, WeakSet<object>>();

export function observeHandledFailures(observer: Observer, reported = new WeakSet<object>()) {
  observers.set(observer, reported);
  return () => observers.delete(observer);
}

// Transport failures have their own observer. A user cancelling a task or
// refusing a browser permission is also not a client defect.
const ignored = new Set([
  'AbortError',
  'CanceledError',
  'NotAllowedError',
  'PortfolioUploadError',
  'AvatarUploadError',
  'MediaUploadError',
]);

/** Capture the initiating page before awaiting work. The returned callback can
 * be used from a catch without changing the original error or the UI recovery.
 * Never retain keys, variables, results, exception messages or response bodies. */
export function watchClientAction(operation: TechnicalOperation = 'client_action', route?: string) {
  if (typeof window === 'undefined') return () => undefined;
  const page = technicalRoute(window.location.pathname);
  const scope = authRequestScope();
  const application = currentTechnicalApplication();
  const started = performance.now();
  return (error: unknown) => {
    try {
      if (
        !page ||
        !observers.size ||
        scope !== authRequestScope() ||
        !(error instanceof Error) ||
        ignored.has(error.name) ||
        isCancelledError(error)
      )
        return;
      const diagnostics = runtimeDiagnostics(error, 'boundary');
      if (!diagnostics) return;
      const failure: TechnicalFailureEvent = {
        source: 'FRONTEND',
        code: 'CLIENT_RUNTIME_ERROR',
        operation,
        route: route ? (technicalRoute(route) ?? page) : page,
        application,
        onboardingStep: currentOnboardingStep(page),
      };
      for (const [observe, reported] of observers) {
        if (reported.has(error)) continue;
        reported.add(error);
        observe(failure, { ...diagnostics, page, durationMs: technicalDuration(started) });
      }
    } catch {
      // Even an exception with a throwing getter must not break cache notification.
    }
  };
}

/** A stale preview, closed dialog or aborted render must neither report nor
 * update the UI. Evaluate the original lifecycle guard once at rejection. */
export function onActionFailure(isCurrent: () => boolean, recover: (error: unknown) => void) {
  const report = watchClientAction();
  return (error: unknown) => {
    if (!isCurrent()) return;
    report(error);
    recover(error);
  };
}

/** Run once per QueryClient. Cache-owned listeners survive a cache clear and
 * are collected with the client. Only the terminal error after retry is sent. */
export function monitorQueryFailures(client: QueryClient) {
  const pending = new WeakMap<object, ReturnType<typeof watchClientAction>>();
  function settle(task: object, action: { type: string; error?: unknown }) {
    if (action.type === 'error') pending.get(task)?.(action.error);
    if (action.type === 'success' || action.type === 'error') pending.delete(task);
  }
  client.getQueryCache().subscribe((event) => {
    if (event.type === 'removed') pending.delete(event.query);
    if (event.type !== 'updated') return;
    // setQueryData can succeed independently during an outstanding fetch.
    if (event.action.type === 'success' && event.action.manual) return;
    if (event.action.type === 'fetch') {
      if (event.query.queryKey[0] !== 'technical')
        pending.set(event.query, watchClientAction('query_load'));
    } else settle(event.query, event.action);
  });
  client.getMutationCache().subscribe((event) => {
    if (event.type === 'removed') pending.delete(event.mutation);
    if (event.type !== 'updated') return;
    if (event.action.type === 'pending') {
      if (!pending.has(event.mutation))
        pending.set(event.mutation, watchClientAction('mutation_execute'));
    } else settle(event.mutation, event.action);
  });
}
