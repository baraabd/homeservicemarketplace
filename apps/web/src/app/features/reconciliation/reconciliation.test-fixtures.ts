import type {
  FinancialReconciliationCaseV2,
  FinancialReconciliationProposalV2,
  FinancialReconciliationRunsV2,
  FinancialReconciliationRunV2,
} from '@homeservicemarketplace/contracts';

/** Contract doubles only. These fixtures never certify a provider or hosted run. */
export const SYNTHETIC_HASH = 'a'.repeat(64);
export function syntheticRun(): FinancialReconciliationRunV2 {
  return {
    contractVersion: 'hsm.reconciliation.v2',
    id: 'run-01',
    windowId: 'window-01',
    state: 'RUNNING',
    sourceKind: 'PROVIDER_STATEMENT',
    mode: 'SANDBOX',
    currency: 'SEK',
    startsAt: '2026-12-01T00:00:00.000Z',
    endsAt: '2026-12-01T01:00:00.000Z',
    startedAt: '2026-12-01T01:01:00.000Z',
    completedAt: null,
    lastCheckedAt: '2026-12-01T01:01:00.000Z',
    sourceComplete: false,
    evidenceDigest: null,
    matchedCount: 0,
    unmatchedCount: 0,
    failureCode: null,
  };
}
export function syntheticRuns(): FinancialReconciliationRunsV2 {
  return {
    contractVersion: 'hsm.reconciliation.v2',
    items: [],
    status: { state: 'NOT_RUN', reason: null, runId: null, lastSuccessAt: null },
    canRun: true,
    limit: 25,
    allowedCurrencies: ['SEK'],
    source: { id: 'synthetic-source', kind: 'STRIPE_SANDBOX', mode: 'SANDBOX' },
    windowPolicy: { maxWindowSeconds: 86400, latestEndAt: '2026-12-11T00:00:00.000Z' },
  };
}
export function syntheticCase(): FinancialReconciliationCaseV2 {
  return {
    contractVersion: 'hsm.reconciliation.v2',
    exceptionId: 'exception-01',
    kind: 'AMOUNT_MISMATCH',
    subjectType: 'PaymentConfirmation',
    subjectId: 'confirmation-01',
    resolvedAt: null,
    operation: {
      revision: 3,
      severity: 'CRITICAL',
      sourceWindowId: 'window-01',
      lastCheckedAt: '2026-12-01T10:00:00.000Z',
      originalEvidenceDigest: SYNTHETIC_HASH,
    },
    scope: {
      mode: 'SANDBOX',
      currency: 'SEK',
      startsAt: '2026-12-01T00:00:00.000Z',
      endsAt: '2026-12-01T01:00:00.000Z',
    },
    allowedActions: ['ACKNOWLEDGE', 'RESOLVE'],
    canApprove: true,
    decisions: [],
    historyTruncated: false,
  };
}
export function syntheticProposal(): FinancialReconciliationProposalV2 {
  return {
    contractVersion: 'hsm.reconciliation.v2',
    id: 'proposal-01',
    makerUserId: 'maker-01',
    proposal: {
      contractVersion: 'hsm.reconciliation.v2',
      exceptionId: 'exception-01',
      action: 'RESOLVE',
      expectedRevision: 3,
      reasonCode: 'SOURCE_CHECKED',
      correctionTransactionId: null,
      dryRun: false,
      idempotencyKey: 'original-execution-key',
      payloadHash: SYNTHETIC_HASH,
      approvalDecisionId: null,
    },
    createdAt: '2026-12-01T10:00:00.000Z',
    expiresAt: '2099-12-01T10:00:00.000Z',
    status: 'PENDING_APPROVAL',
    approval: null,
    acceptedDecisionId: null,
    canApprove: true,
    canExecute: false,
  };
}
