import type { VerificationCaseActionCode } from '@homeservicemarketplace/contracts';

/** Shared presentation choices only. The server supplies and validates the available actions. */
export const ACTION_LABEL: Record<VerificationCaseActionCode, string> = {
  assign: 'actionAssign',
  requestAction: 'actionRequestAction',
  approve: 'actionApprove',
  reject: 'actionReject',
  reverify: 'actionReverify',
  revoke: 'actionRevoke',
};
export const REASONS: Record<VerificationCaseActionCode, readonly string[]> = {
  assign: [],
  approve: ['DOCUMENTS_COMPLETE_AND_LEGIBLE'],
  requestAction: ['DOCUMENT_MISSING', 'DOCUMENT_ILLEGIBLE', 'DOCUMENT_EXPIRED', 'OTHER'],
  reject: ['DOCUMENT_MISMATCH', 'SUSPECTED_FORGERY', 'DUPLICATE_IDENTITY', 'OTHER'],
  reverify: ['POLICY_PERIOD_ELAPSED', 'OTHER'],
  revoke: ['TRUST_AND_SAFETY_ACTION', 'PROVIDER_REQUESTED', 'OTHER'],
};

export function needsCaseReason(action: VerificationCaseActionCode) {
  return REASONS[action].length > 0;
}
