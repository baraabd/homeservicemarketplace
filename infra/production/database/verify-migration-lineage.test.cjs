'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { test } = require('node:test');
const { readSource, compareHistory } = require('./verify-migration-lineage.cjs');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hsm-lineage-test-'));
  t.after(() => fs.rmSync(root, { force: true, recursive: true }));
  fs.writeFileSync(path.join(root, 'migration_lock.toml'), 'provider = "postgresql"\n');
  for (const [name, sql] of [
    ['20260101000000_first', 'CREATE TABLE first (id integer);\n'],
    ['20260102000000_second', 'CREATE TABLE second (id integer);\n'],
  ]) {
    fs.mkdirSync(path.join(root, name));
    fs.writeFileSync(path.join(root, name, 'migration.sql'), sql);
  }
  const source = readSource(root);
  const observation = {
    schemaVersion: 1,
    serverVersionNum: 180007,
    observedAt: '2026-12-11T08:00:00.000000Z',
    migrations: source.migrations.map((migration, index) => ({
      id: `00000000-0000-0000-0000-${String(index + 1).padStart(12, '0')}`,
      ...migration,
      startedAt: '2026-12-11T07:00:00.000000Z',
      finishedAt: '2026-12-11T07:00:01.000000Z',
      rolledBackAt: null,
      appliedStepsCount: 1,
    })),
  };
  return { root, source, observation };
}

test('binds every source name and byte checksum to a completed history row', (t) => {
  const { root, source, observation } = fixture(t);
  const result = compareHistory(source, observation, 18);
  assert.equal(result.status, 'MIGRATION_LINEAGE_VERIFIED');
  assert.equal(result.completedCount, 2);
  assert.deepEqual(
    result.migrations.map(({ migrationName, checksum }) => ({ migrationName, checksum })),
    source.migrations,
  );
  assert.equal(
    source.migrations[0].checksum,
    createHash('sha256')
      .update(fs.readFileSync(path.join(root, source.migrations[0].migrationName, 'migration.sql')))
      .digest('hex'),
  );
  assert.equal(result.existingDataCompatibility, 'NOT_EVALUATED');
  assert.equal(result.hostedAcceptance, 'NOT_RUN');
  assert.equal(result.restoreVerified, false);
});

test('supports the declared PostgreSQL 16 baseline but never equates different major versions', (t) => {
  const { source, observation } = fixture(t);
  observation.serverVersionNum = 160016;
  assert.equal(compareHistory(source, observation, 16).serverVersionNum, 160016);
  assert.throws(() => compareHistory(source, observation, 18), /POSTGRES_VERSION_MISMATCH/u);
  assert.throws(() => compareHistory(source, observation, 17), /UNSUPPORTED_POSTGRES_MAJOR/u);
});

test('rejects same-count substitution instead of accepting an aggregate count', (t) => {
  const { source, observation } = fixture(t);
  observation.migrations[1].migrationName = '20260103000000_foreign';
  assert.throws(() => compareHistory(source, observation, 18), /UNKNOWN_MIGRATION/u);
});

for (const [name, mutate, code] of [
  [
    'modified SQL',
    (o) => {
      o.migrations[0].checksum = 'a'.repeat(64);
    },
    'MIGRATION_CHECKSUM_MISMATCH',
  ],
  [
    'missing migration',
    (o) => {
      o.migrations.pop();
    },
    'MISSING_COMPLETED_MIGRATION',
  ],
  [
    'unfinished migration',
    (o) => {
      o.migrations[0].finishedAt = null;
    },
    'UNFINISHED_OR_INVALID_MIGRATION',
  ],
  [
    'future completion',
    (o) => {
      o.migrations[0].finishedAt = '2027-01-01T00:00:00Z';
    },
    'UNFINISHED_OR_INVALID_MIGRATION',
  ],
  [
    'completion before start',
    (o) => {
      o.migrations[0].finishedAt = '2026-12-10T00:00:00Z';
    },
    'UNFINISHED_OR_INVALID_MIGRATION',
  ],
  [
    'unexecuted resolved marker',
    (o) => {
      o.migrations[0].appliedStepsCount = 0;
    },
    'MIGRATION_EXECUTION_NOT_RECORDED',
  ],
  [
    'invalid step count',
    (o) => {
      o.migrations[0].appliedStepsCount = -1;
    },
    'APPLIED_STEPS_INVALID',
  ],
  [
    'duplicate row ID',
    (o) => {
      o.migrations[1].id = o.migrations[0].id;
    },
    'HISTORY_ID_INVALID_OR_DUPLICATED',
  ],
  [
    'ambiguous successful attempts',
    (o) => {
      o.migrations.push({ ...o.migrations[0], id: '00000000-0000-0000-0000-000000000003' });
    },
    'DUPLICATE_COMPLETED_MIGRATION',
  ],
  [
    'logs unexpectedly exported',
    (o) => {
      o.migrations[0].logs = 'private diagnostics';
    },
    'HISTORY_ROW_SHAPE_INVALID',
  ],
  [
    'unknown header field',
    (o) => {
      o.databaseUrl = 'postgresql://do-not-log';
    },
    'OBSERVATION_SHAPE_INVALID',
  ],
  [
    'invalid observed timestamp',
    (o) => {
      o.observedAt = 'later';
    },
    'OBSERVATION_HEADER_INVALID',
  ],
  [
    'completed and rolled back',
    (o) => {
      o.migrations[0].rolledBackAt = o.migrations[0].finishedAt;
    },
    'ROLLED_BACK_STATE_INVALID',
  ],
]) {
  test(`rejects ${name}`, (t) => {
    const { source, observation } = fixture(t);
    mutate(observation);
    assert.throws(() => compareHistory(source, observation, 18), new RegExp(code, 'u'));
  });
}

test('a known rolled-back attempt needs an exact-checksum, later completed retry', (t) => {
  const { source, observation } = fixture(t);
  const attempt = {
    ...observation.migrations[0],
    id: '00000000-0000-0000-0000-000000000003',
    startedAt: '2026-12-11T06:00:00Z',
    finishedAt: null,
    rolledBackAt: '2026-12-11T06:01:00Z',
    appliedStepsCount: 0,
  };
  observation.migrations.push(attempt);
  assert.equal(compareHistory(source, observation, 18).rolledBackAttemptCount, 1);
  attempt.rolledBackAt = '2026-12-11T07:30:00Z';
  assert.throws(
    () => compareHistory(source, observation, 18),
    /ROLLED_BACK_ATTEMPT_AFTER_COMPLETION/u,
  );
  observation.migrations.shift();
  assert.throws(() => compareHistory(source, observation, 18), /MISSING_COMPLETED_MIGRATION/u);
});

test('a resolved foreign migration is still an unapproved lineage change', (t) => {
  const { source, observation } = fixture(t);
  observation.migrations.push({
    ...observation.migrations[0],
    id: '00000000-0000-0000-0000-000000000003',
    migrationName: '20991231000001_unknown',
    finishedAt: null,
    rolledBackAt: '2026-12-11T07:00:01Z',
  });
  assert.throws(() => compareHistory(source, observation, 18), /UNKNOWN_MIGRATION/u);
});

test('rejects symlinks, malformed source entries and altered SQL bytes', (t) => {
  const { root, source, observation } = fixture(t);
  const sql = path.join(root, source.migrations[0].migrationName, 'migration.sql');
  fs.appendFileSync(sql, '-- changed after acceptance\n');
  assert.throws(
    () => compareHistory(readSource(root), observation, 18),
    /MIGRATION_CHECKSUM_MISMATCH/u,
  );
  const external = fs.mkdtempSync(path.join(os.tmpdir(), 'hsm-lineage-external-'));
  t.after(() => fs.rmSync(external, { force: true, recursive: true }));
  const saved = path.join(external, 'migration.sql');
  fs.renameSync(sql, saved);
  fs.symlinkSync(saved, sql);
  assert.throws(() => readSource(root), /REGULAR_BOUNDED_FILE_REQUIRED/u);
  fs.unlinkSync(sql);
  fs.renameSync(saved, sql);
  fs.mkdirSync(path.join(root, 'bad-name'));
  assert.throws(() => readSource(root), /UNEXPECTED_SOURCE_ENTRY/u);
});

test('rejects duplicate or non-PostgreSQL provider declarations', (t) => {
  const { root } = fixture(t);
  for (const lock of ['provider = "sqlite"', 'provider = "postgresql"\nprovider = "sqlite"']) {
    fs.writeFileSync(path.join(root, 'migration_lock.toml'), lock);
    assert.throws(() => readSource(root), /POSTGRESQL_LOCK_REQUIRED/u);
  }
});

test('never follows a file replaced with a symlink between inspection and reading', (t) => {
  const { root, source } = fixture(t);
  const sql = path.join(root, source.migrations[0].migrationName, 'migration.sql');
  const external = fs.mkdtempSync(path.join(os.tmpdir(), 'hsm-lineage-race-'));
  t.after(() => fs.rmSync(external, { force: true, recursive: true }));
  const other = path.join(external, 'external.sql');
  fs.writeFileSync(other, 'SELECT 314159;');
  const original = fs.lstatSync;
  let replaced = false;
  t.mock.method(fs, 'lstatSync', (filename, ...args) => {
    const result = original(filename, ...args);
    if (filename === sql && !replaced) {
      replaced = true;
      fs.unlinkSync(sql);
      fs.symlinkSync(other, sql);
    }
    return result;
  });
  assert.throws(() => readSource(root), /SOURCE_FILE_CHANGED|REGULAR_BOUNDED_FILE_REQUIRED/u);
});

test('refuses a source file that grows during its bounded descriptor read', (t) => {
  const { root, source } = fixture(t);
  const sql = path.join(root, source.migrations[0].migrationName, 'migration.sql');
  const originalOpen = fs.openSync;
  const originalRead = fs.readSync;
  let target;
  let changed = false;
  t.mock.method(fs, 'openSync', (filename, ...args) => {
    const fd = originalOpen(filename, ...args);
    if (filename === sql) target = fd;
    return fd;
  });
  t.mock.method(fs, 'readSync', (fd, ...args) => {
    const bytes = originalRead(fd, ...args);
    if (fd === target && !changed) {
      changed = true;
      fs.appendFileSync(sql, '-- concurrently changed\n');
    }
    return bytes;
  });
  assert.throws(() => readSource(root), /SOURCE_FILE_CHANGED/u);
});

test('source checksum is exact, including line endings', (t) => {
  const { root, source } = fixture(t);
  const sql = path.join(root, source.migrations[0].migrationName, 'migration.sql');
  fs.writeFileSync(sql, fs.readFileSync(sql, 'utf8').replaceAll('\n', '\r\n'));
  assert.notEqual(readSource(root).manifestSha256, source.manifestSha256);
});

test('CLI refuses a database URL and sanitizes malformed observation diagnostics', (t) => {
  const { root } = fixture(t);
  const marker = 'private-operator-marker';
  const filename = path.join(root, `${marker}.json`);
  fs.writeFileSync(filename, `{"${marker}":`);
  const run = (args) =>
    spawnSync(process.execPath, [path.join(__dirname, 'verify-migration-lineage.cjs'), ...args], {
      encoding: 'utf8',
    });
  const malformed = run(['--observed', filename, '--expected-major', '18']);
  assert.equal(malformed.status, 1);
  assert.equal(malformed.stdout, '');
  assert.ok(!malformed.stderr.includes(marker));
  const network = run(['--database-url', `postgresql://${marker}`]);
  assert.equal(network.status, 1);
  assert.ok(!network.stderr.includes(marker));
});

test('repository SQL export is read-only and omits credentials, application rows and Prisma logs', () => {
  const sql = fs
    .readFileSync(path.join(__dirname, 'migration-lineage.sql'), 'utf8')
    .replaceAll(/--[^\n]*/gu, '');
  assert.match(sql, /BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;/u);
  assert.match(sql, /FROM public\._prisma_migrations/u);
  assert.doesNotMatch(
    sql,
    /\b(?:INSERT|UPDATE|DELETE|TRUNCATE|ALTER|DROP|CREATE|GRANT|REVOKE|logs|current_database|session_user)\b/iu,
  );
});
