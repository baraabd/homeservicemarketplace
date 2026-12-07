export interface RequestVerificationSubmissionRequest {
  expectedState: 'DRAFT' | 'ACTION_REQUIRED';
  /** Identifies this submission cycle; null while the case is still a draft. */
  expectedSubmittedAt: string | null;
}

export interface RequestVerificationSubmissionResponse {
  caseId: string;
  state: 'DRAFT' | 'ACTION_REQUIRED';
  /** False for a replay of the reminder already sent for this cycle. */
  sent: boolean;
  requestedAt: string;
}
