'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const {
  guardDigests,
  validateArtifactPlan,
  validateDeployment,
} = require('./minio-deployment.cjs');

const checksum = (value) => createHash('sha256').update(value).digest('hex');
const immutable = (name) => `registry.example.test/${name}@sha256:${checksum(name)}`;

// Every identity here is synthetic. A passing fixture is not hosted evidence.
function artifact() {
  return {
    schemaVersion: 1,
    sourceSha: checksum('hsm-test-source').slice(0, 40),
    minio: {
      image: immutable('minio-fixture'),
      binarySha256: checksum('minio-test-binary'),
      moduleVersion: 'v0.0.0-20260212201848-7aac2a2c5b7c',
      sourceCommit: '7aac2a2c5b7c' + 'a'.repeat(28),
      provenanceSha256: checksum('synthetic-upstream-evidence'),
    },
    nginx: {
      image: immutable('nginx-fixture'),
      provenanceSha256: checksum('synthetic-nginx-evidence'),
    },
    guard: guardDigests(),
  };
}
function deployment(plan) {
  const expected = {
    image: immutable('guard-fixture'),
    projectId: '00000000-0000-0000-0000-000000000001',
    environmentId: '00000000-0000-0000-0000-000000000002',
    serviceId: '00000000-0000-0000-0000-000000000003',
    volumeId: '00000000-0000-0000-0000-000000000004',
    storageTlsOrigin: 'https://storage.example.test',
  };
  const { volumeId, ...target } = expected;
  return {
    expected,
    observed: {
      schemaVersion: 1,
      ...target,
      sourceSha: plan.sourceSha,
      artifactPlanSha256: validateArtifactPlan(plan).artifactPlanSha256,
      entrypoint: ['/opt/hsm-minio/start.sh'],
      command: [],
      user: '65532:65532',
      apiAddress: '127.0.0.1:19000',
      consoleAddress: '127.0.0.1:19001',
      ingressPort: 9000,
      publicDomains: [],
      tcpProxies: [],
      volume: { id: volumeId, mountPath: '/data' },
      imageProvenanceSha256: checksum('synthetic-built-image-evidence'),
      networkEvidenceSha256: checksum('synthetic-network-evidence'),
      tlsEvidenceSha256: checksum('synthetic-tls-evidence'),
    },
  };
}

test('requires exact immutable inputs without treating their declarations as authenticated evidence', () => {
  const result = validateArtifactPlan(artifact());
  assert.equal(result.status, 'ARTIFACT_INPUTS_CHECKED');
  assert.equal(result.deploymentStarted, false);
  assert.equal(result.provenanceAuthenticated, false);
  assert.equal(result.hostedAcceptance, 'NOT_EVALUATED');
  assert.equal(result.buildArgs.ARTIFACT_PLAN_SHA256, result.artifactPlanSha256);
  assert.equal(result.buildArgs.GUARD_CONFIG_SHA256, guardDigests().configSha256);
  assert.ok(Object.values(result.buildArgs).every((value) => typeof value === 'string'));
});

for (const [name, change, error] of [
  [
    'floating MinIO image',
    (p) => {
      p.minio.image = 'registry.example.test/minio:latest';
    },
    'MINIO_IMMUTABLE_IMAGES',
  ],
  [
    'floating NGINX image',
    (p) => {
      p.nginx.image = 'nginx:stable-alpine';
    },
    'MINIO_IMMUTABLE_IMAGES',
  ],
  [
    'tag plus digest',
    (p) => {
      p.minio.image = `registry.example.test/minio:latest@sha256:${checksum('x')}`;
    },
    'MINIO_IMMUTABLE_IMAGES',
  ],
  [
    'zero image digest',
    (p) => {
      p.minio.image = `registry.example.test/minio@sha256:${'0'.repeat(64)}`;
    },
    'MINIO_IMMUTABLE_IMAGES',
  ],
  [
    'missing upstream provenance',
    (p) => {
      p.minio.provenanceSha256 = null;
    },
    'MINIO_PROVENANCE_REQUIRED',
  ],
  [
    'placeholder runtime provenance',
    (p) => {
      p.nginx.provenanceSha256 = '0'.repeat(64);
    },
    'MINIO_PROVENANCE_REQUIRED',
  ],
  [
    'missing binary hash',
    (p) => {
      p.minio.binarySha256 = '';
    },
    'MINIO_BINARY_DIGEST',
  ],
  [
    'floating module',
    (p) => {
      p.minio.moduleVersion = 'latest';
    },
    'MINIO_MODULE_SOURCE_MISMATCH',
  ],
  [
    'module version array',
    (p) => {
      p.minio.moduleVersion = [p.minio.moduleVersion];
    },
    'MINIO_MODULE_SOURCE_MISMATCH',
  ],
  [
    'nested module version array',
    (p) => {
      p.minio.moduleVersion = [[p.minio.moduleVersion]];
    },
    'MINIO_MODULE_SOURCE_MISMATCH',
  ],
  [
    'object module version',
    (p) => {
      p.minio.moduleVersion = { version: p.minio.moduleVersion };
    },
    'MINIO_MODULE_SOURCE_MISMATCH',
  ],
  [
    'numeric module version',
    (p) => {
      p.minio.moduleVersion = 20260212201848;
    },
    'MINIO_MODULE_SOURCE_MISMATCH',
  ],
  [
    'boolean module version',
    (p) => {
      p.minio.moduleVersion = true;
    },
    'MINIO_MODULE_SOURCE_MISMATCH',
  ],
  [
    'whitespace padded module version',
    (p) => {
      p.minio.moduleVersion = ` ${p.minio.moduleVersion} `;
    },
    'MINIO_MODULE_SOURCE_MISMATCH',
  ],
  [
    'unrelated module source',
    (p) => {
      p.minio.sourceCommit = 'b'.repeat(40);
    },
    'MINIO_MODULE_SOURCE_MISMATCH',
  ],
  [
    'unknown cached module',
    (p) => {
      p.minio.moduleVersion = null;
    },
    'MINIO_MODULE_SOURCE_MISMATCH',
  ],
  [
    'different ingress config',
    (p) => {
      p.guard.configSha256 = checksum('weakened config');
    },
    'MINIO_GUARD_SOURCE_MISMATCH',
  ],
  [
    'different launcher',
    (p) => {
      p.guard.launcherSha256 = checksum('unguarded launcher');
    },
    'MINIO_GUARD_SOURCE_MISMATCH',
  ],
  [
    'extra raw shell option',
    (p) => {
      p.command = 'minio server :9000';
    },
    'MINIO_PLAN_FIELDS',
  ],
]) {
  test(`refuses ${name}`, () => {
    const plan = artifact();
    change(plan);
    assert.throws(() => validateArtifactPlan(plan), { code: error });
  });
}

test('readback comparison remains distinct from provenance, network and restore verification', () => {
  const plan = artifact();
  const { expected, observed } = deployment(plan);
  const result = validateDeployment(plan, expected, observed);
  assert.equal(result.status, 'DEPLOYMENT_DECLARATIONS_MATCH');
  for (const key of [
    'deploymentStarted',
    'provenanceAuthenticated',
    'networkProbeExecuted',
    'restoreVerified',
  ]) {
    assert.equal(result[key], false);
  }
  assert.equal(result.hostedAcceptance, 'NOT_EVALUATED');
});

test('readback refuses a coercible module version before comparing deployment declarations', () => {
  const plan = artifact();
  const { expected, observed } = deployment(plan);
  plan.minio.moduleVersion = [plan.minio.moduleVersion];
  // Keep the synthetic readback consistent with the malformed declaration so
  // a changed plan fingerprint cannot accidentally make this regression pass.
  const ordered = (value) =>
    Array.isArray(value)
      ? value.map(ordered)
      : value && typeof value === 'object'
        ? Object.fromEntries(
            Object.keys(value)
              .sort()
              .map((key) => [key, ordered(value[key])]),
          )
        : value;
  observed.artifactPlanSha256 = checksum(JSON.stringify(ordered(plan)));
  assert.throws(() => validateDeployment(plan, expected, observed), {
    code: 'MINIO_MODULE_SOURCE_MISMATCH',
  });
});

for (const [name, change, error] of [
  [
    'other image',
    (o) => {
      o.image = immutable('other');
    },
    'MINIO_READBACK_TARGET_MISMATCH',
  ],
  [
    'other environment',
    (o) => {
      o.environmentId = '00000000-0000-0000-0000-000000000099';
    },
    'MINIO_READBACK_TARGET_MISMATCH',
  ],
  [
    'other source',
    (o) => {
      o.sourceSha = 'b'.repeat(40);
    },
    'MINIO_READBACK_SOURCE_MISMATCH',
  ],
  [
    'other artifact plan',
    (o) => {
      o.artifactPlanSha256 = checksum('old plan');
    },
    'MINIO_READBACK_ARTIFACT_MISMATCH',
  ],
  [
    'direct MinIO entrypoint',
    (o) => {
      o.entrypoint = ['/go/bin/minio'];
    },
    'MINIO_ENTRYPOINT_OVERRIDE',
  ],
  [
    'service command override',
    (o) => {
      o.command = ['server', '/data'];
    },
    'MINIO_COMMAND_OVERRIDE',
  ],
  [
    'root runtime',
    (o) => {
      o.user = '0:0';
    },
    'MINIO_RUNTIME_USER',
  ],
  [
    'private API bypass',
    (o) => {
      o.apiAddress = '0.0.0.0:19000';
    },
    'MINIO_API_BYPASS',
  ],
  [
    'IPv6 API bypass',
    (o) => {
      o.apiAddress = '[::]:19000';
    },
    'MINIO_API_BYPASS',
  ],
  [
    'console bypass',
    (o) => {
      o.consoleAddress = ':19001';
    },
    'MINIO_CONSOLE_BYPASS',
  ],
  [
    'unexpected listener',
    (o) => {
      o.ingressPort = 8080;
    },
    'MINIO_INGRESS_PORT',
  ],
  [
    'direct public domain',
    (o) => {
      o.publicDomains = ['storage.example.test'];
    },
    'MINIO_PUBLIC_DOMAIN_REFUSED',
  ],
  [
    'TCP proxy',
    (o) => {
      o.tcpProxies = [{ port: 19000 }];
    },
    'MINIO_TCP_PROXY_REFUSED',
  ],
  [
    'replacement volume',
    (o) => {
      o.volume.id = '00000000-0000-0000-0000-000000000099';
    },
    'MINIO_VOLUME_MISMATCH',
  ],
  [
    'different mount',
    (o) => {
      o.volume.mountPath = '/new-data';
    },
    'MINIO_VOLUME_MISMATCH',
  ],
  [
    'no network proof reference',
    (o) => {
      o.networkEvidenceSha256 = null;
    },
    'MINIO_READBACK_EVIDENCE_REQUIRED',
  ],
  [
    'no TLS proof reference',
    (o) => {
      o.tlsEvidenceSha256 = '';
    },
    'MINIO_READBACK_EVIDENCE_REQUIRED',
  ],
  [
    'no image provenance reference',
    (o) => {
      o.imageProvenanceSha256 = null;
    },
    'MINIO_READBACK_EVIDENCE_REQUIRED',
  ],
]) {
  test(`readback refuses ${name}`, () => {
    const plan = artifact();
    const { expected, observed } = deployment(plan);
    change(observed);
    assert.throws(() => validateDeployment(plan, expected, observed), { code: error });
  });
}

test('CLI fails closed without echoing unknown input values or reading referenced secrets', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hsm-minio-input-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'untrusted.json');
  fs.writeFileSync(
    file,
    JSON.stringify({ secret: 'must-not-be-emitted', filename: '/private/secret' }),
  );
  const result = spawnSync(
    process.execPath,
    [path.join(__dirname, 'minio-deployment.cjs'), '--check', file],
    { encoding: 'utf8' },
  );
  assert.equal(result.status, 1);
  assert.match(result.stderr, /MINIO_PLAN_FIELDS/u);
  assert.doesNotMatch(result.stdout + result.stderr, /must-not-be-emitted|\/private\/secret/u);
});

test('CLI refuses a coercible JSON module version without emitting build arguments', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hsm-minio-module-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'artifact-plan.json');
  const plan = artifact();
  plan.minio.moduleVersion = [plan.minio.moduleVersion];
  fs.writeFileSync(file, JSON.stringify(plan));
  const result = spawnSync(
    process.execPath,
    [path.join(__dirname, 'minio-deployment.cjs'), '--check', file],
    { encoding: 'utf8' },
  );
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.deepEqual(JSON.parse(result.stderr), {
    status: 'REFUSED',
    code: 'MINIO_MODULE_SOURCE_MISMATCH',
    deploymentStarted: false,
  });
});
