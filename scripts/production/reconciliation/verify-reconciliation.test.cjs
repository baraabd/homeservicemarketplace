const test = require('node:test');
const assert = require('node:assert/strict');
const { verify, summarize } = require('./verify-reconciliation.cjs');
function run() {
  return {
    contractVersion: 'hsm.reconciliation.v2',
    id: 'run-test',
    windowId: 'window-test',
    state: 'COMPLETED',
    sourceKind: 'PROVIDER_STATEMENT',
    mode: 'SANDBOX',
    currency: 'USD',
    startsAt: '2026-12-10T00:00:00.000Z',
    endsAt: '2026-12-11T00:00:00.000Z',
    startedAt: '2026-12-11T00:01:00.000Z',
    completedAt: '2026-12-11T00:02:00.000Z',
    lastCheckedAt: '2026-12-11T00:02:00.000Z',
    sourceComplete: true,
    evidenceDigest: 'a'.repeat(64),
    matchedCount: 2,
    unmatchedCount: 0,
    failureCode: null,
  };
}
function exception() {
  return {
    contractVersion: 'hsm.reconciliation.v2',
    exceptionId: 'exception-test',
    kind: 'UNMATCHED_EXTERNAL_REFERENCE',
    subjectType: 'ExternalObservation',
    subjectId: 'observation-test',
    resolvedAt: '2026-12-11T00:02:00.000Z',
    operation: {
      revision: 1,
      severity: 'CRITICAL',
      sourceWindowId: 'window-test',
      lastCheckedAt: '2026-12-11T00:01:00.000Z',
      originalEvidenceDigest: 'b'.repeat(64),
    },
    scope: {
      mode: 'SANDBOX',
      currency: 'USD',
      startsAt: '2026-12-10T00:00:00.000Z',
      endsAt: '2026-12-11T00:00:00.000Z',
    },
    allowedActions: ['REQUEST_RECHECK', 'REOPEN'],
    canApprove: false,
    historyTruncated: false,
    decisions: [
      {
        id: 'decision-test',
        revision: 1,
        action: 'RESOLVE',
        reasonCode: 'SOURCE_REVIEWED',
        makerUserId: 'maker-test',
        checkerUserId: 'checker-test',
        payloadHash: 'c'.repeat(64),
        correctionTransactionId: null,
        createdAt: '2026-12-11T00:02:00.000Z',
      },
    ],
  };
}
test('validates bounded persisted provenance without promoting it to provider acceptance', () => {
  const value = run();
  assert.deepEqual(verify(value), value);
  assert.deepEqual(verify({ data: value }), value);
  assert.equal(summarize(value).externalAcceptance, 'NOT_ESTABLISHED');
  assert.equal(summarize(value).verification, 'WIRE_CONSISTENCY_ONLY');
  assert.deepEqual(verify(exception()), exception());
});
for (const patch of [
  { mode: 'LIVE' },
  { sourceComplete: false },
  { evidenceDigest: null },
  { matchedCount: -1 },
  { sourceKind: 'APPLICATION_TABLES' },
  { completedAt: null },
  { currency: 'usd' },
  { customerEmail: 'private@example.test' },
]) {
  test(`rejects invalid or leaking run ${Object.keys(patch)[0]}`, () =>
    assert.throws(() => verify({ ...run(), ...patch })));
}
test('rejects forged checker, missing decision history and unknown exception authority', () => {
  const value = exception();
  value.decisions[0].checkerUserId = value.decisions[0].makerUserId;
  assert.throws(() => verify(value));
  assert.throws(() => verify({ ...exception(), decisions: [] }));
  assert.throws(() => verify({ ...exception(), kind: 'BALANCE_REPAIRED' }));
  assert.throws(() => verify({ ...exception(), subjectType: 'Customer' }));
  assert.throws(() => verify({ ...exception(), allowedActions: ['RESOLVE'] }));
});
test('cannot project a completed scoped run as a different currency or older run', () => {
  const value = run(),
    scoped = exception().scope;
  const list = {
    contractVersion: value.contractVersion,
    items: [value],
    status: {
      state: 'AVAILABLE',
      runId: value.id,
      lastSuccessAt: value.completedAt,
      reason: 'SANDBOX_WINDOW_VERIFIED',
      scope: scoped,
    },
    canRun: false,
    limit: 50,
    allowedCurrencies: [],
    source: null,
    windowPolicy: { maxWindowSeconds: 86400, latestEndAt: '2026-12-11T00:00:00.000Z' },
  };
  assert.deepEqual(verify(list), list);
  assert.throws(() =>
    verify({ ...list, status: { ...list.status, scope: { ...scoped, currency: 'EUR' } } }),
  );
  assert.throws(() => verify({ ...list, items: [{ ...value, id: 'run-newer' }, value] }));
});

test('validates submitted exact-payload proposal and refuses a forged checker or changed payload', () => {
  const { createHash } = require('node:crypto');
  const makerUserId = 'maker-test';
  const proposal = {
    contractVersion: 'hsm.reconciliation.v2',
    exceptionId: 'exception-test',
    action: 'RESOLVE',
    expectedRevision: 0,
    reasonCode: 'SOURCE_REVIEWED',
    correctionTransactionId: null,
    dryRun: false,
    idempotencyKey: 'decision-test-key-1',
    payloadHash: null,
    approvalDecisionId: null,
  };
  proposal.payloadHash = createHash('sha256')
    .update(
      JSON.stringify({
        contractVersion: proposal.contractVersion,
        makerUserId,
        exceptionId: proposal.exceptionId,
        action: proposal.action,
        expectedRevision: proposal.expectedRevision,
        reasonCode: proposal.reasonCode,
        correctionTransactionId: null,
        idempotencyKey: proposal.idempotencyKey,
      }),
    )
    .digest('hex');
  const value = {
    contractVersion: proposal.contractVersion,
    id: 'proposal-test',
    makerUserId,
    proposal,
    createdAt: '2026-12-11T00:00:00.000Z',
    expiresAt: '2026-12-11T00:15:00.000Z',
    status: 'PENDING_APPROVAL',
    approval: null,
    acceptedDecisionId: null,
    canApprove: true,
    canExecute: false,
  };
  assert.deepEqual(verify(value), value);
  assert.equal(summarize(value).type, 'PROPOSAL');
  assert.throws(() =>
    verify({ ...value, proposal: { ...proposal, reasonCode: 'ALTERED_REASON' } }),
  );
  assert.throws(() => verify({ ...value, canExecute: true }));
  assert.throws(() =>
    verify({
      ...value,
      status: 'APPROVED',
      approval: {
        approvalDecisionId: 'approval-test',
        checkerUserId: makerUserId,
        expiresAt: value.expiresAt,
      },
    }),
  );
  assert.deepEqual(
    verify({
      contractVersion: value.contractVersion,
      items: [value],
      limit: 25,
      nextBeforeRevision: null,
    }).items,
    [value],
  );
});
test('run configuration rejects arbitrary currency and live account authority', () => {
  const list = {
    contractVersion: 'hsm.reconciliation.v2',
    items: [],
    status: { state: 'NOT_RUN', lastSuccessAt: null, runId: null, reason: null },
    limit: 50,
    canRun: true,
    allowedCurrencies: ['USD'],
    source: { id: 'a'.repeat(64), kind: 'STRIPE_SANDBOX', mode: 'SANDBOX' },
    windowPolicy: { maxWindowSeconds: 86400, latestEndAt: '2026-12-11T00:00:00.000Z' },
  };
  assert.deepEqual(verify(list), list);
  assert.throws(() => verify({ ...list, allowedCurrencies: ['USD', 'USD'] }));
  assert.throws(() => verify({ ...list, source: { ...list.source, mode: 'LIVE' } }));
  assert.throws(() => verify({ ...list, source: null }));
});
