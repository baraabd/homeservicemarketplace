import type {
  TechnicalApplication,
  TechnicalStartupReport,
} from '@homeservicemarketplace/contracts';
import { authRequestScope, isLocallySignedOut } from '../auth-session-boundary';
import {
  currentTechnicalApplication,
  isAuthenticationPage,
  technicalApplication,
} from './technical-application';
import { runtimeDiagnostics } from './technical-diagnostics';
import { observeHandledFailures } from './technical-handled';
import { observeRuntimeFailures } from './technical-runtime';
import { observeAuthTransportFailures, sendStartupSignal } from './technical-startup';

function guestPage(pathname = window.location.pathname) {
  return (
    isAuthenticationPage(pathname) ||
    /^\/(?:select|provider\/session-expired|legal\/(?:terms|privacy|operator|contact|subscriptions))?\/?$/u.test(
      pathname,
    )
  );
}

/** Session recovery must never depend on the failing credential or trigger a refresh.
 * Only guests need runtime coverage here. Signed-in pages use the detailed observer. */
export function attachCredentialFreeMonitoring(mode: 'guest' | 'authenticated'): () => void {
  const guest = mode === 'guest';
  let scope = authRequestScope();
  const recent = new Map<string, number>();
  const pending = new Map<string, TechnicalStartupReport>();
  let frame: number | undefined;
  const flush = () => {
    if (frame !== undefined || !pending.size || navigator.onLine === false) return;
    // A navigation can cancel the session request before pagehide. Do not
    // initiate another network request until this document renders again.
    frame = window.requestAnimationFrame(() => {
      frame = undefined;
      if (scope === authRequestScope()) {
        for (const { signal, application } of pending.values())
          void sendStartupSignal(signal, application);
      }
      pending.clear();
    });
  };
  const report = (signal: TechnicalStartupReport['signal'], application: TechnicalApplication) => {
    const currentScope = authRequestScope();
    if (!guest && (scope !== currentScope || isLocallySignedOut())) return;
    if (scope !== currentScope) {
      scope = currentScope;
      pending.clear();
      recent.clear();
    }
    const key = `${signal}:${application}`;
    const now = Date.now();
    const previous = recent.get(key);
    if (previous !== undefined && now - previous < 60_000) return;
    recent.set(key, now);
    pending.set(key, { signal, application });
    flush();
  };
  const detachAuth = observeAuthTransportFailures((app, transport) => {
    if (transport === 'session' || (guest ? guestPage() : transport === 'auth'))
      report('AUTH_NETWORK', technicalApplication(app) ?? currentTechnicalApplication());
  });
  const detachRuntime = guest
    ? observeRuntimeFailures((error, source) => {
        if (guestPage() && runtimeDiagnostics(error, source))
          report('GUEST_RUNTIME', currentTechnicalApplication());
      })
    : undefined;
  const detachHandled = guest
    ? observeHandledFailures((failure, diagnostics) => {
        if (diagnostics.page && guestPage(diagnostics.page))
          report('GUEST_RUNTIME', failure.application ?? currentTechnicalApplication());
      })
    : undefined;
  const clear = () => {
    if (frame !== undefined) window.cancelAnimationFrame(frame);
    frame = undefined;
    pending.clear();
  };
  window.addEventListener('online', flush);
  window.addEventListener('pagehide', clear);
  return () => {
    clear();
    detachAuth();
    detachRuntime?.();
    detachHandled?.();
    window.removeEventListener('online', flush);
    window.removeEventListener('pagehide', clear);
  };
}
