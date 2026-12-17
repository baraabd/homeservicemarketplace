'use strict';

const { spawnSync } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const { ROOT } = require('../runtime/toolchain.cjs');
const { assertLocalDevelopmentTarget } = require('./review-runtime.cjs');
const { connectionDiagnostic } = require('./postgres-doctor.cjs');

const DATABASE = path.join(ROOT, 'packages/database');

class DatabaseProblem extends Error {}

// Prisma deploy applies ALL pending migrations. Never use this shortcut to
// apply other schema changes, initialize an empty DB or repair failed history.
async function assertOnlyPending(client, migration, prerequisite) {
  let rows;
  try {
    rows = await client.$queryRaw`
      SELECT migration_name AS name, finished_at IS NULL AS unfinished
      FROM "_prisma_migrations" WHERE rolled_back_at IS NULL
    `;
  } catch {
    throw new DatabaseProblem(
      'PostgreSQL migration history is unreadable. Check the selected database and schema.',
    );
  }
  if (rows.some((row) => row.unfinished))
    throw new DatabaseProblem(
      'PostgreSQL migration history contains an unfinished migration. Check Prisma migrate status.',
    );
  const applied = new Set(rows.map((row) => row.name));
  if (
    applied.has(migration) ||
    (prerequisite && applied.has(prerequisite.migration) && !(await prerequisite.probe(client)))
  )
    throw new DatabaseProblem(
      'A migration is recorded but its database check failed. Inspect the database and schema for drift.',
    );
  const dirs = await fs.readdir(path.join(DATABASE, 'prisma/migrations'), { withFileTypes: true });
  const names = new Set(dirs.filter((dir) => dir.isDirectory()).map((dir) => dir.name));
  const pending = [...names].filter((name) => !applied.has(name));
  if (
    !applied.size ||
    applied.size !== rows.length ||
    [...applied].some((name) => !names.has(name)) ||
    !pending.includes(migration) ||
    pending.some((name) => name !== migration && name !== prerequisite?.migration)
  )
    throw new DatabaseProblem(
      'Expected only ' +
        migration +
        (prerequisite ? ' and optionally its prerequisite ' + prerequisite.migration : '') +
        ' to be pending. Review Prisma migrate status and the API database before deploying.',
    );
  return pending.sort().join(', ');
}

function deploy(databaseUrl) {
  // Use the exact API database, including apps/api/.env.local overrides.
  // Never send the URL as an argument or copy storage keys to Prisma.
  const env = { DATABASE_URL: databaseUrl, CHECKPOINT_DISABLE: '1' };
  for (const [name, value] of Object.entries(process.env)) {
    if (
      /^(path|systemroot|windir|temp|tmp|tmpdir|home|userprofile|localappdata|appdata|comspec)$/iu.test(
        name,
      )
    )
      env[name] = value;
  }
  const result = spawnSync(
    process.execPath,
    [
      path.join(DATABASE, 'node_modules/prisma/build/index.js'),
      'migrate',
      'deploy',
      '--schema',
      path.join(DATABASE, 'prisma/schema.prisma'),
    ],
    { cwd: DATABASE, env, windowsHide: true, stdio: 'pipe' },
  );
  if (result.error || result.status !== 0)
    throw new DatabaseProblem(
      'Prisma migrate deploy failed. Inspect migration status and local database permissions before retrying.',
    );
}

async function checkLocalMigration(
  client,
  settings,
  { migration, prerequisite, probe, label, command, code },
  { apply = false, log = console.log, migrate = deploy } = {},
) {
  assertLocalDevelopmentTarget(settings);
  const target = new URL(settings.DATABASE_URL);
  if ([...target.searchParams.keys()].some((key) => /^port$/iu.test(key)))
    throw new DatabaseProblem(
      'PostgreSQL configuration. Specify the port in the URL authority instead of a query option.',
    );
  if (target.searchParams.getAll('schema').length > 1)
    throw new DatabaseProblem('PostgreSQL configuration. Specify a single schema.');
  try {
    await client.$connect();
    const database =
      target.pathname === '/homeservicemarketplace' ? 'homeservicemarketplace' : 'custom database';
    const schema =
      (target.searchParams.get('schema') || 'public') === 'public' ? 'public' : 'custom schema';
    log(
      'PASS PostgreSQL connected to ' +
        target.hostname +
        ':' +
        (target.port || '5432') +
        ' (' +
        database +
        ', ' +
        schema +
        ')',
    );
    if (!(await probe(client))) {
      const pending = await assertOnlyPending(client, migration, prerequisite);
      if (!apply)
        throw new DatabaseProblem(
          `${code ? code + '. ' : ''}${label} is missing. Pending: ${pending}. Run ${command}.`,
        );
      log('Applying ' + pending + ' to local PostgreSQL.');
      await client.$disconnect();
      await migrate(settings.DATABASE_URL);
      await client.$connect();
      if (!(await probe(client)))
        throw new DatabaseProblem(
          label + ' is still missing after migration. Check the selected schema.',
        );
    }
    log('PASS ' + label + ' verified.');
  } catch (error) {
    if (error instanceof DatabaseProblem) throw error;
    throw new DatabaseProblem(
      'PostgreSQL. ' + connectionDiagnostic(error) + ' Run node scripts/dev/postgres-doctor.cjs',
    );
  }
}

module.exports = { checkLocalMigration, DatabaseProblem };
