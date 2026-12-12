#!/usr/bin/env node
'use strict';

const {
  REPOSITORY,
  HASH,
  same,
  time,
  fresh,
  identifier,
  insist,
  exact,
  artifactJson,
  validateCandidate,
  summary,
  cliArgs,
  printFailure,
} = require('./validate-candidate.cjs');

function ownedJson(context, kind, name) {
  insist(
    context.evidence.get(kind).artifacts.some((file) => file.path === name),
    'REPORT_NOT_BOUND_TO_SIGNER',
  );
  return artifactJson(context, name);
}
function data(context, kind, fields) {
  const value = context.evidence.get(kind).data;
  exact(value, fields);
  return value;
}
function sourceMatches(context, report) {
  const expected = context.candidate.identity;
  insist(
    report.sourceSha === expected.sourceSha && report.treeSha === expected.treeSha,
    'REPORT_SOURCE_MISMATCH',
  );
}
function newest(items) {
  insist(
    Array.isArray(items) &&
      items.every(
        (item) =>
          Number.isSafeInteger(item.id) &&
          item.id > 0 &&
          Number.isSafeInteger(item.run_attempt) &&
          item.run_attempt > 0,
      ),
    'CI_RUN_IDENTITIES_INVALID',
  );
  return [...items].sort((a, b) => b.id - a.id || b.run_attempt - a.run_attempt)[0];
}
function successfulCases(cases, expectedIds) {
  insist(
    Array.isArray(cases) &&
      cases.length === expectedIds.length &&
      new Set(cases.map((item) => item.id)).size === cases.length &&
      expectedIds.every((id) => cases.some((item) => item.id === id)),
    'REQUIRED_CASE_MISSING',
  );
  for (const item of cases) {
    exact(item, ['id', 'assertions', 'failures', 'skipped', 'attempts']);
    insist(
      Number.isSafeInteger(item.assertions) &&
        item.assertions > 0 &&
        item.failures === 0 &&
        item.skipped === 0 &&
        item.attempts === 1,
      'CASE_FAILED_SKIPPED_OR_RETRIED',
    );
  }
}
function verifyProtectedMerge(context) {
  const descriptor = data(context, 'protected-merge', ['report']);
  const proof = ownedJson(context, 'protected-merge', descriptor.report);
  exact(proof, [
    'schemaVersion',
    'repository',
    'capturedAt',
    'pullRequest',
    'commit',
    'branch',
    'branchAfter',
    'protectionSnapshot',
    'comparison',
  ]);
  const identity = context.candidate.identity;
  insist(proof.schemaVersion === 1 && proof.repository === REPOSITORY, 'MERGE_PROOF_INVALID');
  fresh(proof.capturedAt, context.now, context.trust.maxAgeSeconds);
  const pr = proof.pullRequest;
  insist(
    Number.isSafeInteger(pr?.number) &&
      pr.number > 0 &&
      pr.state === 'closed' &&
      pr.merged === true &&
      pr.draft === false &&
      pr.merge_commit_sha === identity.sourceSha &&
      pr.base?.ref === 'main' &&
      pr.base?.repo?.full_name === REPOSITORY,
    'PROTECTED_MERGE_REQUIRED',
  );
  insist(
    proof.commit?.sha === identity.sourceSha && proof.commit.tree?.sha === identity.treeSha,
    'MERGED_TREE_MISMATCH',
  );
  for (const branch of [proof.branch, proof.branchAfter])
    insist(
      branch?.name === 'main' &&
        branch.commit?.sha === identity.sourceSha &&
        branch.protected === true,
      'CURRENT_ACCEPTED_BRANCH_REQUIRED',
    );
  const snapshot = proof.protectionSnapshot;
  const protectionProblems = context.policy.protectionSnapshotProblems(snapshot, {
    repository: REPOSITORY,
    branch: 'main',
    headSha: identity.sourceSha,
    now: context.now,
  });
  insist(
    protectionProblems.length === 0 &&
      same(snapshot.before, proof.branch) &&
      same(snapshot.after, proof.branchAfter) &&
      snapshot.capturedAt === proof.capturedAt &&
      context.trust.requiredBranchChecks.every((name) =>
        snapshot.protection.required_status_checks.checks.some((check) => check.context === name),
      ),
    'BRANCH_PROTECTION_INSUFFICIENT',
  );
  insist(
    ['ahead', 'identical'].includes(proof.comparison?.status) &&
      proof.comparison.behind_by === 0 &&
      proof.comparison.base_commit?.sha === identity.g3SourceSha &&
      proof.comparison.merge_base_commit?.sha === identity.g3SourceSha,
    'G3_ANCESTRY_MISSING',
  );
  return proof;
}
async function verifyCi(context) {
  const descriptor = data(context, 'ci', ['snapshot', 'reports', 'archives', 'historicalPremerge']);
  const snapshot = ownedJson(context, 'ci', descriptor.snapshot);
  const identity = context.candidate.identity;
  insist(
    snapshot.schemaVersion === 1 &&
      snapshot.repository === REPOSITORY &&
      snapshot.complete === true,
    'CI_SNAPSHOT_INCOMPLETE',
  );
  fresh(snapshot.capturedAt, context.now, context.trust.maxAgeSeconds);
  insist(
    Array.isArray(snapshot.runs) &&
      Array.isArray(snapshot.runsAfter) &&
      Array.isArray(descriptor.reports) &&
      Array.isArray(descriptor.archives),
    'CI_INVENTORY_INVALID',
  );
  const reportNames = new Set();
  const requiredReports = [];
  for (const policy of context.policy.POLICY) {
    const matching = snapshot.runs.filter((run) => run.path === policy.path);
    const matchingAfter = snapshot.runsAfter.filter((run) => run.path === policy.path);
    const run = newest(matching);
    const after = newest(matchingAfter);
    insist(
      run &&
        after &&
        ['id', 'run_attempt', 'head_sha', 'status', 'conclusion'].every(
          (key) => run[key] === after[key],
        ),
      'LATEST_CI_RUN_CHANGED_OR_MISSING',
    );
    insist(run.status === 'completed' && run.conclusion === 'success', 'LATEST_CI_RUN_FAILED');
    insist(
      matching.every(
        (item) =>
          item.run_attempt === 1 && item.status === 'completed' && item.conclusion === 'success',
      ),
      'CI_RETRY_REQUIRES_NEW_ACCEPTANCE',
    );
    insist(
      matchingAfter.length === matching.length &&
        matchingAfter.every((item) =>
          matching.some((original) =>
            ['id', 'run_attempt', 'head_sha', 'status', 'conclusion'].every(
              (field) => original[field] === item[field],
            ),
          ),
        ),
      'CI_INVENTORY_CHANGED',
    );
    insist(
      run.head_sha === identity.sourceSha &&
        run.event === 'push' &&
        run.repository?.full_name === REPOSITORY &&
        run.head_branch === 'main',
      'POST_MERGE_CI_REQUIRED',
    );
    const detail = snapshot.details?.[String(run.id)];
    insist(
      detail?.attempt === run.run_attempt &&
        detail.complete === true &&
        detail.after?.run_attempt === run.run_attempt &&
        detail.after?.head_sha === run.head_sha &&
        detail.after?.status === run.status &&
        detail.after?.conclusion === run.conclusion,
      'CI_ATTEMPT_INCOMPLETE',
    );
    insist(
      Array.isArray(detail.jobs) &&
        detail.jobs.length > 0 &&
        new Set(detail.jobs.map((job) => job.id)).size === detail.jobs.length &&
        Array.isArray(detail.artifacts),
      'CI_JOBS_INVALID',
    );
    for (const job of detail.jobs) {
      insist(
        Number.isSafeInteger(job.id) &&
          job.id > 0 &&
          job.run_id === run.id &&
          job.run_attempt === run.run_attempt &&
          job.status === 'completed' &&
          job.conclusion === 'success',
        'CI_JOB_FAILED_OR_SKIPPED',
      );
      requiredReports.push({ runId: run.id, jobId: job.id });
    }
    for (const name of policy.jobs) {
      const jobs = detail.jobs.filter((job) => job.name === name);
      insist(jobs.length === 1, 'REQUIRED_CI_JOB_MISSING');
    }
    for (const name of policy.artifacts) {
      const matches = detail.artifacts.filter((artifact) => artifact.name === name);
      const artifact = matches[0];
      insist(
        matches.length === 1 &&
          Number.isSafeInteger(artifact.id) &&
          artifact.id > 0 &&
          artifact.expired === false &&
          artifact.size_in_bytes > 0 &&
          artifact.workflow_run?.id === run.id &&
          artifact.workflow_run?.head_sha === identity.sourceSha &&
          time(artifact.created_at) >= time(run.run_started_at) &&
          time(artifact.created_at) <= time(snapshot.capturedAt) + 30_000 &&
          time(artifact.expires_at) > context.now,
        'CI_ARTIFACT_STALE_OR_MISSING',
      );
      const archives = descriptor.archives.filter((entry) => entry.artifactId === artifact.id);
      insist(archives.length === 1, 'CI_ARTIFACT_BYTES_MISSING');
      exact(archives[0], ['artifactId', 'path']);
      const file = context.artifacts.get(archives[0].path);
      insist(
        context.evidence.get('ci').artifacts.some((entry) => entry.path === archives[0].path) &&
          file?.format === 'binary' &&
          `sha256:${file.descriptor.sha256}` === artifact.digest,
        'GITHUB_ARTIFACT_DIGEST_MISMATCH',
      );
    }
  }
  const reports = descriptor.reports.map((name) => {
    insist(!reportNames.has(name), 'CI_REPORT_DUPLICATED');
    reportNames.add(name);
    const report = ownedJson(context, 'ci', name);
    exact(report, ['schemaVersion', 'sourceSha', 'treeSha', 'runId', 'jobId', 'attempt', 'cases']);
    sourceMatches(context, report);
    insist(
      report.schemaVersion === 1 &&
        report.attempt === 1 &&
        Array.isArray(report.cases) &&
        report.cases.length > 0,
      'CI_CASES_MISSING',
    );
    successfulCases(
      report.cases,
      report.cases.map((item) => item.id),
    );
    return report;
  });
  insist(
    reports.length === requiredReports.length &&
      requiredReports.every(
        (required) =>
          reports.filter(
            (report) => report.runId === required.runId && report.jobId === required.jobId,
          ).length === 1,
      ),
    'CI_JOB_REPORT_MISSING',
  );
  const official = (checks) => {
    insist(Array.isArray(checks), 'CODEQL_RESULT_MISSING');
    return [...checks]
      .filter(
        (check) =>
          check.name === 'CodeQL' &&
          check.app?.id === 57789 &&
          check.app?.slug === 'github-advanced-security',
      )
      .sort((a, b) => b.id - a.id)[0];
  };
  const scanning = official(snapshot.codeScanning);
  const scanningAfter = official(snapshot.codeScanningAfter);
  const codeqlRun = newest(
    snapshot.runs.filter((run) => run.path === '.github/workflows/codeql.yml'),
  );
  insist(
    scanning &&
      scanningAfter &&
      Number.isSafeInteger(scanning.id) &&
      scanning.id > 0 &&
      ['id', 'head_sha', 'status', 'conclusion', 'completed_at'].every(
        (key) => scanning[key] === scanningAfter[key],
      ) &&
      scanning.head_sha === identity.sourceSha &&
      scanning.status === 'completed' &&
      scanning.conclusion === 'success' &&
      scanning.output?.annotations_count === 0 &&
      scanningAfter.output?.annotations_count === 0 &&
      time(scanning.completed_at) >= time(codeqlRun.run_started_at) &&
      time(scanning.completed_at) <= time(snapshot.capturedAt) + 30_000,
    'OFFICIAL_CODEQL_RESULT_INVALID',
  );
  if (descriptor.historicalPremerge !== null) {
    const historical = ownedJson(context, 'ci', descriptor.historicalPremerge);
    const merge = ownedJson(
      context,
      'protected-merge',
      context.evidence.get('protected-merge').data.report,
    );
    insist(
      historical.pr?.number === merge.pullRequest.number &&
        historical.pr?.head?.sha === merge.pullRequest.head?.sha,
      'HISTORICAL_PR_IDENTITY_MISMATCH',
    );
    // Evaluate the pre-merge observation at its own capture time. It is an
    // authenticated historical link only; fresh post-merge CI above is mandatory.
    const problems = context.policy.acceptanceProblems(historical, {
      repository: REPOSITORY,
      prNumber: historical.pr?.number,
      headSha: historical.pr?.head?.sha,
      baseSha: historical.pr?.base?.sha,
      now: time(historical.capturedAt),
    });
    insist(problems.length === 0, 'HISTORICAL_PREMERGE_INVALID');
  }
}
function verifyBuild(context) {
  const descriptor = data(context, 'build', ['images', 'inputs']);
  exact(descriptor.inputs, ['schema', 'config', 'contract']);
  for (const [kind, name] of Object.entries(descriptor.inputs)) {
    insist(
      context.evidence.get('build').artifacts.some((file) => file.path === name) &&
        context.artifacts.get(name)?.descriptor.sha256 ===
          context.candidate.identity[`${kind}Sha256`],
      'BUILD_INPUT_DIGEST_MISMATCH',
    );
  }
  exact(descriptor.images, ['api', 'migrator', 'web', 'storage']);
  for (const [kind, image] of Object.entries(descriptor.images)) {
    exact(image, ['manifest', 'sourceSha', 'treeSha', 'builderId']);
    sourceMatches(context, image);
    insist(identifier(image.builderId), 'BUILD_PRODUCER_MISSING');
    const manifest = ownedJson(context, 'build', image.manifest);
    const file = context.artifacts.get(image.manifest);
    insist(
      context.candidate.identity.images[kind].endsWith(`@sha256:${file.descriptor.sha256}`) &&
        manifest.schemaVersion === 2 &&
        [
          'application/vnd.oci.image.manifest.v1+json',
          'application/vnd.oci.image.index.v1+json',
          'application/vnd.docker.distribution.manifest.v2+json',
          'application/vnd.docker.distribution.manifest.list.v2+json',
        ].includes(manifest.mediaType),
      'IMAGE_MANIFEST_DIGEST_MISMATCH',
    );
  }
}
function verifyBrowser(context, kind, filename) {
  const report = ownedJson(context, kind, filename);
  exact(report, ['schemaVersion', 'sourceSha', 'treeSha', 'matrix']);
  sourceMatches(context, report);
  insist(
    report.schemaVersion === 1 &&
      Array.isArray(report.matrix) &&
      report.matrix.length === context.trust.browserCases.length &&
      new Set(report.matrix.map((entry) => entry.case.id)).size === report.matrix.length,
    'BROWSER_MATRIX_INCOMPLETE',
  );
  for (const expected of context.trust.browserCases) {
    const row = report.matrix.find((entry) => entry.case.id === expected.id);
    exact(row, ['case', 'assertions', 'failures', 'skipped', 'attempts', 'screenshot']);
    insist(
      same(row.case, expected) &&
        Number.isSafeInteger(row.assertions) &&
        row.assertions > 0 &&
        row.failures === 0 &&
        row.skipped === 0 &&
        row.attempts === 1,
      'BROWSER_CASE_FAILED_OR_RETRIED',
    );
    const screenshot = context.artifacts.get(row.screenshot);
    insist(
      context.evidence.get(kind).artifacts.some((entry) => entry.path === row.screenshot) &&
        screenshot?.format === 'binary' &&
        screenshot.bytes.length >= 32 &&
        screenshot.bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
      'BROWSER_SCREENSHOT_MISSING',
    );
  }
}
function verifyGates(context) {
  insist(
    context.policy.g3RequiredEvidence.every((id) => context.trust.gateCases.G3.includes(id)) &&
      Array.from({ length: 14 }, (_, index) => `REC-${String(index + 1).padStart(2, '0')}`).every(
        (id) => context.trust.gateCases.R36.includes(id),
      ),
    'MANDATORY_GATE_CASE_DROPPED',
  );
  for (const kind of ['G3', 'R34', 'R35', 'R36', 'R37']) {
    const descriptor = data(context, kind, ['report']);
    const report = ownedJson(context, kind, descriptor.report);
    exact(report, ['schemaVersion', 'sourceSha', 'treeSha', 'cases', 'measurements']);
    sourceMatches(context, report);
    insist(report.schemaVersion === 1, 'GATE_REPORT_VERSION_INVALID');
    successfulCases(report.cases, context.trust.gateCases[kind]);
    const measurements = report.measurements;
    if (kind === 'G3') {
      exact(measurements, [
        'financialPolicySha256',
        'fullRefundEffect',
        'stripePaymentIntent',
        'stripeRefund',
        'stripeEvent',
      ]);
      insist(
        HASH.test(measurements.financialPolicySha256) &&
          context.evidence
            .get(kind)
            .artifacts.some((item) => item.sha256 === measurements.financialPolicySha256) &&
          ['SUSPEND_SUBSCRIPTION', 'CANCEL_SUBSCRIPTION'].includes(measurements.fullRefundEffect),
        'APPROVED_FINANCIAL_POLICY_MISSING',
      );
      const policyArtifact = context.evidence
        .get(kind)
        .artifacts.find((item) => item.sha256 === measurements.financialPolicySha256);
      const financialPolicy = ownedJson(context, kind, policyArtifact.path);
      insist(
        financialPolicy.fullRefundEffect === measurements.fullRefundEffect,
        'REFUND_POLICY_EFFECT_MISMATCH',
      );
      const payment = ownedJson(context, kind, measurements.stripePaymentIntent);
      const refund = ownedJson(context, kind, measurements.stripeRefund);
      const event = ownedJson(context, kind, measurements.stripeEvent);
      insist(
        payment.object === 'payment_intent' &&
          /^pi_[A-Za-z0-9]+$/u.test(payment.id) &&
          payment.livemode === false &&
          payment.status === 'succeeded' &&
          /^[a-z]{3}$/u.test(payment.currency) &&
          Number.isSafeInteger(payment.amount_received) &&
          payment.amount_received > 0,
        'STRIPE_PAYMENT_RECEIPT_INVALID',
      );
      insist(
        refund.object === 'refund' &&
          /^re_[A-Za-z0-9]+$/u.test(refund.id) &&
          refund.livemode === false &&
          refund.status === 'succeeded' &&
          refund.payment_intent === payment.id &&
          refund.amount === payment.amount_received &&
          refund.currency === payment.currency,
        'STRIPE_FULL_REFUND_RECEIPT_INVALID',
      );
      insist(
        event.object === 'event' &&
          /^evt_[A-Za-z0-9]+$/u.test(event.id) &&
          ['refund.created', 'refund.updated'].includes(event.type) &&
          event.livemode === false &&
          event.data?.object?.id === refund.id &&
          event.data.object.object === 'refund' &&
          event.data.object.status === 'succeeded' &&
          event.data.object.payment_intent === payment.id &&
          event.data.object.amount === refund.amount &&
          event.data.object.currency === refund.currency,
        'STRIPE_EVENT_RECEIPT_INVALID',
      );
    } else if (kind === 'R34') {
      exact(measurements, ['currencies', 'unresolvedCases', 'duplicateMoneyEffects']);
      insist(
        measurements.unresolvedCases === 0 &&
          measurements.duplicateMoneyEffects === 0 &&
          Array.isArray(measurements.currencies) &&
          measurements.currencies.length > 0 &&
          new Set(measurements.currencies.map((item) => item.currency)).size ===
            measurements.currencies.length,
        'RECONCILIATION_UNRESOLVED',
      );
      for (const item of measurements.currencies) {
        exact(item, ['currency', 'debitMinor', 'creditMinor']);
        insist(
          /^[A-Z]{3}$/u.test(item.currency) &&
            /^[0-9]{1,30}$/u.test(item.debitMinor) &&
            /^[0-9]{1,30}$/u.test(item.creditMinor) &&
            BigInt(item.debitMinor) === BigInt(item.creditMinor),
          'LEDGER_UNBALANCED',
        );
      }
    } else if (kind === 'R35') {
      exact(measurements, [
        'openCriticalFindings',
        'openHighFindings',
        'unresolvedTechnicalBlockers',
      ]);
      insist(
        Object.values(measurements).every((count) => count === 0),
        'JOIN_SECURITY_BLOCKED',
      );
    } else if (kind === 'R36') {
      exact(measurements, [
        'sourceResourceIds',
        'restoreResourceIds',
        'originalContentSha256',
        'restoredContentSha256',
        'rpoSeconds',
        'rtoSeconds',
        'realProviderEgressCount',
      ]);
      insist(
        Array.isArray(measurements.sourceResourceIds) &&
          Array.isArray(measurements.restoreResourceIds) &&
          measurements.sourceResourceIds.length >= 3 &&
          measurements.restoreResourceIds.length >= 3 &&
          [...measurements.sourceResourceIds, ...measurements.restoreResourceIds].every(
            identifier,
          ) &&
          new Set([...measurements.sourceResourceIds, ...measurements.restoreResourceIds]).size ===
            measurements.sourceResourceIds.length + measurements.restoreResourceIds.length,
        'RESTORE_TARGET_NOT_INDEPENDENT',
      );
      insist(
        HASH.test(measurements.originalContentSha256) &&
          measurements.originalContentSha256 === measurements.restoredContentSha256 &&
          measurements.realProviderEgressCount === 0 &&
          Number.isSafeInteger(measurements.rpoSeconds) &&
          measurements.rpoSeconds >= 0 &&
          Number.isSafeInteger(measurements.rtoSeconds) &&
          measurements.rtoSeconds > 0 &&
          measurements.rpoSeconds <= context.trust.rollout.recoveryObjectives.rpoSeconds &&
          measurements.rtoSeconds <= context.trust.rollout.recoveryObjectives.rtoSeconds,
        'RESTORE_OBJECTIVES_FAILED',
      );
    } else {
      exact(measurements, [
        'apiSourceSha',
        'webSourceSha',
        'configSha256',
        'target',
        'browserReport',
        'disabledCapabilities',
      ]);
      insist(
        measurements.apiSourceSha === context.candidate.identity.sourceSha &&
          measurements.webSourceSha === context.candidate.identity.sourceSha &&
          measurements.configSha256 === context.candidate.identity.configSha256 &&
          same(measurements.target, context.candidate.identity.target),
        'HOSTED_IDENTITY_MISMATCH',
      );
      const expectedDisabled = context.trust.scope.holdDecisions
        .filter((hold) => hold.disposition === 'EXCLUDED_DISABLED')
        .map((hold) => hold.capability);
      insist(
        Array.isArray(measurements.disabledCapabilities) &&
          [...expectedDisabled, 'live-money', 'provider-payout', 'customer-funds'].every(
            (capability) => measurements.disabledCapabilities.includes(capability),
          ),
        'DISABLED_SCOPE_NOT_OBSERVED',
      );
      verifyBrowser(context, kind, measurements.browserReport);
    }
  }
  const scope = data(context, 'scope', ['scope']);
  insist(same(scope.scope, context.trust.scope), 'OWNER_SCOPE_MISMATCH');
  for (const hold of context.trust.scope.holdDecisions)
    insist(
      context.evidence.get('scope').artifacts.some((file) => file.sha256 === hold.decisionSha256),
      'SCOPE_DECISION_BYTES_MISSING',
    );
}
function canonicalProblems(context, g3) {
  const problems = [];
  if (g3?.decision !== 'ACCEPTED') problems.push('CANONICAL_G3_BLOCKED');
  if (
    g3?.frozenBaseSha !== context.candidate.identity.g3SourceSha ||
    g3?.frozenTreeSha !== context.candidate.identity.g3TreeSha
  )
    problems.push('CANONICAL_G3_FROZEN_IDENTITY_MISSING');
  if (
    g3?.publication?.state !== 'MERGED' ||
    g3?.publication?.verifiedMerge !== true ||
    !/^[a-f0-9]{40}$/u.test(g3?.publication?.acceptanceRecordCommitSha || '')
  )
    problems.push('CANONICAL_G3_PUBLICATION_UNVERIFIED');
  if (
    !Array.isArray(g3?.mandatoryEvidence) ||
    context.policy.g3RequiredEvidence.some(
      (id) =>
        !g3.mandatoryEvidence.some(
          (item) =>
            item.id === id &&
            item.status === 'PASS' &&
            item.sourceSha === context.candidate.identity.g3SourceSha &&
            item.treeSha === context.candidate.identity.g3TreeSha,
        ),
    )
  )
    problems.push('CANONICAL_G3_EVIDENCE_INCOMPLETE');
  return problems;
}
function verifyRollbackAndOperations(context) {
  const approval = data(context, 'operations', ['rollout']);
  insist(same(approval.rollout, context.trust.rollout), 'OPERATOR_APPROVAL_MISMATCH');
  const rollout = context.trust.rollout;
  exact(rollout, [
    'topology',
    'windows',
    'abort',
    'recoveryObjectives',
    'operatorId',
    'migrationOperatorId',
    'previous',
  ]);
  exact(rollout.topology, ['mode', 'apiReplicas', 'trafficControllerId']);
  insist(
    identifier(rollout.operatorId) && identifier(rollout.migrationOperatorId),
    'NAMED_OPERATORS_REQUIRED',
  );
  insist(
    Array.isArray(rollout.windows) && rollout.windows.length > 0 && rollout.windows.length <= 8,
    'ROLLOUT_WINDOWS_INVALID',
  );
  let weight = 0;
  for (const window of rollout.windows) {
    exact(window, ['weightPercent', 'observationSeconds']);
    insist(
      Number.isInteger(window.weightPercent) &&
        window.weightPercent > weight &&
        window.weightPercent <= 100 &&
        Number.isInteger(window.observationSeconds) &&
        window.observationSeconds >= 60 &&
        window.observationSeconds <= 86400,
      'ROLLOUT_WINDOW_INVALID',
    );
    weight = window.weightPercent;
  }
  insist(weight === 100, 'ROLLOUT_INCOMPLETE');
  if (rollout.topology.mode === 'single-replica')
    insist(
      rollout.topology.apiReplicas === 1 &&
        rollout.topology.trafficControllerId === null &&
        rollout.windows.length === 1,
      'SINGLE_REPLICA_CANNOT_WEIGHT_TRAFFIC',
    );
  else
    insist(
      rollout.topology.mode === 'weighted-canary' &&
        Number.isInteger(rollout.topology.apiReplicas) &&
        rollout.topology.apiReplicas >= 2 &&
        identifier(rollout.topology.trafficControllerId),
      'UNSUPPORTED_TOPOLOGY',
    );
  exact(rollout.abort, ['errorRateBps', 'p95LatencyMs', 'failedRoleProbes', 'observationSeconds']);
  insist(
    Number.isInteger(rollout.abort.errorRateBps) &&
      rollout.abort.errorRateBps >= 0 &&
      rollout.abort.errorRateBps < 10000 &&
      Number.isInteger(rollout.abort.p95LatencyMs) &&
      rollout.abort.p95LatencyMs > 0 &&
      rollout.abort.p95LatencyMs <= 120000 &&
      rollout.abort.failedRoleProbes === 0 &&
      Number.isInteger(rollout.abort.observationSeconds) &&
      rollout.abort.observationSeconds >= 1 &&
      rollout.abort.observationSeconds <= 3600,
    'APPROVED_ABORT_THRESHOLDS_REQUIRED',
  );
  exact(rollout.recoveryObjectives, ['rpoSeconds', 'rtoSeconds']);
  insist(
    Number.isInteger(rollout.recoveryObjectives.rpoSeconds) &&
      rollout.recoveryObjectives.rpoSeconds >= 0 &&
      Number.isInteger(rollout.recoveryObjectives.rtoSeconds) &&
      rollout.recoveryObjectives.rtoSeconds > 0,
    'RECOVERY_OBJECTIVES_REQUIRED',
  );
  exact(rollout.previous, ['sourceSha', 'apiImage', 'webImage', 'configSha256']);
  insist(
    /^[a-f0-9]{40}$/u.test(rollout.previous.sourceSha) &&
      rollout.previous.sourceSha !== context.candidate.identity.sourceSha &&
      HASH.test(rollout.previous.configSha256),
    'PREVIOUS_ACCEPTED_RELEASE_REQUIRED',
  );
  for (const field of ['apiImage', 'webImage'])
    insist(
      typeof rollout.previous[field] === 'string' &&
        /^[a-z0-9][a-z0-9.-]*\/[a-z0-9][a-z0-9/._-]*@sha256:[a-f0-9]{64}$/u.test(
          rollout.previous[field],
        ),
      'ROLLBACK_IMAGE_NOT_IMMUTABLE',
    );
  const descriptor = data(context, 'rollback', ['report']);
  const report = ownedJson(context, 'rollback', descriptor.report);
  exact(report, [
    'schemaVersion',
    'sourceSha',
    'treeSha',
    'forwardSchemaSha256',
    'previous',
    'cases',
    'oldMigratorInvocations',
    'lostFinancialRows',
    'reopenedPrivateEvidence',
    'realProviderEgressCount',
  ]);
  sourceMatches(context, report);
  insist(
    report.schemaVersion === 1 &&
      report.forwardSchemaSha256 === context.candidate.identity.schemaSha256 &&
      same(report.previous, rollout.previous),
    'ROLLBACK_COMPATIBILITY_MISMATCH',
  );
  successfulCases(report.cases, [
    'customer-session',
    'provider-session',
    'admin-session',
    'private-evidence',
    'idempotent-replay',
    'financial-history',
  ]);
  insist(
    report.oldMigratorInvocations === 0 &&
      report.lostFinancialRows === 0 &&
      report.reopenedPrivateEvidence === 0 &&
      report.realProviderEgressCount === 0,
    'ROLLBACK_UNSAFE',
  );
  return rollout;
}
async function verifyFinalJoin(context) {
  verifyProtectedMerge(context);
  await verifyCi(context);
  verifyBuild(context);
  verifyRollbackAndOperations(context);
  verifyGates(context);
  const canonicalBundle = await context.policy.readG3Bundle();
  const g3 = canonicalBundle.gate;
  const blockers = canonicalProblems(context, g3);
  if (context.policy.g3RecordProblems(canonicalBundle).length)
    blockers.push('CANONICAL_GATE_RECORD_INCONSISTENT');
  return {
    ...summary(context),
    status: blockers.length ? 'OFFLINE_JOIN_BLOCKED' : 'OFFLINE_JOIN_VALIDATED',
    blockers,
    canonicalG3Decision: g3.decision,
    productionDecision: 'NO_GO',
    remoteAcceptance: 'REQUIRES_CURRENT_AUTHENTICATED_RECHECK',
    deploymentAuthorized: false,
    note: 'Signed archived observations do not establish current remote state or authorize a deployment.',
  };
}
if (require.main === module)
  Promise.resolve()
    .then(() => validateCandidate(cliArgs(process.argv.slice(2))))
    .then(verifyFinalJoin)
    .then((report) => {
      console.log(JSON.stringify(report, null, 2));
      if (report.blockers.length) process.exitCode = 1;
    })
    .catch(printFailure);

module.exports = {
  ownedJson,
  data,
  sourceMatches,
  successfulCases,
  verifyProtectedMerge,
  verifyCi,
  verifyBuild,
  verifyBrowser,
  verifyGates,
  verifyRollbackAndOperations,
  canonicalProblems,
  verifyFinalJoin,
};
