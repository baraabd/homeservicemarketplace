const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { run, parseArgs, main } = require('./inspect.cjs');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'r34-inspection-'));
const credential = path.join(directory, 'operator.json');
fs.writeFileSync(credential, JSON.stringify({ bearerToken: 'synthetic.test.token' }), {
  mode: 0o600,
});
test.after(() => fs.rmSync(directory, { recursive: true, force: true }));
const args = ['--api-url', 'https://api.example.test/v1', '--credential-file', credential];
const body = {
  contractVersion: 'hsm.reconciliation.v2',
  items: [],
  status: { state: 'NOT_RUN', lastSuccessAt: null, runId: null, reason: null },
  canRun: false,
  limit: 50,
  allowedCurrencies: [],
  source: null,
  windowPolicy: { maxWindowSeconds: 86400, latestEndAt: '2026-12-11T00:00:00.000Z' },
};
test('reads only the mounted API once without redirects or any financial command', async () => {
  const calls = [];
  const result = await run(args, {
    fetchImpl: async (url, init) => {
      calls.push({ url: String(url), init });
      return Response.json(body);
    },
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.example.test/v1/money/reconciliation/runs');
  assert.equal(calls[0].init.method, 'GET');
  assert.equal(calls[0].init.redirect, 'error');
  assert.equal(calls[0].init.credentials, 'omit');
  assert.equal(result.externalAcceptance, 'NOT_ESTABLISHED');
  assert.doesNotMatch(JSON.stringify(result), /synthetic.test.token/u);
});
for (const extra of [
  ['--execute'],
  ['--api-url', 'https://other.invalid'],
  ['--run-id', '../secret'],
  ['--exception-id', 'case-1', '--run-id', 'run-1'],
]) {
  test(`rejects ambiguous or unsafe flags ${extra.join(' ')}`, () =>
    assert.throws(() => parseArgs([...args, ...extra])));
}
test('requires TLS except literal loopback and refuses downgraded validation', async () => {
  for (const url of [
    'http://example.test/v1',
    'https://user:pass@example.test/v1',
    'https://api.example.test/v1?secret=yes',
  ])
    assert.throws(() => parseArgs(['--api-url', url, '--credential-file', credential]));
  await assert.rejects(
    run(args, {
      env: { NODE_TLS_REJECT_UNAUTHORIZED: '0' },
      fetchImpl: () => assert.fail('network must not be used'),
    }),
  );
});
test('redacts network errors and refuses an unexpected resource shape or oversized body', async () => {
  let output = '';
  const code = await main(args, {
    stdout: { write: () => assert.fail('no success') },
    stderr: {
      write: (text) => {
        output += text;
      },
    },
    fetchImpl: async () => {
      throw new Error('private-user-token');
    },
  });
  assert.equal(code, 2);
  assert.doesNotMatch(output, /private-user-token/u);
  await assert.rejects(
    run([...args, '--run-id', 'run-1'], { fetchImpl: async () => Response.json(body) }),
  );
  await assert.rejects(
    run(args, { fetchImpl: async () => Response.json({ private: 'a'.repeat(300_000) }) }),
  );
});
