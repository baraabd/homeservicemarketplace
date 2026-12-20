import {
  TECHNICAL_APPLICATION_HEADER,
  TECHNICAL_ONBOARDING_STEPS,
  TECHNICAL_PAGE_HEADER,
} from '@homeservicemarketplace/contracts';
import type { Request } from 'express';
import {
  resolveTechnicalApplication,
  sanitizeDiagnostics,
  sanitizeIncidentRoute,
} from '../../modules/technical-monitor/technical-incident-policy';
import type { TechnicalIncidentsService } from '../../modules/technical-monitor/technical-incidents.service';
import { runtimeSourceSha } from '../health/health.service';
import { safeRequestId } from './request-id.middleware';

// A filter may observe an exception before the response completes. Request
// identity, unlike a caller-supplied correlation ID, is unique to this exchange.
const captured = new WeakSet<Request>();

interface HttpFailure {
  statusCode: number;
  code?: string;
  diagnosticCode?: string;
  durationMs?: number;
}

/** One bounded incident per failed HTTP exchange, including direct responses. */
export function captureHttpFailure(
  incidents: Pick<TechnicalIncidentsService, 'captureBestEffort'> | undefined,
  req: Request,
  { statusCode, code, diagnosticCode, durationMs }: HttpFailure,
): void {
  if (!incidents || statusCode < 500 || statusCode > 599 || captured.has(req)) return;
  try {
    // Drop query capabilities before the route length check. A long signed
    // URL should not hide a failed upload. Do not report probes or ingestion.
    const path = (req.originalUrl ?? req.url).split(/[?#]/u, 1)[0];
    if (/^\/(?:health|metrics|v1\/technical\/incidents\/(?:report|startup))(?:\/|$)/iu.test(path))
      return;
    const route = sanitizeIncidentRoute(path);
    if (!route) return;
    const purpose =
      route === '/v1/media/presigned-url' && req.method === 'POST'
        ? ((req.body as { purpose?: unknown } | undefined)?.purpose ?? 'request')
        : undefined;
    const mediaPurpose =
      purpose === 'portfolio' || purpose === 'avatar' || purpose === 'request'
        ? purpose
        : undefined;
    const step =
      /\/(?:step|steps)\/([A-Z_]+)(?:\/|$)/u.exec(path)?.[1] ??
      (mediaPurpose === 'portfolio' ? 'PORTFOLIO' : undefined);
    const onboardingStep = (TECHNICAL_ONBOARDING_STEPS as readonly string[]).includes(step ?? '')
      ? step
      : undefined;
    const diagnostics = sanitizeDiagnostics(
      { page: req.header(TECHNICAL_PAGE_HEADER), durationMs },
      req.method,
    );
    captured.add(req);
    incidents.captureBestEffort({
      source: 'SERVER',
      application: resolveTechnicalApplication(
        req.header(TECHNICAL_APPLICATION_HEADER),
        route,
        onboardingStep,
        mediaPurpose,
        diagnostics?.page,
      ),
      diagnostics,
      code:
        code === 'DEPENDENCY_UNAVAILABLE' || [502, 503, 504].includes(statusCode)
          ? 'DEPENDENCY_UNAVAILABLE'
          : 'INTERNAL_ERROR',
      route,
      method: diagnostics?.method,
      mediaPurpose,
      statusCode,
      actorUserId: (req.user as { id?: string } | undefined)?.id,
      requestId: safeRequestId(req),
      release: runtimeSourceSha() ?? undefined,
      onboardingStep,
      diagnosticCode,
    });
  } catch {
    // Even a synchronous reporter failure must not mask the API error, break
    // an already committed response or trigger recursive incident reporting.
  }
}
