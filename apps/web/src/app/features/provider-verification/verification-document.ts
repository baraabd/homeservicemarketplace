import type { ProviderVerificationDocument } from '@homeservicemarketplace/contracts';

/** A manual decision is separate from the malware verdict. Ignore stale
 * confirmations if an upload was replaced or received a terminal verdict. */
export function providerDocumentState(document: ProviderVerificationDocument) {
  const { scanState, manualReview, superseded } = document;
  if (!superseded && (scanState === 'PENDING' || scanState === 'SCAN_FAILED')) {
    if (manualReview === 'CONFIRMED') return 'MANUAL_CONFIRMED';
    if (manualReview === 'AVAILABLE') return 'MANUAL_PENDING';
  }
  return scanState;
}

export function awaitingAutomaticScan(document: ProviderVerificationDocument) {
  const state = providerDocumentState(document);
  return state === 'PENDING' || state === 'SCAN_FAILED';
}

export function usableDocument(document: ProviderVerificationDocument) {
  const state = providerDocumentState(document);
  return !document.superseded && (state === 'CLEAN' || state === 'MANUAL_CONFIRMED');
}
