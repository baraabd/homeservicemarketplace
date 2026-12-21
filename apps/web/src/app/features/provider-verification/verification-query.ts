import type { ProviderVerificationCase } from '@homeservicemarketplace/contracts';
import { providerDocumentState } from './verification-document';

export const VERIFICATION_CASE_QUERY_KEY = ['provider', 'verification', 'case'] as const;

/** Both provider surfaces follow scan and reviewer updates while they are open. */
export function verificationRefreshInterval(
  currentCase: ProviderVerificationCase | null | undefined,
): number | false {
  const documents = Array.isArray(currentCase?.documents) ? currentCase.documents : [];
  const states = documents.filter((document) => !document.superseded).map(providerDocumentState);
  const manualPending = states.includes('MANUAL_PENDING');
  if (
    (currentCase?.state === 'DRAFT' && currentCase.submissionQueued === true && !manualPending) ||
    states.includes('PENDING')
  ) {
    return 2_000;
  }
  return manualPending ||
    states.includes('SCAN_FAILED') ||
    currentCase?.state === 'SUBMITTED' ||
    currentCase?.state === 'IN_REVIEW' ||
    currentCase?.state === 'VERIFIED'
    ? 30_000
    : false;
}
