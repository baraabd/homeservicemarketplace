import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  REQUIRED_CHECK_PUBLISHERS,
  collectProtection,
  protectionSnapshotProblems,
  writeProtectionReceipt,
} from './production-governance.mjs';
import { REPOSITORY } from './pr-acceptance.mjs';

const HEAD = 'a'.repeat(40);
const NOW = Date.parse('2026-12-11T09:00:00.000Z');
const expected = { repository: REPOSITORY, branch: 'main', headSha: HEAD, now: NOW };

function fixture() {
  const checks = Object.entries(REQUIRED_CHECK_PUBLISHERS).map(([context, app_id]) => ({
    context,
    app_id,
  }));
  const policy = {
    required_status_checks: { strict: true, checks, contexts: checks.map((item) => item.context) },
    enforce_admins: { enabled: true },
    required_pull_request_reviews: {
      dismiss_stale_reviews: true,
      required_approving_review_count: 0,
    },
    required_conversation_resolution: { enabled: true },
    allow_force_pushes: { enabled: false },
    allow_deletions: { enabled: false },
  };
  const branch = {
    name: 'main',
    commit: { sha: HEAD },
    protected: true,
    protection: {
      enabled: true,
      required_status_checks: { enforcement_level: 'everyone', checks },
    },
  };
  return {
    schemaVersion: 1,
    repository: REPOSITORY,
    branch: 'main',
    startedAt: new Date(NOW - 1000).toISOString(),
    capturedAt: new Date(NOW).toISOString(),
    before: branch,
    after: structuredClone(branch),
    protection: policy,
    protectionAfter: structuredClone(policy),
  };
}

test('same explicit branch, source and full policy must be observed twice', () => {
  assert.deepEqual(protectionSnapshotProblems(fixture(), expected), []);
  for (const field of ['before', 'after', 'protection', 'protectionAfter']) {
    const snapshot = fixture();
    delete snapshot[field];
    assert.ok(protectionSnapshotProblems(snapshot, expected).length, field);
  }
});

test('the caller supplies target identity independently of the captured document', () => {
  for (const changed of [
    { repository: 'another/repository' },
    { branch: 'feature' },
    { headSha: 'short' },
    { now: NaN },
  ])
    assert.ok(protectionSnapshotProblems(fixture(), { ...expected, ...changed }).length);
  for (const changed of [{ repository: 'another/repository' }, { branch: 'develop' }]) {
    assert.ok(protectionSnapshotProblems({ ...fixture(), ...changed }, expected).length);
  }
});

test('stale, future or reversed capture windows cannot produce acceptance', () => {
  for (const timestamps of [
    { startedAt: new Date(NOW - 300001).toISOString() },
    { capturedAt: new Date(NOW + 10001).toISOString() },
    { startedAt: new Date(NOW + 1000).toISOString() },
    { capturedAt: 'not-a-date' },
  ])
    assert.ok(protectionSnapshotProblems({ ...fixture(), ...timestamps }, expected).length);
});

test('a saved form or protected boolean does not replace effective publisher bindings', () => {
  for (const change of [
    (branch) => {
      branch.protected = false;
    },
    (branch) => {
      branch.protection.enabled = false;
    },
    (branch) => {
      branch.protection.required_status_checks.enforcement_level = 'non_admins';
    },
    (branch) => {
      branch.protection.required_status_checks.checks.pop();
    },
    (branch) => {
      branch.protection.required_status_checks.checks[0].app_id = -1;
    },
    (branch) => {
      branch.protection.required_status_checks.checks.push(
        branch.protection.required_status_checks.checks[0],
      );
    },
  ]) {
    const snapshot = fixture();
    change(snapshot.before);
    snapshot.after = structuredClone(snapshot.before);
    assert.ok(protectionSnapshotProblems(snapshot, expected).length);
  }
});

test('a branch or security policy changing during collection fails closed', () => {
  for (const change of [
    (snapshot) => {
      snapshot.after.commit.sha = 'b'.repeat(40);
    },
    (snapshot) => {
      snapshot.protectionAfter.allow_force_pushes.enabled = true;
    },
    (snapshot) => {
      snapshot.protectionAfter.required_pull_request_reviews.required_approving_review_count = 1;
    },
    (snapshot) => {
      snapshot.protectionAfter.required_status_checks.checks.reverse();
    },
  ]) {
    const snapshot = fixture();
    change(snapshot);
    assert.ok(
      protectionSnapshotProblems(snapshot, expected).includes(
        'Protection changed during evidence collection',
      ),
    );
  }
});

test('object property order alone does not invalidate identical policy', () => {
  const snapshot = fixture();
  snapshot.protectionAfter = Object.fromEntries(Object.entries(snapshot.protectionAfter).reverse());
  assert.deepEqual(protectionSnapshotProblems(snapshot, expected), []);
});

test('live collection uses four bounded GET requests on only the fixed GitHub origin', async () => {
  const responses = fixture();
  const calls = [];
  const values = [
    responses.before,
    responses.protection,
    responses.protectionAfter,
    responses.after,
  ];
  const fetched = await collectProtection(
    'main',
    'fixture-read-only',
    async (url, options) => {
      calls.push({ url, options });
      return Response.json(values.shift());
    },
    () => NOW,
  );
  assert.deepEqual(protectionSnapshotProblems(fetched, expected), []);
  assert.equal(calls.length, 4);
  assert.deepEqual(
    calls.map((call) => call.url),
    ['', '/protection', '/protection', ''].map(
      (suffix) => `https://api.github.com/repos/${REPOSITORY}/branches/main${suffix}`,
    ),
  );
  for (const { options } of calls) {
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal instanceof AbortSignal);
    assert.equal(options.headers.Authorization, 'Bearer fixture-read-only');
  }
  assert.equal(JSON.stringify(fetched).includes('fixture-read-only'), false);
});

test('unreadable administrative protection never falls back to branch metadata', async () => {
  let requests = 0;
  await assert.rejects(
    collectProtection('main', 'fixture', async () => {
      requests += 1;
      return requests === 1
        ? Response.json(fixture().before)
        : new Response('private response', { status: 403 });
    }),
    /HTTP 403/u,
  );
  assert.equal(requests, 2);
});

test('invalid branch, missing credential and redirects cannot be followed', async () => {
  let requests = 0;
  const refusing = async () => {
    requests += 1;
    return new Response('private', { status: 302 });
  };
  await assert.rejects(collectProtection('main/../../secrets', 'fixture', refusing));
  await assert.rejects(collectProtection('main', '', refusing));
  assert.equal(requests, 0);
  await assert.rejects(collectProtection('main', 'fixture', refusing), /HTTP 302/u);
  assert.equal(requests, 1);
});

test('oversized or invalid response bodies are refused before acceptance', async () => {
  await assert.rejects(
    collectProtection('main', 'fixture', async () => new Response('x'.repeat(1024 * 1024 + 1))),
    /evidence limit/u,
  );
  await assert.rejects(collectProtection('main', 'fixture', async () => new Response('not-json')));
});

test('receipt publication is complete, exclusive and safe under concurrent writers', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'hsm-protection-'));
  try {
    const output = path.join(directory, 'receipt.json');
    const first = { decision: 'BLOCKED', writer: 'first' };
    const second = { decision: 'BLOCKED', writer: 'second' };
    const results = await Promise.allSettled([
      writeProtectionReceipt(output, first),
      writeProtectionReceipt(output, second),
    ]);
    assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
    assert.equal(results.filter((result) => result.status === 'rejected').length, 1);
    const stored = JSON.parse(await readFile(output, 'utf8'));
    assert.ok(stored.writer === 'first' || stored.writer === 'second');
    assert.equal(stored.decision, 'BLOCKED');
    await assert.rejects(writeProtectionReceipt(output, { decision: 'FORGED' }), {
      code: 'EEXIST',
    });
    assert.deepEqual(JSON.parse(await readFile(output, 'utf8')), stored);
    assert.deepEqual(await readdir(directory), ['receipt.json']);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
