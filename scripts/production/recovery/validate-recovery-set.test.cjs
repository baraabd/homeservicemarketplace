'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { generateKeyPairSync, randomBytes, sign } = require('node:crypto');
const {
  canonical,
  digest,
  validateRecoverySet,
  readVerifiedFile,
  verifyArtifacts,
  verifyAuthorization,
} = require('./validate-recovery-set.cjs');
const { configFingerprint, publicWebConfig } = require('../security-app/web-build-identity.cjs');

const NOW = Date.parse('2026-12-11T12:00:00.000Z');
const hex = (digit) => digit.repeat(64);
const sessionBody = (actor) => ({
  id: `fixture-${actor}`,
  status: 'ACTIVE',
  roles: [actor === 'seeker' ? 'customer' : actor],
});
const reconciliationBody = (kind) => ({
  exception: { id: `fixture-${kind}`, kind: 'TIMING_DIFFERENCE' },
  provenance: { source: 'AUTHORITATIVE_PERSISTENCE', cache: 'NO_STORE' },
});
function fixture(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hsm-r36-test-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const webEnvironment = {
    VITE_API_URL: 'https://api.recovery.example.test',
    VITE_AUTH_COOKIE_PREFIX: 'r36',
    VITE_PROVIDER_ONBOARDING_V2: 'true',
    VITE_STRIPE_SANDBOX_ENABLED: 'false',
  };
  const history = [
    {
      id: 'm1',
      migration_name: '20261024120000_g3_financial_integration',
      checksum: hex('d'),
      started_at: '2026-10-24T12:00:00',
      finished_at: '2026-10-24T12:00:01',
      rolled_back_at: null,
      applied_steps_count: 1,
      logs: null,
    },
  ];
  const catalog = {
    functions: [['money_reconciliation_exception_guard', '', 'fixture definition', null]],
    triggers: [['MoneyReconciliationDecision', 'g3_decision_immutable', 'O', 'fixture definition']],
  };
  const set = {
    schemaVersion: 1,
    id: 'r36-fixture',
    createdAt: new Date(NOW - 1000).toISOString(),
    expiresAt: new Date(NOW + 3600000).toISOString(),
    source: {
      sourceSha: 'a'.repeat(40),
      treeSha: 'b'.repeat(40),
      daemonId: 'original-daemon-identity',
      networkId: hex('1'),
      containerIds: [hex('2')],
      volumeNames: ['original_data'],
      database: {
        systemIdentifier: '1000000000000000000',
        name: 'original_db',
        schema: 'public',
        user: 'original_user',
      },
    },
    target: {
      daemonId: 'recovery-daemon-identity',
      dockerContext: 'default',
      projectName: 'hsm-recovery-fixture',
      networkId: hex('3'),
      networkName: 'hsm-recovery-fixture-net',
      containers: Object.fromEntries(
        ['postgres', 'redis', 'storage', 'mail'].map((name, i) => [
          name,
          { id: hex(String(i + 4)), name: `hsm-recovery-fixture-${name}` },
        ]),
      ),
      volumeNames: ['hsm-recovery-fixture-data'],
      database: {
        systemIdentifier: '2000000000000000000',
        name: 'recovery_db',
        schema: 'public',
        user: 'recovery_app',
      },
      ports: { api: 14000, web: 18080 },
      startupTimeoutMs: 1000,
    },
    forwardSchema: {
      sourceSha: 'a'.repeat(40),
      treeSha: 'b'.repeat(40),
      migrations: history.map((entry) => ({ name: entry.migration_name, sha256: entry.checksum })),
      historySha256: digest(history),
      catalogSha256: digest(catalog),
    },
    rollback: {
      sourceSha: 'c'.repeat(40),
      treeSha: 'd'.repeat(40),
      images: Object.fromEntries(
        ['api', 'web', 'migrator'].map((name, i) => [
          name,
          `registry.example.test/hsm/${name}@sha256:${hex(String(i + 1))}`,
        ]),
      ),
      web: {
        apiOrigin: webEnvironment.VITE_API_URL,
        webOrigin: 'https://web.recovery.example.test',
        configFingerprint: configFingerprint(publicWebConfig(webEnvironment)),
        onboardingV2: true,
        stripeSandbox: false,
      },
    },
    runtimeConfigSha256: '',
    artifacts: {},
    checks: [
      ...['seeker', 'provider', 'admin'].map((actor) => ({
        id: `${actor}-session`,
        actor,
        path: '/v1/auth/me',
        status: 200,
        sha256: digest(sessionBody(actor)),
      })),
      ...[
        ['owner', 'provider', 200],
        ['wrong-role', 'seeker', 404],
        ['anonymous', 'anonymous', 401],
      ].map(([label, actor, status]) => ({
        id: `private-${label}`,
        actor,
        path: '/v1/verification/documents/fixture-document/content',
        status,
        sha256: status === 200 ? digest('private-document') : null,
      })),
      ...['legacy', 'provenance'].map((name) => ({
        id: `reconciliation-${name}`,
        actor: 'admin',
        path: `/v1/money/operations/reconciliation/exceptions/fixture-${name}`,
        status: 200,
        sha256: digest(reconciliationBody(name)),
      })),
    ],
  };
  const env = {
    DATABASE_URL:
      'postgresql://recovery_app:isolated-password@hsm-recovery-fixture-postgres:5432/recovery_db?schema=public',
    REDIS_HOST: set.target.containers.redis.name,
    REDIS_PORT: '6379',
    REDIS_PASSWORD: 'isolated-redis-password',
    REDIS_DB: '0',
    REDIS_TLS: 'false',
    SMTP_HOST: set.target.containers.mail.name,
    SMTP_PORT: '1025',
    SMTP_FROM: 'recovery@example.test',
    JWT_ACCESS_SECRET: randomBytes(32).toString('base64url'),
    AUTH_COOKIE_PREFIX: 'r36',
    FRONTEND_URL: set.rollback.web.webOrigin,
    CORS_ORIGINS: set.rollback.web.webOrigin,
    PUBLIC_API_URL: set.rollback.web.apiOrigin,
    STORAGE_DRIVER: 's3',
    S3_ENDPOINT: `http://${set.target.containers.storage.name}:9000`,
    S3_REGION: 'us-east-1',
    S3_FORCE_PATH_STYLE: 'true',
    S3_PORTFOLIO_PRIVACY_MODE: 'minio',
    S3_BUCKET: 'hsm-recovery-fixture-public',
    S3_RESTRICTED_BUCKET: 'hsm-recovery-fixture-private',
    S3_PORTFOLIO_BUCKET: 'hsm-recovery-fixture-portfolio',
    S3_ACCESS_KEY_ID: 'fixture-key',
    S3_SECRET_ACCESS_KEY: 'fixture-secret',
  };
  const runtimeFile = path.join(dir, 'runtime.env');
  const sessionsFile = path.join(dir, 'sessions.json');
  fs.writeFileSync(
    runtimeFile,
    Object.entries(env)
      .map(([key, value]) => `${key}=${value}\n`)
      .join(''),
    { mode: 0o600 },
  );
  set.runtimeConfigSha256 = digest(fs.readFileSync(runtimeFile));
  fs.writeFileSync(
    sessionsFile,
    JSON.stringify({
      seeker: 'fixture.seeker.signature',
      provider: 'fixture.provider.signature',
      admin: 'fixture.admin.signature',
    }),
    { mode: 0o600 },
  );
  function artifact(kind, value) {
    const bytes = typeof value === 'string' ? value : JSON.stringify(value);
    const file = `${kind}.json`;
    fs.writeFileSync(path.join(dir, file), bytes);
    set.artifacts[kind] = {
      path: file,
      sizeBytes: Buffer.byteLength(bytes),
      sha256: digest(bytes),
    };
  }
  artifact('snapshot', 'fixture backup bytes, not a real backup');
  artifact('objects', 'fixture inventory, not restored object evidence');
  artifact('keys', {
    schemaVersion: 1,
    objectKeyVersionRefs: ['kms://fixture/object/version-1'],
    mailKeyVersionRefs: ['secret://fixture/mail/version-1'],
    decryptabilityEvidenceSha256: hex('e'),
  });
  artifact('acceptedRelease', {
    schemaVersion: 1,
    decision: 'ACCEPTED',
    sourceSha: set.rollback.sourceSha,
    treeSha: set.rollback.treeSha,
    images: set.rollback.images,
  });
  function refreshRestore() {
    artifact('restore', {
      schemaVersion: 1,
      recoverySetId: set.id,
      sourceSha256: digest(set.source),
      targetSha256: digest(set.target),
      forwardSchemaSha256: digest(set.forwardSchema),
      snapshotSha256: set.artifacts.snapshot.sha256,
      objectsSha256: set.artifacts.objects.sha256,
      keysSha256: set.artifacts.keys.sha256,
      status: 'RESTORED_ISOLATED',
      unresolvedExternalOutcomes: 0,
      revocationsAndDeletionsReconciled: true,
      egressDenied: true,
      verifiedAt: new Date(NOW - 2000).toISOString(),
    });
  }
  refreshRestore();
  const pair = generateKeyPairSync('ed25519');
  const publicKeyBytes = Buffer.from(pair.publicKey.export({ type: 'spki', format: 'pem' }));
  function authorize() {
    const payload = {
      schemaVersion: 1,
      scope: 'ISOLATED_APPLICATION_ROLLBACK_REHEARSAL',
      recoverySetSha256: digest(set),
      targetSha256: digest(set.target),
      issuedAt: new Date(NOW - 1000).toISOString(),
      expiresAt: new Date(NOW + 1800000).toISOString(),
      operator: 'fixture-operator',
      nonce: 'f'.repeat(32),
    };
    return {
      payload,
      signature: sign(null, Buffer.from(canonical(payload)), pair.privateKey).toString('base64'),
    };
  }
  const observed = {
    database: set.target.database.name,
    systemIdentifier: set.target.database.systemIdentifier,
    history,
    catalog,
    roles: [[set.target.database.user, false, false, false, false, false, false, false]],
  };
  function options() {
    return {
      artifactDirectory: dir,
      authorization: authorize(),
      publicKeyBytes,
      trustedKeySha256: digest(publicKeyBytes),
      runtimeFile,
      sessionsFile,
      lockDirectory: dir,
      approval: `${set.id}@${digest(set)}`,
      now: () => NOW,
    };
  }
  return {
    dir,
    set,
    env,
    runtimeFile,
    sessionsFile,
    webEnvironment,
    observed,
    artifact,
    refreshRestore,
    authorize,
    publicKeyBytes,
    options,
  };
}

if (require.main === module) {
  test('valid preparation checks exact artifact bytes but does not claim authentication or rehearsal', (t) => {
    const f = fixture(t);
    assert.equal(validateRecoverySet(f.set, { now: NOW }), f.set);
    assert.deepEqual(verifyArtifacts(f.set, f.dir), { artifactCount: 5, authenticated: false });
  });
  for (const [label, change] of [
    [
      'source volume',
      (s) => {
        s.target.volumeNames = s.source.volumeNames;
      },
    ],
    [
      'source container',
      (s) => {
        s.target.containers.postgres.id = s.source.containerIds[0];
      },
    ],
    [
      'source cluster',
      (s) => {
        s.target.database.systemIdentifier = s.source.database.systemIdentifier;
      },
    ],
    [
      'source network',
      (s) => {
        s.target.networkId = s.source.networkId;
      },
    ],
    [
      'mutable image',
      (s) => {
        s.rollback.images.api = 'registry.example.test/api:latest';
      },
    ],
    [
      'missing migration',
      (s) => {
        s.forwardSchema.migrations = [];
      },
    ],
    [
      'duplicate migration',
      (s) => {
        s.forwardSchema.migrations.push(s.forwardSchema.migrations[0]);
      },
    ],
    [
      'traversal',
      (s) => {
        s.artifacts.snapshot.path = '../source.dump';
      },
    ],
    [
      'unexpected command',
      (s) => {
        s.command = 'docker compose down -v';
      },
    ],
    [
      'dropped scenario',
      (s) => {
        s.checks.pop();
      },
    ],
    [
      'different denied object',
      (s) => {
        s.checks.find((c) => c.id === 'private-anonymous').path =
          '/v1/verification/documents/other/content';
      },
    ],
    [
      'external probe',
      (s) => {
        s.checks[0].path = 'https://original.example.test/v1/auth/me';
      },
    ],
    [
      'successful denied probe',
      (s) => {
        s.checks.find((c) => c.id === 'private-wrong-role').status = 200;
      },
    ],
    [
      'future evidence',
      (s) => {
        s.createdAt = new Date(NOW + 1).toISOString();
      },
    ],
    [
      'expired evidence',
      (s) => {
        s.expiresAt = new Date(NOW).toISOString();
      },
    ],
  ])
    test(`fails closed for ${label}`, (t) => {
      const f = fixture(t);
      change(f.set);
      assert.throws(() => validateRecoverySet(f.set, { now: NOW }), /recovery:/u);
    });
  test('missing, replaced, truncated and changed artifact bytes fail', (t) => {
    const f = fixture(t);
    fs.appendFileSync(path.join(f.dir, f.set.artifacts.snapshot.path), 'changed');
    assert.throws(() => verifyArtifacts(f.set, f.dir), /byte count/u);
    fs.writeFileSync(
      path.join(f.dir, f.set.artifacts.snapshot.path),
      'x'.repeat(f.set.artifacts.snapshot.sizeBytes),
    );
    assert.throws(() => verifyArtifacts(f.set, f.dir), /digest/u);
    fs.unlinkSync(path.join(f.dir, f.set.artifacts.snapshot.path));
    assert.throws(() => verifyArtifacts(f.set, f.dir));
  });
  test(
    'symlinked artifacts and ancestor directories are refused',
    { skip: process.platform === 'win32' && !process.env.CI },
    (t) => {
      const f = fixture(t);
      const original = path.join(f.dir, f.set.artifacts.snapshot.path);
      const moved = path.join(f.dir, 'moved');
      fs.renameSync(original, moved);
      fs.symlinkSync(moved, original);
      assert.throws(() => verifyArtifacts(f.set, f.dir), /symlink/u);
      const link = path.join(f.dir, 'linked-root');
      fs.symlinkSync(f.dir, link, 'junction');
      assert.throws(() => verifyArtifacts(f.set, link), /root/u);
    },
  );
  test(
    'private input permissions are enforced on POSIX',
    { skip: process.platform === 'win32' },
    (t) => {
      const f = fixture(t);
      fs.chmodSync(f.runtimeFile, 0o644);
      assert.throws(() => readVerifiedFile(f.runtimeFile, { privateFile: true }), /group\/other/u);
    },
  );
  test('prior acceptance metadata cannot bind different images', (t) => {
    const f = fixture(t);
    const report = JSON.parse(fs.readFileSync(path.join(f.dir, 'acceptedRelease.json'), 'utf8'));
    report.images.api = report.images.web;
    f.artifact('acceptedRelease', report);
    assert.throws(() => verifyArtifacts(f.set, f.dir), /prior accepted/u);
  });
  test('unknown outcomes and unmatched restore lineage remain blockers even when a report says restored', (t) => {
    const f = fixture(t);
    const report = JSON.parse(fs.readFileSync(path.join(f.dir, 'restore.json'), 'utf8'));
    report.unresolvedExternalOutcomes = 1;
    f.artifact('restore', report);
    assert.throws(() => verifyArtifacts(f.set, f.dir), /unresolved/u);
    report.unresolvedExternalOutcomes = 0;
    report.forwardSchemaSha256 = hex('0');
    f.artifact('restore', report);
    assert.throws(() => verifyArtifacts(f.set, f.dir), /schema mismatch/u);
  });
  test('approval verifies signature against independently supplied trusted key and exact target', (t) => {
    const f = fixture(t);
    const authorization = f.authorize();
    assert.equal(
      verifyAuthorization(f.set, authorization, f.publicKeyBytes, digest(f.publicKeyBytes), {
        now: NOW,
      }).scope,
      'ISOLATED_APPLICATION_ROLLBACK_REHEARSAL',
    );
    authorization.payload.operator = 'other-operator';
    assert.throws(
      () =>
        verifyAuthorization(f.set, authorization, f.publicKeyBytes, digest(f.publicKeyBytes), {
          now: NOW,
        }),
      /signature/u,
    );
  });
  test('self-signed untrusted approvals, stale sets and expired authority are refused', (t) => {
    const f = fixture(t);
    assert.throws(
      () => verifyAuthorization(f.set, f.authorize(), f.publicKeyBytes, hex('0'), { now: NOW }),
      /fingerprint/u,
    );
    const auth = f.authorize();
    f.set.target.ports.api++;
    assert.throws(
      () =>
        verifyAuthorization(f.set, auth, f.publicKeyBytes, digest(f.publicKeyBytes), { now: NOW }),
      /bind/u,
    );
    f.set.target.ports.api--;
    assert.throws(
      () =>
        verifyAuthorization(f.set, auth, f.publicKeyBytes, digest(f.publicKeyBytes), {
          now: NOW + 1800000,
        }),
      /expired/u,
    );
  });
}
module.exports = { fixture, NOW, hex, sessionBody, reconciliationBody };
