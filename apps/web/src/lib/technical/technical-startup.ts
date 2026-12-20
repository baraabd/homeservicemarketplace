import type { TechnicalStartupReport } from '@homeservicemarketplace/contracts';

// No Axios, cookies, referrer, error details or retries. A failed bootstrap
// import must still leave the standalone recovery screen usable.
export async function sendStartupSignal(
  signal: TechnicalStartupReport['signal'],
  application: TechnicalStartupReport['application'],
): Promise<void> {
  try {
    const origin = import.meta.env.VITE_API_URL?.trim();
    if (!origin) return;
    await fetch(new URL('/v1/technical/incidents/startup', origin), {
      method: 'POST',
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ signal, application } satisfies TechnicalStartupReport),
      signal: AbortSignal.timeout(3000),
    });
  } catch {
    // Diagnostic delivery is optional and must never generate another incident.
  }
}

type AuthTransport = 'session' | 'auth' | 'signup-policy';
type AuthFailureObserver = (application: unknown, transport: AuthTransport) => void;
const observers = new Set<AuthFailureObserver>();

export function observeAuthTransportFailures(observer: AuthFailureObserver) {
  observers.add(observer);
  return () => observers.delete(observer);
}

export function signalAuthTransportFailure(application: unknown, transport: AuthTransport): void {
  for (const observer of observers) observer(application, transport);
}
