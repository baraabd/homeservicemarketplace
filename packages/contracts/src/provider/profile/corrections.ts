/** Post-acceptance profile corrections are independent of onboarding and identity decisions. */
export const PROVIDER_PROFILE_CORRECTION_FIELDS = [
  'displayName',
  'headline',
  'bio',
  'yearsOfExperience',
  'professionSince',
] as const;
export type ProviderProfileCorrectionField = (typeof PROVIDER_PROFILE_CORRECTION_FIELDS)[number];

export interface ProviderProfileCorrectionValues {
  displayName: string;
  headline: string | null;
  bio: string | null;
  yearsOfExperience: number | null;
  /** Calendar date, YYYY-MM-DD. */
  professionSince: string | null;
}

export type ProviderProfileCorrectionStatus =
  | 'REQUESTED'
  | 'SUBMITTED'
  | 'APPROVED'
  | 'REJECTED'
  | 'CANCELLED';
export type ProviderProfileCorrectionAction = 'submit' | 'approve' | 'reject' | 'cancel';

export interface ProviderProfileCorrection {
  id: string;
  providerProfileId: string;
  status: ProviderProfileCorrectionStatus;
  /** Content-bound token for submit/decide/cancel. */
  revision: string;
  fields: ProviderProfileCorrectionField[];
  reasonCode: string;
  providerMessage: string;
  previousValues: Partial<ProviderProfileCorrectionValues>;
  proposedValues: Partial<ProviderProfileCorrectionValues> | null;
  responseMessage: string | null;
  requestedAt: string;
  submittedAt: string | null;
  decidedAt: string | null;
  decisionReasonCode: string | null;
  decisionMessage: string | null;
  availableActions: ProviderProfileCorrectionAction[];
}

export interface ProviderProfileCorrectionsView {
  providerProfileId: string;
  current: ProviderProfileCorrectionValues;
  /** Content-bound token for creating a request. */
  revision: string;
  canRequest: boolean;
  unavailableReason:
    | 'PERMISSION_REQUIRED'
    | 'SELF_REVIEW'
    | 'PROFILE_NOT_ACCEPTED'
    | 'ACCOUNT_INELIGIBLE'
    | 'ACTIVE_REQUEST_EXISTS'
    | null;
  /** Latest 50 requests. The active request is always included. */
  requests: ProviderProfileCorrection[];
  historyTruncated: boolean;
}

export interface ProviderProfileCorrectionCommand {
  expectedRevision: string;
  idempotencyKey: string;
}
export interface RequestProviderProfileCorrection extends ProviderProfileCorrectionCommand {
  /** yearsOfExperience and professionSince must be requested together. */
  fields: ProviderProfileCorrectionField[];
  reasonCode: string;
  providerMessage: string;
}
export interface SubmitProviderProfileCorrection extends ProviderProfileCorrectionCommand {
  /** Exactly the requested fields. Approved profile values do not change on submission. */
  values: Partial<ProviderProfileCorrectionValues>;
  responseMessage?: string;
}
export interface DecideProviderProfileCorrection extends ProviderProfileCorrectionCommand {
  decision: 'APPROVED' | 'REJECTED';
  reasonCode: string;
  providerMessage: string;
}
export interface CancelProviderProfileCorrection extends ProviderProfileCorrectionCommand {
  reasonCode: string;
  providerMessage: string;
}
export interface MutateProviderProfileCorrectionResponse {
  changed: boolean;
  view: ProviderProfileCorrectionsView;
}
