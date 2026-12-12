#!/usr/bin/env node
'use strict';

const { sign } = require('node:crypto');
const { NODE_VERSION } = require('../../runtime/toolchain.cjs');
const {
  insist,
  exact,
  canonical,
  digest,
  timestamp,
  integer,
  verifyEnvelope,
  validateAuthorization,
  readJson,
  readFile,
  keyFingerprint,
  HEX,
  requireReady,
  verifyDeployment,
} = require('./authorize-target.cjs');
const { CONNECTION_ALLOWANCE } = require('./transport.cjs');

const IDENTITY_IDS = ['identity.api', 'identity.ready', 'identity.web', 'identity.document'];
const SECURITY_IDS = [
  'anonymous.me',
  'anonymous.admin',
  'anonymous.finance',
  'anonymous.private',
  'customer.admin',
  'provider.admin',
  'customer.finance',
  'provider.finance',
  'admin.finance',
  'customer.private',
  'provider.private',
  'cors.null',
  'cors.foreign',
  'cors.allowed',
  'metrics.hidden',
  'csrf.customer.denied',
  'csrf.customer.still-authenticated',
];
const GAPS = Object.freeze({
  SECURITY: [
    'BROWSER_COOKIE_ISSUANCE_AND_CSP_ENFORCEMENT_NOT_RUN',
    'SUPPORTED_BROWSER_AR_EN_RTL_MOBILE_KEYBOARD_NOT_RUN',
    'MANAGEMENT_PORTS_AND_SERVICE_IDENTITIES_NOT_OBSERVED',
    'OPEN_SECURITY_FINDINGS_AND_IMAGE_SCANS_NOT_OBSERVED',
  ],
  LOAD: [
    'HOST_RESOURCE_POOL_QUEUE_METRICS_ADAPTER_MISSING',
    'COLD_CACHE_CONTROL_UNAVAILABLE',
    'TWO_REPLICA_REALTIME_RECONNECT_AND_SLOW_CLIENT_PROTOCOL_NOT_RUN',
    'AUTHENTIC_DUPLICATE_WEBHOOK_PROTOCOL_NOT_RUN',
  ],
  FAILURE_OBSERVATION: [
    'FAULT_CONTROL_NOT_IMPLEMENTED',
    'MAIL_SCANNER_PROVIDER_REPLICA_FAULT_ADAPTERS_MISSING',
    'DURABLE_EFFECT_DUPLICATION_AND_BACKPRESSURE_NOT_OBSERVED',
    'REAL_ON_CALL_ALERT_DELIVERY_NOT_OBSERVED',
  ],
});

function summarize(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const percentile = (p) => (sorted.length ? sorted[Math.ceil(sorted.length * p) - 1] : null);
  return {
    samples: sorted.length,
    p50Ms: percentile(0.5),
    p95Ms: sorted.length >= 20 ? percentile(0.95) : null,
    p99Ms: sorted.length >= 100 ? percentile(0.99) : null,
    maxMs: sorted.at(-1) ?? null,
    confidence:
      sorted.length >= 100
        ? 'P99_REPORTABLE'
        : sorted.length >= 20
          ? 'P95_REPORTABLE'
          : 'MEDIAN_ONLY',
  };
}
function statistics(observations) {
  const phases = [...new Set(observations.map((event) => event.phase))];
  return phases.map((name) => {
    const items = observations.filter((event) => event.phase === name);
    return {
      name,
      requests: items.length,
      failures: items.filter((event) => !event.passed).length,
      bodyBytes: items.reduce((sum, event) => sum + event.responseBytes, 0),
      statuses: items.reduce((counts, event) => {
        const key = String(event.status ?? 'TRANSPORT_ERROR');
        counts[key] = (counts[key] ?? 0) + 1;
        return counts;
      }, {}),
      latency: summarize(items.map((event) => event.elapsedMs)),
    };
  });
}
function appendObservation(events, observation) {
  const event = {
    ...observation,
    sequence: events.length,
    previousSha256: events.at(-1)?.sha256 ?? '0'.repeat(64),
  };
  events.push({ ...event, sha256: digest(event) });
}
function signEvidence(payload, privateKey) {
  return {
    payload,
    signature: sign(null, Buffer.from(canonical(payload)), privateKey).toString('base64'),
  };
}
function requiredIds(authorization) {
  const ids = [
    ...IDENTITY_IDS.map((id) => `${id}.start`),
    'subject.customer',
    'subject.provider',
    'subject.admin',
    ...IDENTITY_IDS.map((id) => `${id}.end`),
  ];
  if (authorization.suite === 'SECURITY') return [...ids, ...SECURITY_IDS];
  if (authorization.suite === 'LOAD')
    return [
      ...ids,
      ...authorization.workload.profiles.flatMap((p) =>
        Array.from({ length: p.requests }, (_, i) => `load.${p.name}.${i}`),
      ),
    ];
  return [
    ...ids,
    ...['before', 'during', 'after'].flatMap((phase) =>
      Array.from({ length: authorization.workload.failure.samplesPerPhase }, (_, i) => [
        `failure.${phase}.${i}.live`,
        `failure.${phase}.${i}.ready`,
      ]).flat(),
    ),
  ];
}
function expectedStatuses(id) {
  if (id.startsWith('anonymous.')) return [401];
  if (id === 'customer.private' || id === 'metrics.hidden') return [404];
  if (/^(customer|provider)\.(admin|finance)$/u.test(id) || id === 'csrf.customer.denied')
    return [403];
  if (/^failure\.during\.\d+\.ready$/u.test(id)) return [200, 503];
  return [200];
}
function expectedScope(id) {
  if (id.startsWith('identity.'))
    return {
      phase: `identity-${id.split('.').at(-1)}`,
      service: /^identity\.(web|document)\./u.test(id) ? 'web' : 'api',
    };
  if (id.startsWith('subject.')) return { phase: 'subjects', service: 'api' };
  if (id.startsWith('load.') || id.startsWith('failure.'))
    return { phase: id.split('.')[1], service: 'api' };
  return { phase: 'security', service: 'api' };
}
function verifyEvidence(
  envelope,
  authorizationEnvelope,
  approverBytes,
  approverPin,
  operatorBytes,
  { requireHosted = false, deployment = null } = {},
) {
  const authorization = validateAuthorization(
    verifyEnvelope(authorizationEnvelope, approverBytes, approverPin),
    { allowExpired: true },
  );
  insist(approverPin !== authorization.operatorKeySha256, 'INDEPENDENT_APPROVAL_REQUIRED');
  const report = verifyEnvelope(envelope, operatorBytes, authorization.operatorKeySha256);
  exact(
    report,
    [
      'schema',
      'scope',
      'runId',
      'suite',
      'authorizationSha256',
      'deploymentSha256',
      'sourceSha',
      'sourceTreeSha',
      'runtimeVersion',
      'operatorId',
      'operatorKeySha256',
      'startedAt',
      'endedAt',
      'gate',
      'status',
      'outcome',
      'stopReason',
      'hostedAcceptance',
      'missing',
      'observations',
      'statistics',
      'reservationBytes',
      'failureObservation',
    ],
    'EVIDENCE',
  );
  insist(
    report.schema === 'hsm.hosted-evidence/v1' &&
      ['LOCAL_CONTROL_TEST', 'HOSTED_OBSERVATION'].includes(report.scope),
    'INVALID_EVIDENCE_SCOPE',
  );
  insist(report.runtimeVersion === NODE_VERSION, 'EVIDENCE_RUNTIME_MISMATCH');
  insist(!requireHosted || report.scope === 'HOSTED_OBSERVATION', 'LOCAL_PROOF_IS_NOT_HOSTED');
  for (const key of ['runId', 'suite', 'operatorId', 'operatorKeySha256'])
    insist(report[key] === authorization[key], 'EVIDENCE_AUTHORITY_MISMATCH');
  insist(
    report.authorizationSha256 === digest(authorization) &&
      report.deploymentSha256 === authorization.deploymentSha256 &&
      report.sourceSha === authorization.release.sourceSha &&
      report.sourceTreeSha === authorization.release.sourceTreeSha &&
      report.operatorKeySha256 === keyFingerprint(operatorBytes),
    'EVIDENCE_RELEASE_MISMATCH',
  );
  const start = timestamp(report.startedAt),
    end = timestamp(report.endedAt);
  insist(
    start >= timestamp(authorization.startsAt) &&
      start < timestamp(authorization.expiresAt) &&
      end >= start,
    'EVIDENCE_WINDOW_MISMATCH',
  );
  if (report.scope === 'HOSTED_OBSERVATION') {
    exact(report.gate, ['frozenBaseSha', 'fingerprint'], 'GATE_PROVENANCE');
    insist(
      /^[a-f0-9]{40}$/u.test(report.gate.frozenBaseSha) && HEX.test(report.gate.fingerprint),
      'GATE_PROVENANCE_REQUIRED',
    );
    insist(
      canonical(requireReady(authorization)) === canonical(report.gate),
      'CURRENT_G3_PROVENANCE_MISMATCH',
    );
    insist(deployment && deployment.pin !== approverPin, 'INDEPENDENT_DEPLOYMENT_PROOF_REQUIRED');
    verifyDeployment(deployment.envelope, deployment.publicKey, deployment.pin, authorization, {
      now: start,
    });
  } else insist(report.gate === null, 'LOCAL_GATE_CLAIM_FORBIDDEN');
  insist(
    report.hostedAcceptance === false &&
      canonical(report.missing) === canonical(GAPS[authorization.suite]),
    'ACCEPTANCE_CLAIM_FORBIDDEN',
  );
  insist(
    ['COMPLETED', 'ABORTED'].includes(report.status) &&
      ['PASSED', 'FAILED', 'INCOMPLETE'].includes(report.outcome),
    'INVALID_EVIDENCE_OUTCOME',
  );
  insist(
    report.stopReason === null ||
      (typeof report.stopReason === 'string' && /^R37_[A-Z0-9_]{2,100}$/u.test(report.stopReason)),
    'UNSAFE_STOP_REASON',
  );
  insist(
    Array.isArray(report.observations) &&
      report.observations.length <= authorization.budgets.maxRequests,
    'EVIDENCE_REQUEST_BUDGET',
  );
  const expected = new Set(requiredIds(authorization)),
    seen = new Set(),
    starts = [];
  for (const [index, event] of report.observations.entries()) {
    exact(
      event,
      [
        'id',
        'phase',
        'service',
        'startedMs',
        'elapsedMs',
        'status',
        'passed',
        'responseBytes',
        'bodySha256',
        'address',
        'tls',
        'peerKeySha256',
        'error',
        'sequence',
        'previousSha256',
        'sha256',
      ],
      'OBSERVATION',
    );
    insist(expected.has(event.id) && !seen.has(event.id), 'UNKNOWN_OR_DUPLICATE_PROBE');
    seen.add(event.id);
    insist(
      typeof event.phase === 'string' &&
        /^[a-z-]{2,40}$/u.test(event.phase) &&
        ['api', 'web'].includes(event.service),
      'INVALID_OBSERVATION_SCOPE',
    );
    insist(
      canonical({ phase: event.phase, service: event.service }) ===
        canonical(expectedScope(event.id)),
      'PROBE_SCOPE_MISMATCH',
    );
    integer(event.startedMs, 0, authorization.budgets.maxDurationMs, 'STARTED_MS');
    integer(
      event.elapsedMs,
      0,
      authorization.budgets.maxDurationMs + authorization.budgets.requestTimeoutMs + 1000,
      'ELAPSED_MS',
    );
    insist(start + event.startedMs + event.elapsedMs <= end + 2, 'PROBE_TIME_OUTSIDE_RUN');
    integer(event.responseBytes, 0, authorization.budgets.maxResponseBytes, 'RESPONSE_BYTES');
    insist(
      typeof event.passed === 'boolean' &&
        (event.status === null ||
          (Number.isInteger(event.status) && event.status >= 100 && event.status <= 599)),
      'INVALID_OBSERVATION_STATUS',
    );
    insist(
      event.error === null ||
        (typeof event.error === 'string' && /^R37_[A-Z0-9_]{2,100}$/u.test(event.error)),
      'INVALID_OBSERVATION_ERROR',
    );
    insist(
      !event.passed || (expectedStatuses(event.id).includes(event.status) && event.error === null),
      'FALSE_PROBE_PASS',
    );
    insist(
      (event.status !== null && HEX.test(event.bodySha256)) ||
        (event.status === null &&
          event.bodySha256 === null &&
          !event.passed &&
          event.error !== null),
      'INVALID_BODY_PROVENANCE',
    );
    if (report.scope === 'HOSTED_OBSERVATION' && event.status !== null)
      insist(
        authorization.target[event.service].addresses.includes(event.address) &&
          ['TLSv1.2', 'TLSv1.3'].includes(event.tls) &&
          HEX.test(event.peerKeySha256),
        'MISSING_TLS_PROVENANCE',
      );
    if (report.scope === 'LOCAL_CONTROL_TEST')
      insist(
        event.address === 'LOCAL' && event.tls === null && event.peerKeySha256 === null,
        'LOCAL_PROVENANCE_MISLABELLED',
      );
    const { sha256, ...unsigned } = event;
    insist(
      event.sequence === index &&
        event.previousSha256 === (report.observations[index - 1]?.sha256 ?? '0'.repeat(64)) &&
        sha256 === digest(unsigned),
      'EVIDENCE_CHAIN_TAMPERED',
    );
    starts.push(event.startedMs);
  }
  starts.sort((a, b) => a - b);
  for (let i = 1; i < starts.length; i++)
    insist(
      starts[i] - starts[i - 1] >= Math.floor(1000 / authorization.budgets.requestsPerSecond),
      'EVIDENCE_RATE_BUDGET',
    );
  for (const at of starts)
    insist(
      report.observations.filter(
        (event) => event.startedMs <= at && event.startedMs + event.elapsedMs > at + 1,
      ).length <= authorization.budgets.maxConnections,
      'EVIDENCE_CONNECTION_BUDGET',
    );
  for (const profile of authorization.workload.profiles) {
    const items = report.observations.filter((event) => event.phase === profile.name);
    for (const event of items)
      insist(
        items.filter(
          (peer) =>
            peer.startedMs <= event.startedMs &&
            peer.startedMs + peer.elapsedMs > event.startedMs + 1,
        ).length <= profile.concurrency,
        'EVIDENCE_PROFILE_CONNECTION_BUDGET',
      );
  }
  const bytes =
    report.observations.length * (authorization.budgets.maxResponseBytes + CONNECTION_ALLOWANCE);
  insist(
    report.reservationBytes === bytes && bytes <= authorization.budgets.maxTotalBytes,
    'EVIDENCE_BYTE_BUDGET',
  );
  insist(
    canonical(report.statistics) === canonical(statistics(report.observations)),
    'EVIDENCE_STATISTICS_MISMATCH',
  );
  if (report.status === 'COMPLETED') {
    insist(
      report.stopReason === null &&
        seen.size === expected.size &&
        report.observations.every((event) => event.passed) &&
        end <= timestamp(authorization.expiresAt) &&
        end - start <= authorization.budgets.maxDurationMs + 1000,
      'INCOMPLETE_PROTOCOL',
    );
    insist(
      report.outcome === (authorization.suite === 'FAILURE_OBSERVATION' ? 'INCOMPLETE' : 'PASSED'),
      'FALSE_PROTOCOL_PASS',
    );
    insist(
      report.observations.every((event) => event.elapsedMs <= authorization.budgets.maxLatencyMs) &&
        (summarize(report.observations.map((event) => event.elapsedMs)).p95Ms ?? 0) <=
          authorization.budgets.maxP95LatencyMs,
      'EVIDENCE_LATENCY_BUDGET',
    );
  } else insist(report.stopReason !== null && report.outcome === 'FAILED', 'ABORT_NOT_A_PASS');
  if (authorization.suite === 'FAILURE_OBSERVATION') {
    exact(
      report.failureObservation,
      ['dependency', 'degradationObserved', 'recoveryObserved', 'faultControl'],
      'FAILURE_OBSERVATION',
    );
    insist(
      report.failureObservation.dependency === authorization.workload.failure.dependency &&
        typeof report.failureObservation.degradationObserved === 'boolean' &&
        typeof report.failureObservation.recoveryObserved === 'boolean' &&
        report.failureObservation.faultControl === 'NOT_IMPLEMENTED',
      'FALSE_FAULT_CONTROL_CLAIM',
    );
    if (report.status === 'COMPLETED')
      insist(
        report.failureObservation.degradationObserved && report.failureObservation.recoveryObserved,
        'FAILURE_NOT_OBSERVED',
      );
  } else insist(report.failureObservation === null, 'UNEXPECTED_FAULT_CLAIM');
  return {
    integrity: 'VERIFIED',
    scope: report.scope,
    status: report.status,
    outcome: report.outcome,
    hostedAcceptance: false,
    missing: report.missing,
  };
}
function main(args = process.argv.slice(2)) {
  insist([6, 9].includes(args.length) && args[0] === '--verify', 'USAGE_VERIFY_EVIDENCE');
  const deployment =
    args.length === 9
      ? { envelope: readJson(args[6]), publicKey: readFile(args[7]), pin: args[8] }
      : null;
  console.log(
    JSON.stringify(
      verifyEvidence(
        readJson(args[1]),
        readJson(args[2]),
        readFile(args[3]),
        args[4],
        readFile(args[5]),
        { deployment },
      ),
    ),
  );
}
if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(error.message.startsWith('R37_') ? error.message : 'R37_EVIDENCE_UNREADABLE');
    process.exitCode = 1;
  }
}
module.exports = {
  IDENTITY_IDS,
  SECURITY_IDS,
  GAPS,
  summarize,
  statistics,
  appendObservation,
  signEvidence,
  requiredIds,
  verifyEvidence,
  main,
};
