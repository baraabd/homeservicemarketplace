#!/usr/bin/env node
'use strict';

// Offline comparison only: this process never connects to a database. Export
// history with migration-lineage.sql in a read-only transaction, then compare
// it with this checkout. Matching history is not a backup or data acceptance.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '../../..');
const MIGRATIONS = path.join(ROOT, 'packages/database/prisma/migrations');
const NAME = /^\d{14}_[A-Za-z0-9][A-Za-z0-9_]*$/u;
const HASH = /^[a-f0-9]{64}$/u;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const sha256 = (value) => createHash('sha256').update(value).digest('hex');

function requireCondition(condition, code) {
  if (!condition) throw new Error(`migration-lineage: ${code}`);
}

function exactKeys(value, keys, code) {
  requireCondition(
    value !== null &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      Object.keys(value).sort().join(',') === [...keys].sort().join(','),
    code,
  );
}

function readRegularFile(filename) {
  let fd;
  try {
    fd = fs.openSync(
      filename,
      fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0),
    );
  } catch (error) {
    if (error.code === 'ELOOP')
      throw new Error('migration-lineage: REGULAR_BOUNDED_FILE_REQUIRED', { cause: error });
    throw error;
  }
  try {
    // Check and read the same descriptor. A pathname swap cannot redirect the
    // read, and a bounded loop also rejects growth after the initial fstat.
    const before = fs.fstatSync(fd, { bigint: true });
    const named = fs.lstatSync(filename, { bigint: true });
    requireCondition(
      before.isFile() &&
        named.isFile() &&
        before.size <= BigInt(MAX_FILE_BYTES) &&
        before.dev === named.dev &&
        before.ino === named.ino,
      'REGULAR_BOUNDED_FILE_REQUIRED',
    );
    const chunks = [];
    let length = 0;
    while (length <= MAX_FILE_BYTES) {
      const buffer = Buffer.alloc(Math.min(65536, MAX_FILE_BYTES + 1 - length));
      const count = fs.readSync(fd, buffer, 0, buffer.length, length);
      if (count === 0) break;
      chunks.push(buffer.subarray(0, count));
      length += count;
    }
    requireCondition(length <= MAX_FILE_BYTES, 'REGULAR_BOUNDED_FILE_REQUIRED');
    const after = fs.fstatSync(fd, { bigint: true });
    const current = fs.lstatSync(filename, { bigint: true });
    requireCondition(
      current.isFile() &&
        current.dev === before.dev &&
        current.ino === before.ino &&
        after.size === before.size &&
        BigInt(length) === before.size &&
        after.mtimeNs === before.mtimeNs &&
        after.ctimeNs === before.ctimeNs,
      'SOURCE_FILE_CHANGED',
    );
    return Buffer.concat(chunks, length);
  } finally {
    fs.closeSync(fd);
  }
}

function readSource(directory = MIGRATIONS) {
  requireCondition(fs.lstatSync(directory).isDirectory(), 'SOURCE_DIRECTORY_REQUIRED');
  const lock = readRegularFile(path.join(directory, 'migration_lock.toml'));
  const settings = lock
    .toString('utf8')
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));
  requireCondition(
    settings.length === 1 && /^provider\s*=\s*"postgresql"$/u.test(settings[0]),
    'POSTGRESQL_LOCK_REQUIRED',
  );
  const migrations = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === 'migration_lock.toml') continue;
    requireCondition(entry.isDirectory() && NAME.test(entry.name), 'UNEXPECTED_SOURCE_ENTRY');
    const files = fs.readdirSync(path.join(directory, entry.name));
    requireCondition(
      files.length === 1 && files[0] === 'migration.sql',
      'UNEXPECTED_MIGRATION_CONTENT',
    );
    const bytes = readRegularFile(path.join(directory, entry.name, 'migration.sql'));
    requireCondition(bytes.length > 0, 'EMPTY_MIGRATION');
    migrations.push({ migrationName: entry.name, checksum: sha256(bytes) });
  }
  migrations.sort((a, b) => a.migrationName.localeCompare(b.migrationName, 'en'));
  requireCondition(
    migrations.length > 0 && migrations.length <= 4000,
    'SOURCE_MIGRATION_COUNT_INVALID',
  );
  const body = { schemaVersion: 1, provider: 'postgresql', lockChecksum: sha256(lock), migrations };
  return { ...body, manifestSha256: sha256(JSON.stringify(body)) };
}

function timestamp(value) {
  return (
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|\+00:00)$/u.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 19) === value.slice(0, 19)
  );
}

function compareHistory(source, observation, expectedMajor) {
  requireCondition([16, 18].includes(expectedMajor), 'UNSUPPORTED_POSTGRES_MAJOR');
  exactKeys(
    observation,
    ['schemaVersion', 'serverVersionNum', 'observedAt', 'migrations'],
    'OBSERVATION_SHAPE_INVALID',
  );
  requireCondition(
    observation.schemaVersion === 1 && timestamp(observation.observedAt),
    'OBSERVATION_HEADER_INVALID',
  );
  requireCondition(
    Number.isInteger(observation.serverVersionNum) &&
      Math.floor(observation.serverVersionNum / 10000) === expectedMajor,
    'POSTGRES_VERSION_MISMATCH',
  );
  requireCondition(
    Array.isArray(observation.migrations) && observation.migrations.length <= 8000,
    'OBSERVATION_MIGRATION_COUNT_INVALID',
  );
  const expected = new Map(
    source.migrations.map((migration) => [migration.migrationName, migration.checksum]),
  );
  requireCondition(
    expected.size === source.migrations.length && expected.size > 0,
    'SOURCE_NAMES_INVALID',
  );
  const ids = new Set();
  const completed = new Map();
  const rolledBack = [];
  for (const row of observation.migrations) {
    exactKeys(
      row,
      [
        'id',
        'migrationName',
        'checksum',
        'startedAt',
        'finishedAt',
        'rolledBackAt',
        'appliedStepsCount',
      ],
      'HISTORY_ROW_SHAPE_INVALID',
    );
    requireCondition(
      typeof row.id === 'string' && UUID.test(row.id) && !ids.has(row.id),
      'HISTORY_ID_INVALID_OR_DUPLICATED',
    );
    ids.add(row.id);
    requireCondition(
      typeof row.migrationName === 'string' && NAME.test(row.migrationName),
      'MIGRATION_NAME_INVALID',
    );
    requireCondition(expected.has(row.migrationName), 'UNKNOWN_MIGRATION');
    requireCondition(
      typeof row.checksum === 'string' && HASH.test(row.checksum),
      'CHECKSUM_INVALID',
    );
    requireCondition(
      row.checksum === expected.get(row.migrationName),
      'MIGRATION_CHECKSUM_MISMATCH',
    );
    requireCondition(
      timestamp(row.startedAt) && Date.parse(row.startedAt) <= Date.parse(observation.observedAt),
      'START_TIMESTAMP_INVALID',
    );
    requireCondition(
      Number.isInteger(row.appliedStepsCount) && row.appliedStepsCount >= 0,
      'APPLIED_STEPS_INVALID',
    );
    if (row.rolledBackAt !== null) {
      requireCondition(
        row.finishedAt === null &&
          timestamp(row.rolledBackAt) &&
          Date.parse(row.rolledBackAt) >= Date.parse(row.startedAt) &&
          Date.parse(row.rolledBackAt) <= Date.parse(observation.observedAt),
        'ROLLED_BACK_STATE_INVALID',
      );
      rolledBack.push({
        migrationName: row.migrationName,
        startedAt: row.startedAt,
        rolledBackAt: row.rolledBackAt,
      });
      continue;
    }
    requireCondition(
      timestamp(row.finishedAt) &&
        Date.parse(row.finishedAt) >= Date.parse(row.startedAt) &&
        Date.parse(row.finishedAt) <= Date.parse(observation.observedAt),
      'UNFINISHED_OR_INVALID_MIGRATION',
    );
    // migrate resolve --applied records no executed steps. It needs a separately
    // reviewed baseline; a resolved marker must not masquerade as this rehearsal.
    requireCondition(row.appliedStepsCount > 0, 'MIGRATION_EXECUTION_NOT_RECORDED');
    requireCondition(!completed.has(row.migrationName), 'DUPLICATE_COMPLETED_MIGRATION');
    completed.set(row.migrationName, row);
  }
  requireCondition(completed.size === expected.size, 'MISSING_COMPLETED_MIGRATION');
  for (const attempt of rolledBack) {
    requireCondition(
      Date.parse(attempt.rolledBackAt) <=
        Date.parse(completed.get(attempt.migrationName).startedAt),
      'ROLLED_BACK_ATTEMPT_AFTER_COMPLETION',
    );
  }
  const ordered = [...observation.migrations].sort((a, b) => a.id.localeCompare(b.id, 'en'));
  return {
    schemaVersion: 1,
    status: 'MIGRATION_LINEAGE_VERIFIED',
    scope: 'source-files-and-exported-history-only',
    sourceManifestSha256: source.manifestSha256,
    observedHistorySha256: sha256(JSON.stringify(ordered)),
    observedAt: observation.observedAt,
    serverVersionNum: observation.serverVersionNum,
    completedCount: completed.size,
    rolledBackAttemptCount: rolledBack.length,
    migrations: source.migrations.map(({ migrationName, checksum }) => ({
      migrationName,
      checksum,
      completedAt: completed.get(migrationName).finishedAt,
      appliedStepsCount: completed.get(migrationName).appliedStepsCount,
    })),
    existingDataCompatibility: 'NOT_EVALUATED',
    restoreVerified: false,
    hostedAcceptance: 'NOT_RUN',
  };
}

function sourceIdentity() {
  const git = (...args) =>
    execFileSync('git', args, {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  const sourceSha = git('rev-parse', 'HEAD');
  requireCondition(/^[a-f0-9]{40}$/u.test(sourceSha), 'SOURCE_SHA_INVALID');
  requireCondition(
    git(
      'status',
      '--porcelain',
      '--untracked-files=all',
      '--',
      'packages/database/prisma/migrations',
    ) === '',
    'UNCOMMITTED_MIGRATIONS',
  );
  return sourceSha;
}

function cli(argv) {
  if (argv.length === 1 && argv[0] === '--source') {
    return { sourceSha: sourceIdentity(), ...readSource() };
  }
  requireCondition(
    argv.length === 4 &&
      argv[0] === '--observed' &&
      argv[2] === '--expected-major' &&
      /^(16|18)$/u.test(argv[3]),
    'USAGE: --source OR --observed FILE --expected-major 16|18',
  );
  const sourceSha = sourceIdentity();
  const observed = JSON.parse(readRegularFile(path.resolve(argv[1])).toString('utf8'));
  return { sourceSha, ...compareHistory(readSource(), observed, Number(argv[3])) };
}

if (require.main === module) {
  try {
    process.stdout.write(`${JSON.stringify(cli(process.argv.slice(2)), null, 2)}\n`);
  } catch (error) {
    // Malformed input, file errors and git output must not echo operator paths,
    // SQL logs, connection strings or untrusted observation fields.
    const message = error.message.startsWith('migration-lineage:')
      ? error.message
      : 'migration-lineage: INPUT_OR_SOURCE_UNAVAILABLE';
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  }
}

module.exports = { readSource, compareHistory, sourceIdentity, cli };
