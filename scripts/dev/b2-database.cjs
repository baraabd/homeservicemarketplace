'use strict';

const { spawnSync } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { ROOT } = require('../runtime/toolchain.cjs');
const { assertLocalDevelopmentTarget } = require('./review-runtime.cjs');
const { connectionDiagnostic } = require('./postgres-doctor.cjs');

const MIGRATION = '20261213180000_b2_object_version';
const DATABASE = path.join(ROOT, 'packages/database');

class DatabaseProblem extends Error {}

async function readVersionTable(client) {
  try {
    await client.b2ObjectVersion.findUnique({
      where: { keyHash: randomBytes(32).toString('hex') },
    });
    return true;
  } catch (error) {
    if (error?.code === 'P2021') return false;
    if (error?.code === 'P2022')
      throw new DatabaseProblem(
        'PostgreSQL P2022. B2ObjectVersion columns differ from the Prisma schema. Check migration history.',
      );
    throw error;
  }
}

// Prisma deploy applies ALL pending migrations. Never use this shortcut to
// apply other schema changes, initialize an empty DB or repair failed history.
async function assertOnlyB2Pending(client) {
  let rows;
  try {
    rows = await client.$queryRaw`
      SELECT migration_name AS name, finished_at IS NULL AS unfinished
      FROM "_prisma_migrations" WHERE rolled_back_at IS NULL
    `;
  } catch {
    throw new DatabaseProblem(
      'PostgreSQL P2021. B2ObjectVersion is missing and migration history is unreadable. Check the selected database and schema.',
    );
  }
  if (rows.some((row) => row.unfinished))
    throw new DatabaseProblem(
      'PostgreSQL migration history contains an unfinished migration. Check Prisma migrate status.',
    );
  const applied = new Set(rows.map((row) => row.name));
  if (applied.has(MIGRATION))
    throw new DatabaseProblem(
      'PostgreSQL P2021. B2 migration is recorded but B2ObjectVersion is missing. Check the database and schema for drift.',
    );
  const dirs = await fs.readdir(path.join(DATABASE, 'prisma/migrations'), { withFileTypes: true });
  const pending = dirs.filter((dir) => dir.isDirectory() && !applied.has(dir.name));
  if (pending.length !== 1 || pending[0].name !== MIGRATION)
    throw new DatabaseProblem(
      'PostgreSQL P2021. B2ObjectVersion is missing. Review all pending migrations in docs/development/backblaze-b2.md before deploying.',
    );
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

async function checkDatabase(
  client,
  settings,
  { apply = false, log = console.log, migrate = deploy } = {},
) {
  assertLocalDevelopmentTarget(settings);
  const target = new URL(settings.DATABASE_URL);
  if (target.searchParams.has('port'))
    throw new DatabaseProblem(
      'PostgreSQL configuration. Specify the port in the URL authority instead of a query option.',
    );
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
    if (!(await readVersionTable(client))) {
      await assertOnlyB2Pending(client);
      if (!apply)
        throw new DatabaseProblem(
          'PostgreSQL P2021. B2ObjectVersion is missing. Only ' +
            MIGRATION +
            ' is pending. Run pnpm b2:migrate.',
        );
      log('Applying ' + MIGRATION + ' to local PostgreSQL.');
      await client.$disconnect();
      migrate(settings.DATABASE_URL);
      await client.$connect();
      if (!(await readVersionTable(client)))
        throw new DatabaseProblem(
          'PostgreSQL P2021. B2ObjectVersion is still missing after migration. Check the selected schema.',
        );
    }
    log('PASS B2ObjectVersion is readable.');
  } catch (error) {
    if (error instanceof DatabaseProblem) throw error;
    throw new DatabaseProblem(
      'PostgreSQL. ' + connectionDiagnostic(error) + ' Run node scripts/dev/postgres-doctor.cjs',
    );
  }
}

module.exports = { checkDatabase, DatabaseProblem };
