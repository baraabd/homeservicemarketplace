'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { summarize } = require('./assert-jest-run.cjs');

const sha = 'a'.repeat(40);
const report = () => ({
  success: true,
  wasInterrupted: false,
  numTotalTests: 2,
  numPassedTests: 2,
  numFailedTests: 0,
  numPendingTests: 0,
  numTodoTests: 0,
  testResults: [
    { status: 'passed', assertionResults: [{ status: 'passed' }, { status: 'passed' }] },
  ],
});

test('requires actual assertions as well as exact successful aggregate counts', () => {
  const result = summarize(report(), 2, 'R34', sha);
  assert.deepEqual(result.problems, []);
  assert.equal(result.summary.sourceSha, sha);
  assert.equal(result.summary.productionAccepted, false);
  for (const change of [
    (r) => {
      r.testResults = [];
    },
    (r) => {
      r.testResults[0].assertionResults = [];
    },
    (r) => {
      r.testResults[0].assertionResults[1].status = 'pending';
    },
    (r) => {
      r.wasInterrupted = true;
    },
    (r) => {
      r.numPassedTests = '2';
    },
    (r) => {
      r.numPendingTests = 1;
    },
    (r) => {
      r.numTodoTests = 1;
    },
  ]) {
    const candidate = report();
    change(candidate);
    assert.equal(summarize(candidate, 2, 'R34', sha).summary.accepted, false);
  }
});

test('retains failed counts without publishing fixture values, titles or failure messages', () => {
  const candidate = report();
  Object.assign(candidate, { success: false, numPassedTests: 1, numFailedTests: 1 });
  candidate.testResults[0] = {
    status: 'failed',
    name: 'private-fixture-path',
    assertionResults: [
      { status: 'passed' },
      {
        status: 'failed',
        title: 'private-fixture-title',
        failureMessages: ['private-fixture-data'],
      },
    ],
  };
  const result = summarize(candidate, 2, 'R34', sha);
  assert.equal(result.summary.accepted, false);
  assert.equal(result.summary.passed, 1);
  assert.equal(result.summary.failed, 1);
  assert.equal(JSON.stringify(result).includes('private-fixture'), false);
});

test('missing reports, invalid source and empty expected coverage remain blocked', () => {
  for (const args of [
    [null, 2, 'R34', sha],
    [report(), 2, 'R34', 'invalid'],
    [report(), 0, 'R34', sha],
  ])
    assert.equal(summarize(...args).summary.accepted, false);
});

test('actual CLI writes a bounded failure summary and does not overwrite an existing result', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hsm-jest-summary-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const input = path.join(root, 'input.json');
  const output = path.join(root, 'summary.json');
  fs.writeFileSync(input, 'private-fixture-malformed-json');
  const invoke = () =>
    spawnSync(
      process.execPath,
      [path.join(__dirname, 'assert-jest-run.cjs'), input, '2', 'R34', output],
      {
        encoding: 'utf8',
        env: { ...process.env, SOURCE_SHA: sha },
      },
    );
  const first = invoke();
  assert.equal(first.status, 1);
  assert.equal((first.stdout + first.stderr).includes('private-fixture'), false);
  const bytes = fs.readFileSync(output);
  const result = JSON.parse(bytes);
  assert.equal(result.accepted, false);
  assert.equal(result.passed, null);
  fs.writeFileSync(input, JSON.stringify(report()));
  assert.equal(invoke().status, 1);
  assert.deepEqual(fs.readFileSync(output), bytes);
});
