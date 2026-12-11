'use strict';
const {
  ENGINES,
  BROWSER_CASES,
  API_CASES,
  browserEvidence,
  apiEvidence,
} = require('./verify-evidence.cjs');

// Synthetic in-memory validator inputs only. They are never emitted as runtime
// evidence, and no fixture here can satisfy the executable's G3/source checks.
function browserReport() {
  return {
    errors: [],
    stats: { expected: 36, unexpected: 0, skipped: 0, flaky: 0 },
    suites: [
      {
        suites: [],
        specs: BROWSER_CASES.map((title) => ({
          title,
          tests: ENGINES.map((projectName) => ({
            projectName,
            expectedStatus: 'passed',
            status: 'expected',
            results: [{ status: 'passed', retry: 0, errors: [] }],
          })),
        })),
      },
    ],
  };
}
function apiReport() {
  return {
    success: true,
    numTotalTests: 6,
    numPassedTests: 6,
    numFailedTests: 0,
    numPendingTests: 0,
    numTodoTests: 0,
    numRuntimeErrorTestSuites: 0,
    testResults: [
      {
        assertionResults: API_CASES.map((title) => ({
          title,
          status: 'passed',
          failureMessages: [],
          invocations: 1,
        })),
      },
    ],
  };
}
function evidence() {
  const source = {
    head: 'a'.repeat(40),
    tree: 'b'.repeat(40),
    dirty: false,
    workingSourceSha256: 'c'.repeat(64),
    migrationsSha256: 'd'.repeat(64),
    contractsSha256: 'e'.repeat(64),
    lockSha256: 'f'.repeat(64),
  };
  return {
    schemaVersion: 1,
    lane: 'R35',
    startedAt: '2026-12-11T11:02:00Z',
    finishedAt: '2026-12-11T11:40:00Z',
    status: 'SOURCE_CI_PASSED',
    scope: 'SYNTHETIC_ISOLATED_REAL_INFRASTRUCTURE',
    source,
    finishedSource: structuredClone(source),
    sourceStable: true,
    tests: { browser: browserEvidence(browserReport()), api: apiEvidence(apiReport()) },
    api: { origin: 'http://127.0.0.1:4335', sourceSha: source.head, ready: true },
    web: {
      origin: 'http://127.0.0.1:5324',
      sourceSha: source.head,
      intendedApiOrigin: 'http://127.0.0.1:4335',
      files: ['/index.html', '/assets/app.js'].map((path) => ({
        path,
        bytes: 42,
        sha256: 'a'.repeat(64),
        servedSha256: 'a'.repeat(64),
      })),
    },
    cleanup: 'OWNED_PROCESSES_DATABASE_AND_PRIVATE_FILES_REMOVED',
    transport: 'REAL_UI_AND_HTTP_NO_ROUTE_INTERCEPTION',
    automaticMutationRetries: 0,
    productionAcceptance: 'NOT_GRANTED_BY_THIS_HARNESS',
    externalAcceptance: 'BLOCKED_REQUIRES_G3_AND_HOSTED_PROOF',
    fixture: {
      moneyPorts: 'NO_REPLACEMENTS',
      scanner: 'REAL_CLAMAV',
      policies: 'SYNTHETIC_XTS_NOT_COMMERCIAL_APPROVAL',
      authentication: 'REAL_COOKIE_AND_GENERATED_TEST_MAIL_OTP',
      persisted: {
        acceptedApplications: 3,
        bookings: 3,
        completedBookings: 3,
        reviews: 3,
        conversations: 3,
        messages: 6,
        confirmations: 6,
        subscriptionPeriods: 6,
        successfulRefunds: 6,
      },
    },
  };
}
module.exports = { browserReport, apiReport, evidence };
