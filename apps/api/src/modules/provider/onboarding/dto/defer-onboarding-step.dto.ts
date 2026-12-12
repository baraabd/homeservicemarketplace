import { IsIn, IsInt, IsObject, IsOptional, IsString, MaxLength, Min } from 'class-validator';
import {
  DEFERABLE_ONBOARDING_TASKS,
  type DeferredOnboardingData,
  type DeferredOnboardingTask,
  type DeferOnboardingStepRequest,
} from '@homeservicemarketplace/contracts';
export class DeferOnboardingStepDto implements DeferOnboardingStepRequest {
  @IsIn([...DEFERABLE_ONBOARDING_TASKS]) taskId!: DeferredOnboardingTask;
  @IsString() @MaxLength(80) incidentId!: string;
  @IsInt() @Min(0) version!: number;
  @IsOptional() @IsObject() pendingData?: DeferredOnboardingData;
}
