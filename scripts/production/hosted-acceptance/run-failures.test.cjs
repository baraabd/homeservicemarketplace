'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture, protocolTransport, response } = require('./fixtures.test-support.cjs');
const { createLocalExecution } = require('./execution.cjs');
const { failureProtocol } = require('./run-failures.cjs');
const { verifyEvidence } = require('./verify-evidence.cjs');

test('observes live API during dependency degradation and recovery, preserving missing fault-control evidence', async () => {
  const f = fixture('FAILURE_OBSERVATION');
  let phase;
  const adapter = protocolTransport(f, (spec) =>
    spec.path === '/health/ready' && phase === 'during'
      ? response(
          {
            ready: false,
            dependencies: [
              { name: 'postgres', status: 'up' },
              { name: 'redis', status: 'down' },
            ],
          },
          503,
        )
      : undefined,
  );
  const execution = createLocalExecution(f.payload, {
    credentials: f.credentials,
    privateKey: f.operator.privateKey,
    transport: adapter.transport,
    onPhase: (value) => {
      phase = value.phase;
    },
  });
  const report = await execution.run(failureProtocol);
  assert.equal(report.payload.status, 'COMPLETED', report.payload.stopReason);
  assert.equal(report.payload.outcome, 'INCOMPLETE');
  assert.deepEqual(report.payload.failureObservation, {
    dependency: 'redis',
    degradationObserved: true,
    recoveryObserved: true,
    faultControl: 'NOT_IMPLEMENTED',
  });
  assert.equal(
    verifyEvidence(
      report,
      f.authorization,
      f.approver.publicKey,
      f.approver.pin,
      f.operator.publicKey,
    ).hostedAcceptance,
    false,
  );
  assert.ok(report.payload.missing.includes('FAULT_CONTROL_NOT_IMPLEMENTED'));
  assert.ok(adapter.calls.every((call) => call.method === 'GET'));
});
test('before/after healthy responses alone cannot fabricate a fault or recovery', async () => {
  const f = fixture('FAILURE_OBSERVATION');
  const adapter = protocolTransport(f);
  const report = await createLocalExecution(f.payload, {
    credentials: f.credentials,
    privateKey: f.operator.privateKey,
    transport: adapter.transport,
  }).run(failureProtocol);
  assert.equal(report.payload.status, 'ABORTED');
  assert.equal(report.payload.outcome, 'FAILED');
  assert.match(report.payload.stopReason, /NOT_OBSERVED/);
  assert.equal(report.payload.failureObservation.degradationObserved, false);
});
test('liveness dependent on an unavailable service fails before continuing observations', async () => {
  const f = fixture('FAILURE_OBSERVATION');
  let phase;
  const adapter = protocolTransport(f, (spec) =>
    spec.path === '/health/live' && phase === 'during' ? response({}, 503) : undefined,
  );
  const report = await createLocalExecution(f.payload, {
    credentials: f.credentials,
    privateKey: f.operator.privateKey,
    transport: adapter.transport,
    onPhase: (value) => {
      phase = value.phase;
    },
  }).run(failureProtocol);
  assert.equal(report.payload.status, 'ABORTED');
  assert.equal(report.payload.failureObservation.recoveryObserved, false);
});
