'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { fixture, envelope, signingKey } = require('./fixtures.test-support.cjs');
const {
  validateAuthorization,
  verifyEnvelope,
  verifyDeployment,
  publicIpv4,
  validateOrigin,
  readFile,
  requireReady,
  digest,
} = require('./authorize-target.cjs');

test('requires a separately pinned Ed25519 approver and exact canonical signed payload', () => {
  const f = fixture();
  assert.equal(
    validateAuthorization(verifyEnvelope(f.authorization, f.approver.publicKey, f.approver.pin))
      .runId,
    f.payload.runId,
  );
  assert.throws(
    () => verifyEnvelope(f.authorization, f.approver.publicKey, f.operator.pin),
    /KEY_PIN/,
  );
  const altered = structuredClone(f.authorization);
  altered.payload.budgets.maxRequests++;
  assert.throws(() => verifyEnvelope(altered, f.approver.publicKey, f.approver.pin), /SIGNATURE/);
  const sharedImage = structuredClone(f.payload);
  sharedImage.release.images.web = sharedImage.release.images.api;
  assert.throws(() => validateAuthorization(sharedImage), /DISTINCT_IMAGE_IDENTITIES_REQUIRED/);
  assert.throws(
    () =>
      verifyEnvelope(
        { ...f.authorization, trustedKey: f.approver.publicKey },
        f.approver.publicKey,
        f.approver.pin,
      ),
    /ENVELOPE/,
  );
  assert.throws(
    () => verifyEnvelope(f.authorization, signingKey().publicKey, f.approver.pin),
    /KEY_PIN/,
  );
});

for (const [name, mutate] of [
  [
    'unknown authority field',
    (p) => {
      p.allowG3Override = true;
    },
  ],
  [
    'same-person approval',
    (p) => {
      p.approverId = p.operatorId;
    },
  ],
  [
    'missing named operator',
    (p) => {
      p.operatorId = null;
    },
  ],
  [
    'expired approval',
    (p) => {
      p.expiresAt = p.startsAt;
    },
  ],
  [
    'future window',
    (p) => {
      p.startsAt = p.expiresAt;
    },
  ],
  [
    'wildcard origin',
    (p) => {
      p.target.api.origin = 'https://*.example.com';
    },
  ],
  [
    'unapproved port',
    (p) => {
      p.target.api.origin = 'https://api.example.com:8443';
    },
  ],
  [
    'metadata address',
    (p) => {
      p.target.api.addresses = ['169.254.169.254'];
    },
  ],
  [
    'loopback target',
    (p) => {
      p.target.web.addresses = ['127.0.0.1'];
    },
  ],
  [
    'mutable image',
    (p) => {
      p.release.images.api = 'ghcr.io/example/api:latest';
    },
  ],
  [
    'missing source',
    (p) => {
      p.release.sourceSha = null;
    },
  ],
  [
    'unknown configuration',
    (p) => {
      p.release.apiConfigSha256 = 'unknown';
    },
  ],
  [
    'unbounded rate',
    (p) => {
      p.budgets.requestsPerSecond = 0;
    },
  ],
  [
    'unsafe concurrency',
    (p) => {
      p.budgets.maxConnections = 100;
    },
  ],
  [
    'unsafe error budget',
    (p) => {
      p.budgets.maxErrorRate = 1;
    },
  ],
  [
    'nonfinite budget',
    (p) => {
      p.budgets.maxTotalBytes = Infinity;
    },
  ],
  [
    'subject with admin rights',
    (p) => {
      p.workload.subjects.customer.roles.push('admin');
    },
  ],
  [
    'shared subject',
    (p) => {
      p.workload.subjects.customer.userId = p.workload.subjects.provider.userId;
    },
  ],
  [
    'relative replay directory',
    (p) => {
      p.nonceDirectory = './nonces';
    },
  ],
])
  test(`rejects ${name}`, () => {
    const { payload } = fixture();
    mutate(payload);
    assert.throws(() => validateAuthorization(payload), /R37_/);
  });

test('signed deployment observation must bind account, source, images, config and independent observer', () => {
  const f = fixture();
  assert.equal(
    verifyDeployment(f.deployment, f.deployer.publicKey, f.deployer.pin, f.payload).observerId,
    'fixture-deployment-observer',
  );
  for (const change of [
    (p) => {
      p.target.accountId = 'another-account';
    },
    (p) => {
      p.release.images.api = p.release.images.web;
    },
    (p) => {
      p.release.apiConfigSha256 = '0'.repeat(64);
    },
  ]) {
    const p = structuredClone(f.payload);
    change(p);
    assert.throws(
      () => verifyDeployment(f.deployment, f.deployer.publicKey, f.deployer.pin, p),
      /SCOPE/,
    );
  }
  const old = { ...f.deployment.payload, observedAt: new Date(f.now - 16 * 60000).toISOString() };
  const p = { ...f.payload, deploymentSha256: digest(old) };
  assert.throws(
    () => verifyDeployment(envelope(old, f.deployer), f.deployer.publicKey, f.deployer.pin, p),
    /STALE/,
  );
});

test('rejects special-use IPv4, IPv6 and alternate literal encodings before DNS', () => {
  for (const ip of [
    '0.0.0.0',
    '10.1.2.3',
    '100.64.0.1',
    '127.0.0.1',
    '172.31.0.1',
    '192.0.0.8',
    '192.168.1.1',
    '198.19.1.1',
    '192.0.2.1',
    '224.0.0.1',
    '255.255.255.255',
    '::1',
    '::ffff:8.8.8.8',
    '2130706433',
    '0177.0.0.1',
  ])
    assert.equal(Boolean(publicIpv4(ip)), false, ip);
  assert.ok(publicIpv4('8.8.8.8'));
  for (const origin of [
    'http://api.example.com',
    'https://user@api.example.com',
    'https://api.example.com/',
    'https://api.example.com?x=1',
    'https://127.1',
    'https://localhost',
    'https://api.internal',
    'https://api.example.com.',
  ])
    assert.throws(() => validateOrigin(origin), /ORIGIN/);
});

test('private input files reject symlinks, hardlinks, oversized and public credentials', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r37-auth-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'key');
  fs.writeFileSync(file, 'fixture-only', { mode: 0o600 });
  assert.equal(readFile(file, { privateFile: true }).toString(), 'fixture-only');
  assert.throws(() => readFile(file, { limit: 2 }), /BOUNDED/);
  fs.symlinkSync(file, path.join(dir, 'link'));
  assert.throws(() => readFile(path.join(dir, 'link')), /SYMLINK/);
  fs.chmodSync(file, 0o644);
  assert.throws(() => readFile(file, { privateFile: true }), /PERMISSIONS/);
  fs.chmodSync(file, 0o600);
  fs.linkSync(file, path.join(dir, 'hard'));
  assert.throws(() => readFile(file), /BOUNDED/);
});

test('real unchanged G3/source checks cannot admit a fabricated execution base', () => {
  assert.throws(
    () => requireReady(fixture().payload),
    /G3_NOT_READY|SOURCE_NOT_CLEAN_OR_MISMATCHED/,
  );
});
