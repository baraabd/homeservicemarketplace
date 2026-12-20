import type { TechnicalErrorCode } from '@homeservicemarketplace/contracts';
import { authRequestScope, isLocallySignedOut } from './auth-session-boundary';
import {
  currentOnboardingStep,
  currentTechnicalApplication,
  emitTechnicalFailure,
  technicalDuration,
  technicalRoute,
} from './technical/technical-events';

const DIRECT_TRANSPORTS = {
  avatar_upload: { route: '/v1/media/uploads/avatar', method: 'PUT' },
  portfolio_upload: { route: '/v1/media/uploads/portfolio', method: 'PUT' },
  request_media_upload: { route: '/v1/media/request-attachments/upload', method: 'PUT' },
  reverse_geocode: { route: '/location', method: 'GET' },
  realtime_connection: { route: '/realtime/connection', method: undefined },
  realtime_delivery: { route: '/realtime/delivery', method: undefined },
  voice_connection: { route: '/voice', method: undefined },
} as const;

/** Capture context at dispatch. Never accept a raw URL, device details, ICE
 * candidates, coordinates or an error object from a browser API. */
export function observeDirectTransport(
  operation: keyof typeof DIRECT_TRANSPORTS,
  signal?: AbortSignal,
) {
  const startedAt = performance.now();
  const scope = authRequestScope();
  const current = () => !signal?.aborted && scope === authRequestScope() && !isLocallySignedOut();
  const { route, method } = DIRECT_TRANSPORTS[operation];
  const pathname = typeof window !== 'undefined' ? window.location.pathname : '';
  const page = technicalRoute(pathname);
  const application = currentTechnicalApplication(pathname);

  function report(code: TechnicalErrorCode, statusCode?: number) {
    if (!page || !current()) return;
    if (statusCode !== undefined && (statusCode < 500 || statusCode > 599)) return;
    emitTechnicalFailure({
      source: 'FRONTEND',
      application,
      code,
      statusCode,
      route,
      operation,
      onboardingStep: method ? currentOnboardingStep(page) : undefined,
      diagnostics: {
        method,
        page,
        durationMs: operation === 'realtime_connection' ? undefined : technicalDuration(startedAt),
      },
    });
  }

  return { application, page, current, report };
}
