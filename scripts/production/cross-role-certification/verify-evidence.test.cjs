'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  API_CASES,
  browserEvidence,
  apiEvidence,
  browserAttemptCounts,
  apiAttemptCounts,
  verifyEvidence,
} = require('./verify-evidence.cjs');

const { browserReport, apiReport, evidence } = require('./evidence-fixture.cjs');

test('accepts precisely 36 first-attempt browser cases across three actual engines', () => {
  const result = browserEvidence(browserReport());
  assert.equal(result.passed, 36);
  assert.equal(result.retries, 0);
  assert.equal(result.notRun, 0);
});
for (const [label, mutate] of [
  [
    'missing engine',
    (r) => {
      r.suites[0].specs[0].tests.pop();
    },
  ],
  [
    'duplicate case',
    (r) => {
      r.suites[0].specs.push(structuredClone(r.suites[0].specs[0]));
    },
  ],
  [
    'renamed case',
    (r) => {
      r.suites[0].specs[0].title = 'unrelated passing test';
    },
  ],
  [
    'expected failure',
    (r) => {
      r.suites[0].specs[0].tests[0].expectedStatus = 'failed';
    },
  ],
  [
    'skip',
    (r) => {
      r.suites[0].specs[0].tests[0].results[0].status = 'skipped';
    },
  ],
  [
    'hidden second attempt',
    (r) => {
      r.suites[0].specs[0].tests[0].results.push({ status: 'passed', retry: 1 });
    },
  ],
  [
    'retry without original result',
    (r) => {
      r.suites[0].specs[0].tests[0].results[0].retry = 1;
    },
  ],
  [
    'flaky result',
    (r) => {
      r.suites[0].specs[0].tests[0].status = 'flaky';
    },
  ],
  [
    'runner failure',
    (r) => {
      r.errors.push({ message: 'synthetic control failure' });
    },
  ],
  [
    'forged total',
    (r) => {
      r.stats.expected = 35;
    },
  ],
])
  test('rejects browser evidence with ' + label, () => {
    const report = browserReport();
    mutate(report);
    assert.throws(() => browserEvidence(report), /R35 evidence/u);
  });
test('API evidence requires all six real-infrastructure selected cases', () => {
  assert.equal(apiEvidence(apiReport()).passed, 6);
});
for (const [label, mutate] of [
  [
    'missing case',
    (r) => {
      r.testResults[0].assertionResults.pop();
    },
  ],
  [
    'duplicate title',
    (r) => {
      r.testResults[0].assertionResults[1].title = API_CASES[0];
    },
  ],
  [
    'pending case',
    (r) => {
      r.testResults[0].assertionResults[0].status = 'pending';
    },
  ],
  [
    'retry',
    (r) => {
      r.testResults[0].assertionResults[0].invocations = 2;
    },
  ],
  [
    'runtime failure',
    (r) => {
      r.numRuntimeErrorTestSuites = 1;
    },
  ],
  [
    'todo count',
    (r) => {
      r.numTodoTests = 1;
    },
  ],
])
  test('rejects API evidence with ' + label, () => {
    const report = apiReport();
    mutate(report);
    assert.throws(() => apiEvidence(report), /R35 evidence/u);
  });
test('unstarted and partial failures retain complete observed, missing and retry counts', () => {
  assert.equal(browserAttemptCounts(null).notRun, 36);
  assert.equal(apiAttemptCounts(null).notRun, 6);
  const report = browserReport();
  report.suites[0].specs = report.suites[0].specs.slice(0, 1);
  report.suites[0].specs[0].tests[0].results = [
    { status: 'failed', retry: 0 },
    { status: 'passed', retry: 1 },
  ];
  report.suites[0].specs[0].tests[0].status = 'flaky';
  const counts = browserAttemptCounts(report);
  assert.equal(counts.observed, 3);
  assert.equal(counts.notRun, 33);
  assert.equal(counts.retries, 1);
  assert.equal(counts.flaky, 1);
});
test('valid source CI evidence explicitly grants no production or hosted approval', () => {
  assert.equal(verifyEvidence(evidence()).valid, true);
  assert.throws(() => verifyEvidence(evidence(), { requireHosted: true }), /not hosted/u);
});
test('persisted module-worker evidence binds the exact served bytes', () => {
  const report = evidence();
  const worker = {
    path: '/assets/pdf.worker.min-fixture.mjs',
    bytes: 42,
    sha256: '6'.repeat(64),
    servedSha256: '6'.repeat(64),
  };
  report.web.files.push(worker);
  assert.equal(verifyEvidence(report).valid, true);
  worker.servedSha256 = '0'.repeat(64);
  assert.throws(() => verifyEvidence(report), /web artifact bytes differ/u);
});
for (const [label, mutate] of [
  [
    'source drift',
    (r) => {
      r.finishedSource.head = '0'.repeat(40);
    },
  ],
  [
    'dirty checkout',
    (r) => {
      r.source.dirty = true;
      r.finishedSource.dirty = true;
    },
  ],
  [
    'missing migration fingerprint',
    (r) => {
      delete r.source.migrationsSha256;
      delete r.finishedSource.migrationsSha256;
    },
  ],
  [
    'API source mismatch',
    (r) => {
      r.api.sourceSha = '0'.repeat(40);
    },
  ],
  [
    'wrong baked API origin',
    (r) => {
      r.web.intendedApiOrigin = 'https://other.invalid';
    },
  ],
  [
    'changed served chunk',
    (r) => {
      r.web.files[1].servedSha256 = '0'.repeat(64);
    },
  ],
  [
    'missing entry',
    (r) => {
      r.web.files.shift();
    },
  ],
  [
    'zero post-approval bookings',
    (r) => {
      r.fixture.persisted.bookings = 0;
    },
  ],
  [
    'unproved refund consequence',
    (r) => {
      r.fixture.persisted.successfulRefunds = 5;
    },
  ],
  [
    'test scan double',
    (r) => {
      r.fixture.scanner = 'TEST';
    },
  ],
  [
    'hidden missing cases',
    (r) => {
      r.tests.browser.notRun = 1;
    },
  ],
  [
    'failed cleanup',
    (r) => {
      r.cleanup = 'FAILED';
    },
  ],
  [
    'raw authentication material',
    (r) => {
      r.private = { password: 'synthetic-control-only' };
    },
  ],
  [
    'production approval claim',
    (r) => {
      r.productionAcceptance = 'ACCEPTED';
    },
  ],
  [
    'hosted relabelling',
    (r) => {
      r.status = 'HOSTED_LIFECYCLE_PASSED';
      r.scope = 'AUTHORIZED_HOSTED_SYNTHETIC_LIFECYCLE';
    },
  ],
])
  test('rejects a completion report with ' + label, () => {
    const report = evidence();
    mutate(report);
    assert.throws(() => verifyEvidence(report), /R35 evidence/u);
  });

function hostedShape() {
  const report = evidence();
  report.status = 'HOSTED_LIFECYCLE_PASSED';
  report.scope = 'AUTHORIZED_HOSTED_SYNTHETIC_LIFECYCLE';
  report.externalAcceptance = 'G3_SEPARATELY_VERIFIED_NOT_RECREATED';
  report.cleanup = 'BROWSER_CONTEXTS_CLOSED_PRIVATE_INPUTS_RETAINED';
  report.authority = {
    canonicalG3: 'READY_R35',
    approvalSha256: '1'.repeat(64),
    keyFingerprint: '2'.repeat(64),
    targetSourceBound: true,
    nonceConsumed: true,
    sourceCi: {
      mode: 'PROTECTED_MERGE_PUSH',
      repository: 'baraabd/homeservicemarketplace',
      branch: 'develop',
      pullRequestNumber: 290,
      runId: 70,
      runAttempt: 1,
      artifactId: 80,
      archiveSha256: '3'.repeat(64),
      summarySha256: '4'.repeat(64),
      sourceHead: report.source.head,
      sourceTree: report.source.tree,
      capturedAt: '2026-12-11T12:00:00Z',
    },
  };
  return report;
}
test('offline hosted shape validation explicitly does not authenticate the claim', () => {
  const result = verifyEvidence(hostedShape(), { requireHosted: true });
  assert.equal(result.valid, true);
  assert.equal(result.authentication, 'NOT_EVALUATED_OFFLINE');
});
for (const [label, mutate] of [
  [
    'missing independent CI reference',
    (r) => {
      delete r.authority.sourceCi;
    },
  ],
  [
    'missing signed summary digest',
    (r) => {
      delete r.authority.sourceCi.summarySha256;
    },
  ],
  [
    'another source tree',
    (r) => {
      r.authority.sourceCi.sourceTree = 'c'.repeat(40);
    },
  ],
  [
    'unsupported source mode',
    (r) => {
      r.authority.sourceCi.mode = 'OPEN_PR';
    },
  ],
])
  test('hosted evidence schema rejects ' + label, () => {
    const report = hostedShape();
    mutate(report);
    assert.throws(() => verifyEvidence(report), /source CI reference/u);
  });
