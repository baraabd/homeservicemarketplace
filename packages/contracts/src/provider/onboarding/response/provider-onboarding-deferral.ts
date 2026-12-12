import type { PatchOnboardingStepRequest } from '../request/patch-onboarding-step.request';

export const DEFERABLE_ONBOARDING_TASKS = ['PORTFOLIO', 'WORKING_HOURS', 'PUBLIC_PROFILE'] as const;
export type DeferredOnboardingTask = (typeof DEFERABLE_ONBOARDING_TASKS)[number];
/** Provider-private draft values. These are never included in technical telemetry. */
export type DeferredOnboardingData = Partial<
  Pick<
    PatchOnboardingStepRequest,
    'availability' | 'timezone' | 'headline' | 'bio' | 'additionalInformation'
  >
>;
export interface ProviderOnboardingDeferral {
  id: string;
  taskId: DeferredOnboardingTask;
  incidentId: string;
  createdAt: string;
  /** Preserved for a later retry; not applied to the operational profile. */
  pendingData: DeferredOnboardingData | null;
}
export interface DeferOnboardingStepRequest {
  taskId: DeferredOnboardingTask;
  incidentId: string;
  version: number;
  pendingData?: DeferredOnboardingData;
}
