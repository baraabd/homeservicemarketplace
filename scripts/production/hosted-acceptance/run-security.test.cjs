'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture, protocolTransport, response } = require('./fixtures.test-support.cjs');
const { createLocalExecution } = require('./execution.cjs');
const { securityProtocol } = require('./run-security.cjs');
const { verifyEvidence } = require('./verify-evidence.cjs');

async function run(change) {
  const f = fixture();
  const adapter = protocolTransport(f, change);
  const execution = createLocalExecution(f.payload, {
    credentials: f.credentials,
    privateKey: f.operator.privateKey,
    transport: adapter.transport,
  });
  return { f, report: await execution.run(securityProtocol), calls: adapter.calls };
}
test('security protocol checks actual fixed identities, roles, private document, CSRF, CORS and metrics without claiming hosted acceptance', async () => {
  const { f, report, calls } = await run();
  assert.equal(report.payload.status, 'COMPLETED', report.payload.stopReason);
  assert.equal(report.payload.observations.length, 28);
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
  assert.equal(report.payload.scope, 'LOCAL_CONTROL_TEST');
  assert.equal(report.payload.hostedAcceptance, false);
  assert.equal(calls.filter((call) => call.method === 'POST').length, 1);
  assert.equal(calls.filter((call) => call.method === 'POST')[0].path, '/v1/auth/logout');
  assert.ok(calls.slice(0, 4).every((call) => !call.headers.cookie));
  const text = JSON.stringify(report);
  for (const cookie of Object.values(f.credentials)) assert.equal(text.includes(cookie), false);
  assert.equal(text.includes('synthetic private bytes'), false);
});
test('stale API build stops before any session credential reaches the target', async () => {
  const { report, calls } = await run((spec) =>
    spec.path === '/health/live'
      ? response({ status: 'ok', sourceSha: '0'.repeat(40) })
      : undefined,
  );
  assert.equal(report.payload.status, 'ABORTED');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].headers.cookie, undefined);
});
test('mismatched web build configuration or served CSP prevents authenticated probes', async () => {
  const { report, calls } = await run((spec, result) =>
    spec.path === '/'
      ? { ...result, headers: { ...result.headers, 'content-security-policy': 'default-src *' } }
      : undefined,
  );
  assert.equal(report.payload.status, 'ABORTED');
  assert.ok(calls.every((call) => !call.headers.cookie));
});
test('wrong current account identity or role cannot substitute for an approved synthetic session', async () => {
  const { report } = await run((spec) =>
    spec.path === '/v1/auth/me' && spec.headers.cookie
      ? response({ id: 'foreign-user', roles: ['admin'], status: 'ACTIVE' })
      : undefined,
  );
  assert.equal(report.payload.status, 'ABORTED');
  assert.ok(report.payload.observations.at(-1).id.startsWith('subject.'));
});
test('anonymous admin success, leaked private data and credentialed wildcard CORS are findings', async () => {
  for (const change of [
    (spec) =>
      spec.path.startsWith('/v1/admin/') && !spec.headers.cookie
        ? response({ items: [] })
        : undefined,
    (spec) =>
      spec.path.startsWith('/v1/verification/') && spec.headers.cookie?.includes('fixture-customer')
        ? response('synthetic private bytes')
        : undefined,
    (spec, result) =>
      spec.headers.origin === 'https://r37-unapproved.invalid'
        ? { ...result, headers: { ...result.headers, 'access-control-allow-origin': '*' } }
        : undefined,
  ]) {
    const { report } = await run(change);
    assert.equal(report.payload.status, 'ABORTED');
    assert.equal(report.payload.outcome, 'FAILED');
  }
});
test('missing private no-store or a successful CSRF-less logout cannot produce a pass', async () => {
  for (const change of [
    (spec, result) =>
      spec.path.startsWith('/v1/verification/') && spec.headers.cookie?.includes('fixture-provider')
        ? { ...result, headers: { ...result.headers, 'cache-control': 'public' } }
        : undefined,
    (spec) => (spec.method === 'POST' ? response({}, 204) : undefined),
  ])
    assert.equal((await run(change)).report.payload.status, 'ABORTED');
});
