'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const { fixture, envelope, response } = require('./fixtures.test-support.cjs');
const {
  createLocalExecution,
  claimRun,
  validateCredentials,
  persistHostedEvidence,
} = require('./execution.cjs');
const { digest } = require('./authorize-target.cjs');
const { CONNECTION_ALLOWANCE } = require('./transport.cjs');

function local(f, options = {}) {
  return createLocalExecution(f.payload, {
    credentials: f.credentials,
    privateKey: f.operator.privateKey,
    transport: async () => response({ ready: true }),
    ...options,
  });
}
const probe = (index = 0) => ({
  id: index === 0 ? 'identity.api.start' : 'identity.ready.start',
  phase: 'control',
  path: '/health/live',
});

test('only exact approved existing access and CSRF cookies are read; refresh and foreign sessions fail', () => {
  const f = fixture();
  validateCredentials(f.credentials, f.payload);
  assert.throws(
    () => validateCredentials({ ...f.credentials, customer: f.credentials.provider }, f.payload),
    /MISMATCH/,
  );
  for (const cookie of [
    'hsm_at=one; hsm_rt=two; hsm_csrf=three',
    'hsm_at=one; foreign_csrf=two',
    'hsm_at=one; hsm_at=two; hsm_csrf=three',
  ]) {
    const credentials = { ...f.credentials, customer: cookie };
    const authorization = structuredClone(f.payload);
    authorization.workload.subjects.customer.cookieSha256 = digest(cookie);
    assert.throws(() => validateCredentials(credentials, authorization), /COOKIE_ONLY/);
  }
});
test('request budget stops before issuing the next request, including approved identity probes', async () => {
  const f = fixture();
  f.payload.budgets.maxRequests = 1;
  let calls = 0;
  const execution = local(f, {
    transport: async () => {
      calls++;
      return response({});
    },
  });
  const report = await execution.run(async (context) => {
    await context.request(probe());
    await context.request(probe(1));
  });
  assert.equal(calls, 1);
  assert.equal(report.payload.stopReason, 'R37_REQUEST_BUDGET_EXHAUSTED');
  assert.equal(report.payload.observations.length, 1);
});
test('conservative per-request byte reservations stop before another connection, even with tiny responses', async () => {
  const f = fixture();
  f.payload.budgets.maxTotalBytes = f.payload.budgets.maxResponseBytes + CONNECTION_ALLOWANCE;
  const report = await local(f).run(async (context) => {
    await context.request(probe());
    await context.request(probe(1));
  });
  assert.equal(report.payload.stopReason, 'R37_BYTE_BUDGET_EXHAUSTED');
  assert.equal(report.payload.observations.length, 1);
  assert.equal(report.payload.reservationBytes, f.payload.budgets.maxTotalBytes);
});
test('concurrency cannot exceed its signed maximum, and in-flight work is cancelled', async () => {
  const f = fixture();
  f.payload.budgets.maxConnections = 1;
  let started = 0;
  const execution = local(f, {
    transport: async (_spec, signal) => {
      started++;
      await delay(200, undefined, { signal });
      return response({});
    },
  });
  const report = await execution.run(async (context) => {
    const pending = await Promise.allSettled([context.request(probe()), context.request(probe(1))]);
    const failed = pending.find((item) => item.status === 'rejected');
    if (failed) throw failed.reason;
  });
  assert.equal(started, 1);
  assert.equal(report.payload.stopReason, 'R37_CONNECTION_BUDGET_EXHAUSTED');
});
test('sequential pacing never banks unused slots or starts before the signed next interval', async () => {
  const f = fixture();
  f.payload.budgets.requestsPerSecond = 25;
  const report = await local(f).run(async (context) => {
    for (let i = 0; i < 10; i++) await context.request(probe(i));
  });
  const starts = report.payload.observations.map((item) => item.startedMs);
  for (let i = 1; i < starts.length; i++) assert.ok(starts[i] - starts[i - 1] >= 40);
});
test('explicit cancellation before traffic and during a slow request retains aborted proof', async () => {
  const f = fixture();
  const controller = new AbortController();
  controller.abort();
  let calls = 0;
  const before = await local(f, {
    signal: controller.signal,
    transport: async () => {
      calls++;
      return response({});
    },
  }).run((context) => context.request(probe()));
  assert.equal(calls, 0);
  assert.equal(before.payload.stopReason, 'R37_CANCELLED');
  const during = new AbortController();
  const execution = local(f, {
    signal: during.signal,
    transport: async (_spec, signal) => {
      during.abort();
      await delay(100, undefined, { signal });
      return response({});
    },
  });
  const report = await execution.run((context) => context.request(probe()));
  assert.equal(report.payload.stopReason, 'R37_CANCELLED');
  assert.equal(report.payload.observations.length, 1);
  assert.equal(report.payload.observations[0].passed, false);
});
test('absolute run duration stops waiting without further traffic', async () => {
  const f = fixture();
  f.payload.budgets.maxDurationMs = 1000;
  const report = await local(f).run((context) => context.wait(2000));
  assert.equal(report.payload.stopReason, 'R37_DURATION_OR_WINDOW_EXHAUSTED');
  assert.equal(report.payload.observations.length, 0);
});
test('individual latency and transport failures stop execution immediately', async () => {
  const f = fixture();
  f.payload.budgets.maxLatencyMs = 10;
  f.payload.budgets.maxP95LatencyMs = 10;
  const report = await local(f, {
    transport: async () => {
      await delay(25);
      return response({});
    },
  }).run((context) => context.request(probe()));
  assert.equal(report.payload.stopReason, 'R37_LATENCY_STOP');
  const failed = await local(fixture(), {
    transport: async () => {
      throw new Error('R37_REDIRECT_REFUSED');
    },
  }).run((context) => context.request(probe()));
  assert.equal(failed.payload.stopReason, 'R37_REDIRECT_REFUSED');
});
test('replay receipts are atomic, runner-bound and never removed after a failed attempt', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'r37-nonce-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const f = fixture();
  assert.equal(fs.statSync(f.payload.nonceDirectory).mode & 0o777, 0o700);
  assert.notEqual(f.payload.nonceDirectory, fixture().payload.nonceDirectory);
  f.payload.nonceDirectory = directory;
  claimRun(f.payload);
  assert.throws(() => claimRun(f.payload), /ALREADY_USED/);
  assert.equal(
    JSON.parse(fs.readFileSync(path.join(directory, `${f.payload.runId}.json`), 'utf8'))
      .authorizationSha256,
    digest(f.payload),
  );
  assert.throws(() => claimRun({ ...f.payload, runnerId: 'foreign-runner' }), /RUNNER_ID/);
  const link = `${directory}-link`;
  fs.symlinkSync(directory, link);
  t.after(() => fs.rmSync(link));
  assert.throws(
    () => claimRun({ ...f.payload, runId: 'new-run', nonceDirectory: link }),
    /DIRECTORY/,
  );
});
test('a symlink substituted at directory open is refused without creating a receipt', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'r37-open-race-'));
  const moved = `${directory}-original`;
  t.after(() => {
    fs.rmSync(directory, { recursive: true, force: true });
    fs.rmSync(moved, { recursive: true, force: true });
  });
  const f = fixture();
  f.payload.nonceDirectory = directory;
  const open = fs.openSync;
  let replaced = false;
  t.mock.method(fs, 'openSync', (file, ...args) => {
    if (file === directory && !replaced) {
      fs.renameSync(directory, moved);
      fs.symlinkSync(moved, directory);
      replaced = true;
    }
    return open(file, ...args);
  });
  assert.throws(() => claimRun(f.payload), /PRIVATE_DIRECTORY_UNAVAILABLE/);
  assert.equal(replaced, true);
  assert.deepEqual(fs.readdirSync(moved), []);
});
test('a replaced private directory is rejected before any nonce receipt is written', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'r37-directory-race-'));
  const moved = `${directory}-original`;
  t.after(() => {
    fs.rmSync(directory, { recursive: true, force: true });
    fs.rmSync(moved, { recursive: true, force: true });
  });
  const f = fixture();
  f.payload.nonceDirectory = directory;
  const open = fs.openSync;
  let replaced = false;
  t.mock.method(fs, 'openSync', (file, ...args) => {
    const fd = open(file, ...args);
    if (file === directory && !replaced) {
      fs.renameSync(directory, moved);
      fs.mkdirSync(directory, { mode: 0o700 });
      replaced = true;
    }
    return fd;
  });
  assert.throws(() => claimRun(f.payload), /PRIVATE_DIRECTORY_CHANGED/);
  assert.equal(replaced, true);
  assert.deepEqual(fs.readdirSync(directory), []);
  assert.deepEqual(fs.readdirSync(moved), []);
});
test('a directory swap at file creation never writes into the replacement directory', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'r37-create-race-'));
  const moved = `${directory}-original`;
  t.after(() => {
    fs.rmSync(directory, { recursive: true, force: true });
    fs.rmSync(moved, { recursive: true, force: true });
  });
  const f = fixture();
  f.payload.nonceDirectory = directory;
  const open = fs.openSync;
  let replaced = false;
  t.mock.method(fs, 'openSync', (file, ...args) => {
    if (typeof file === 'string' && file.endsWith(`${f.payload.runId}.json`) && !replaced) {
      fs.renameSync(directory, moved);
      fs.mkdirSync(directory, { mode: 0o700 });
      replaced = true;
    }
    return open(file, ...args);
  });
  assert.throws(() => claimRun(f.payload), /PRIVATE_DIRECTORY_CHANGED/);
  assert.equal(replaced, true);
  assert.deepEqual(fs.readdirSync(directory), []);
  assert.equal(fs.readFileSync(path.join(moved, `${f.payload.runId}.json`), 'utf8'), '');
});
test('unavailable descriptor-relative creation never falls back to the mutable pathname', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'r37-anchor-unavailable-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const f = fixture();
  f.payload.nonceDirectory = directory;
  const open = fs.openSync;
  let anchored = false;
  t.mock.method(fs, 'openSync', (file, ...args) => {
    if (typeof file === 'string' && file.startsWith('/proc/self/fd/')) {
      anchored = true;
      throw Object.assign(new Error('unavailable'), { code: 'ENOENT' });
    }
    assert.notEqual(file, path.join(directory, `${f.payload.runId}.json`));
    return open(file, ...args);
  });
  assert.throws(() => claimRun(f.payload), /AUTHORIZATION_ALREADY_USED_OR_UNAVAILABLE/);
  assert.equal(anchored, true);
  assert.deepEqual(fs.readdirSync(directory), []);
});
for (const reason of ['R37_G3_RECORD_CHANGED', 'R37_SOURCE_NOT_CLEAN_OR_MISMATCHED']) {
  test(`signed abort evidence survives current-gate rejection: ${reason}`, async (t) => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'r37-stop-proof-'));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    const f = fixture();
    const observed = await local(f).run(async (context) => {
      await context.request(probe());
      context.cancel();
    });
    // Synthetic signed stop proof exercises persistence only. The real G3
    // verifier below remains blocked; no hosted network request is issued.
    const evidence = envelope(
      {
        ...observed.payload,
        scope: 'HOSTED_OBSERVATION',
        stopReason: reason,
        gate: { frozenBaseSha: 'a'.repeat(40), fingerprint: 'b'.repeat(64) },
      },
      f.operator,
    );
    const inputs = {
      authorization: f.payload,
      authorizationEnvelope: f.authorization,
      approvalBytes: f.approver.publicKey,
      approvalPin: f.approver.pin,
      privateKey: f.operator.privateKey,
      outputDirectory: directory,
      deployment: { envelope: f.deployment, publicKey: f.deployer.publicKey, pin: f.deployer.pin },
    };
    const saved = path.join(directory, `${f.payload.runId}.json`);
    const tampered = structuredClone(evidence);
    tampered.payload.stopReason = 'R37_FORGED_STOP';
    assert.throws(() => persistHostedEvidence(inputs, tampered), /SIGNATURE_MISMATCH/);
    assert.equal(fs.existsSync(saved), false);
    const fsync = fs.fsyncSync;
    const synced = [];
    t.mock.method(fs, 'fsyncSync', (fd) => {
      synced.push(fs.fstatSync(fd).isDirectory() ? 'directory' : 'file');
      return fsync(fd);
    });
    assert.throws(
      () => persistHostedEvidence(inputs, evidence),
      /G3_NOT_READY|SOURCE_NOT_CLEAN_OR_MISMATCHED/,
    );
    assert.deepEqual(JSON.parse(fs.readFileSync(saved, 'utf8')), evidence);
    assert.deepEqual(synced, ['file', 'directory']);
    assert.throws(() => persistHostedEvidence(inputs, evidence), /EVIDENCE_ALREADY_EXISTS/);
    assert.deepEqual(JSON.parse(fs.readFileSync(saved, 'utf8')), evidence);
    assert.equal(fs.statSync(saved).mode & 0o777, 0o600);
    assert.equal(evidence.payload.status, 'ABORTED');
    assert.equal(evidence.payload.outcome, 'FAILED');
    assert.equal(evidence.payload.hostedAcceptance, false);
    assert.equal(evidence.payload.observations.length, 1);
  });
}
test('all production CLIs invoke the unchanged G3 gate before reading missing secrets or using a transport', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'r37-cli-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  for (const [suite, script] of [
    ['SECURITY', 'run-security.cjs'],
    ['LOAD', 'run-load.cjs'],
    ['FAILURE_OBSERVATION', 'run-failures.cjs'],
  ]) {
    const f = fixture(suite),
      files = {};
    for (const [name, content] of [
      ['authorization', JSON.stringify(envelope(f.payload, f.approver))],
      ['approvalPublicKey', f.approver.publicKey],
      ['deployment', JSON.stringify(f.deployment)],
      ['deploymentPublicKey', f.deployer.publicKey],
    ]) {
      files[name] = path.join(directory, `${suite}-${name}`);
      fs.writeFileSync(files[name], content, { mode: 0o600 });
    }
    files.operatorPrivateKey = path.join(directory, 'MUST-NOT-BE-READ');
    files.credentials = path.join(directory, 'MUST-NOT-BE-READ');
    files.outputDirectory = directory;
    const input = path.join(directory, `${suite}-inputs.json`);
    fs.writeFileSync(input, JSON.stringify(files), { mode: 0o600 });
    const result = spawnSync(
      process.execPath,
      [
        path.join(__dirname, script),
        '--inputs',
        input,
        '--approval-key-sha256',
        f.approver.pin,
        '--deployment-key-sha256',
        f.deployer.pin,
      ],
      {
        encoding: 'utf8',
        timeout: 5000,
        env: { ...process.env, R37_SKIP_G3: 'true', R37_ALLOW_LOCAL: 'true' },
      },
    );
    assert.equal(result.status, 1);
    assert.match(result.stderr, /R37_G3_NOT_READY|R37_SOURCE_NOT_CLEAN_OR_MISMATCHED/);
    assert.equal(result.stdout, '');
  }
});
