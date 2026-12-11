'use strict';

// Invoke only in the dedicated disposable PostgreSQL CI job. Absence of that
// service is an error, never a skipped test or invented recovery evidence.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { digest } = require('./validate-recovery-set.cjs');
const { SCHEMA_SQL, provenanceSql, sql: recoverySql } = require('./rehearse-rollback.cjs');

const id = process.env.R36_PG_CONTAINER_ID;
assert.equal(process.env.R36_POSTGRES_PROOF, '1', 'explicit disposable PostgreSQL proof required');
assert.match(id || '', /^[a-f0-9]{64}$/u, 'exact disposable service container ID required');
function docker(args) {
  const result = spawnSync('docker', ['--context', 'default', ...args], {
    encoding: 'utf8',
    timeout: 30000,
    maxBuffer: 8 * 1024 * 1024,
  });
  if (result.status !== 0 || result.error)
    throw new Error('Disposable PostgreSQL operation failed; diagnostic contents withheld');
  return result.stdout.trim();
}
const container = JSON.parse(docker(['container', 'inspect', id]))[0];
assert.equal(container.Id, id);
assert.equal(container.Config.Labels['io.hsm.r36-disposable'], 'true');
assert.ok(container.Config.Env.includes('POSTGRES_DB=r36_recovery_ci'));
assert.equal(container.State.Running, true);
function sql(query) {
  // Exercise the production executor under hostile inherited libpq defaults,
  // rather than another copy of its command. These are disposable CI values.
  return recoverySql(
    (...args) =>
      docker([
        args[0],
        '--env',
        'PGHOSTADDR=203.0.113.1',
        '--env',
        'PGSERVICE=r36_unapproved',
        '--env',
        'PGOPTIONS=-c search_path=r36_unapproved',
        '--env',
        'PGCLIENTENCODING=LATIN1',
        ...args.slice(1),
      ]),
    { target: { containers: { postgres: { id } }, database: { name: 'r36_recovery_ci' } } },
    query,
  );
}
const markerCountSql = `SELECT json_build_array(
 (SELECT count(*) FROM "User" WHERE id LIKE 'r36_%'),
 (SELECT count(*) FROM "MoneyReconciliationException" WHERE id LIKE 'r36_%'),
 (SELECT count(*) FROM "MoneyReconciliationWindow" WHERE id LIKE 'r36_%'),
 (SELECT count(*) FROM "MoneyReconciliationDecision" WHERE id LIKE 'r36_%'));`;

test('real forward PostgreSQL schema enforces legacy and matching-decision transitions without persisted fixtures', () => {
  const before = JSON.parse(sql(SCHEMA_SQL));
  assert.equal(before.database, 'r36_recovery_ci');
  assert.ok(
    before.history.some(
      (migration) =>
        migration.migration_name === '20261024120000_g3_financial_integration' &&
        migration.finished_at,
    ),
  );
  assert.ok(
    before.catalog.functions.some((entry) => entry[0] === 'money_reconciliation_exception_guard'),
  );
  assert.deepEqual(JSON.parse(sql(provenanceSql('1'.repeat(32)))), {
    provenance: 'PASS',
    transaction: 'ROLLED_BACK',
  });
  assert.deepEqual(JSON.parse(sql(markerCountSql)), [0, 0, 0, 0]);
  const after = JSON.parse(sql(SCHEMA_SQL));
  assert.equal(digest(after.history), digest(before.history));
  assert.equal(digest(after.catalog), digest(before.catalog));
});

test('real guard rehearsal fails if immutable-decision trigger is disabled and leaves no fixtures', () => {
  sql('ALTER TABLE "MoneyReconciliationDecision" DISABLE TRIGGER g3_decision_immutable;');
  try {
    assert.throws(() => sql(provenanceSql('2'.repeat(32))), /PostgreSQL operation failed/u);
    assert.deepEqual(JSON.parse(sql(markerCountSql)), [0, 0, 0, 0]);
  } finally {
    sql('ALTER TABLE "MoneyReconciliationDecision" ENABLE TRIGGER g3_decision_immutable;');
  }
  assert.deepEqual(JSON.parse(sql(provenanceSql('3'.repeat(32)))), {
    provenance: 'PASS',
    transaction: 'ROLLED_BACK',
  });
});
