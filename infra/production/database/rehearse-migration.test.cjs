'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  args,
  assertStep,
  compareSnapshots,
  upgradeProjection,
  assertOtpCutover,
  snapshotColumn,
  assertLocalDaemon,
  dockerInvocation,
  approvedMigratorImage,
} = require('./rehearse-migration.cjs');
const images = require('./compatibility-images.json');

const goodArgs = [
  '--migrator-image',
  'hsm-migrator:isolated-test',
  '--postgres-image',
  images.include[0].postgres.image,
  '--report',
  'isolated-report.json',
];

test('refuses remote daemons and honors an explicit Docker context over DOCKER_HOST', () => {
  assert.doesNotThrow(() => assertLocalDaemon('unix:///var/run/docker.sock', {}));
  assert.doesNotThrow(() => assertLocalDaemon('npipe:////./pipe/docker_engine', {}));
  assert.throws(() => assertLocalDaemon('ssh://remote', {}), /local Docker/u);
  assert.throws(
    () => assertLocalDaemon('unix:///var/run/docker.sock', { DOCKER_HOST: 'tcp://remote:2376' }),
    /local Docker/u,
  );
  assert.throws(
    () =>
      assertLocalDaemon('ssh://remote', {
        DOCKER_CONTEXT: 'remote',
        DOCKER_HOST: 'unix:///var/run/docker.sock',
      }),
    /local Docker/u,
  );
});

test('a remote named pipe or Unix URL authority cannot masquerade as local Docker', () => {
  for (const endpoint of [
    'npipe:////remote/pipe/docker',
    'unix://remote/socket',
    'unix:///tmp/socket\n',
  ]) {
    assert.throws(() => assertLocalDaemon(endpoint, {}), /local Docker/u);
  }
});

test('every post-inspection Docker call pins the approved endpoint and removes routing overrides', () => {
  const inherited = {
    DOCKER_CONTEXT: 'remote',
    DOCKER_HOST: 'tcp://remote:2376',
    DOCKER_CERT_PATH: '/private',
    DOCKER_TLS_VERIFY: '1',
    PATH: '/tools',
  };
  const endpoint = 'unix:///var/run/docker.sock';
  const invocation = dockerInvocation(['run', 'fixture'], endpoint, inherited);
  assert.deepEqual(invocation.argv, ['--host', endpoint, 'run', 'fixture']);
  assert.deepEqual(invocation.env, { PATH: '/tools', MSYS_NO_PATHCONV: '1' });
  assert.equal(inherited.DOCKER_CONTEXT, 'remote');
  assert.throws(
    () => dockerInvocation(['run', 'fixture'], undefined, inherited),
    /not been verified/u,
  );
  assert.throws(() =>
    dockerInvocation(['run', 'fixture'], 'npipe:////remote/pipe/docker', inherited),
  );
  assert.deepEqual(dockerInvocation(['context', 'inspect'], undefined, inherited).argv, [
    'context',
    'inspect',
  ]);
});

test('migrator provenance binds an immutable local image ID instead of a mutable tag', () => {
  const sourceSha = 'a'.repeat(40);
  const imageId = 'sha256:' + 'b'.repeat(64);
  const valid = {
    Id: imageId,
    Config: { Labels: { 'org.opencontainers.image.revision': sourceSha } },
  };
  assert.equal(approvedMigratorImage(valid, sourceSha), imageId);
  assert.throws(() => approvedMigratorImage({ ...valid, Id: 'hsm-migrator:latest' }, sourceSha));
  assert.throws(() => approvedMigratorImage(valid, 'c'.repeat(40)));
  assert.throws(() => approvedMigratorImage({ Id: imageId }, sourceSha));
});

test('requires a reviewed immutable PostgreSQL candidate and a valid historical boundary', () => {
  for (const candidate of images.include) {
    const parsed = args([...goodArgs.slice(0, 3), candidate.postgres.image, ...goodArgs.slice(4)]);
    assert.equal(parsed.postgres.version, candidate.postgres.version);
    assert.match(parsed.postgresImage, /@sha256:[a-f0-9]{64}$/u);
  }
  for (const image of [
    'postgres:16-alpine',
    'postgres:18-alpine',
    'foreign:18@sha256:' + 'a'.repeat(64),
  ]) {
    assert.throws(() => args([...goodArgs.slice(0, 3), image, ...goodArgs.slice(4)]), /usage/u);
  }
  for (const extra of [
    ['--port', '1'],
    ['--port', '65536'],
    ['--keep-last', '0'],
    ['--keep-last', '-1'],
    ['--port', 'NaN'],
    ['--report', 'duplicate.json'],
    ['--database-url', 'postgresql://not-accepted'],
    ['--port'],
  ])
    assert.throws(() => args([...goodArgs, ...extra]));
});

test('matrix keeps distinct baseline and hosted-family candidates with complete registry provenance', () => {
  assert.deepEqual(
    images.include.map((entry) => [
      entry.postgres.major,
      Number(entry.redis.version.split('.')[0]),
    ]),
    [
      [16, 7],
      [18, 8],
    ],
  );
  for (const candidate of images.include) {
    for (const engine of ['postgres', 'redis']) {
      assert.match(
        candidate[engine].image,
        new RegExp(
          `^${engine}:${candidate[engine].version.replaceAll('.', '\\.')}[^@]+@sha256:[a-f0-9]{64}$`,
          'u',
        ),
      );
      assert.equal(new URL(candidate[engine].registryTagUrl).hostname, 'hub.docker.com');
    }
  }
});

test('does not turn a failed migration, lost row or permitted privilege escalation into COMPLETED', () => {
  assert.throws(() => assertStep('migrate-base-as-migrator', { ok: false }), /invariant failed/u);
  assert.throws(
    () =>
      assertStep('upgrade-to-head-on-representative-data', {
        ok: true,
        preexistingTablesWithChangedRowCounts: ['User'],
        preexistingRowsPreserved: false,
      }),
    /invariant failed/u,
  );
  for (const name of [
    'runtime-negative-truncate-user',
    'runtime-negative-create-table',
    'runtime-negative-read-migration-history',
    'runtime-negative-set-role-migrator',
    'runtime-ledger-update-guard',
    'runtime-ledger-delete',
  ]) {
    assert.throws(() => assertStep(name, { refused: false }), /invariant failed/u);
    assert.doesNotThrow(() => assertStep(name, { refused: true }));
  }
  assert.throws(
    () => assertStep('runtime-negative-migrate-deploy', { refused: true, probeTableCreated: true }),
    /invariant failed/u,
  );
});

function safePrivileges() {
  return {
    applicationTables: 100,
    runtimeTruncateTables: 0,
    runtimeTriggerOrReferencesTables: 0,
    runtimeMigrationHistoryAccess: false,
    runtimeSchemaCreate: false,
    runtimeOwnedRelations: 0,
    databaseCreate: { runtime: false, migrator: false },
    ownsDatabase: { runtime: false, migrator: false },
    roleAttributes: ['hsm_api', 'hsm_migrator'].map((role) => ({
      role,
      super: false,
      createdb: false,
      createrole: false,
      replication: false,
      bypassrls: false,
    })),
    guardedTables: Object.fromEntries(
      ['LedgerAccount', 'LedgerEntry', 'LedgerTransaction'].map((table) => [
        table,
        { update: true, delete: true },
      ]),
    ),
  };
}

test('requires effective role restrictions and immutable ledger account/header/entry guards', () => {
  assert.doesNotThrow(() => assertStep('effective-privileges', safePrivileges()));
  for (const mutate of [
    (p) => {
      p.runtimeTruncateTables = 1;
    },
    (p) => {
      p.runtimeTriggerOrReferencesTables = 1;
    },
    (p) => {
      p.runtimeMigrationHistoryAccess = true;
    },
    (p) => {
      p.databaseCreate.migrator = true;
    },
    (p) => {
      p.ownsDatabase.runtime = true;
    },
    (p) => {
      p.roleAttributes[0].bypassrls = true;
    },
    (p) => {
      p.roleAttributes[1].role = 'hsm_api';
    },
    (p) => {
      p.guardedTables.LedgerAccount.delete = false;
    },
    (p) => {
      delete p.guardedTables.LedgerEntry;
    },
  ]) {
    const privileges = safePrivileges();
    mutate(privileges);
    assert.throws(() => assertStep('effective-privileges', privileges), /invariant failed/u);
  }
});

test('requires a refused retry, unchanged data and successful deliberate forward repair', () => {
  const failure = {
    firstDeployFailed: true,
    retryRefused: true,
    retryCode: 'P3009',
    historyRow: { finished: false, rolledBack: false },
    partialObjectPresent: false,
    rowCountsUnchanged: true,
    rowStatePreserved: true,
  };
  assert.doesNotThrow(() => assertStep('failing-migration-no-automatic-rollback', failure));
  for (const field of [
    'firstDeployFailed',
    'retryRefused',
    'rowCountsUnchanged',
    'rowStatePreserved',
  ])
    assert.throws(
      () => assertStep('failing-migration-no-automatic-rollback', { ...failure, [field]: false }),
      /invariant failed/u,
    );
  assert.throws(
    () =>
      assertStep('failing-migration-no-automatic-rollback', {
        ...failure,
        partialObjectPresent: true,
      }),
    /invariant failed/u,
  );
  assert.throws(
    () => assertStep('forward-repair-resolve-then-redeploy', { resolved: true, redeployOk: false }),
    /invariant failed/u,
  );
});

test('preserves every existing row while allowing intended catalog/audit additions', () => {
  const before = [{ table: 'ServiceCategory', rows: ['{"id":"original","label":"retained"}'] }];
  const after = [
    { table: 'ServiceCategory', rows: [...before[0].rows, '{"id":"added","label":"new"}'] },
  ];
  assert.equal(compareSnapshots(before, after).preserved, true);
  assert.doesNotThrow(() =>
    assertStep('upgrade-to-head-on-representative-data', {
      ok: true,
      preexistingTablesWithChangedRowCounts: ['ServiceCategory'],
      preexistingRowsPreserved: true,
    }),
  );
  assert.equal(
    compareSnapshots(before, [
      { table: 'ServiceCategory', rows: ['{"id":"replacement","label":"retained"}'] },
    ]).preserved,
    false,
  );
});

test('canonical snapshots preserve bigint precision and duplicate-row multiplicity', () => {
  const first = '{"amount":9007199254740992}';
  const adjacent = '{"amount":9007199254740993}';
  assert.equal(
    compareSnapshots(
      [{ table: 'LedgerEntry', rows: [first] }],
      [{ table: 'LedgerEntry', rows: [adjacent] }],
    ).preserved,
    false,
  );
  assert.equal(
    compareSnapshots(
      [{ table: 'Example', rows: [first, first] }],
      [{ table: 'Example', rows: [first] }],
    ).preserved,
    false,
  );
});

test('only the explicit OTP upgrade retires the two designated User columns', () => {
  const pending = [{ migrationName: '20270101093000_otp_only' }];
  const user = {
    table: 'User',
    columns: ['id', 'passwordHash', 'emailVerifiedAt', 'passwordUpdatedAt'],
  };
  const unrelated = { table: 'Other', columns: [...user.columns] };
  const schema = [user, unrelated];
  assert.deepEqual(upgradeProjection(schema, []), { cutover: false, schema });
  const result = upgradeProjection(schema, pending);
  assert.deepEqual(result, {
    cutover: true,
    schema: [{ table: 'User', columns: ['id', 'emailVerifiedAt'] }, unrelated],
  });
  assert.throws(() => upgradeProjection(result.schema, pending));
  assert.throws(() => assertOtpCutover(schema, { VerificationToken: 0 }));
  assert.throws(() => assertOtpCutover(result.schema, { VerificationToken: 1 }));
  assert.throws(() => assertOtpCutover(result.schema, {}));
  assert.doesNotThrow(() => assertOtpCutover(result.schema, { VerificationToken: 0 }));
});

test('OTP upgrade projects historical labels only for the baseline AuditEvent type', () => {
  assert.match(snapshotColumn('AuditEvent', 'type', true), /ELSE "type"::text END AS "type"/u);
  assert.equal(snapshotColumn('AuditEvent', 'type', false), '"type"');
  assert.equal(snapshotColumn('Other', 'type', true), '"type"');
  assert.equal(snapshotColumn('AuditEvent', 'metadata', true), '"metadata"');
  assert.equal(snapshotColumn('Other', 'an"identifier', true), '"an""identifier"');
});

test('only the SYP baseline predicts exact prices and payment configuration revisions', () => {
  for (const table of ['AnnualPlan', 'ShamCashGatewayConfig', 'AnnualPaymentMethod']) {
    assert.equal(snapshotColumn(table, 'version', false, true), '"version" + 1 AS "version"');
    assert.equal(snapshotColumn(table, 'updatedAt', false, true), '"updatedAt"');
    for (const column of ['value', 'version']) {
      assert.equal(snapshotColumn(table, column, true), `"${column}"`);
      assert.equal(snapshotColumn(table, column, false, false), `"${column}"`);
    }
  }
  const plan = snapshotColumn('AnnualPlan', 'value', false, true);
  assert.ok(plan.includes('{"basic":0,"pro":1000000,"pro_plus":1500000,"business":1800000}'));
  assert.match(plan, /"value" - 'annualPriceUsd'/u);
  assert.match(snapshotColumn('ShamCashGatewayConfig', 'value', false, true), /'sypPerUsd'/u);
  assert.match(snapshotColumn('AnnualPaymentMethod', 'value', false, true), /k03-syp-link/u);
  assert.match(snapshotColumn('AnnualPaymentMethod', 'enabled', false, true), /ELSE "enabled"/u);
  for (const table of [
    'AnnualPlanAudit',
    'MoneyPaymentIntent',
    'ShamCashPaymentSubmission',
    'LedgerEntry',
  ]) {
    for (const column of ['version', 'value', 'currency', 'totalMinor', 'amountMinor'])
      assert.equal(snapshotColumn(table, column, false, true), `"${column}"`);
  }
});
