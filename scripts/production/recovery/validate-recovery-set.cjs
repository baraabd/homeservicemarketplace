#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash, createPublicKey, verify } = require('node:crypto');

const HEX = /^[a-f0-9]{64}$/u;
const SHA = /^[a-f0-9]{40}$/u;
const NAME = /^[a-z][a-z0-9_-]{1,62}$/u;
const IMAGE = /^[a-z0-9][a-z0-9./:_-]*@sha256:[a-f0-9]{64}$/u;
const ARTIFACTS = ['snapshot', 'objects', 'restore', 'keys', 'acceptedRelease'];
const CHECKS = [
  'seeker-session',
  'provider-session',
  'admin-session',
  'private-owner',
  'private-wrong-role',
  'private-anonymous',
  'reconciliation-legacy',
  'reconciliation-provenance',
];

function insist(condition, message) {
  if (!condition) throw new Error(`recovery: ${message}`);
}
function exact(value, fields, label) {
  insist(
    value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      Object.keys(value).length === fields.length &&
      fields.every((key) => Object.hasOwn(value, key)),
    `${label} requires exactly the documented fields`,
  );
}
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object')
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
      .join(',')}}`;
  insist(
    value === null ||
      typeof value === 'string' ||
      typeof value === 'boolean' ||
      (typeof value === 'number' && Number.isSafeInteger(value)),
    'canonical evidence contains an unsupported value',
  );
  return JSON.stringify(value);
}
function digest(value) {
  return createHash('sha256')
    .update(typeof value === 'string' || Buffer.isBuffer(value) ? value : canonical(value))
    .digest('hex');
}
function timestamp(value) {
  insist(
    typeof value === 'string' &&
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value) &&
      Number.isFinite(Date.parse(value)) &&
      new Date(value).toISOString() === value,
    'timestamps must be exact UTC ISO instants',
  );
  return Date.parse(value);
}
function unique(values, pattern, label, min = 1, max = 1000) {
  insist(
    Array.isArray(values) &&
      values.length >= min &&
      values.length <= max &&
      values.every((item) => typeof item === 'string' && pattern.test(item)) &&
      new Set(values).size === values.length,
    `${label} requires bounded, unique, explicit identities`,
  );
}
function dbIdentity(value) {
  exact(value, ['systemIdentifier', 'name', 'schema', 'user'], 'database');
  insist(/^[1-9][0-9]{9,24}$/u.test(value.systemIdentifier), 'database system identity missing');
  insist(NAME.test(value.name) && NAME.test(value.user), 'database name/user invalid');
  // This version observes the application's public schema only. Refuse an
  // unsupported schema instead of accidentally inspecting a different one.
  insist(value.schema === 'public', 'only the explicit public schema is supported');
}
function secureOrigin(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.origin === value && !url.username && !url.password;
  } catch {
    return false;
  }
}

function validateRecoverySet(set, { now = Date.now() } = {}) {
  exact(
    set,
    [
      'schemaVersion',
      'id',
      'createdAt',
      'expiresAt',
      'source',
      'target',
      'forwardSchema',
      'rollback',
      'runtimeConfigSha256',
      'artifacts',
      'checks',
    ],
    'recovery set',
  );
  insist(set.schemaVersion === 1 && /^r36-[a-z0-9-]{1,40}$/u.test(set.id), 'version/id invalid');
  const created = timestamp(set.createdAt);
  const expires = timestamp(set.expiresAt);
  insist(created <= now && now < expires && expires - created <= 86400000, 'set expired or future');
  exact(
    set.source,
    ['sourceSha', 'treeSha', 'daemonId', 'networkId', 'containerIds', 'volumeNames', 'database'],
    'source',
  );
  insist(SHA.test(set.source.sourceSha) && SHA.test(set.source.treeSha), 'source lineage missing');
  insist(HEX.test(set.source.networkId), 'source network identity missing');
  insist(
    typeof set.source.daemonId === 'string' && set.source.daemonId.length >= 12,
    'source daemon missing',
  );
  unique(set.source.containerIds, HEX, 'source containers');
  unique(set.source.volumeNames, NAME, 'source volumes');
  dbIdentity(set.source.database);
  exact(
    set.target,
    [
      'daemonId',
      'dockerContext',
      'projectName',
      'networkId',
      'networkName',
      'containers',
      'volumeNames',
      'database',
      'ports',
      'startupTimeoutMs',
    ],
    'target',
  );
  const target = set.target;
  insist(
    typeof target.daemonId === 'string' && target.daemonId.length >= 12,
    'target daemon missing',
  );
  insist(NAME.test(target.dockerContext), 'explicit Docker context required');
  insist(
    /^hsm-recovery-[a-z0-9-]{1,32}$/u.test(target.projectName),
    'isolated project name required',
  );
  insist(HEX.test(target.networkId) && NAME.test(target.networkName), 'target network invalid');
  insist(target.networkId !== set.source.networkId, 'source network cannot be reused');
  exact(target.containers, ['postgres', 'redis', 'storage', 'mail'], 'restored services');
  const ids = [];
  const names = [];
  for (const service of Object.values(target.containers)) {
    exact(service, ['id', 'name'], 'restored service');
    insist(HEX.test(service.id) && NAME.test(service.name), 'restored container identity invalid');
    insist(service.name.startsWith(`${target.projectName}-`), 'restored service outside target');
    ids.push(service.id);
    names.push(service.name);
  }
  unique(ids, HEX, 'target container IDs', 4, 4);
  unique(names, NAME, 'target names', 4, 4);
  insist(
    ids.every((id) => !set.source.containerIds.includes(id)),
    'source container cannot be reused',
  );
  unique(target.volumeNames, NAME, 'target volumes');
  insist(
    target.volumeNames.every((name) => name.startsWith(`${target.projectName}-`)),
    'target volume namespace invalid',
  );
  insist(
    target.volumeNames.every((name) => !set.source.volumeNames.includes(name)),
    'source volume cannot be reused',
  );
  dbIdentity(target.database);
  insist(
    ['systemIdentifier', 'name', 'user'].every(
      (key) => target.database[key] !== set.source.database[key],
    ),
    'independent restored database, cluster and application user required',
  );
  exact(target.ports, ['api', 'web'], 'loopback ports');
  insist(
    Object.values(target.ports).every(
      (port) => Number.isInteger(port) && port >= 1024 && port <= 65535,
    ) && target.ports.api !== target.ports.web,
    'distinct non-privileged loopback ports required',
  );
  insist(
    Number.isInteger(target.startupTimeoutMs) &&
      target.startupTimeoutMs >= 1000 &&
      target.startupTimeoutMs <= 60000,
    'startup observation budget invalid',
  );
  exact(
    set.forwardSchema,
    ['sourceSha', 'treeSha', 'migrations', 'historySha256', 'catalogSha256'],
    'forward schema',
  );
  insist(
    SHA.test(set.forwardSchema.sourceSha) && SHA.test(set.forwardSchema.treeSha),
    'forward source missing',
  );
  insist(
    set.forwardSchema.sourceSha === set.source.sourceSha &&
      set.forwardSchema.treeSha === set.source.treeSha,
    'forward schema and recovery source lineage differ',
  );
  insist(
    HEX.test(set.forwardSchema.historySha256) && HEX.test(set.forwardSchema.catalogSha256),
    'forward schema fingerprints missing',
  );
  insist(
    Array.isArray(set.forwardSchema.migrations) &&
      set.forwardSchema.migrations.length > 0 &&
      set.forwardSchema.migrations.length <= 10000,
    'migration inventory missing',
  );
  const migrations = set.forwardSchema.migrations;
  for (const migration of migrations) {
    exact(migration, ['name', 'sha256'], 'migration');
    insist(
      /^[0-9]{14}_[a-z0-9_]+$/u.test(migration.name) && HEX.test(migration.sha256),
      'named migration checksum required',
    );
  }
  insist(
    new Set(migrations.map((item) => item.name)).size === migrations.length,
    'duplicate migration',
  );
  insist(
    migrations.some((item) => item.name === '20261024120000_g3_financial_integration'),
    'G3 forward schema is required for provenance rehearsal',
  );
  insist(
    canonical(migrations) ===
      canonical([...migrations].sort((a, b) => a.name.localeCompare(b.name))),
    'migration inventory must be sorted',
  );
  exact(set.rollback, ['sourceSha', 'treeSha', 'images', 'web'], 'rollback');
  insist(
    SHA.test(set.rollback.sourceSha) && SHA.test(set.rollback.treeSha),
    'rollback source missing',
  );
  exact(set.rollback.images, ['api', 'web', 'migrator'], 'rollback image lineage');
  insist(
    Object.values(set.rollback.images).every(
      (image) => typeof image === 'string' && IMAGE.test(image),
    ),
    'immutable image digests required',
  );
  insist(
    new Set(Object.values(set.rollback.images)).size === 3,
    'application and migrator images must be distinct',
  );
  exact(
    set.rollback.web,
    ['apiOrigin', 'webOrigin', 'configFingerprint', 'onboardingV2', 'stripeSandbox'],
    'web configuration',
  );
  insist(
    secureOrigin(set.rollback.web.apiOrigin) && secureOrigin(set.rollback.web.webOrigin),
    'reviewed HTTPS web configuration required',
  );
  insist(HEX.test(set.rollback.web.configFingerprint), 'web configuration fingerprint missing');
  insist(
    typeof set.rollback.web.onboardingV2 === 'boolean' &&
      typeof set.rollback.web.stripeSandbox === 'boolean',
    'web feature flags must be explicit',
  );
  insist(HEX.test(set.runtimeConfigSha256), 'runtime configuration fingerprint required');
  exact(set.artifacts, ARTIFACTS, 'recovery artifacts');
  const files = [];
  for (const artifact of Object.values(set.artifacts)) {
    exact(artifact, ['path', 'sizeBytes', 'sha256'], 'artifact');
    insist(
      typeof artifact.path === 'string' &&
        /^(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_.-]+$/u.test(artifact.path) &&
        !artifact.path.split('/').includes('..'),
      'artifact path must be relative and confined',
    );
    insist(
      Number.isSafeInteger(artifact.sizeBytes) &&
        artifact.sizeBytes > 0 &&
        artifact.sizeBytes <= 64 * 1024 ** 3 &&
        HEX.test(artifact.sha256),
      'bounded artifact size/digest required',
    );
    files.push(artifact.path);
  }
  insist(new Set(files).size === files.length, 'artifact files must be distinct');
  insist(
    Array.isArray(set.checks) && set.checks.length === CHECKS.length,
    'all mandatory useful-service checks required',
  );
  insist(
    new Set(set.checks.map((check) => check.id)).size === CHECKS.length,
    'duplicate useful-service check',
  );
  for (const check of set.checks) {
    exact(check, ['id', 'actor', 'path', 'status', 'sha256'], 'useful-service check');
    insist(CHECKS.includes(check.id), 'unknown useful-service check');
    const session = /^(seeker|provider|admin)-session$/u.exec(check.id);
    if (session) {
      insist(
        check.actor === session[1] && check.path === '/v1/auth/me' && check.status === 200,
        'role session check invalid',
      );
    } else if (check.id.startsWith('private-')) {
      insist(
        /^\/v1\/verification\/documents\/[a-zA-Z0-9_-]{1,100}\/content$/u.test(check.path),
        'private probe path invalid',
      );
      const expected = {
        'private-owner': ['provider', 200],
        'private-wrong-role': ['seeker', 404],
        'private-anonymous': ['anonymous', 401],
      }[check.id];
      insist(
        check.actor === expected[0] && check.status === expected[1],
        'private probe authority invalid',
      );
    } else {
      insist(
        check.actor === 'admin' &&
          check.status === 200 &&
          /^\/v1\/money\/operations\/reconciliation\/exceptions\/[a-zA-Z0-9_-]{1,100}$/u.test(
            check.path,
          ),
        'reconciliation probe invalid',
      );
    }
    insist(
      check.status === 200 ? HEX.test(check.sha256) : check.sha256 === null,
      'positive probes require exact approved response digests',
    );
  }
  insist(
    new Set(
      set.checks.filter((check) => check.id.startsWith('private-')).map((check) => check.path),
    ).size === 1,
    'private allow/deny probes must address the same object',
  );
  insist(
    new Set(
      set.checks
        .filter((check) => check.id.startsWith('reconciliation-'))
        .map((check) => check.path),
    ).size === 2,
    'distinct legacy and provenance cases required',
  );
  return set;
}

// Open one bounded regular object, never follow a link or trust stat(path)
// followed by read(path). Intermediate symlinks are refused too.
function readVerifiedFile(
  file,
  { limit = 1048576, expectedSize, expectedSha256, collect = true, privateFile = false } = {},
) {
  const resolved = path.resolve(file);
  insist(fs.realpathSync(resolved) === resolved, 'symlinked file or parent directory refused');
  const descriptor = fs.openSync(
    resolved,
    fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0),
  );
  try {
    const before = fs.fstatSync(descriptor, { bigint: true });
    insist(
      before.isFile() && before.size > 0n && before.size <= BigInt(limit),
      'bounded regular file required',
    );
    insist(
      !privateFile || process.platform === 'win32' || (before.mode & 0o077n) === 0n,
      'private file must deny group/other access',
    );
    insist(
      expectedSize === undefined || before.size === BigInt(expectedSize),
      'artifact byte count mismatch',
    );
    const hash = createHash('sha256');
    const chunks = [];
    const buffer = Buffer.alloc(65536);
    let bytes = 0;
    while (true) {
      const count = fs.readSync(
        descriptor,
        buffer,
        0,
        Math.min(buffer.length, limit + 1 - bytes),
        bytes,
      );
      if (count === 0) break;
      bytes += count;
      insist(bytes <= limit, 'file grew beyond approved limit');
      hash.update(buffer.subarray(0, count));
      if (collect) chunks.push(Buffer.from(buffer.subarray(0, count)));
    }
    const after = fs.fstatSync(descriptor, { bigint: true });
    insist(
      ['dev', 'ino', 'size', 'mtimeNs', 'ctimeNs'].every((key) => before[key] === after[key]) &&
        BigInt(bytes) === before.size,
      'file changed while reading',
    );
    const sha256 = hash.digest('hex');
    insist(expectedSha256 === undefined || sha256 === expectedSha256, 'artifact digest mismatch');
    return { sha256, sizeBytes: bytes, bytes: collect ? Buffer.concat(chunks) : undefined };
  } finally {
    fs.closeSync(descriptor);
  }
}
function readJson(file, options) {
  try {
    return JSON.parse(readVerifiedFile(file, options).bytes.toString('utf8'));
  } catch {
    throw new Error('recovery: cannot read a valid bounded JSON file');
  }
}
function verifyArtifacts(set, directory) {
  const root = path.resolve(directory);
  insist(
    fs.realpathSync(root) === root && fs.statSync(root).isDirectory(),
    'artifact root invalid',
  );
  const reports = {};
  for (const [kind, artifact] of Object.entries(set.artifacts)) {
    const resolved = path.resolve(root, artifact.path);
    insist(resolved.startsWith(`${root}${path.sep}`), 'artifact escaped its root');
    const structured = ['restore', 'keys', 'acceptedRelease'].includes(kind);
    const result = readVerifiedFile(resolved, {
      limit: structured ? 1048576 : 64 * 1024 ** 3,
      expectedSize: artifact.sizeBytes,
      expectedSha256: artifact.sha256,
      collect: structured,
    });
    if (structured) reports[kind] = JSON.parse(result.bytes.toString('utf8'));
  }
  exact(
    reports.acceptedRelease,
    ['schemaVersion', 'decision', 'sourceSha', 'treeSha', 'images'],
    'previous acceptance artifact',
  );
  insist(
    reports.acceptedRelease.schemaVersion === 1 &&
      reports.acceptedRelease.decision === 'ACCEPTED' &&
      reports.acceptedRelease.sourceSha === set.rollback.sourceSha &&
      reports.acceptedRelease.treeSha === set.rollback.treeSha &&
      canonical(reports.acceptedRelease.images) === canonical(set.rollback.images),
    'prior accepted release does not bind rollback artifacts',
  );
  exact(
    reports.restore,
    [
      'schemaVersion',
      'recoverySetId',
      'sourceSha256',
      'targetSha256',
      'forwardSchemaSha256',
      'snapshotSha256',
      'objectsSha256',
      'keysSha256',
      'status',
      'unresolvedExternalOutcomes',
      'revocationsAndDeletionsReconciled',
      'egressDenied',
      'verifiedAt',
    ],
    'restore evidence',
  );
  const restore = reports.restore;
  insist(
    restore.schemaVersion === 1 &&
      restore.recoverySetId === set.id &&
      restore.sourceSha256 === digest(set.source) &&
      restore.targetSha256 === digest(set.target) &&
      restore.forwardSchemaSha256 === digest(set.forwardSchema),
    'restore identity/schema mismatch',
  );
  insist(
    ['snapshot', 'objects', 'keys'].every(
      (kind) => restore[`${kind}Sha256`] === set.artifacts[kind].sha256,
    ),
    'restore evidence is not joined to artifact bytes',
  );
  insist(
    restore.status === 'RESTORED_ISOLATED' &&
      restore.unresolvedExternalOutcomes === 0 &&
      restore.revocationsAndDeletionsReconciled === true &&
      restore.egressDenied === true,
    'restored state or external-effect isolation unresolved',
  );
  insist(
    timestamp(restore.verifiedAt) <= timestamp(set.createdAt),
    'restore evidence is future-dated',
  );
  exact(
    reports.keys,
    ['schemaVersion', 'objectKeyVersionRefs', 'mailKeyVersionRefs', 'decryptabilityEvidenceSha256'],
    'protected key lineage',
  );
  insist(
    reports.keys.schemaVersion === 1 && HEX.test(reports.keys.decryptabilityEvidenceSha256),
    'protected decryptability evidence missing',
  );
  unique(
    reports.keys.objectKeyVersionRefs,
    /^[a-zA-Z0-9][a-zA-Z0-9:/_.-]{1,250}$/u,
    'object key version references',
  );
  unique(
    reports.keys.mailKeyVersionRefs,
    /^[a-zA-Z0-9][a-zA-Z0-9:/_.-]{1,250}$/u,
    'mail key version references',
  );
  return { artifactCount: ARTIFACTS.length, authenticated: false };
}

function verifyAuthorization(
  set,
  envelope,
  publicKeyBytes,
  trustedKeySha256,
  { now = Date.now() } = {},
) {
  insist(
    HEX.test(trustedKeySha256) && digest(publicKeyBytes) === trustedKeySha256,
    'independently trusted key fingerprint mismatch',
  );
  const key = createPublicKey(publicKeyBytes);
  insist(key.asymmetricKeyType === 'ed25519', 'Ed25519 approval key required');
  exact(envelope, ['payload', 'signature'], 'authorization envelope');
  exact(
    envelope.payload,
    [
      'schemaVersion',
      'scope',
      'recoverySetSha256',
      'targetSha256',
      'issuedAt',
      'expiresAt',
      'operator',
      'nonce',
    ],
    'authorization payload',
  );
  const payload = envelope.payload;
  insist(
    payload.schemaVersion === 1 && payload.scope === 'ISOLATED_APPLICATION_ROLLBACK_REHEARSAL',
    'authorization scope mismatch',
  );
  insist(
    payload.recoverySetSha256 === digest(set) && payload.targetSha256 === digest(set.target),
    'authorization does not bind this set/target',
  );
  const issued = timestamp(payload.issuedAt);
  const expires = timestamp(payload.expiresAt);
  insist(
    issued <= now &&
      now < expires &&
      expires - issued <= 3600000 &&
      expires <= timestamp(set.expiresAt),
    'authorization is expired/future or exceeds one hour',
  );
  insist(
    typeof payload.operator === 'string' &&
      /^[a-zA-Z0-9][a-zA-Z0-9@._-]{2,100}$/u.test(payload.operator) &&
      /^[a-f0-9]{32}$/u.test(payload.nonce),
    'named operator and one-use nonce required',
  );
  insist(
    typeof envelope.signature === 'string' && /^[A-Za-z0-9+/]{86}==$/u.test(envelope.signature),
    'authorization signature invalid',
  );
  insist(
    verify(null, Buffer.from(canonical(payload)), key, Buffer.from(envelope.signature, 'base64')),
    'authorization signature verification failed',
  );
  return payload;
}

function main(args = process.argv.slice(2)) {
  insist(
    args.length === 3 && args[0] === '--check',
    'usage: validate-recovery-set.cjs --check set.json artifact-directory',
  );
  const set = validateRecoverySet(readJson(args[1]));
  const artifacts = verifyArtifacts(set, args[2]);
  return {
    status: 'NOT_REHEARSED',
    recoverySetSha256: digest(set),
    artifacts,
    approvalVerified: false,
    hostedAcceptance: false,
    releaseAcceptance: false,
  };
}
if (require.main === module) {
  try {
    console.log(JSON.stringify(main(), null, 2));
  } catch (error) {
    console.error(
      error.message.startsWith('recovery:')
        ? error.message
        : 'recovery: validation failed; artifact contents withheld',
    );
    process.exitCode = 1;
  }
}
module.exports = {
  ARTIFACTS,
  CHECKS,
  HEX,
  insist,
  exact,
  canonical,
  digest,
  timestamp,
  validateRecoverySet,
  readVerifiedFile,
  readJson,
  verifyArtifacts,
  verifyAuthorization,
  main,
};
