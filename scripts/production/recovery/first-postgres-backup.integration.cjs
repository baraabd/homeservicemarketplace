#!/usr/bin/env node
'use strict';

// CI-only synthetic fixture. Never point this setup at an existing user database.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { main } = require('./first-postgres-backup.cjs');

const FIXTURE_DB = 'hsm_preservation_fixture';
const LABEL = 'hsm.backup-test';
const DATA_SQL = `SELECT json_build_object(
  'rows', (SELECT count(*) FROM backup_fixture),
  'fingerprint', (SELECT md5(string_agg(id::text || ':' || amount::text || ':' || note || ':' || encode(payload, 'hex'), '|' ORDER BY id)) FROM backup_fixture),
  'sequence', (SELECT last_value::text FROM backup_fixture_id_seq),
  'viewRows', (SELECT count(*) FROM backup_fixture_view)
);`;

function docker(args) {
  return execFileSync('docker', args, {
    encoding: 'utf8',
    timeout: 60_000,
    maxBuffer: 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function query(container, database, sql) {
  return docker([
    'exec',
    '--env',
    'PGPASSWORD=ci-preservation-fixture-only',
    container,
    'psql',
    '-XAt',
    '--no-password',
    '-v',
    'ON_ERROR_STOP=1',
    '-h',
    '127.0.0.1',
    '-U',
    'postgres',
    '-d',
    database,
    '-c',
    sql,
  ]);
}

async function run() {
  const sourceId = process.env.HSM_BACKUP_FIXTURE_CONTAINER;
  const expectedImage = process.env.HSM_BACKUP_FIXTURE_IMAGE;
  const root = process.env.RUNNER_TEMP;
  assert.equal(process.env.CI, 'true', 'Fixture requires an isolated CI runner');
  assert.equal(process.env.HSM_BACKUP_CI_FIXTURE, '1');
  assert.match(sourceId || '', /^[a-f0-9]{64}$/u);
  assert.match(expectedImage || '', /^postgres:[a-z0-9.-]+@sha256:[a-f0-9]{64}$/u);
  assert.ok(root && path.isAbsolute(root));
  const source = JSON.parse(docker(['inspect', sourceId, '--format', '{{json .}}']));
  assert.equal(source.Config.Labels[LABEL], 'fixture');
  assert.equal(source.Config.Image, expectedImage);
  assert.ok(source.Config.Env.includes(`POSTGRES_DB=${FIXTURE_DB}`));
  assert.equal(source.State.Running, true);

  // Avoid accepting the image's temporary initialization server as final readiness.
  let ready = false;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      ready = query(sourceId, FIXTURE_DB, 'SELECT current_database();') === FIXTURE_DB;
    } catch {
      ready = false;
    }
    if (ready) break;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  assert.equal(ready, true, 'Fixture final PostgreSQL server did not start');
  query(
    sourceId,
    FIXTURE_DB,
    `
    CREATE TABLE backup_fixture (
      id bigserial PRIMARY KEY, amount numeric(38,0) NOT NULL,
      note text NOT NULL, payload bytea NOT NULL
    );
    INSERT INTO backup_fixture (amount, note, payload) VALUES
      (900719925474099312345, 'نسخة اختبار مستقلة', decode('0001feff1020', 'hex')),
      (-123456789012345678901, 'Literal newline' || chr(10) || 'and unicode ✓', decode(repeat('00ff', 32768), 'hex'));
    CREATE VIEW backup_fixture_view AS SELECT id, amount, note FROM backup_fixture;
  `,
  );
  const before = JSON.parse(query(sourceId, FIXTURE_DB, DATA_SQL));
  const sourceVersion = query(sourceId, FIXTURE_DB, 'SHOW server_version;');
  const result = await main([
    '--container',
    sourceId,
    '--database',
    FIXTURE_DB,
    '--out',
    path.join(root, 'hsm-preservation-fixture'),
    '--verify-restore',
  ]);
  const manifest = JSON.parse(fs.readFileSync(result.manifest, 'utf8'));
  assert.equal(manifest.status, 'DATABASE_COPY_RESTORE_CHECK_PASSED');
  assert.equal(manifest.restore.status, 'RESTORE_SUCCEEDED_WITHOUT_OWNER_OR_ACL');
  assert.equal(manifest.restore.ownershipAndAclRestored, false);
  assert.equal(manifest.applicationPreservation, 'PARTIAL_DATABASE_ONLY');
  assert.ok(result.bytes > 128);
  assert.match(result.sha256, /^[a-f0-9]{64}$/u);

  const restored = JSON.parse(
    query(manifest.restore.containerId, manifest.restore.database, DATA_SQL),
  );
  const after = JSON.parse(query(sourceId, FIXTURE_DB, DATA_SQL));
  assert.deepEqual(
    restored,
    before,
    'Restored rows, exact amounts, binary data, sequence and view differ',
  );
  assert.deepEqual(after, before, 'Backup changed source fixture contents');
  const target = JSON.parse(
    docker(['inspect', manifest.restore.containerId, '--format', '{{json .}}']),
  );
  assert.equal(target.HostConfig.NetworkMode, 'none');
  assert.deepEqual(target.HostConfig.PortBindings || {}, {});
  assert.equal(target.Image, source.Image);
  assert.equal(target.Config.Labels['hsm.purpose'], 'local-backup-restore-check');
  const sourceMounts = new Set(source.Mounts.flatMap((mount) => [mount.Name, mount.Source]));
  assert.ok(
    target.Mounts.every(
      (mount) =>
        mount.Type === 'volume' && !sourceMounts.has(mount.Name) && !sourceMounts.has(mount.Source),
    ),
  );
  const evidence = {
    schemaVersion: 1,
    observedAt: new Date().toISOString(),
    sourceSha: process.env.HSM_SOURCE_SHA,
    sourceImage: expectedImage,
    sourceVersion,
    sourceImageId: source.Image,
    decision: 'SYNTHETIC_DATABASE_COPY_RESTORE_VERIFIED',
    rowsAndTypesPreserved: true,
    sourceContentsUnchanged: true,
    independentMounts: true,
    noNetworkOrPublishedPorts: true,
    archiveBytes: result.bytes,
    archiveSha256: result.sha256,
    databaseOnly: true,
    ownershipAndAclRestored: false,
    ownerDataBackedUp: false,
    hostedRecoveryAccepted: false,
    productionAccepted: false,
  };
  assert.match(evidence.sourceSha || '', /^[a-f0-9]{40}$/u);
  const evidenceDir = path.join(root, 'hsm-preservation-evidence');
  fs.mkdirSync(evidenceDir, { recursive: false, mode: 0o700 });
  fs.writeFileSync(
    path.join(evidenceDir, 'verification.json'),
    `${JSON.stringify(evidence, null, 2)}\n`,
    { flag: 'wx', mode: 0o600 },
  );
  // Only metadata is published. Dumps and restored containers remain on this
  // ephemeral runner and are not uploaded or treated as backups of owner data.
  console.log('PASS synthetic PostgreSQL copy and independent isolated restore');
}

run().catch(() => {
  console.error('FAIL synthetic PostgreSQL preservation fixture; no backup acceptance');
  process.exitCode = 1;
});
