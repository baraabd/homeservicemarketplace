#!/usr/bin/env node
'use strict';

const path = require('node:path');
const {
  canonical,
  insist,
  validateCandidate,
  cliArgs,
  printFailure,
} = require('./validate-candidate.cjs');
const { verifyFinalJoin, verifyRollbackAndOperations } = require('./verify-final-join.cjs');
const { publishFiles } = require('./collect-evidence.cjs');

function buildPlan(context, assessment) {
  const approved = verifyRollbackAndOperations(context);
  const identity = context.candidate.identity;
  const actions = [
    {
      operation: 'RECHECK_REMOTE_ACCEPTANCE_AND_PROTECTION',
      requiredSourceSha: identity.sourceSha,
    },
    {
      operation: 'VERIFY_PRESERVATION_AND_INDEPENDENT_RESTORE',
      requiredSchemaSha256: identity.schemaSha256,
    },
    { operation: 'QUIESCE_APPROVED_WRITES', operatorId: approved.operatorId },
    {
      operation: 'RUN_CURRENT_MIGRATOR_ONCE',
      operatorId: approved.migrationOperatorId,
      image: identity.images.migrator,
      automaticRetry: false,
    },
    {
      operation: 'DEPLOY_ACCEPTED_API_AND_WEB',
      apiImage: identity.images.api,
      webImage: identity.images.web,
      target: identity.target,
    },
  ];
  for (const window of approved.windows) {
    if (approved.topology.mode === 'weighted-canary')
      actions.push({
        operation: 'SET_APPROVED_TRAFFIC_WEIGHT',
        controllerId: approved.topology.trafficControllerId,
        percent: window.weightPercent,
      });
    actions.push({
      operation: 'OBSERVE_ALL_ROLES_AND_THRESHOLDS',
      seconds: window.observationSeconds,
      roles: ['customer', 'provider', 'admin'],
      abort: approved.abort,
    });
  }
  return {
    schemaVersion: 1,
    status: 'ROLLOUT_PLAN_PREPARED_NOT_AUTHORIZED',
    sourceSha: identity.sourceSha,
    treeSha: identity.treeSha,
    candidateSha256: context.candidateSha256,
    bindingSha256: context.bindingSha256,
    topology: approved.topology,
    actions,
    rollback: {
      trigger: 'any approved abort threshold exceeded or an unknown external money outcome',
      action: 'stop promotion, preserve evidence and invoke the named operator',
      compatiblePrevious: approved.previous,
      retainForwardSchema: true,
      oldMigratorInvocations: 0,
      automaticRollback: false,
      automaticMoneyReplay: false,
    },
    liveMoney: false,
    payouts: false,
    customerFunds: false,
    releaseDecision: 'NO_GO',
    blockers: assessment.blockers,
    additionalRequiredAction:
      'Current authenticated remote acceptance and target-specific operator approval; this file never supplies deployment authority.',
    deploymentExecuted: false,
  };
}
async function prepareRollout(options) {
  const output = path.resolve(options.output);
  const root = path.resolve(options.root);
  insist(
    output !== root && !output.startsWith(`${root}${path.sep}`),
    'OUTPUT_WITHIN_SOURCE_REFUSED',
  );
  const context = await validateCandidate(options);
  const assessment = await verifyFinalJoin(context);
  const plan = buildPlan(context, assessment);
  const publication = publishFiles(
    options.output,
    new Map([['rollout.json', Buffer.from(canonical(plan))]]),
    'ROLLOUT_PREPARATION',
  );
  return { ...publication, plan };
}
if (require.main === module)
  Promise.resolve()
    .then(() => prepareRollout(cliArgs(process.argv.slice(2), true)))
    .then((result) => console.log(JSON.stringify(result, null, 2)))
    .catch(printFailure);

module.exports = { buildPlan, prepareRollout };
