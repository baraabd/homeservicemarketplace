'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { fixture } = require('./validate-candidate.test.cjs');
const { verifyFinalJoin, verifyRollbackAndOperations } = require('./verify-final-join.cjs');
const { buildPlan, prepareRollout } = require('./prepare-rollout.cjs');

test('prepares a typed single-replica plan without execution or authorization', async (t) => {
  const f = await fixture(t);
  const output = path.join(f.directory, 'rollout');
  const result = await prepareRollout({ root: f.root, trustPath: f.trustPath, now: f.now, output });
  const plan = JSON.parse(fs.readFileSync(path.join(output, 'rollout.json')));
  assert.deepEqual(plan, result.plan);
  assert.equal(plan.status, 'ROLLOUT_PLAN_PREPARED_NOT_AUTHORIZED');
  assert.equal(plan.releaseDecision, 'NO_GO');
  assert.equal(plan.deploymentExecuted, false);
  assert.equal(plan.liveMoney, false);
  assert.equal(plan.payouts, false);
  assert.equal(plan.customerFunds, false);
  assert.ok(plan.blockers.includes('CANONICAL_G3_BLOCKED'));
  assert.equal(
    plan.actions.filter((action) => action.operation === 'RUN_CURRENT_MIGRATOR_ONCE').length,
    1,
  );
  assert.equal(
    plan.actions.some((action) => action.operation === 'SET_APPROVED_TRAFFIC_WEIGHT'),
    false,
  );
  assert.equal(plan.rollback.retainForwardSchema, true);
  assert.equal(plan.rollback.oldMigratorInvocations, 0);
  assert.equal(plan.rollback.automaticMoneyReplay, false);
});
test('only approved weighted topology produces increasing traffic steps', async (t) => {
  const f = await fixture(t);
  f.trust.rollout.topology = {
    mode: 'weighted-canary',
    apiReplicas: 2,
    trafficControllerId: 'approved-synthetic-controller',
  };
  f.trust.rollout.windows = [
    { weightPercent: 10, observationSeconds: 300 },
    { weightPercent: 50, observationSeconds: 600 },
    { weightPercent: 100, observationSeconds: 900 },
  ];
  f.signAll();
  const context = await f.validate();
  const plan = buildPlan(context, await verifyFinalJoin(context));
  assert.deepEqual(
    plan.actions
      .filter((action) => action.operation === 'SET_APPROVED_TRAFFIC_WEIGHT')
      .map((action) => action.percent),
    [10, 50, 100],
  );
  assert.equal(plan.deploymentExecuted, false);
});
test('rejects pretend canary percentages on a single replica', async (t) => {
  const f = await fixture(t);
  f.trust.rollout.windows.unshift({ weightPercent: 10, observationSeconds: 300 });
  f.signAll();
  const context = await f.validate();
  assert.throws(
    () => verifyRollbackAndOperations(context),
    /SINGLE_REPLICA_CANNOT_WEIGHT_TRAFFIC/u,
  );
});
test('requires named migration operator and approved abort thresholds', async (t) => {
  const f = await fixture(t);
  f.trust.rollout.migrationOperatorId = '';
  f.signAll();
  let context = await f.validate();
  assert.throws(() => verifyRollbackAndOperations(context), /NAMED_OPERATORS_REQUIRED/u);
  f.trust.rollout.migrationOperatorId = 'synthetic-operator';
  f.trust.rollout.abort.failedRoleProbes = 1;
  f.signAll();
  context = await f.validate();
  assert.throws(() => verifyRollbackAndOperations(context), /APPROVED_ABORT_THRESHOLDS_REQUIRED/u);
});
test('refuses manifest-supplied commands instead of passing them to a shell', async (t) => {
  const f = await fixture(t);
  f.trust.rollout.command = 'do-not-run';
  f.signAll();
  const context = await f.validate();
  assert.throws(() => verifyRollbackAndOperations(context), /SHAPE_INVALID/u);
});
test('requires rollback compatibility on retained forward schema', async (t) => {
  const f = await fixture(t);
  f.editJson(f.rollbackPath, (report) => {
    report.forwardSchemaSha256 = '1'.repeat(64);
  });
  let context = await f.validate();
  assert.throws(() => verifyRollbackAndOperations(context), /ROLLBACK_COMPATIBILITY_MISMATCH/u);
  f.editJson(f.rollbackPath, (report) => {
    report.forwardSchemaSha256 = f.identity.schemaSha256;
    report.oldMigratorInvocations = 1;
  });
  context = await f.validate();
  assert.throws(() => verifyRollbackAndOperations(context), /ROLLBACK_UNSAFE/u);
});
test('cannot omit rollback financial-history and private-evidence checks', async (t) => {
  const f = await fixture(t);
  f.editJson(f.rollbackPath, (report) => {
    report.cases.pop();
  });
  const context = await f.validate();
  assert.throws(() => verifyRollbackAndOperations(context), /REQUIRED_CASE_MISSING/u);
});
test('refuses production-money effects or private evidence exposure in rollback proof', async (t) => {
  const f = await fixture(t);
  f.editJson(f.rollbackPath, (report) => {
    report.realProviderEgressCount = 1;
    report.reopenedPrivateEvidence = 1;
  });
  const context = await f.validate();
  assert.throws(() => verifyRollbackAndOperations(context), /ROLLBACK_UNSAFE/u);
});
test('refuses output within input and does not overwrite previous rollout files', async (t) => {
  const f = await fixture(t);
  await assert.rejects(
    () =>
      prepareRollout({
        root: f.root,
        trustPath: f.trustPath,
        now: f.now,
        output: path.join(f.root, 'output'),
      }),
    /OUTPUT_WITHIN_SOURCE_REFUSED/u,
  );
  const output = path.join(f.directory, 'rollout');
  await prepareRollout({ root: f.root, trustPath: f.trustPath, now: f.now, output });
  const before = fs.readFileSync(path.join(output, 'rollout.json'));
  await assert.rejects(
    () => prepareRollout({ root: f.root, trustPath: f.trustPath, now: f.now, output }),
    { code: 'EEXIST' },
  );
  assert.deepEqual(fs.readFileSync(path.join(output, 'rollout.json')), before);
});
test('rollout CLI rejects additional arguments without echoing their contents', () => {
  const child = spawnSync(
    process.execPath,
    [path.join(__dirname, 'prepare-rollout.cjs'), '--execute', 'sensitive-path'],
    { encoding: 'utf8' },
  );
  assert.equal(child.status, 1);
  assert.equal(child.stderr.trim(), 'R38_CLI_ARGUMENTS_INVALID');
  assert.equal(child.stdout, '');
});
