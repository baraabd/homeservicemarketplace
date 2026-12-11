#!/usr/bin/env node
'use strict';

// Retain source-bound counts on failure without publishing Jest messages,
// file names, fixture rows or credentials. Aggregate success alone is not
// enough: every expected assertion must actually have passed.
const fs = require('node:fs');
const path = require('node:path');

function summarize(report, expected, label, sourceSha) {
  const problems = [];
  const count = (name) => {
    const value = report?.[name];
    if (!Number.isSafeInteger(value) || value < 0) {
      problems.push('INVALID_COUNTS');
      return null;
    }
    return value;
  };
  const source =
    typeof sourceSha === 'string' && /^[a-f0-9]{40}$/u.test(sourceSha) ? sourceSha : null;
  const name = typeof label === 'string' && /^[A-Za-z0-9._:-]{1,80}$/u.test(label) ? label : null;
  if (!source) problems.push('SOURCE_REQUIRED');
  if (!name) problems.push('LABEL_INVALID');
  if (!Number.isSafeInteger(expected) || expected < 1) problems.push('EXPECTED_INVALID');
  const total = count('numTotalTests');
  const passed = count('numPassedTests');
  const failed = count('numFailedTests');
  const skipped = count('numPendingTests');
  const todo = count('numTodoTests');
  if (report?.success !== true || report?.wasInterrupted !== false)
    problems.push('RUN_NOT_SUCCESSFUL');
  if (total !== expected || passed !== expected || failed !== 0 || skipped !== 0 || todo !== 0)
    problems.push('REQUIRED_CASES_NOT_PASSED');
  const suites = report?.testResults;
  const assertions = [];
  if (!Array.isArray(suites) || suites.length === 0) problems.push('SUITES_MISSING');
  else {
    for (const suite of suites) {
      if (
        suite?.status !== 'passed' ||
        !Array.isArray(suite.assertionResults) ||
        suite.assertionResults.length === 0
      )
        problems.push('SUITE_NOT_PASSED');
      if (Array.isArray(suite?.assertionResults)) assertions.push(...suite.assertionResults);
    }
  }
  if (
    assertions.length !== expected ||
    assertions.some((assertion) => assertion?.status !== 'passed')
  )
    problems.push('ASSERTIONS_NOT_PASSED');
  const codes = [...new Set(problems)];
  return {
    problems: codes,
    summary: {
      schemaVersion: 1,
      label: name,
      sourceSha: source,
      expected: Number.isSafeInteger(expected) && expected > 0 ? expected : null,
      total,
      passed,
      failed,
      skipped,
      todo,
      assertions: assertions.length,
      accepted: codes.length === 0,
      problems: codes,
      productionAccepted: false,
    },
  };
}

function main(argv) {
  const [reportPath, expectedRaw, label, summaryPath] = argv;
  if (
    argv.length !== 4 ||
    !reportPath ||
    !summaryPath ||
    path.resolve(reportPath) === path.resolve(summaryPath)
  )
    return 2;
  let report;
  try {
    report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
  } catch {
    // The failure summary is still written. Never echo malformed report data.
    report = null;
  }
  const { summary, problems } = summarize(
    report,
    Number(expectedRaw),
    label,
    process.env.SOURCE_SHA,
  );
  try {
    fs.writeFileSync(summaryPath, `${JSON.stringify(summary, null, 2)}\n`, {
      flag: 'wx',
      mode: 0o600,
    });
  } catch {
    console.error('JEST_SUMMARY_NOT_WRITTEN');
    return 1;
  }
  console.log(JSON.stringify(summary));
  return problems.length === 0 ? 0 : 1;
}

module.exports = { summarize, main };
if (require.main === module) process.exitCode = main(process.argv.slice(2));
