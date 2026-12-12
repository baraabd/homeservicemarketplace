'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture, protocolTransport, envelope, signingKey } = require('./fixtures.test-support.cjs');
const { createLocalExecution } = require('./execution.cjs');
const { securityProtocol } = require('./run-security.cjs');
const {
  verifyEvidence,
  statistics,
  appendObservation,
  summarize,
} = require('./verify-evidence.cjs');

let f, evidence;
test.before(async () => {
  f = fixture();
  evidence = await createLocalExecution(f.payload, {
    credentials: f.credentials,
    privateKey: f.operator.privateKey,
    transport: protocolTransport(f).transport,
  }).run(securityProtocol);
  assert.equal(evidence.payload.status, 'COMPLETED');
});
const verify = (report, options) =>
  verifyEvidence(
    report,
    f.authorization,
    f.approver.publicKey,
    f.approver.pin,
    f.operator.publicKey,
    options,
  );
function resigned(change, { rebuildChain = false } = {}) {
  const payload = structuredClone(evidence.payload);
  change(payload);
  if (rebuildChain) {
    const events = [];
    for (const event of payload.observations) {
      const observation = { ...event };
      for (const key of ['sequence', 'previousSha256', 'sha256']) delete observation[key];
      appendObservation(events, observation);
    }
    payload.observations = events;
    payload.statistics = statistics(events);
  }
  return envelope(payload, f.operator);
}
test('a complete local protocol has authenticated provenance but is never hosted acceptance', () => {
  assert.deepEqual(verify(evidence), {
    integrity: 'VERIFIED',
    scope: 'LOCAL_CONTROL_TEST',
    status: 'COMPLETED',
    outcome: 'PASSED',
    hostedAcceptance: false,
    missing: evidence.payload.missing,
  });
  assert.throws(() => verify(evidence, { requireHosted: true }), /LOCAL_PROOF_IS_NOT_HOSTED/);
});
test('unsigned content changes and a substitute signing key cannot rewrite results', () => {
  const altered = structuredClone(evidence);
  altered.payload.outcome = 'INCOMPLETE';
  assert.throws(() => verify(altered), /SIGNATURE_MISMATCH/);
  assert.throws(() => verify(envelope(evidence.payload, signingKey())), /SIGNATURE_MISMATCH/);
});
for (const [name, change] of [
  [
    'source',
    (p) => {
      p.sourceSha = '0'.repeat(40);
    },
  ],
  [
    'account authority',
    (p) => {
      p.authorizationSha256 = '0'.repeat(64);
    },
  ],
  [
    'run identity',
    (p) => {
      p.runId = 'another-run';
    },
  ],
  [
    'operator',
    (p) => {
      p.operatorId = 'another-operator';
    },
  ],
  [
    'deployment',
    (p) => {
      p.deploymentSha256 = '0'.repeat(64);
    },
  ],
  [
    'extra unchecked field',
    (p) => {
      p.trusted = true;
    },
  ],
  [
    'acceptance claim',
    (p) => {
      p.hostedAcceptance = true;
    },
  ],
  [
    'hidden missing coverage',
    (p) => {
      p.missing = [];
    },
  ],
  [
    'byte reset',
    (p) => {
      p.reservationBytes = 0;
    },
  ],
  [
    'tampered event chain',
    (p) => {
      p.observations[3].sha256 = '0'.repeat(64);
    },
  ],
  [
    'fabricated statistics',
    (p) => {
      p.statistics[0].requests = 100;
    },
  ],
  [
    'raw sensitive reason',
    (p) => {
      p.stopReason = 'private user access token';
    },
  ],
  [
    'out of window start',
    (p) => {
      p.startedAt = new Date(Date.parse(f.payload.startsAt) - 1).toISOString();
    },
  ],
])
  test(`rejects even re-signed malformed ${name}`, () =>
    assert.throws(() => verify(resigned(change)), /R37_/));

test('removing, duplicating, reordering or renaming probes cannot certify the fixed protocol', () => {
  for (const change of [
    (p) => {
      p.observations.pop();
    },
    (p) => {
      p.observations[0].id = p.observations[1].id;
    },
    (p) => {
      p.observations[0].id = 'unapproved.probe';
    },
    (p) => {
      p.observations[0].phase = 'security';
    },
    (p) => {
      p.observations[0].service = 'web';
    },
  ])
    assert.throws(() => verify(resigned(change, { rebuildChain: true })), /R37_/);
});
test('an anonymous success cannot be relabelled as a passed access-denial probe', () => {
  const bad = resigned(
    (p) => {
      const event = p.observations.find((item) => item.id === 'anonymous.admin');
      event.status = 200;
    },
    { rebuildChain: true },
  );
  assert.throws(() => verify(bad), /FALSE_PROBE_PASS/);
});
test('signed evidence cannot hide requests outside the authorized rate or latency budgets', () => {
  const burst = resigned(
    (p) => {
      p.observations[1].startedMs = p.observations[0].startedMs;
    },
    { rebuildChain: true },
  );
  assert.throws(() => verify(burst), /RATE_BUDGET/);
  const timing = resigned(
    (p) => {
      p.observations[0].elapsedMs = 100000;
    },
    { rebuildChain: true },
  );
  assert.throws(() => verify(timing), /ELAPSED_MS|TIME_OUTSIDE/);
});
test('relabelled local results cannot invent a real G3 pass or hosted transport evidence', () => {
  assert.throws(
    () =>
      verify(
        resigned((p) => {
          p.scope = 'HOSTED_OBSERVATION';
        }),
      ),
    /GATE_PROVENANCE/,
  );
  assert.throws(
    () =>
      verify(
        resigned((p) => {
          p.scope = 'HOSTED_OBSERVATION';
          p.gate = { frozenBaseSha: 'a'.repeat(40), fingerprint: 'b'.repeat(64) };
        }),
      ),
    /G3_NOT_READY|SOURCE_NOT_CLEAN_OR_MISMATCHED/,
  );
});
test('percentile reporting names sample limits and never invents p95/p99 from too few observations', () => {
  assert.equal(summarize([1, 2, 3]).p95Ms, null);
  assert.equal(summarize(Array.from({ length: 20 }, (_, i) => i + 1)).p95Ms, 19);
  assert.equal(summarize(Array.from({ length: 99 }, (_, i) => i)).p99Ms, null);
  assert.equal(summarize(Array.from({ length: 100 }, (_, i) => i + 1)).p99Ms, 99);
});
