'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { fixture } = require('./validate-candidate.test.cjs');
const { hash, canonical, validateCandidate } = require('./validate-candidate.cjs');
const { publishFiles, collectEvidence, collectHistoricalPr } = require('./collect-evidence.cjs');

test('collects exact verified bytes with an exclusive committed inventory', async (t) => {
  const f = await fixture(t);
  const output = path.join(f.directory, 'collected');
  const result = await collectEvidence({
    root: f.root,
    trustPath: f.trustPath,
    now: f.now,
    output,
  });
  assert.equal(result.assessment.productionDecision, 'NO_GO');
  assert.equal(result.kind, 'SIGNED_EVIDENCE_BUNDLE');
  assert.equal(fs.existsSync(path.join(output, 'INCOMPLETE')), false);
  const context = await validateCandidate({ root: output, trustPath: f.trustPath, now: f.now });
  assert.equal(context.candidateSha256, hash(fs.readFileSync(path.join(f.root, 'candidate.json'))));
  assert.equal(fs.existsSync(path.join(output, 'operator-trust.json')), false);
  assert.equal(fs.statSync(output).mode & 0o777, 0o700);
  const inventory = JSON.parse(fs.readFileSync(path.join(output, 'PUBLICATION.json')));
  assert.ok(
    inventory.files.every((file) => fs.statSync(path.join(output, file.path)).mode % 512 === 0o600),
  );
});
test('refuses corrupted publication inventory even though underlying evidence is signed', async (t) => {
  const f = await fixture(t);
  const output = path.join(f.directory, 'collected');
  await collectEvidence({ root: f.root, trustPath: f.trustPath, now: f.now, output });
  const marker = path.join(output, 'PUBLICATION.json');
  const value = JSON.parse(fs.readFileSync(marker));
  value.files[0].sha256 = '1'.repeat(64);
  fs.writeFileSync(marker, canonical(value));
  await assert.rejects(
    () => validateCandidate({ root: output, trustPath: f.trustPath, now: f.now }),
    /PUBLICATION_DIGEST_MISMATCH/u,
  );
});
test('never overwrites an existing destination or deletes its contents', async (t) => {
  const f = await fixture(t);
  const output = path.join(f.directory, 'retained');
  fs.mkdirSync(output);
  fs.writeFileSync(path.join(output, 'sentinel'), 'retained');
  assert.throws(
    () => publishFiles(output, new Map([['new.json', Buffer.from('{}')]]), 'ROLLOUT_PREPARATION'),
    { code: 'EEXIST' },
  );
  assert.equal(fs.readFileSync(path.join(output, 'sentinel'), 'utf8'), 'retained');
  assert.equal(fs.readdirSync(output).length, 1);
});
test('refuses output nested inside input evidence', async (t) => {
  const f = await fixture(t);
  await assert.rejects(
    () =>
      collectEvidence({
        root: f.root,
        trustPath: f.trustPath,
        now: f.now,
        output: path.join(f.root, 'output'),
      }),
    /OUTPUT_WITHIN_SOURCE_REFUSED/u,
  );
});
test('refuses symlinked destination parents and traversal output entries', async (t) => {
  const f = await fixture(t);
  const linked = path.join(f.directory, 'linked');
  fs.symlinkSync(f.root, linked, 'dir');
  assert.throws(
    () => publishFiles(path.join(linked, 'output'), new Map(), 'ROLLOUT_PREPARATION'),
    /SYMLINK_REFUSED/u,
  );
  const output = path.join(f.directory, 'failed');
  assert.throws(
    () =>
      publishFiles(output, new Map([['../escape', Buffer.from('unsafe')]]), 'ROLLOUT_PREPARATION'),
    /ARTIFACT_PATH_INVALID/u,
  );
  assert.equal(fs.existsSync(path.join(f.directory, 'escape')), false);
  assert.equal(fs.existsSync(path.join(output, 'INCOMPLETE')), true);
  assert.equal(fs.existsSync(path.join(output, 'PUBLICATION.json')), false);
});
test('refuses publication marker names supplied as ordinary artifact output', async (t) => {
  const f = await fixture(t);
  const output = path.join(f.directory, 'failed');
  assert.throws(
    () =>
      publishFiles(
        output,
        new Map([['PUBLICATION.json', Buffer.from('{}')]]),
        'ROLLOUT_PREPARATION',
      ),
    /OUTPUT_NAME_INVALID/u,
  );
  assert.equal(fs.existsSync(path.join(output, 'INCOMPLETE')), true);
});
test('two actual concurrent processes cannot publish into the same output', async (t) => {
  const f = await fixture(t);
  const output = path.join(f.directory, 'concurrent');
  const script =
    "const {publishFiles}=require(process.argv[1]);try{publishFiles(process.argv[2],new Map([['result.json',Buffer.from(process.argv[3])]]),'ROLLOUT_PREPARATION')}catch{process.exitCode=23}";
  const run = (content) =>
    new Promise((resolve, reject) => {
      const child = spawn(
        process.execPath,
        ['-e', script, path.join(__dirname, 'collect-evidence.cjs'), output, content],
        { stdio: 'ignore' },
      );
      child.once('error', reject);
      child.once('close', resolve);
    });
  const codes = await Promise.all([run('first'), run('second')]);
  assert.deepEqual(
    codes.sort((a, b) => a - b),
    [0, 23],
  );
  const marker = JSON.parse(fs.readFileSync(path.join(output, 'PUBLICATION.json')));
  const bytes = fs.readFileSync(path.join(output, 'result.json'));
  assert.equal(marker.files.length, 1);
  assert.equal(marker.files[0].sha256, hash(bytes));
  assert.ok(['first', 'second'].includes(bytes.toString()));
  assert.equal(fs.existsSync(path.join(output, 'INCOMPLETE')), false);
});
test('reuses the fixed-origin read-only GitHub collector and labels incomplete historical evidence', async (t) => {
  const f = await fixture(t);
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, method: options.method, redirect: options.redirect });
    const pathname = new URL(url).pathname;
    let result;
    if (pathname.endsWith('/pulls/100'))
      result = {
        number: 100,
        body: '',
        state: 'open',
        draft: false,
        mergeable: true,
        head: { sha: f.identity.sourceSha },
        base: { sha: f.identity.g3SourceSha, repo: { full_name: f.candidate.repository } },
      };
    else if (pathname.endsWith('/actions/runs')) result = { total_count: 0, workflow_runs: [] };
    else if (pathname.endsWith('/check-runs')) result = { total_count: 0, check_runs: [] };
    else if (pathname.includes('/compare/')) result = { status: 'ahead', behind_by: 0 };
    else throw new Error('Unexpected collector route');
    return { ok: true, json: async () => result };
  };
  const output = path.join(f.directory, 'historical');
  const result = await collectHistoricalPr({
    prNumber: 100,
    expectedHead: f.identity.sourceSha,
    output,
    token: 'synthetic-read-only-token',
    fetchImpl,
  });
  assert.equal(result.observation.status, 'UNSIGNED_HISTORICAL_PREMERGE_OBSERVATION');
  assert.ok(result.observation.problemCount > 0);
  assert.equal(result.observation.currentReleaseAcceptance, 'NOT_EVALUATED');
  assert.ok(
    calls.length >= 6 &&
      calls.every(
        (call) =>
          call.url.startsWith('https://api.github.com/repos/baraabd/homeservicemarketplace/') &&
          call.method === 'GET' &&
          call.redirect === 'error',
      ),
  );
  assert.ok(
    !fs
      .readFileSync(path.join(output, 'github-snapshot.json'), 'utf8')
      .includes('synthetic-read-only-token'),
  );
  await assert.rejects(() =>
    validateCandidate({ root: output, trustPath: f.trustPath, now: f.now }),
  );
});
test('GitHub collection failure cannot publish an accepted bundle', async (t) => {
  const f = await fixture(t);
  const output = path.join(f.directory, 'unavailable');
  await assert.rejects(
    () =>
      collectHistoricalPr({
        prNumber: 100,
        expectedHead: f.identity.sourceSha,
        output,
        token: 'synthetic',
        fetchImpl: async () => ({ ok: false, status: 403 }),
      }),
    /GitHub read failed with HTTP 403/u,
  );
  assert.equal(fs.existsSync(output), false);
});
