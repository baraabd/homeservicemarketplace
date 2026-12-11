#!/usr/bin/env node
'use strict';
// Closed, bounded wire verification. A captured file is not authenticated
// provider evidence and cannot approve G3, money policy or production release.
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const VERSION = 'hsm.reconciliation.v2';
const MAX_BYTES = 262_144;
const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{1,127}$/u;
const HASH = /^[a-f0-9]{64}$/u;
const REASON = /^[A-Z][A-Z0-9_]{2,79}$/u;
const ACTIONS = ['ACKNOWLEDGE', 'REQUEST_RECHECK', 'RESOLVE', 'REOPEN'];
const KINDS = [
  'CONFIRMATION_WITHOUT_POSTING',
  'POSTING_WITHOUT_CONFIRMATION',
  'AMOUNT_MISMATCH',
  'CURRENCY_MISMATCH',
  'DUPLICATE_EXTERNAL_CONFIRMATION',
  'REFUND_WITHOUT_COMPENSATION',
  'PERIOD_WITHOUT_CONFIRMATION',
  'TIMING_DIFFERENCE',
  'MISSING_EXTERNAL_EFFECT',
  'UNMATCHED_EXTERNAL_REFERENCE',
  'MISSING_ACTIVATION',
  'AMBIGUOUS_REFUND_OUTCOME',
];
const SUBJECTS = [
  'PaymentConfirmation',
  'LedgerTransaction',
  'Refund',
  'SubscriptionPeriod',
  'ExternalObservation',
];
class ReconciliationVerificationError extends Error {
  constructor(code = 'INVALID_RECONCILIATION_RESPONSE') {
    super(code);
    this.code = code;
  }
}
function check(condition, code) {
  if (!condition) throw new ReconciliationVerificationError(code);
}
function keys(value, expected) {
  check(value && typeof value === 'object' && !Array.isArray(value));
  check(
    Object.keys(value).sort().join('\0') === [...expected].sort().join('\0'),
    'UNEXPECTED_RECONCILIATION_FIELDS',
  );
}
function identifier(value) {
  check(typeof value === 'string' && ID.test(value));
}
function date(value) {
  check(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value));
  check(Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value);
}
function natural(value) {
  check(Number.isSafeInteger(value) && value >= 0 && value <= 2_147_483_647);
}
function hash(value) {
  check(typeof value === 'string' && HASH.test(value));
}
function reason(value) {
  check(typeof value === 'string' && REASON.test(value));
}
function scope(value) {
  keys(value, ['mode', 'currency', 'startsAt', 'endsAt']);
  check(
    value.mode === 'SANDBOX' &&
      typeof value.currency === 'string' &&
      /^[A-Z]{3}$/u.test(value.currency),
  );
  date(value.startsAt);
  date(value.endsAt);
  check(
    Date.parse(value.endsAt) > Date.parse(value.startsAt) &&
      Date.parse(value.endsAt) - Date.parse(value.startsAt) <= 86_400_000,
  );
}
function status(value) {
  keys(value, ['state', 'lastSuccessAt', 'runId', 'reason', ...(value?.scope ? ['scope'] : [])]);
  check(['NOT_RUN', 'UNAVAILABLE', 'AVAILABLE', 'FAILED'].includes(value.state));
  if (value.lastSuccessAt !== null) date(value.lastSuccessAt);
  if (value.runId !== null) identifier(value.runId);
  if (value.reason !== null) reason(value.reason);
  if (value.scope) scope(value.scope);
  if (value.state === 'AVAILABLE')
    check(
      value.lastSuccessAt !== null &&
        value.runId !== null &&
        value.scope &&
        value.reason === 'SANDBOX_WINDOW_VERIFIED',
    );
  if (value.state === 'NOT_RUN') check(value.lastSuccessAt === null && value.runId === null);
  if (['UNAVAILABLE', 'FAILED'].includes(value.state)) check(value.reason !== null);
}
function run(value) {
  keys(value, [
    'contractVersion',
    'id',
    'windowId',
    'state',
    'sourceKind',
    'mode',
    'currency',
    'startsAt',
    'endsAt',
    'startedAt',
    'completedAt',
    'lastCheckedAt',
    'sourceComplete',
    'evidenceDigest',
    'matchedCount',
    'unmatchedCount',
    'failureCode',
  ]);
  check(value.contractVersion === VERSION && value.sourceKind === 'PROVIDER_STATEMENT');
  identifier(value.id);
  identifier(value.windowId);
  check(['RUNNING', 'COMPLETED', 'BLOCKED', 'FAILED'].includes(value.state));
  scope({
    mode: value.mode,
    currency: value.currency,
    startsAt: value.startsAt,
    endsAt: value.endsAt,
  });
  date(value.startedAt);
  date(value.lastCheckedAt);
  if (value.completedAt !== null) {
    date(value.completedAt);
    check(value.completedAt >= value.startedAt);
  }
  check(value.lastCheckedAt >= value.startedAt && typeof value.sourceComplete === 'boolean');
  if (value.evidenceDigest !== null) hash(value.evidenceDigest);
  natural(value.matchedCount);
  natural(value.unmatchedCount);
  if (value.failureCode !== null) reason(value.failureCode);
  if (value.state === 'COMPLETED')
    check(
      value.sourceComplete &&
        value.evidenceDigest !== null &&
        value.completedAt !== null &&
        value.failureCode === null,
      'INCOMPLETE_RECONCILIATION_RUN',
    );
  if (value.state === 'RUNNING') check(value.completedAt === null);
}
function operation(value) {
  keys(value, [
    'revision',
    'severity',
    'sourceWindowId',
    'lastCheckedAt',
    'originalEvidenceDigest',
  ]);
  natural(value.revision);
  check(['INFO', 'WARNING', 'CRITICAL'].includes(value.severity));
  identifier(value.sourceWindowId);
  date(value.lastCheckedAt);
  hash(value.originalEvidenceDigest);
}
function exception(value) {
  keys(value, [
    'contractVersion',
    'exceptionId',
    'kind',
    'subjectType',
    'subjectId',
    'resolvedAt',
    'operation',
    'scope',
    'allowedActions',
    'canApprove',
    'decisions',
    'historyTruncated',
  ]);
  check(
    value.contractVersion === VERSION &&
      KINDS.includes(value.kind) &&
      SUBJECTS.includes(value.subjectType),
  );
  identifier(value.exceptionId);
  identifier(value.subjectId);
  if (value.resolvedAt !== null) date(value.resolvedAt);
  operation(value.operation);
  scope(value.scope);
  check(typeof value.canApprove === 'boolean' && typeof value.historyTruncated === 'boolean');
  check(
    Array.isArray(value.allowedActions) &&
      value.allowedActions.length <= 3 &&
      new Set(value.allowedActions).size === value.allowedActions.length,
  );
  const allowed = value.resolvedAt
    ? ['REQUEST_RECHECK', 'REOPEN']
    : ['ACKNOWLEDGE', 'REQUEST_RECHECK', 'RESOLVE'];
  check(value.allowedActions.every((action) => allowed.includes(action)));
  check(Array.isArray(value.decisions) && value.decisions.length <= 50);
  let previous = value.operation.revision + 1;
  for (const decision of value.decisions) {
    keys(decision, [
      'id',
      'revision',
      'action',
      'reasonCode',
      'makerUserId',
      'checkerUserId',
      'payloadHash',
      'correctionTransactionId',
      'createdAt',
    ]);
    identifier(decision.id);
    identifier(decision.makerUserId);
    natural(decision.revision);
    check(decision.revision > 0 && decision.revision < previous);
    previous = decision.revision;
    check(ACTIONS.includes(decision.action));
    reason(decision.reasonCode);
    hash(decision.payloadHash);
    date(decision.createdAt);
    if (decision.checkerUserId !== null) identifier(decision.checkerUserId);
    if (decision.correctionTransactionId !== null) identifier(decision.correctionTransactionId);
    if (decision.action === 'RESOLVE')
      check(decision.checkerUserId !== null && decision.checkerUserId !== decision.makerUserId);
  }
  check(value.historyTruncated === value.operation.revision > 50);
  check(value.decisions.length === Math.min(50, value.operation.revision));
}
function proposal(value) {
  keys(value, [
    'contractVersion',
    'id',
    'makerUserId',
    'proposal',
    'createdAt',
    'expiresAt',
    'status',
    'approval',
    'acceptedDecisionId',
    'canApprove',
    'canExecute',
  ]);
  check(value.contractVersion === VERSION);
  identifier(value.id);
  identifier(value.makerUserId);
  date(value.createdAt);
  date(value.expiresAt);
  check(Date.parse(value.expiresAt) - Date.parse(value.createdAt) === 15 * 60_000);
  const input = value.proposal;
  keys(input, [
    'contractVersion',
    'exceptionId',
    'action',
    'expectedRevision',
    'reasonCode',
    'correctionTransactionId',
    'dryRun',
    'idempotencyKey',
    'payloadHash',
    'approvalDecisionId',
  ]);
  check(
    input.contractVersion === VERSION &&
      input.action === 'RESOLVE' &&
      input.dryRun === false &&
      input.approvalDecisionId === null,
  );
  identifier(input.exceptionId);
  natural(input.expectedRevision);
  reason(input.reasonCode);
  check(
    input.reasonCode.length <= 64 &&
      typeof input.idempotencyKey === 'string' &&
      /^[A-Za-z0-9_-]{16,128}$/u.test(input.idempotencyKey),
  );
  if (input.correctionTransactionId !== null) identifier(input.correctionTransactionId);
  hash(input.payloadHash);
  const payloadHash = createHash('sha256')
    .update(
      JSON.stringify({
        contractVersion: input.contractVersion,
        makerUserId: value.makerUserId,
        exceptionId: input.exceptionId,
        action: input.action,
        expectedRevision: input.expectedRevision,
        reasonCode: input.reasonCode,
        correctionTransactionId: input.correctionTransactionId,
        idempotencyKey: input.idempotencyKey,
      }),
    )
    .digest('hex');
  check(payloadHash === input.payloadHash, 'PROPOSAL_PAYLOAD_CHANGED');
  check(
    ['PENDING_APPROVAL', 'APPROVED', 'EXPIRED', 'STALE', 'ACCEPTED', 'APPROVAL_REVOKED'].includes(
      value.status,
    ),
  );
  check(typeof value.canApprove === 'boolean' && typeof value.canExecute === 'boolean');
  if (value.approval !== null) {
    keys(value.approval, ['approvalDecisionId', 'checkerUserId', 'expiresAt']);
    identifier(value.approval.approvalDecisionId);
    identifier(value.approval.checkerUserId);
    date(value.approval.expiresAt);
    check(
      value.approval.checkerUserId !== value.makerUserId &&
        value.approval.expiresAt === value.expiresAt,
    );
  }
  if (value.acceptedDecisionId !== null) identifier(value.acceptedDecisionId);
  check((value.status === 'ACCEPTED') === (value.acceptedDecisionId !== null));
  if (['APPROVED', 'ACCEPTED', 'APPROVAL_REVOKED'].includes(value.status))
    check(value.approval !== null);
  if (value.canApprove) check(value.status === 'PENDING_APPROVAL' && value.approval === null);
  if (value.canExecute) check(value.status === 'APPROVED' && value.approval !== null);
}
function verify(value) {
  if (value && Object.hasOwn(value, 'data')) {
    keys(value, ['data']);
    value = value.data;
  }
  if (value && Object.hasOwn(value, 'proposal')) proposal(value);
  else if (value && Object.hasOwn(value, 'nextBeforeRevision')) {
    keys(value, ['contractVersion', 'items', 'limit', 'nextBeforeRevision']);
    check(
      value.contractVersion === VERSION &&
        value.limit === 25 &&
        Array.isArray(value.items) &&
        value.items.length <= 25,
    );
    if (value.nextBeforeRevision !== null) {
      natural(value.nextBeforeRevision);
      check(value.nextBeforeRevision > 0);
    }
    check(new Set(value.items.map((row) => row.id)).size === value.items.length);
    value.items.forEach(proposal);
  } else if (value && Object.hasOwn(value, 'exceptionId')) exception(value);
  else if (value && Object.hasOwn(value, 'items')) {
    keys(value, [
      'contractVersion',
      'items',
      'status',
      'canRun',
      'limit',
      'allowedCurrencies',
      'source',
      'windowPolicy',
    ]);
    check(
      value.contractVersion === VERSION && typeof value.canRun === 'boolean' && value.limit === 50,
    );
    check(
      Array.isArray(value.allowedCurrencies) &&
        value.allowedCurrencies.length <= 100 &&
        new Set(value.allowedCurrencies).size === value.allowedCurrencies.length &&
        value.allowedCurrencies.every(
          (currency) => typeof currency === 'string' && /^[A-Z]{3}$/u.test(currency),
        ),
    );
    keys(value.windowPolicy, ['maxWindowSeconds', 'latestEndAt']);
    check(value.windowPolicy.maxWindowSeconds === 86_400);
    date(value.windowPolicy.latestEndAt);
    if (value.source !== null) {
      keys(value.source, ['id', 'kind', 'mode']);
      hash(value.source.id);
      check(value.source.kind === 'STRIPE_SANDBOX' && value.source.mode === 'SANDBOX');
    }
    if (value.canRun) check(value.source !== null && value.allowedCurrencies.length > 0);
    if (value.source === null) check(value.allowedCurrencies.length === 0);
    check(
      Array.isArray(value.items) &&
        value.items.length <= 50 &&
        new Set(value.items.map((row) => row.id)).size === value.items.length,
    );
    value.items.forEach(run);
    status(value.status);
    if (value.status.runId !== null) {
      const current = value.items.find((row) => row.id === value.status.runId);
      check(current, 'STATUS_RUN_NOT_IN_PAGE');
      check(current.id === value.items[0].id, 'STATUS_RUN_NOT_LATEST');
      if (value.status.scope)
        check(
          value.status.scope.mode === current.mode &&
            value.status.scope.currency === current.currency &&
            value.status.scope.startsAt === current.startsAt &&
            value.status.scope.endsAt === current.endsAt,
          'STATUS_SCOPE_MISMATCH',
        );
      if (value.status.state === 'AVAILABLE')
        check(
          current.state === 'COMPLETED' &&
            current.unmatchedCount === 0 &&
            current.completedAt === value.status.lastSuccessAt,
        );
    }
  } else run(value);
  return value;
}
function readAndVerify(path) {
  const fd = fs.openSync(
    path,
    fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK,
  );
  try {
    const info = fs.fstatSync(fd);
    check(info.isFile() && info.size <= MAX_BYTES, 'RECONCILIATION_FILE_UNSAFE');
    const buffer = Buffer.alloc(MAX_BYTES + 1);
    const count = fs.readSync(fd, buffer, 0, buffer.length, 0);
    check(count <= MAX_BYTES, 'RECONCILIATION_FILE_TOO_LARGE');
    return verify(JSON.parse(buffer.subarray(0, count).toString('utf8')));
  } finally {
    fs.closeSync(fd);
  }
}
function summarize(value) {
  return {
    contractVersion: VERSION,
    verification: 'WIRE_CONSISTENCY_ONLY',
    externalAcceptance: 'NOT_ESTABLISHED',
    type: Object.hasOwn(value, 'proposal')
      ? 'PROPOSAL'
      : Object.hasOwn(value, 'nextBeforeRevision')
        ? 'PROPOSAL_LIST'
        : Object.hasOwn(value, 'items')
          ? 'RUN_LIST'
          : Object.hasOwn(value, 'exceptionId')
            ? 'EXCEPTION'
            : 'RUN',
    rows: value.items?.length ?? 1,
  };
}
module.exports = { verify, readAndVerify, summarize, ReconciliationVerificationError, MAX_BYTES };
if (require.main === module) {
  try {
    check(process.argv.length === 3, 'RECONCILIATION_FILE_REQUIRED');
    console.log(JSON.stringify(summarize(readAndVerify(process.argv[2]))));
  } catch {
    console.error(
      JSON.stringify({ verification: 'INVALID', externalAcceptance: 'NOT_ESTABLISHED' }),
    );
    process.exitCode = 2;
  }
}
