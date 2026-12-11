#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const { createHash } = require('node:crypto');
const ENGINES = ['chromium', 'firefox', 'webkit'];
const BROWSER_CASES = [
  'R35 marketplace: admin approval joins request bid booking completion and review',
  'R35 admin finance: independent operator sees persisted payments and private role boundaries',
  ...['SUSPEND_SUBSCRIPTION', 'CANCEL_SUBSCRIPTION'].map(
    (effect) =>
      `R35 refund: ${effect} changes persisted subscription access after terminal confirmation`,
  ),
  ...['en', 'ar'].flatMap((language) =>
    [320, 390, 768, 1440].map(
      (width) =>
        `R35 accessibility: ${language} ${width}px three roles keyboard text resize and reduced motion`,
    ),
  ),
];
const API_CASES = [
  ...['SUSPEND_SUBSCRIPTION', 'CANCEL_SUBSCRIPTION'].map(
    (effect) => `R35 money: ${effect} has one compensation and a durable server consequence`,
  ),
  'R35 money: client price authority, foreign ownership and original reviewer authority are rejected',
  'R35 evidence: genuine scanned bytes are private, audited and never a public media object',
  'R35 evidence: anonymous, foreign provider and unauthorized independent admin cannot read the receipt',
  'R35 evidence: a revoked permission takes effect on an already authenticated session',
];
const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const insist = (condition, message) => {
  if (!condition) throw new Error('R35 evidence: ' + message);
};
const exactSet = (actual, expected, label) => {
  insist(
    actual.length === expected.length && new Set(actual).size === actual.length,
    label + ' has missing, extra or duplicate cases',
  );
  insist(
    [...actual].sort().join('\n') === [...expected].sort().join('\n'),
    label + ' differs from the mandatory case inventory',
  );
};
function countResults(rows, expected) {
  return {
    expected,
    observed: rows.length,
    passed: rows.filter((row) => row.status === 'passed').length,
    failed: rows.filter((row) => ['failed', 'timedOut', 'interrupted'].includes(row.status)).length,
    skipped: rows.filter((row) =>
      ['skipped', 'pending', 'disabled', 'excluded'].includes(row.status),
    ).length,
    todo: rows.filter((row) => row.status === 'todo').length,
    retries: rows.reduce((sum, row) => sum + (Number.isInteger(row.retry) ? row.retry : 0), 0),
    flaky: rows.filter((row) => row.flaky).length,
    notRun: Math.max(0, expected - rows.length),
    runnerErrors: 0,
  };
}
function browserAttemptCounts(report) {
  const rows = [];
  const visit = (suite) => {
    for (const spec of suite.specs ?? [])
      for (const test of spec.tests ?? []) {
        const attempts = test.results ?? [];
        rows.push({
          status: attempts.at(-1)?.status ?? 'notRun',
          retry: Math.max(0, attempts.length - 1),
          flaky: test.status === 'flaky',
        });
      }
    for (const child of suite.suites ?? []) visit(child);
  };
  for (const suite of report?.suites ?? []) visit(suite);
  const counts = countResults(rows, ENGINES.length * BROWSER_CASES.length);
  counts.runnerErrors = report?.errors?.length ?? 0;
  counts.notRun += rows.filter((row) => row.status === 'notRun').length;
  return counts;
}
function apiAttemptCounts(report) {
  const rows = (report?.testResults ?? [])
    .flatMap((suite) => suite.assertionResults ?? [])
    .map((test) => ({
      status: test.status,
      retry: Math.max(0, (test.invocations ?? 1) - 1),
      flaky: (test.invocations ?? 1) > 1,
    }));
  return {
    ...countResults(rows, API_CASES.length),
    runnerErrors: report?.numRuntimeErrorTestSuites ?? 0,
  };
}
function rejectPrivateFields(value) {
  if (!value || typeof value !== 'object') return;
  for (const [key, nested] of Object.entries(value)) {
    insist(
      !/password|secret|cookie|otp|accessToken|refreshToken|email|privateKey|rawReport|screenshot|trace/iu.test(
        key,
      ),
      'private authentication or raw browser material must not enter public evidence',
    );
    rejectPrivateFields(nested);
  }
}
function browserEvidence(report) {
  const cases = [];
  const rows = [];
  const visit = (suite) => {
    for (const spec of suite.specs ?? [])
      for (const test of spec.tests ?? []) {
        cases.push(`${test.projectName}:${spec.title}`);
        insist(
          test.expectedStatus === 'passed' && test.status === 'expected',
          'browser case is expected to fail, skipped, flaky or unexpected',
        );
        insist(
          Array.isArray(test.results) && test.results.length === 1,
          'a browser case has zero attempts or a hidden retry',
        );
        const result = test.results[0];
        insist(
          result.status === 'passed' &&
            result.retry === 0 &&
            !result.error &&
            !result.errors?.length,
          'browser attempt did not pass first time',
        );
        rows.push({ status: result.status, retry: result.retry, flaky: false });
      }
    for (const child of suite.suites ?? []) visit(child);
  };
  insist(
    report && Array.isArray(report.suites) && Array.isArray(report.errors),
    'browser report is incomplete',
  );
  for (const suite of report.suites) visit(suite);
  exactSet(
    cases,
    ENGINES.flatMap((engine) => BROWSER_CASES.map((title) => engine + ':' + title)),
    'browser inventory',
  );
  const counts = countResults(rows, ENGINES.length * BROWSER_CASES.length);
  insist(
    report.errors.length === 0 &&
      report.stats?.expected === counts.expected &&
      report.stats?.unexpected === 0 &&
      report.stats?.skipped === 0 &&
      report.stats?.flaky === 0,
    'browser runner statistics disagree with the actual cases',
  );
  return {
    ...counts,
    cases: cases.sort(),
    engines: ENGINES,
    locales: ['en', 'ar'],
    widths: [320, 390, 768, 1440],
    roles: ['admin', 'provider', 'customer'],
    accessibility: 'WCAG_2_2_AA_AUTOMATED_AND_KEYBOARD',
    rootTextScalePercent: 200,
  };
}
function apiEvidence(report) {
  insist(report && Array.isArray(report.testResults), 'API report is incomplete');
  const cases = report.testResults.flatMap((suite) => suite.assertionResults ?? []);
  exactSet(
    cases.map((test) => test.title),
    API_CASES,
    'API inventory',
  );
  insist(
    report.success === true &&
      report.numTotalTests === API_CASES.length &&
      report.numPassedTests === API_CASES.length &&
      report.numFailedTests === 0 &&
      report.numPendingTests === 0 &&
      (report.numTodoTests ?? 0) === 0 &&
      (report.numRuntimeErrorTestSuites ?? 0) === 0,
    'API runner did not pass all mandatory cases',
  );
  for (const test of cases)
    insist(
      test.status === 'passed' &&
        (!test.failureMessages || test.failureMessages.length === 0) &&
        (test.invocations === undefined || test.invocations === 1),
      'API case has a failure or retry',
    );
  return {
    ...countResults(cases, API_CASES.length),
    cases: cases.map((test) => test.title).sort(),
  };
}
function completeCounts(counts, expected) {
  insist(
    counts &&
      counts.expected === expected &&
      counts.observed === expected &&
      counts.passed === expected &&
      counts.runnerErrors === 0 &&
      ['failed', 'skipped', 'todo', 'retries', 'flaky', 'notRun', 'runnerErrors'].every(
        (name) => counts[name] === 0,
      ),
    'complete counts are required; omitted cases cannot be success',
  );
}
function verifyEvidence(evidence, { requireHosted = false } = {}) {
  rejectPrivateFields(evidence);
  insist(evidence?.schemaVersion === 1 && evidence.lane === 'R35', 'wrong evidence schema or lane');
  insist(
    ['SOURCE_CI_PASSED', 'HOSTED_LIFECYCLE_PASSED'].includes(evidence.status),
    'run has not passed',
  );
  insist(
    evidence.sourceStable === true &&
      JSON.stringify(evidence.source) === JSON.stringify(evidence.finishedSource),
    'source changed or was not checked after the run',
  );
  const source = evidence.source;
  insist(
    source &&
      /^[a-f0-9]{40}$/u.test(source.head) &&
      /^[a-f0-9]{40}$/u.test(source.tree) &&
      source.dirty === false &&
      ['workingSourceSha256', 'migrationsSha256', 'contractsSha256', 'lockSha256'].every((key) =>
        /^[a-f0-9]{64}$/u.test(source[key]),
      ),
    'source identity is incomplete or dirty',
  );
  completeCounts(evidence.tests?.browser, ENGINES.length * BROWSER_CASES.length);
  exactSet(
    evidence.tests.browser.cases ?? [],
    ENGINES.flatMap((engine) => BROWSER_CASES.map((title) => engine + ':' + title)),
    'persisted browser inventory',
  );
  completeCounts(evidence.tests?.api, API_CASES.length);
  exactSet(evidence.tests.api.cases ?? [], API_CASES, 'persisted API inventory');
  insist(
    evidence.api?.sourceSha === source.head &&
      evidence.api?.ready === true &&
      evidence.web?.sourceSha === source.head &&
      evidence.web?.intendedApiOrigin === evidence.api.origin,
    'API and built web must share the accepted source and API origin',
  );
  const files = evidence.web?.files;
  insist(
    Array.isArray(files) &&
      files.length > 1 &&
      files.some((file) => file.path === '/index.html') &&
      files.some((file) => file.path.endsWith('.js')),
    'served web entry and real chunks are missing',
  );
  for (const file of files)
    insist(
      typeof file.path === 'string' &&
        /^\/[A-Za-z0-9_./-]+$/u.test(file.path) &&
        !file.path.includes('..') &&
        /^[a-f0-9]{64}$/u.test(file.sha256) &&
        file.servedSha256 === file.sha256 &&
        Number.isSafeInteger(file.bytes) &&
        file.bytes > 0,
      'web artifact bytes differ from served bytes',
    );
  insist(new Set(files.map((file) => file.path)).size === files.length, 'duplicate web artifact');
  insist(
    [
      'OWNED_PROCESSES_DATABASE_AND_PRIVATE_FILES_REMOVED',
      'BROWSER_CONTEXTS_CLOSED_PRIVATE_INPUTS_RETAINED',
    ].includes(evidence.cleanup),
    'owned resources were not closed',
  );
  insist(
    evidence.transport === 'REAL_UI_AND_HTTP_NO_ROUTE_INTERCEPTION' &&
      evidence.automaticMutationRetries === 0,
    'runtime doubles or automatic mutation retries are not accepted',
  );
  insist(
    evidence.productionAcceptance === 'NOT_GRANTED_BY_THIS_HARNESS',
    'a lifecycle test cannot grant production approval',
  );
  if (evidence.status === 'SOURCE_CI_PASSED') {
    insist(
      evidence.scope === 'SYNTHETIC_ISOLATED_REAL_INFRASTRUCTURE' &&
        evidence.externalAcceptance === 'BLOCKED_REQUIRES_G3_AND_HOSTED_PROOF',
      'synthetic evidence must remain labelled',
    );
    insist(
      evidence.fixture?.moneyPorts === 'NO_REPLACEMENTS' &&
        evidence.fixture?.scanner === 'REAL_CLAMAV' &&
        evidence.fixture?.policies === 'SYNTHETIC_XTS_NOT_COMMERCIAL_APPROVAL' &&
        evidence.fixture?.authentication === 'REAL_COOKIE_AND_GENERATED_TEST_MAIL_OTP',
      'fixture composition or provenance is missing',
    );
    const persisted = evidence.fixture?.persisted;
    insist(
      persisted &&
        persisted.acceptedApplications === 3 &&
        persisted.bookings === 3 &&
        persisted.completedBookings === 3 &&
        persisted.reviews === 3 &&
        persisted.conversations === 3 &&
        persisted.messages === 6 &&
        persisted.confirmations === 6 &&
        persisted.subscriptionPeriods === 6 &&
        persisted.successfulRefunds === 6,
      'joined committed outcomes are incomplete',
    );
  } else {
    const sourceCi = evidence.authority?.sourceCi;
    insist(
      evidence.scope === 'AUTHORIZED_HOSTED_SYNTHETIC_LIFECYCLE' &&
        evidence.authority?.canonicalG3 === 'READY_R35' &&
        /^[a-f0-9]{64}$/u.test(evidence.authority?.approvalSha256) &&
        /^[a-f0-9]{64}$/u.test(evidence.authority?.keyFingerprint) &&
        evidence.authority?.targetSourceBound === true &&
        evidence.authority?.nonceConsumed === true,
      'hosted authority or source binding is missing',
    );
    insist(
      sourceCi?.mode === 'PROTECTED_MERGE_PUSH' &&
        typeof sourceCi.repository === 'string' &&
        ['main', 'develop'].includes(sourceCi.branch) &&
        ['pullRequestNumber', 'runId', 'runAttempt', 'artifactId'].every(
          (key) => Number.isSafeInteger(sourceCi[key]) && sourceCi[key] > 0,
        ) &&
        ['archiveSha256', 'summarySha256'].every((key) => /^[a-f0-9]{64}$/u.test(sourceCi[key])) &&
        sourceCi.sourceHead === source.head &&
        sourceCi.sourceTree === source.tree &&
        Number.isFinite(Date.parse(sourceCi.capturedAt)),
      'hosted summary lacks the independently authenticated source CI reference',
    );
    insist(
      evidence.externalAcceptance === 'G3_SEPARATELY_VERIFIED_NOT_RECREATED',
      'hosted synthetic cases cannot manufacture provider acceptance',
    );
  }
  insist(
    !requireHosted || evidence.status === 'HOSTED_LIFECYCLE_PASSED',
    'source CI is not hosted acceptance',
  );
  return {
    valid: true,
    authentication: 'NOT_EVALUATED_OFFLINE',
    status: evidence.status,
    browserCases: 36,
    apiCases: 6,
    productionAcceptance: evidence.productionAcceptance,
  };
}
if (require.main === module) {
  try {
    const args = process.argv.slice(2);
    insist(
      args.length >= 1 && args.length <= 2 && (!args[1] || args[1] === '--require-hosted'),
      'usage: verify-evidence.cjs summary.json [--require-hosted]',
    );
    const fd = fs.openSync(
      args[0],
      fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK,
    );
    let evidence;
    try {
      const stat = fs.fstatSync(fd);
      insist(
        stat.isFile() && stat.size <= 2 * 1024 * 1024,
        'bounded regular evidence file required',
      );
      evidence = JSON.parse(fs.readFileSync(fd, 'utf8'));
    } finally {
      fs.closeSync(fd);
    }
    process.stdout.write(
      JSON.stringify(verifyEvidence(evidence, { requireHosted: args[1] === '--require-hosted' })) +
        '\n',
    );
  } catch (error) {
    process.stderr.write(error.message + '\n');
    process.exitCode = 1;
  }
}
module.exports = {
  ENGINES,
  BROWSER_CASES,
  API_CASES,
  browserEvidence,
  apiEvidence,
  browserAttemptCounts,
  apiAttemptCounts,
  verifyEvidence,
  sha256,
};
