import { isAxiosError } from 'axios';
import type {
  DeferredOnboardingData,
  DeferredOnboardingTask,
  ProviderOnboardingDraftView,
} from '@homeservicemarketplace/contracts';
import { api } from '../api';
import { PortfolioUploadError } from './provider-portfolio-api';

export interface OnboardingTechnicalFailure {
  code: 'DEPENDENCY_UNAVAILABLE' | 'INTERNAL_ERROR' | 'NETWORK_ERROR' | 'UPLOAD_NETWORK_ERROR';
  route: string;
  statusCode?: number;
  requestId?: string;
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
  const requestId = (error.response?.data as { error?: { requestId?: unknown } } | undefined)?.error
    ?.requestId;
  return {
    code:
      status === undefined
        ? 'NETWORK_ERROR'
        : status === 503
          ? 'DEPENDENCY_UNAVAILABLE'
          : 'INTERNAL_ERROR',
    route,
    ...(status !== undefined ? { statusCode: status } : {}),
    ...(typeof requestId === 'string' && /^[A-Za-z0-9._-]{1,128}$/.test(requestId)
      ? { requestId }
      : {}),
  };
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
  const { data: incident } = await api.post<{ id: string }>('/v1/technical/incidents/report', {
    source: 'FRONTEND',
    ...input.failure,
    onboardingStep: input.taskId,
    operation,
  });
  // The server reporter is asynchronous to protect the original response.
  // Briefly wait for its correlated proof; never accept a client claim alone
  // as authority to defer a required step.
  for (let attempt = 0; ; attempt += 1) {
    try {
      const { data } = await api.post<ProviderOnboardingDraftView>(
        '/v1/me/provider/onboarding/deferred-steps',
        {
          taskId: input.taskId,
          incidentId: incident.id,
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
