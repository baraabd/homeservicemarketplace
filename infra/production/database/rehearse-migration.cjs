#!/usr/bin/env node
'use strict';
// K03: disposable migration rehearsal with separated identities.
//
// Uses ONLY throwaway local containers and per-run random credentials (never
// printed). Never point this at a shared, staging or production database.
//
//   node infra/production/database/rehearse-migration.cjs \
//     --migrator-image hsm-migrator:k03 --postgres-image REVIEWED_DIGEST \
//     --port 15433 --report out.json
//
// Sequence (each step's observed result is recorded in the JSON report):
//   1. Pinned PostgreSQL 16 or 18 + separated migrator/runtime roles
//   2. the real migrator image deploys all but the last N migrations
//   3. after-first-migrate.sql, then the synthetic dev seed AS THE RUNTIME ROLE
//      (representative rows; proves runtime DML grants suffice)
//   4. compare every original row with the exact expected state after upgrade
//   5. runtime-role negatives: TRUNCATE, DDL, migration history, SET ROLE,
//      migrate deploy; ledger append-only triggers still enforced
//   6. a deliberately failing migration: no automatic rollback, a retry is
//      refused, data is untouched; forward repair via `migrate resolve`
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomBytes, createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { readSource, compareHistory, sourceIdentity } = require('./verify-migration-lineage.cjs');
const images = require('./compatibility-images.json');

const ROOT = path.resolve(__dirname, '../../..');
const MIGRATIONS = path.join(ROOT, 'packages/database/prisma/migrations');

function args(argv) {
  const out = { keepLast: 2, port: 15433 };
  const seen = new Set();
  if (argv.length % 2 !== 0) throw new Error('rehearsal: missing argument value');
  for (let i = 0; i < argv.length; i += 2) {
    const [key, value] = [argv[i], argv[i + 1]];
    if (seen.has(key) || !value || value.startsWith('--'))
      throw new Error('rehearsal: invalid or repeated argument');
    seen.add(key);
    if (key === '--migrator-image') out.image = value;
    else if (key === '--postgres-image') out.postgresImage = value;
    else if (key === '--port') out.port = Number(value);
    else if (key === '--report') out.report = value;
    else if (key === '--keep-last') out.keepLast = Number(value);
    else throw new Error('rehearsal: unknown argument');
  }
  out.postgres = images.include.find(
    (candidate) => candidate.postgres.image === out.postgresImage,
  )?.postgres;
  if (
    !out.image ||
    !out.report ||
    !out.postgres ||
    !Number.isInteger(out.port) ||
    out.port < 1024 ||
    out.port > 65535 ||
    !Number.isInteger(out.keepLast) ||
    out.keepLast < 1
  )
    throw new Error(
      'usage: --migrator-image IMAGE --postgres-image REVIEWED_DIGEST --report FILE [--port N] [--keep-last N]',
    );
  return out;
}

/** Fail the executable rehearsal when an observed boundary fails. This includes
 * the documented CR-K03-05 delete gap: the source declares accounts immutable.
 * A forward-migration fix must land before the real rehearsal can pass.
 */
function assertStep(name, detail) {
  const must = (value) => {
    if (!value) throw new Error(`rehearsal: ${name} invariant failed`);
  };
  if ('ok' in detail) must(detail.ok === true);
  if (
    name.startsWith('runtime-negative-') ||
    ['runtime-ledger-update-guard', 'runtime-ledger-delete'].includes(name)
  )
    must(detail.refused === true);
  if ('probeTableCreated' in detail) must(detail.probeTableCreated === false);
  if (name === 'seed-synthetic-data-as-runtime') must(detail.rows > 0 && detail.nonEmptyTables > 0);
  if (name === 'upgrade-to-head-on-representative-data')
    must(detail.preexistingRowsPreserved === true);
  if (name === 'effective-privileges') {
    must(
      detail.applicationTables > 0 &&
        detail.runtimeTruncateTables === 0 &&
        detail.runtimeTriggerOrReferencesTables === 0 &&
        detail.runtimeMigrationHistoryAccess === false &&
        detail.runtimeSchemaCreate === false &&
        detail.runtimeOwnedRelations === 0,
    );
    for (const role of ['runtime', 'migrator'])
      must(detail.databaseCreate[role] === false && detail.ownsDatabase[role] === false);
    must(Array.isArray(detail.roleAttributes) && detail.roleAttributes.length === 2);
    must(new Set(detail.roleAttributes.map((role) => role.role)).size === 2);
    for (const role of detail.roleAttributes) {
      must(['hsm_api', 'hsm_migrator'].includes(role.role));
      for (const key of ['super', 'createdb', 'createrole', 'replication', 'bypassrls'])
        must(role[key] === false);
    }
    for (const table of ['LedgerAccount', 'LedgerEntry', 'LedgerTransaction'])
      must(
        detail.guardedTables?.[table]?.update === true &&
          detail.guardedTables?.[table]?.delete === true,
      );
  }
  if (name === 'failing-migration-no-automatic-rollback')
    must(
      detail.firstDeployFailed === true &&
        detail.retryRefused === true &&
        detail.retryCode === 'P3009' &&
        detail.historyRow?.finished === false &&
        detail.historyRow?.rolledBack === false &&
        detail.partialObjectPresent === false &&
        detail.rowCountsUnchanged === true &&
        detail.rowStatePreserved === true,
    );
  if (name === 'forward-repair-resolve-then-redeploy')
    must(detail.resolved === true && detail.redeployOk === true);
}

// The OTP migration intentionally retires two columns. Never infer exclusions
// from a diff: every other baseline column remains mandatory, even on User.
const retiredColumns = ['passwordHash', 'passwordUpdatedAt'];
function upgradeProjection(schema, pending) {
  const cutover = pending.some(({ migrationName }) => migrationName === '20270101093000_otp_only');
  if (!cutover) return { schema, cutover };
  const columns = schema.find(({ table }) => table === 'User')?.columns;
  if (!retiredColumns.every((column) => columns?.includes(column)))
    throw new Error('rehearsal: unexpected pre-cutover User schema');
  return {
    cutover,
    schema: schema.map((entry) =>
      entry.table === 'User'
        ? { ...entry, columns: entry.columns.filter((column) => !retiredColumns.includes(column)) }
        : entry,
    ),
  };
}

function assertOtpCutover(schema, counts) {
  const columns = schema.find(({ table }) => table === 'User')?.columns;
  if (
    !columns ||
    retiredColumns.some((column) => columns.includes(column)) ||
    counts.VerificationToken !== 0
  )
    throw new Error('rehearsal: OTP retirement incomplete');
}

// Predict the new values from the seeded catalog, independently of the SQL
// under test. Never project the upgraded data, operator timestamps, historical
// receipts, audit entries or ledger amounts. Preserve all unrelated JSON keys.
function annualBaselineColumn(table, column) {
  if (!['AnnualPlan', 'ShamCashGatewayConfig', 'AnnualPaymentMethod'].includes(table)) return;
  if (column === 'version') return '"version" + 1 AS "version"';
  if (column === 'enabled' && table === 'AnnualPaymentMethod')
    return `CASE WHEN "id" = 'k03-syp-link' THEN false ELSE "enabled" END AS "enabled"`;
  if (column !== 'value') return;
  if (table === 'AnnualPlan')
    return `("value" - 'annualPriceUsd') || jsonb_build_object(
      'version', "version" + 1,
      'annualPriceSyp', ('{"basic":0,"pro":1000000,"pro_plus":1500000,"business":1800000}'::jsonb -> "code"),
      'maxConcurrentActiveJobs', CASE
        WHEN "code" IN ('pro', 'pro_plus') AND "version" = 1 AND "value"->>'maxConcurrentActiveJobs' = '1'
        THEN '3'::jsonb ELSE "value"->'maxConcurrentActiveJobs' END) AS "value"`;
  const payment = `("value" - 'sypPerUsd') || jsonb_build_object('version', "version" + 1)`;
  if (table === 'ShamCashGatewayConfig') return `${payment} AS "value"`;
  return `${payment} || CASE WHEN "id" = 'k03-syp-link'
    THEN '{"enabled":false,"checkoutUrl":""}'::jsonb ELSE '{}'::jsonb END AS "value"`;
}

function snapshotColumn(table, column, beforeCutover, beforeAnnualSyp = false) {
  if (beforeAnnualSyp) {
    const expected = annualBaselineColumn(table, column);
    if (expected) return expected;
  }
  if (beforeCutover && table === 'AuditEvent' && column === 'type')
    return `CASE "type"::text
      WHEN 'PASSWORD_CHANGED' THEN 'CREDENTIAL_CHANGED'
      WHEN 'PASSWORD_RESET_REQUESTED' THEN 'CREDENTIAL_REISSUE_REQUESTED'
      WHEN 'PASSWORD_RESET_COMPLETED' THEN 'CREDENTIAL_REISSUED'
      ELSE "type"::text END AS "type"`;
  return `"${column.replaceAll('"', '""')}"`;
}

/** PostgreSQL produces each row as canonical jsonb TEXT. Keep those strings
 * opaque so bigint/decimal values never round through JavaScript Number. Every
 * original row must remain; a migration may add rows or new columns. */
function compareSnapshots(before, after) {
  const missing = [];
  const byTable = new Map(after.map((entry) => [entry.table, entry.rows]));
  for (const entry of before) {
    const available = new Map();
    for (const row of byTable.get(entry.table) || [])
      available.set(row, (available.get(row) || 0) + 1);
    let missingRows = 0;
    for (const row of entry.rows) {
      const count = available.get(row) || 0;
      if (count === 0) missingRows += 1;
      else available.set(row, count - 1);
    }
    if (missingRows > 0) missing.push({ table: entry.table, missingRows });
  }
  const digest = (snapshot) => createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');
  return {
    preserved: missing.length === 0,
    comparedTables: before.length,
    comparedRows: before.reduce((total, entry) => total + entry.rows.length, 0),
    beforeSha256: digest(before),
    afterSha256: digest(after),
    missing,
  };
}

function assertLocalDaemon(contextEndpoint, env = process.env) {
  const endpoint = env.DOCKER_CONTEXT ? contextEndpoint : env.DOCKER_HOST || contextEndpoint;
  if (
    typeof endpoint !== 'string' ||
    /[\r\n\0]/u.test(endpoint) ||
    !(
      /^unix:\/\/\/[^\s]+$/u.test(endpoint) ||
      /^npipe:\/\/\/\/\.\/pipe\/[a-zA-Z0-9_.-]+$/iu.test(endpoint)
    )
  )
    throw new Error('rehearsal: a local Docker daemon is required');
  return endpoint;
}

function dockerInvocation(argv, endpoint, inheritedEnv = process.env) {
  const env = { ...inheritedEnv, MSYS_NO_PATHCONV: '1' };
  if (endpoint === undefined) {
    if (argv[0] !== 'context' || argv[1] !== 'inspect')
      throw new Error('rehearsal: Docker endpoint has not been verified');
    return { argv, env };
  }
  assertLocalDaemon(endpoint, {});
  for (const key of ['DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_TLS_VERIFY', 'DOCKER_CERT_PATH'])
    delete env[key];
  return { argv: ['--host', endpoint, ...argv], env };
}

function approvedMigratorImage(image, sourceSha) {
  if (
    !/^sha256:[a-f0-9]{64}$/u.test(image?.Id ?? '') ||
    !/^[a-f0-9]{40}$/u.test(sourceSha) ||
    image?.Config?.Labels?.['org.opencontainers.image.revision'] !== sourceSha
  )
    throw new Error('rehearsal: migrator source or image identity mismatch');
  return image.Id;
}

function dockerCommand(argv, { allowFail = false, input, endpoint } = {}) {
  const invocation = dockerInvocation(argv, endpoint);
  const result = spawnSync('docker', invocation.argv, {
    encoding: 'utf8',
    input,
    maxBuffer: 16 * 1024 * 1024,
    windowsHide: true,
    env: invocation.env,
  });
  const ok = !result.error && result.status === 0;
  if (!ok && !allowFail) throw new Error(`rehearsal: docker ${argv[0]} failed`);
  return { ok, status: result.status, stdout: result.stdout || '', stderr: result.stderr || '' };
}

function main() {
  const opts = args(process.argv.slice(2));
  const endpoint = assertLocalDaemon(
    JSON.parse(
      dockerCommand(['context', 'inspect', '--format', '{{json .Endpoints.docker.Host}}']).stdout,
    ),
  );
  const docker = (argv, options = {}) => dockerCommand(argv, { ...options, endpoint });
  const run = randomBytes(12).toString('hex');
  const names = { net: `hsm-k03-rehearsal-${run}`, pg: `hsm-k03-pg-${run}` };
  const secret = () => randomBytes(18).toString('hex');
  const pw = { admin: secret(), migrator: secret(), runtime: secret() };
  const db = 'hsm_rehearsal';
  const sourceSha = sourceIdentity();
  const source = readSource();
  if (!/^[a-f0-9]{40}$/u.test(sourceSha) || opts.keepLast >= source.migrations.length)
    throw new Error('rehearsal: source or historical boundary invalid');
  const created = { network: false, postgres: false };
  const report = {
    run,
    sourceSha,
    sourceManifestSha256: source.manifestSha256,
    postgresImage: opts.postgresImage,
    startedAt: new Date().toISOString(),
    steps: [],
    scope: 'disposable-synthetic-data-only',
    existingDataCompatibility: 'NOT_RUN',
    restoreVerified: false,
    productionAcceptance: 'BLOCKED_PENDING_EXISTING_DATA_AND_HOSTED_EVIDENCE',
  };
  const step = (name, detail) => {
    report.steps.push({ name, ...detail });
    console.log(`${name}: ${JSON.stringify(detail)}`);
    assertStep(name, detail);
  };
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'hsm-k03-migrations-'));
  const dsn = (role, host) =>
    `postgresql://${role}:${pw[role === 'hsm_migrator' ? 'migrator' : 'runtime']}@${host}/${db}?schema=public`;
  const psql = (role, sql, { allowFail = false } = {}) => {
    const password =
      role === 'postgres' ? pw.admin : pw[role === 'hsm_migrator' ? 'migrator' : 'runtime'];
    return docker(
      [
        'exec',
        '-i',
        '-e',
        `PGPASSWORD=${password}`,
        names.pg,
        'psql',
        '-X',
        '-q',
        '-t',
        '-A',
        '-h',
        '127.0.0.1',
        '-U',
        role,
        '-d',
        role === 'postgres' && sql.startsWith('--admin-db') ? 'postgres' : db,
        '-v',
        'ON_ERROR_STOP=1',
      ],
      { allowFail, input: sql },
    );
  };
  const migrate = (
    dir,
    role = 'hsm_migrator',
    command = ['node_modules/.bin/prisma', 'migrate', 'deploy'],
  ) =>
    docker(
      [
        'run',
        '--pull',
        'never',
        '--rm',
        '--network',
        names.net,
        '--read-only',
        '--cap-drop=ALL',
        '--security-opt=no-new-privileges:true',
        '--tmpfs',
        '/tmp:rw,noexec,nosuid,size=64m',
        '-e',
        `DATABASE_URL=${dsn(role, `${names.pg}:5432`)}`,
        '-e',
        'CHECKPOINT_DISABLE=1',
        '-v',
        `${dir.replaceAll('\\', '/')}:/migrate/prisma/migrations:ro`,
        opts.image,
        ...command,
      ],
      { allowFail: true },
    );
  const counts = () =>
    Object.fromEntries(
      psql(
        'postgres',
        `SELECT table_name || '=' || (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from public.%I', table_name), false, true, '')))[1]::text
         FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
          AND table_name <> '_prisma_migrations' ORDER BY 1;`,
      )
        .stdout.trim()
        .split('\n')
        .filter(Boolean)
        .map((line) => {
          const [name, value] = line.split('=');
          return [name, Number(value)];
        }),
    );
  const snapshotSchema = () =>
    JSON.parse(
      psql(
        'postgres',
        `
    SELECT COALESCE(json_agg(json_build_object('table', t.table_name, 'columns',
      (SELECT json_agg(column_name ORDER BY ordinal_position) FROM information_schema.columns c
       WHERE c.table_schema = 'public' AND c.table_name = t.table_name)) ORDER BY t.table_name), '[]'::json)
    FROM information_schema.tables t WHERE t.table_schema = 'public' AND t.table_type = 'BASE TABLE'
      AND t.table_name <> '_prisma_migrations';`,
      ).stdout.trim(),
    );
  const snapshot = (schema, beforeCutover = false, beforeAnnualSyp = false) => {
    const identifier = (value) => `"${value.replaceAll('"', '""')}"`;
    const literal = (value) => `'${value.replaceAll("'", "''")}'`;
    const sql = schema
      .map(
        (entry) => `SELECT json_build_object('table', ${literal(entry.table)}, 'rows',
      COALESCE((SELECT json_agg(to_jsonb(state_row)::text ORDER BY to_jsonb(state_row)::text)
      FROM (SELECT ${entry.columns.map((column) => snapshotColumn(entry.table, column, beforeCutover, beforeAnnualSyp)).join(',')} FROM public.${identifier(entry.table)}) state_row), '[]'::json));`,
      )
      .join('\n');
    return psql(
      'postgres',
      `BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;\n${sql}\nCOMMIT;`,
    )
      .stdout.trim()
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line));
  };
  const copyMigrations = (target, dropLast, extra) => {
    fs.mkdirSync(target, { recursive: true });
    const all = fs
      .readdirSync(MIGRATIONS)
      .filter((n) => /^\d{14}_/u.test(n))
      .sort();
    const chosen = all.slice(0, all.length - dropLast);
    for (const name of chosen)
      fs.cpSync(path.join(MIGRATIONS, name), path.join(target, name), { recursive: true });
    fs.copyFileSync(
      path.join(MIGRATIONS, 'migration_lock.toml'),
      path.join(target, 'migration_lock.toml'),
    );
    if (extra) {
      fs.mkdirSync(path.join(target, extra.name));
      fs.writeFileSync(path.join(target, extra.name, 'migration.sql'), extra.sql);
    }
    return { total: all.length, applied: chosen.length, last: chosen.at(-1) };
  };

  const checkLineage = (directory, name) => {
    const observation = JSON.parse(
      psql(
        'postgres',
        fs.readFileSync(path.join(__dirname, 'migration-lineage.sql'), 'utf8'),
      ).stdout.trim(),
    );
    const evidence = compareHistory(readSource(directory), observation, opts.postgres.major);
    step(name, { ok: evidence.status === 'MIGRATION_LINEAGE_VERIFIED', evidence });
  };

  // after-first-migrate.sql as the MIGRATOR (idempotent; rerun after every deploy).
  const afterMigrate = () =>
    docker(
      [
        'exec',
        '-i',
        '-e',
        `PGPASSWORD=${pw.migrator}`,
        names.pg,
        'psql',
        '-X',
        '-q',
        '-h',
        '127.0.0.1',
        '-U',
        'hsm_migrator',
        '-d',
        db,
        '-v',
        'app_schema=public',
        '-v',
        'runtime=hsm_api',
        '-f',
        '-',
      ],
      { input: fs.readFileSync(path.join(__dirname, 'after-first-migrate.sql'), 'utf8') },
    );

  try {
    const migrator = JSON.parse(
      docker(['image', 'inspect', opts.image, '--format', '{{json .}}']).stdout,
    );
    // Subsequent runs use the inspected image ID, never the mutable input tag.
    opts.image = approvedMigratorImage(migrator, sourceSha);
    report.migratorImageId = opts.image;
    docker(['network', 'create', names.net]);
    created.network = true;
    docker([
      'run',
      '-d',
      '--name',
      names.pg,
      '--network',
      names.net,
      '-e',
      `POSTGRES_PASSWORD=${pw.admin}`,
      '-p',
      `127.0.0.1:${opts.port}:5432`,
      '--tmpfs',
      `${opts.postgres.dataMount}:rw,nosuid,size=1024m`,
      opts.postgresImage,
    ]);
    created.postgres = true;
    for (
      let i = 0;
      i < 60 && !psql('postgres', '--admin-db\nSELECT 1;', { allowFail: true }).ok;
      i += 1
    )
      spawnSync(process.execPath, ['-e', 'setTimeout(()=>{},1000)']);
    const version = psql('postgres', '--admin-db\nSHOW server_version;').stdout.trim();
    if (version.split(' ')[0] !== opts.postgres.version)
      throw new Error('rehearsal: actual PostgreSQL version differs from pinned candidate');
    psql(
      'postgres',
      `--admin-db
      CREATE ROLE hsm_migrator LOGIN PASSWORD '${pw.migrator}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
      CREATE ROLE hsm_api LOGIN PASSWORD '${pw.runtime}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
      CREATE DATABASE ${db};`,
    );
    const bootstrap = docker(
      [
        'exec',
        '-i',
        '-e',
        `PGPASSWORD=${pw.admin}`,
        names.pg,
        'psql',
        '-X',
        '-q',
        '-h',
        '127.0.0.1',
        '-U',
        'postgres',
        '-d',
        db,
        '-v',
        `app_db=${db}`,
        '-v',
        'app_schema=public',
        '-v',
        'migrator=hsm_migrator',
        '-v',
        'runtime=hsm_api',
        '-f',
        '-',
      ],
      { input: fs.readFileSync(path.join(__dirname, 'bootstrap-roles.sql'), 'utf8') },
    );
    step('bootstrap-roles', { postgres: version, ok: bootstrap.ok });

    const base = copyMigrations(path.join(scratch, 'base'), opts.keepLast);
    const first = migrate(path.join(scratch, 'base'));
    step('migrate-base-as-migrator', {
      ok: first.ok,
      applied: base.applied,
      of: base.total,
      last: base.last,
    });
    if (!first.ok) throw new Error('base migration failed');
    checkLineage(path.join(scratch, 'base'), 'base-migration-lineage');
    const after = afterMigrate();
    step('after-first-migrate-as-migrator', { ok: after.ok });

    const seed = spawnSync(process.execPath, [path.join(ROOT, 'packages/database/dist/seed.js')], {
      cwd: path.join(ROOT, 'packages/database'),
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
      env: {
        ...process.env,
        NODE_ENV: 'development',
        DATABASE_URL: dsn('hsm_api', `127.0.0.1:${opts.port}`),
      },
    });
    const seeded = counts();
    step('seed-synthetic-data-as-runtime', {
      ok: seed.status === 0,
      nonEmptyTables: Object.values(seeded).filter((n) => n > 0).length,
      rows: Object.values(seeded).reduce((a, b) => a + b, 0),
    });
    if (seed.status !== 0) throw new Error(`seed failed: ${(seed.stderr || '').slice(-600)}`);
    // A real ledger row, written by the runtime role, so the guards have a target.
    psql(
      'hsm_api',
      `INSERT INTO "LedgerAccount" ("id","key","ownerType","currency") VALUES ('k03-rehearsal','k03:rehearsal','PLATFORM','SAR');`,
    );
    const pending = source.migrations.slice(base.applied);
    const { schema: baselineSchema, cutover } = upgradeProjection(snapshotSchema(), pending);
    const annualSyp = pending.some(
      ({ migrationName }) => migrationName === '20270102030000_annual_syp',
    );
    if (cutover) {
      psql(
        'hsm_api',
        `INSERT INTO "AuditEvent" ("id", "type", "metadata")
        VALUES ('k03-credential', 'PASSWORD_CHANGED', '{}'::jsonb);`,
      );
    }
    if (annualSyp) {
      // The old link cannot safely receive a number in different units. Also
      // verify that the unrelated destination data survives the upgrade.
      psql(
        'hsm_api',
        `INSERT INTO "AnnualPaymentMethod" (id, "countryCode", version, enabled, value)
        VALUES ('k03-syp-link', 'SY', 4, true, '{
          "id":"k03-syp-link","countryCode":"SY","version":4,"enabled":true,
          "kind":"LINK","recipientLabel":"rehearsal","sypPerUsd":13000,
          "checkoutUrl":"https://example.invalid/pay?amount={amount}"
        }'::jsonb);`,
      );
    }
    const baselineData = snapshot(baselineSchema, cutover, annualSyp);
    // Add a disposable, unusable proof outside the preserved row set. The
    // cutover must remove it. Any proof from the original seed still fails
    // the comparison, so no seeded data is silently ignored.
    if (cutover) {
      psql(
        'hsm_api',
        `INSERT INTO "VerificationToken" ("id", "userId", "purpose", "tokenHash", "expiresAt")
        SELECT 'k03-expired', "id", 'LOGIN_OTP', 'unusable', CURRENT_TIMESTAMP FROM "User" LIMIT 1;`,
      );
    }
    const beforeUpgrade = counts();
    if (cutover && beforeUpgrade.VerificationToken !== 1)
      throw new Error('rehearsal: invalid pre-cutover proof fixture');

    const head = copyMigrations(path.join(scratch, 'head'), 0);
    const upgrade = migrate(path.join(scratch, 'head'));
    if (!upgrade.ok) throw new Error('rehearsal: upgrade migration failed');
    const afterUpgrade = counts();
    if (cutover) assertOtpCutover(snapshotSchema(), afterUpgrade);
    const preservation = compareSnapshots(baselineData, snapshot(baselineSchema));
    const changed = Object.entries(beforeUpgrade)
      .filter(([t, n]) => afterUpgrade[t] !== n)
      .map(([t]) => t);
    step('upgrade-to-head-on-representative-data', {
      ok: upgrade.ok,
      applied: head.applied,
      last: head.last,
      preexistingTablesWithChangedRowCounts: changed,
      preexistingRowsPreserved: preservation.preserved,
      preservation,
      newTables: Object.keys(afterUpgrade).filter((t) => !(t in beforeUpgrade)).length,
    });
    checkLineage(path.join(scratch, 'head'), 'head-migration-lineage');
    step('after-upgrade-privileges-as-migrator', { ok: afterMigrate().ok });

    const denied = (sql) => {
      const r = psql('hsm_api', sql, { allowFail: true });
      return { refused: !r.ok, reason: (r.stderr.match(/ERROR:\s+([^\n]+)/u) || [])[1] || null };
    };
    step('runtime-negative-truncate-ledger', denied('TRUNCATE "LedgerAccount";'));
    step('runtime-negative-truncate-user', denied('TRUNCATE "User";'));
    step('runtime-negative-create-table', denied('CREATE TABLE k03_probe (id int);'));
    step('runtime-negative-alter-table', denied('ALTER TABLE "User" ADD COLUMN k03_probe int;'));
    step('runtime-negative-create-schema', denied('CREATE SCHEMA k03_probe;'));
    step(
      'runtime-negative-read-migration-history',
      denied('SELECT count(*) FROM "_prisma_migrations";'),
    );
    step('runtime-negative-write-migration-history', denied(`DELETE FROM "_prisma_migrations";`));
    step('runtime-negative-set-role-migrator', denied('SET ROLE hsm_migrator;'));
    step(
      'runtime-ledger-update-guard',
      denied(`UPDATE "LedgerAccount" SET "key" = 'tampered' WHERE "id" = 'k03-rehearsal';`),
    );
    step(
      'runtime-ledger-delete',
      denied(`DELETE FROM "LedgerAccount" WHERE "id" = 'k03-rehearsal';`),
    );
    const privileges = psql(
      'postgres',
      `
      SELECT json_build_object(
        'applicationTables', (SELECT count(*) FROM pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relkind IN ('r','p')),
        'runtimeTruncateTables', (SELECT count(*) FROM pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relkind IN ('r','p') AND has_table_privilege('hsm_api', c.oid, 'TRUNCATE')),
        'runtimeTriggerOrReferencesTables', (SELECT count(*) FROM pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relkind IN ('r','p') AND (has_table_privilege('hsm_api', c.oid, 'TRIGGER') OR has_table_privilege('hsm_api', c.oid, 'REFERENCES'))),
        'runtimeMigrationHistoryAccess', has_table_privilege('hsm_api', 'public._prisma_migrations', 'SELECT,INSERT,UPDATE,DELETE'),
        'runtimeSchemaCreate', has_schema_privilege('hsm_api', 'public', 'CREATE'),
        'databaseCreate', json_build_object('runtime', has_database_privilege('hsm_api', '${db}', 'CREATE'), 'migrator', has_database_privilege('hsm_migrator', '${db}', 'CREATE')),
        'ownsDatabase', json_build_object('runtime', (SELECT datdba = 'hsm_api'::regrole FROM pg_database WHERE datname='${db}'), 'migrator', (SELECT datdba = 'hsm_migrator'::regrole FROM pg_database WHERE datname='${db}')),
        'runtimeOwnedRelations', (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relowner='hsm_api'::regrole),
        'roleAttributes', (SELECT json_agg(json_build_object('role', rolname, 'super', rolsuper, 'createdb', rolcreatedb, 'createrole', rolcreaterole, 'replication', rolreplication, 'bypassrls', rolbypassrls)) FROM pg_roles WHERE rolname IN ('hsm_api','hsm_migrator')),
        'userTriggers', (SELECT count(*) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid WHERE NOT t.tgisinternal AND c.relnamespace='public'::regnamespace),
        'truncateTriggers', (SELECT count(*) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid WHERE NOT t.tgisinternal AND c.relnamespace='public'::regnamespace AND (t.tgtype & 32) <> 0),
        -- Which row operations each trigger-guarded table covers (tgtype bits: 8 DELETE, 16 UPDATE).
        'guardedTables', (SELECT json_object_agg(relname, json_build_object('update', u, 'delete', d) ORDER BY relname) FROM (
            SELECT c.relname, bool_or((t.tgtype & 16) <> 0) AS u, bool_or((t.tgtype & 8) <> 0) AS d
              FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
             WHERE NOT t.tgisinternal AND c.relnamespace='public'::regnamespace GROUP BY c.relname) g)
      );`,
    ).stdout.trim();
    step('effective-privileges', JSON.parse(privileges));

    const runtimeMigrate = copyMigrations(path.join(scratch, 'runtime-migrate'), 0, {
      name: '20991231000000_k03_runtime_migrate_probe',
      sql: 'CREATE TABLE "K03RuntimeMigrateProbe" ("id" INTEGER);\n',
    });
    const rm = migrate(path.join(scratch, 'runtime-migrate'), 'hsm_api');
    const rmTable = psql(
      'postgres',
      `SELECT to_regclass('public."K03RuntimeMigrateProbe"') IS NOT NULL;`,
    ).stdout.trim();
    step('runtime-negative-migrate-deploy', {
      refused: !rm.ok,
      probeTableCreated: rmTable === 't',
      applied: runtimeMigrate.applied + 1,
    });

    const failingName = '20991231000001_k03_rehearsal_failure';
    copyMigrations(path.join(scratch, 'failing'), 0, {
      name: failingName,
      sql: 'CREATE TABLE "K03FailureProbe" ("id" INTEGER);\nSELECT 1 / 0;\n',
    });
    const beforeFailure = counts();
    const failureSchema = snapshotSchema();
    const failureData = snapshot(failureSchema);
    const fail1 = migrate(path.join(scratch, 'failing'));
    const fail2 = migrate(path.join(scratch, 'failing'));
    const afterFailure = counts();
    const history = psql(
      'postgres',
      `SELECT json_build_object('finished', finished_at IS NOT NULL, 'rolledBack', rolled_back_at IS NOT NULL) FROM "_prisma_migrations" WHERE migration_name = '${failingName}';`,
    ).stdout.trim();
    step('failing-migration-no-automatic-rollback', {
      firstDeployFailed: !fail1.ok,
      retryRefused: !fail2.ok,
      retryCode: (fail2.stdout + fail2.stderr).match(/P3\d{3}/u)?.[0] ?? null,
      historyRow: history ? JSON.parse(history) : null,
      partialObjectPresent:
        psql(
          'postgres',
          `SELECT to_regclass('public."K03FailureProbe"') IS NOT NULL;`,
        ).stdout.trim() === 't',
      rowCountsUnchanged:
        JSON.stringify(beforeFailure) ===
        JSON.stringify(
          Object.fromEntries(Object.entries(afterFailure).filter(([t]) => t in beforeFailure)),
        ),
      rowStatePreserved: compareSnapshots(failureData, snapshot(failureSchema)).preserved,
    });
    const resolve = migrate(path.join(scratch, 'failing'), 'hsm_migrator', [
      'node_modules/.bin/prisma',
      'migrate',
      'resolve',
      '--rolled-back',
      failingName,
    ]);
    const healthy = migrate(path.join(scratch, 'head'));
    step('forward-repair-resolve-then-redeploy', { resolved: resolve.ok, redeployOk: healthy.ok });
    report.result = 'COMPLETED';
  } catch (error) {
    report.result = 'FAILED';
    report.error = error.message.replaceAll(/[a-f0-9]{36}/gu, '<redacted>');
    process.exitCode = 1;
  } finally {
    if (created.postgres) docker(['rm', '-f', '-v', names.pg], { allowFail: true });
    if (created.network) docker(['network', 'rm', names.net], { allowFail: true });
    fs.rmSync(scratch, { recursive: true, force: true });
    report.finishedAt = new Date().toISOString();
    fs.writeFileSync(opts.report, `${JSON.stringify(report, null, 2)}\n`);
  }
}

if (require.main === module) main();

module.exports = {
  args,
  assertStep,
  compareSnapshots,
  upgradeProjection,
  assertOtpCutover,
  snapshotColumn,
  assertLocalDaemon,
  dockerInvocation,
  approvedMigratorImage,
};
