'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');
const { fixture, protocolTransport, response, envelope } = require('./fixtures.test-support.cjs');
const { createLocalExecution } = require('./execution.cjs');
const { loadProtocol, ROUTES } = require('./run-load.cjs');
const { verifyEvidence } = require('./verify-evidence.cjs');

test('R27-shaped bounded phases measure exact signed sample counts/rates and real route mix', async () => {
  const f = fixture('LOAD');
  let active = 0,
    peak = 0;
  const adapter = protocolTransport(f, async (spec, _result, _count, signal) => {
    if (!ROUTES.some(([, route]) => route === spec.path)) return;
    active++;
    peak = Math.max(peak, active);
    try {
      await delay(35, undefined, { signal });
    } finally {
      active--;
    }
  });
  const execution = createLocalExecution(f.payload, {
    credentials: f.credentials,
    privateKey: f.operator.privateKey,
    transport: adapter.transport,
  });
  const report = await execution.run(loadProtocol);
  assert.equal(report.payload.status, 'COMPLETED', report.payload.stopReason);
  assert.equal(report.payload.observations.length, 71);
  assert.ok(peak >= 2 && peak <= 4);
  for (const phase of ['normal', 'burst', 'post-burst-recovery']) {
    const summary = report.payload.statistics.find((item) => item.name === phase);
    assert.equal(summary.requests, 20);
    assert.equal(summary.latency.samples, 20);
    assert.ok(summary.latency.p95Ms >= 0);
    assert.equal(summary.latency.p99Ms, null);
  }
  assert.equal(
    verifyEvidence(
      report,
      f.authorization,
      f.approver.publicKey,
      f.approver.pin,
      f.operator.publicKey,
    ).outcome,
    'PASSED',
  );
  assert.equal(
    adapter.calls.some((call) => call.method !== 'GET'),
    false,
  );
});
test('sustained API errors abort remaining phases and drain every already issued request', async () => {
  const f = fixture('LOAD');
  const adapter = protocolTransport(f, (spec) =>
    ROUTES.some(([, route]) => route === spec.path)
      ? response({ error: 'unavailable' }, 503)
      : undefined,
  );
  const execution = createLocalExecution(f.payload, {
    credentials: f.credentials,
    privateKey: f.operator.privateKey,
    transport: adapter.transport,
  });
  const report = await execution.run(loadProtocol);
  assert.equal(report.payload.status, 'ABORTED');
  assert.match(report.payload.stopReason, /ERROR/);
  assert.equal(
    report.payload.statistics.some((phase) => phase.name === 'burst'),
    false,
  );
  assert.equal(report.payload.observations.length, adapter.calls.length);
  assert.equal(
    verifyEvidence(
      report,
      f.authorization,
      f.approver.publicKey,
      f.approver.pin,
      f.operator.publicKey,
    ).outcome,
    'FAILED',
  );
});
test('request and p95 safety ceilings cannot be expanded by an unapproved profile', async () => {
  const f = fixture('LOAD');
  f.payload.budgets.maxLatencyMs = 100;
  f.payload.budgets.maxP95LatencyMs = 10;
  f.authorization = envelope(f.payload, f.approver);
  const adapter = protocolTransport(f, async (spec, _result, _count, signal) => {
    if (ROUTES.some(([, route]) => route === spec.path)) await delay(20, undefined, { signal });
  });
  const report = await createLocalExecution(f.payload, {
    credentials: f.credentials,
    privateKey: f.operator.privateKey,
    transport: adapter.transport,
  }).run(loadProtocol);
  assert.equal(report.payload.status, 'ABORTED');
  assert.match(report.payload.stopReason, /P95_LATENCY_STOP/);
  assert.ok(report.payload.observations.length < 71);
});
