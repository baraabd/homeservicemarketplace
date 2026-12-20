import { isAxiosError } from 'axios';
import type {
  DeferredOnboardingData,
  DeferredOnboardingTask,
  ProviderOnboardingDraftView,
  TechnicalIncidentReportRequest,
} from '@homeservicemarketplace/contracts';
import { technicalHttpFailureCode } from '@homeservicemarketplace/contracts';
import { api, postTechnicalReport } from '../api';
import { authRequestScope, isLocallySignedOut } from '../auth-session-boundary';
import { emitTechnicalFailure } from '../technical/technical-events';
import { PortfolioUploadError } from './provider-portfolio-api';

export interface OnboardingTechnicalFailure {
  code: 'DEPENDENCY_UNAVAILABLE' | 'INTERNAL_ERROR' | 'NETWORK_ERROR' | 'UPLOAD_NETWORK_ERROR';
  route: string;
  statusCode?: number;
  requestId?: string;
  /** A proactive photo report. The optional reminder reuses its receipt. */
  incidentId?: Promise<string | null>;
}

/** Retain only fixed codes and correlation IDs. Never retain signed URLs, raw
 * request bodies or server exception messages in the recovery report. */
export function onboardingTechnicalFailure(
  error: unknown,
  route: string,
): OnboardingTechnicalFailure | null {
  if (error instanceof PortfolioUploadError) {
    if ((error.status ?? 0) >= 500)
      return { code: 'DEPENDENCY_UNAVAILABLE', route, statusCode: error.status };
    if (['UPLOAD_FAILED', 'UPLOAD_TIMEOUT'].includes(error.code) && error.status === undefined)
      return { code: 'UPLOAD_NETWORK_ERROR', route };
    return null;
  }
  if (!isAxiosError(error)) return null;
  const status = error.response?.status;
  if (status !== undefined && status < 500) return null;
  if (!error.response && !['ERR_NETWORK', 'ECONNABORTED', 'ETIMEDOUT'].includes(error.code ?? ''))
    return null;
  const detail = (
    error.response?.data as { error?: { requestId?: unknown; code?: unknown } } | undefined
  )?.error;
  const requestId = detail?.requestId;
  return {
    code: status === undefined ? 'NETWORK_ERROR' : technicalHttpFailureCode(status, detail?.code),
    route,
    ...(status !== undefined ? { statusCode: status } : {}),
    ...(typeof requestId === 'string' && /^[A-Za-z0-9._-]{1,128}$/.test(requestId)
      ? { requestId }
      : {}),
  };
}

const PORTFOLIO_ROUTES = {
  prepare: '/v1/media/presigned-url',
  upload: '/v1/media/uploads/portfolio',
  save: '/v1/me/provider/portfolio',
} as const;
export type PortfolioUploadStage = keyof typeof PORTFOLIO_ROUTES;

async function sendIncident(
  report: TechnicalIncidentReportRequest,
  delivery: 'background' | 'recovery',
) {
  const { data } = await postTechnicalReport(report, delivery);
  return data.id;
}

/** Start the report at failure time even if the user retries, cancels or
 * navigates away. Only static routes are accepted, never a signed PUT URL.
 * The API merges the two observations of a 5xx by request ID and actor. */
export function reportPortfolioFailure(
  error: unknown,
  stage: PortfolioUploadStage,
  screen: 'onboarding' | 'profile',
): OnboardingTechnicalFailure | null {
  const failure = onboardingTechnicalFailure(error, PORTFOLIO_ROUTES[stage]);
  if (!failure) return null;
  const scope = authRequestScope();
  const report: TechnicalIncidentReportRequest = {
    ...failure,
    source: 'FRONTEND',
    application: 'PROVIDER',
    operation: stage === 'save' ? 'portfolio_save' : 'portfolio_upload',
    onboardingStep: screen === 'onboarding' ? 'PORTFOLIO' : undefined,
    diagnostics: {
      method: stage === 'upload' ? 'PUT' : 'POST',
      page: screen === 'onboarding' ? '/provider/onboarding/PORTFOLIO' : '/provider/profile',
      online: navigator.onLine,
    },
  };
  const incidentId = sendIncident(report, 'background').catch(() => {
    // The usual observer retries connection failures when back online.
    // Never queue a report against a different authenticated account.
    if (!failure.statusCode && scope === authRequestScope() && !isLocallySignedOut())
      emitTechnicalFailure(report);
    return null;
  });
  return { ...failure, incidentId };
}

export async function deferOnboardingFailure(input: {
  taskId: DeferredOnboardingTask;
  failure: OnboardingTechnicalFailure;
  version: number;
  pendingData?: DeferredOnboardingData;
}): Promise<ProviderOnboardingDraftView> {
  const operation =
    input.taskId === 'PORTFOLIO'
      ? 'portfolio_upload'
      : input.taskId === 'WORKING_HOURS'
        ? 'availability_save'
        : 'public_profile_save';
  const { incidentId: receipt, ...failure } = input.failure;
  const incidentId =
    (await receipt) ??
    (await sendIncident(
      {
        source: 'FRONTEND',
        ...failure,
        onboardingStep: input.taskId,
        operation,
      },
      'recovery',
    ));
  if (!incidentId) throw new Error('The technical incident was not acknowledged.');
  // The server reporter is asynchronous to protect the original response.
  // Briefly wait for its correlated proof; never accept a client claim alone
  // as authority to defer a required step.
  for (let attempt = 0; ; attempt += 1) {
    try {
      const { data } = await api.post<ProviderOnboardingDraftView>(
        '/v1/me/provider/onboarding/deferred-steps',
        {
          taskId: input.taskId,
          incidentId,
          version: input.version,
          ...(input.pendingData ? { pendingData: input.pendingData } : {}),
        },
      );
      return data;
    } catch (error) {
      const code = isAxiosError(error)
        ? (error.response?.data as { error?: { code?: unknown } } | undefined)?.error?.code
        : null;
      if (code !== 'ONBOARDING_TECHNICAL_FAILURE_REQUIRED' || attempt >= 2) throw error;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
}

export async function completeDeferredPortfolio(): Promise<ProviderOnboardingDraftView> {
  const { data } = await api.post<ProviderOnboardingDraftView>(
    '/v1/me/provider/onboarding/deferred-steps/portfolio/complete',
  );
  return data;
}
