'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { fixture } = require('./validate-candidate.test.cjs');
const join = require('./verify-final-join.cjs');

test('joins authentic synthetic evidence while preserving actual canonical G3 block', async (t) => {
  const f = await fixture(t);
  const context = await f.validate();
  const result = await join.verifyFinalJoin(context);
  assert.equal(result.status, 'OFFLINE_JOIN_BLOCKED');
  assert.ok(result.blockers.includes('CANONICAL_G3_BLOCKED'));
  assert.equal(result.canonicalG3Decision, 'BLOCKED');
  assert.equal(result.productionDecision, 'NO_GO');
  assert.equal(result.deploymentAuthorized, false);
  assert.equal(result.remoteAcceptance, 'REQUIRES_CURRENT_AUTHENTICATED_RECHECK');
  assert.deepEqual(join.canonicalProblems(context, f.acceptedG3), []);
});

for (const [label, mutate, code] of [
  [
    'open PR',
    (proof) => {
      proof.pullRequest.state = 'open';
      proof.pullRequest.merged = false;
    },
    'PROTECTED_MERGE_REQUIRED',
  ],
  [
    'wrong merged tree',
    (proof) => {
      proof.commit.tree.sha = '1'.repeat(40);
    },
    'MERGED_TREE_MISMATCH',
  ],
  [
    'branch advanced after capture',
    (proof) => {
      proof.branchAfter.commit.sha = '1'.repeat(40);
    },
    'CURRENT_ACCEPTED_BRANCH_REQUIRED',
  ],
  [
    'protection bypass',
    (proof) => {
      proof.protectionSnapshot.protection.required_pull_request_reviews.bypass_pull_request_allowances.users =
        [{ login: 'administrator' }];
    },
    'BRANCH_PROTECTION_INSUFFICIENT',
  ],
  [
    'wrong required-check publisher',
    (proof) => {
      proof.protectionSnapshot.protection.required_status_checks.checks[0].app_id = 1;
    },
    'BRANCH_PROTECTION_INSUFFICIENT',
  ],
  [
    'missing required conversation resolution',
    (proof) => {
      proof.protectionSnapshot.protection.required_conversation_resolution.enabled = false;
    },
    'BRANCH_PROTECTION_INSUFFICIENT',
  ],
  [
    'stale approval retention',
    (proof) => {
      proof.protectionSnapshot.protection.required_pull_request_reviews.dismiss_stale_reviews = false;
    },
    'BRANCH_PROTECTION_INSUFFICIENT',
  ],
  [
    'missing required check',
    (proof) => {
      proof.protectionSnapshot.protection.required_status_checks.checks.pop();
    },
    'BRANCH_PROTECTION_INSUFFICIENT',
  ],
  [
    'stale protection capture',
    (proof) => {
      proof.protectionSnapshot.startedAt = new Date(
        Date.parse(proof.capturedAt) - 301000,
      ).toISOString();
    },
    'BRANCH_PROTECTION_INSUFFICIENT',
  ],
  [
    'changed policy during authenticated reread',
    (proof) => {
      proof.protectionSnapshot.protectionAfter.required_pull_request_reviews.required_approving_review_count = 1;
    },
    'BRANCH_PROTECTION_INSUFFICIENT',
  ],
  [
    'branch snapshot detached from merge receipt',
    (proof) => {
      proof.protectionSnapshot.before.commit.url = 'https://api.github.com/extra-field';
    },
    'BRANCH_PROTECTION_INSUFFICIENT',
  ],
  [
    'unrelated G3 ancestor',
    (proof) => {
      proof.comparison.merge_base_commit.sha = '1'.repeat(40);
    },
    'G3_ANCESTRY_MISSING',
  ],
])
  test(`rejects ${label} despite a valid release-owner signature`, async (t) => {
    const f = await fixture(t);
    f.editJson(f.mergePath, mutate);
    const context = await f.validate();
    assert.throws(() => join.verifyProtectedMerge(context), new RegExp(code, 'u'));
  });

test('new failed run cannot be hidden behind older successful run', async (t) => {
  const f = await fixture(t);
  f.editJson(f.snapshotPath, (snapshot) => {
    const failed = { ...snapshot.runs[0], id: 90000, conclusion: 'failure' };
    snapshot.runs.push(failed);
    snapshot.runsAfter.push(structuredClone(failed));
  });
  await assert.rejects(() => f.validate().then(join.verifyCi), /LATEST_CI_RUN_FAILED/u);
});
test('latest successful retry still requires new acceptance', async (t) => {
  const f = await fixture(t);
  f.editJson(f.snapshotPath, (snapshot) => {
    snapshot.runs[0].run_attempt = 2;
    snapshot.runsAfter[0].run_attempt = 2;
  });
  await assert.rejects(() => f.validate().then(join.verifyCi), /CI_RETRY_REQUIRES_NEW_ACCEPTANCE/u);
});
test('run inventory changes are rejected after the final API reread', async (t) => {
  const f = await fixture(t);
  f.editJson(f.snapshotPath, (snapshot) => {
    snapshot.runsAfter.push({ ...snapshot.runs[0], id: 1 });
  });
  await assert.rejects(() => f.validate().then(join.verifyCi), /CI_INVENTORY_CHANGED/u);
});
test('checks skipped additional jobs and requires reports for every job', async (t) => {
  const f = await fixture(t);
  f.editJson(f.snapshotPath, (snapshot) => {
    const detail = snapshot.details[snapshot.runs[0].id];
    detail.jobs.push({
      ...detail.jobs[0],
      id: 99000,
      name: 'additional integration',
      conclusion: 'skipped',
    });
  });
  await assert.rejects(() => f.validate().then(join.verifyCi), /CI_JOB_FAILED_OR_SKIPPED/u);
  f.editJson(f.snapshotPath, (snapshot) => {
    snapshot.details[snapshot.runs[0].id].jobs.at(-1).conclusion = 'success';
  });
  await assert.rejects(() => f.validate().then(join.verifyCi), /CI_JOB_REPORT_MISSING/u);
});
test('rejects skipped or retried test cases even if the CI job succeeded', async (t) => {
  const f = await fixture(t);
  f.editJson(f.reports[0], (report) => {
    report.cases[0].skipped = 1;
  });
  await assert.rejects(() => f.validate().then(join.verifyCi), /CASE_FAILED_SKIPPED_OR_RETRIED/u);
  f.editJson(f.reports[0], (report) => {
    report.cases[0].skipped = 0;
    report.cases[0].attempts = 2;
  });
  await assert.rejects(() => f.validate().then(join.verifyCi), /CASE_FAILED_SKIPPED_OR_RETRIED/u);
});
test('requires post-merge push CI for the exact accepted source', async (t) => {
  const f = await fixture(t);
  f.editJson(f.snapshotPath, (snapshot) => {
    snapshot.runs[0].event = 'pull_request';
  });
  await assert.rejects(() => f.validate().then(join.verifyCi), /POST_MERGE_CI_REQUIRED/u);
});
test('rejects stale snapshot independently of fresh signatures', async (t) => {
  const f = await fixture(t);
  f.editJson(f.snapshotPath, (snapshot) => {
    snapshot.capturedAt = f.iso(-1801000);
  });
  await assert.rejects(() => f.validate().then(join.verifyCi), /EVIDENCE_STALE/u);
});
test('requires exact GitHub archive digest and a current official CodeQL result', async (t) => {
  const f = await fixture(t);
  f.editJson(f.snapshotPath, (snapshot) => {
    Object.values(snapshot.details).find((detail) => detail.artifacts.length).artifacts[0].digest =
      `sha256:${'1'.repeat(64)}`;
  });
  await assert.rejects(() => f.validate().then(join.verifyCi), /GITHUB_ARTIFACT_DIGEST_MISMATCH/u);
});
test('a later official CodeQL failure cannot be hidden by old success', async (t) => {
  const f = await fixture(t);
  f.editJson(f.snapshotPath, (snapshot) => {
    const failed = { ...snapshot.codeScanning[0], id: 5000, conclusion: 'failure' };
    snapshot.codeScanning.push(failed);
    snapshot.codeScanningAfter.push(structuredClone(failed));
  });
  await assert.rejects(() => f.validate().then(join.verifyCi), /OFFICIAL_CODEQL_RESULT_INVALID/u);
});
test('an unrelated historical PR cannot substitute for the accepted merged PR', async (t) => {
  const f = await fixture(t);
  const filename = 'artifacts/historical.json';
  f.artifacts.set(filename, {
    kind: 'ci',
    format: 'json',
    bytes: Buffer.from('{"pr":{"number":999}}'),
  });
  f.payloads.get('ci').data.historicalPremerge = filename;
  f.signAll();
  await assert.rejects(() => f.validate().then(join.verifyCi), /HISTORICAL_PR_IDENTITY_MISMATCH/u);
});
test('checks actual OCI manifest digest and exact build source', async (t) => {
  const f = await fixture(t);
  f.editJson('artifacts/api-manifest.json', (manifest) => {
    manifest.annotations.changed = 'signed but not the approved image';
  });
  const context = await f.validate();
  assert.throws(() => join.verifyBuild(context), /IMAGE_MANIFEST_DIGEST_MISMATCH/u);
});
test('requires actual schema, non-secret configuration and contract manifest bytes', async (t) => {
  const f = await fixture(t);
  f.editJson('artifacts/config-input.json', (manifest) => {
    manifest.changed = true;
  });
  const context = await f.validate();
  assert.throws(() => join.verifyBuild(context), /BUILD_INPUT_DIGEST_MISMATCH/u);
});
test('rejects same-source claims backed by a report from another tree', async (t) => {
  const f = await fixture(t);
  f.editJson(f.gateReports.R35, (report) => {
    report.treeSha = '1'.repeat(40);
  });
  const context = await f.validate();
  assert.throws(() => join.verifyGates(context), /REPORT_SOURCE_MISMATCH/u);
});
test('requires real sandbox receipt mode and complete refund amount in archived proof', async (t) => {
  const f = await fixture(t);
  f.editJson('artifacts/stripe-payment.json', (receipt) => {
    receipt.livemode = true;
  });
  const context = await f.validate();
  assert.throws(() => join.verifyGates(context), /STRIPE_PAYMENT_RECEIPT_INVALID/u);
});
test('rejects partial refund as full-refund acceptance', async (t) => {
  const f = await fixture(t);
  f.editJson('artifacts/stripe-refund.json', (receipt) => {
    receipt.amount = 999;
  });
  const context = await f.validate();
  assert.throws(() => join.verifyGates(context), /STRIPE_FULL_REFUND_RECEIPT_INVALID/u);
});
test('requires full-refund subscription effect to match approved policy bytes', async (t) => {
  const f = await fixture(t);
  f.editJson(f.gateReports.G3, (report) => {
    report.measurements.fullRefundEffect = 'CANCEL_SUBSCRIPTION';
  });
  const context = await f.validate();
  assert.throws(() => join.verifyGates(context), /REFUND_POLICY_EFFECT_MISMATCH/u);
});
test('requires the refund webhook event to match the successful full-refund receipt', async (t) => {
  const f = await fixture(t);
  f.editJson('artifacts/stripe-event.json', (event) => {
    event.type = 'refund.failed';
  });
  const context = await f.validate();
  assert.throws(() => join.verifyGates(context), /STRIPE_EVENT_RECEIPT_INVALID/u);
});
test('requires independently preserved gate inventory and exact reconciliation', async (t) => {
  const f = await fixture(t);
  f.editJson(f.gateReports.R34, (report) => {
    report.measurements.currencies[0].debitMinor = '99999999999999999999999999';
  });
  const context = await f.validate();
  assert.throws(() => join.verifyGates(context), /LEDGER_UNBALANCED/u);
});
test('refuses R36 with same recovery target or unproved recovery objectives', async (t) => {
  const f = await fixture(t);
  f.editJson(f.gateReports.R36, (report) => {
    report.measurements.restoreResourceIds[0] = 'source-db';
  });
  let context = await f.validate();
  assert.throws(() => join.verifyGates(context), /RESTORE_TARGET_NOT_INDEPENDENT/u);
  f.editJson(f.gateReports.R36, (report) => {
    report.measurements.restoreResourceIds[0] = 'restore-db';
    report.measurements.rtoSeconds = 1801;
  });
  context = await f.validate();
  assert.throws(() => join.verifyGates(context), /RESTORE_OBJECTIVES_FAILED/u);
});
test('rejects missing recovery case even if independently signed', async (t) => {
  const f = await fixture(t);
  f.trust.gateCases.R36.pop();
  f.signAll();
  const context = await f.validate();
  assert.throws(() => join.verifyGates(context), /MANDATORY_GATE_CASE_DROPPED/u);
});
test('rejects hosted API and frontend source drift', async (t) => {
  const f = await fixture(t);
  f.editJson(f.gateReports.R37, (report) => {
    report.measurements.webSourceSha = '1'.repeat(40);
  });
  const context = await f.validate();
  assert.throws(() => join.verifyGates(context), /HOSTED_IDENTITY_MISMATCH/u);
});
test('requires all approved role, language, viewport and keyboard browser cases', async (t) => {
  const f = await fixture(t);
  f.editJson(f.browserPath, (report) => {
    report.matrix.pop();
  });
  const context = await f.validate();
  assert.throws(() => join.verifyGates(context), /BROWSER_MATRIX_INCOMPLETE/u);
});
test('does not accept retries or screenshots without authenticated bytes', async (t) => {
  const f = await fixture(t);
  f.editJson(f.browserPath, (report) => {
    report.matrix[0].attempts = 2;
  });
  let context = await f.validate();
  assert.throws(() => join.verifyGates(context), /BROWSER_CASE_FAILED_OR_RETRIED/u);
  f.editJson(f.browserPath, (report) => {
    report.matrix[0].attempts = 1;
    report.matrix[0].screenshot = f.reports[0];
  });
  context = await f.validate();
  assert.throws(() => join.verifyGates(context), /BROWSER_SCREENSHOT_MISSING/u);
});
test('requires observed disabled capabilities for unresolved R16/R18 scope', async (t) => {
  const f = await fixture(t);
  f.editJson(f.gateReports.R37, (report) => {
    report.measurements.disabledCapabilities = [];
  });
  const context = await f.validate();
  assert.throws(() => join.verifyGates(context), /DISABLED_SCOPE_NOT_OBSERVED/u);
});
test('canonical acceptance cannot be forged by status without source-bound evidence', async (t) => {
  const f = await fixture(t);
  const context = await f.validate();
  f.acceptedG3.mandatoryEvidence[0].sourceSha = '1'.repeat(40);
  assert.ok(
    join.canonicalProblems(context, f.acceptedG3).includes('CANONICAL_G3_EVIDENCE_INCOMPLETE'),
  );
});
test('CLI reports canonical block and does not print trust keys or local paths', async (t) => {
  const f = await fixture(t);
  const child = spawnSync(
    process.execPath,
    [path.join(__dirname, 'verify-final-join.cjs'), '--root', f.root, '--trust', f.trustPath],
    { encoding: 'utf8' },
  );
  assert.equal(child.status, 1);
  const result = JSON.parse(child.stdout);
  assert.equal(result.productionDecision, 'NO_GO');
  assert.ok(result.blockers.includes('CANONICAL_G3_BLOCKED'));
  assert.equal(child.stderr, '');
  assert.ok(!child.stdout.includes(f.directory));
  assert.ok(!fs.readFileSync(path.join(f.root, 'candidate.json'), 'utf8').includes('PRIVATE KEY'));
});
