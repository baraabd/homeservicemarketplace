import { observeRenderFailures } from './technical-events';

type ReportFailure = (error: unknown, source: 'boundary' | 'rejection' | ErrorEvent) => void;

/** The active session decides which diagnostics may leave the browser. */
export function observeRuntimeFailures(report: ReportFailure): () => void {
  const detachBoundary = observeRenderFailures((error) => report(error, 'boundary'));
  const runtimeError = (event: ErrorEvent) => report(event.error, event);
  const rejection = (event: PromiseRejectionEvent) => report(event.reason, 'rejection');
  window.addEventListener('error', runtimeError);
  window.addEventListener('unhandledrejection', rejection);
  return () => {
    detachBoundary();
    window.removeEventListener('error', runtimeError);
    window.removeEventListener('unhandledrejection', rejection);
  };
}
