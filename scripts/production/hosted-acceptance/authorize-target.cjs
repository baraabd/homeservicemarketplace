#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const { createHash, createPublicKey, verify } = require('node:crypto');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '../../..');
const HEX = /^[a-f0-9]{64}$/u;
const SHA = /^[a-f0-9]{40}$/u;
const ID = /^[A-Za-z0-9][A-Za-z0-9_.:@-]{2,100}$/u;
const identifier = (value) => typeof value === 'string' && ID.test(value);
const SUITES = ['SECURITY', 'LOAD', 'FAILURE_OBSERVATION'];
const GATE_FILES = [
  '.github/scripts/g3-record.mjs',
  '.github/scripts/g2-record.mjs',
  '.github/scripts/wave-gate.mjs',
  'docs/production-readiness/post-r18/SPRINT_REGISTRY.json',
  'docs/production-readiness/post-r18/gates/g1/SOURCE_MANIFEST.json',
  'docs/production-readiness/post-r18/gates/g2/SOURCE_MANIFEST.json',
  'docs/production-readiness/post-r18/gates/g2/evidence/r25-summary.json',
  'docs/production-readiness/post-r18/gates/g3/SOURCE_MANIFEST.json',
  'docs/production-readiness/post-r18/waves/wave-02.plan.json',
  'docs/production-readiness/post-r18/waves/wave-02.closeout.json',
  'docs/production-readiness/post-r18/waves/wave-03.plan.json',
  'docs/production-readiness/post-r18/waves/wave-04.plan.json',
  '.github/scripts/g2-current-record.mjs',
  '.github/scripts/g2-legacy-record.mjs',
  '.github/scripts/sprint-registry.mjs',
];

function insist(condition, code) {
  if (!condition) throw new Error(`R37_${code}`);
}
function exact(value, fields, label) {
  insist(
    value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      Object.keys(value).length === fields.length &&
      fields.every((key) => Object.hasOwn(value, key)),
    `INVALID_${label}`,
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
      ['string', 'boolean'].includes(typeof value) ||
      (typeof value === 'number' && Number.isFinite(value)),
    'INVALID_CANONICAL_VALUE',
  );
  return JSON.stringify(value);
}
function digest(value) {
  return createHash('sha256')
    .update(Buffer.isBuffer(value) || typeof value === 'string' ? value : canonical(value))
    .digest('hex');
}
function timestamp(value) {
  insist(
    typeof value === 'string' &&
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value) &&
      Number.isFinite(Date.parse(value)) &&
      new Date(value).toISOString() === value,
    'INVALID_TIMESTAMP',
  );
  return Date.parse(value);
}
function integer(value, min, max, name) {
  insist(Number.isSafeInteger(value) && value >= min && value <= max, `INVALID_${name}`);
}
function publicKey(value) {
  let key;
  try {
    key = createPublicKey(value);
  } catch {
    throw new Error('R37_INVALID_PUBLIC_KEY');
  }
  insist(key.asymmetricKeyType === 'ed25519', 'ED25519_REQUIRED');
  return key;
}
function keyFingerprint(value) {
  const key = value?.type === 'public' ? value : publicKey(value);
  insist(key.asymmetricKeyType === 'ed25519', 'ED25519_REQUIRED');
  return digest(key.export({ type: 'spki', format: 'der' }));
}
function verifyEnvelope(envelope, keyBytes, trustedFingerprint) {
  exact(envelope, ['payload', 'signature'], 'SIGNED_ENVELOPE');
  insist(
    HEX.test(trustedFingerprint) && keyFingerprint(keyBytes) === trustedFingerprint,
    'INDEPENDENT_KEY_PIN_MISMATCH',
  );
  insist(
    typeof envelope.signature === 'string' && /^[A-Za-z0-9+/]{86}==$/u.test(envelope.signature),
    'INVALID_SIGNATURE',
  );
  insist(
    verify(
      null,
      Buffer.from(canonical(envelope.payload)),
      publicKey(keyBytes),
      Buffer.from(envelope.signature, 'base64'),
    ),
    'SIGNATURE_MISMATCH',
  );
  return envelope.payload;
}

const blocked = new net.BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
])
  blocked.addSubnet(address, prefix, 'ipv4');
function publicIpv4(value) {
  return typeof value === 'string' && net.isIPv4(value) && !blocked.check(value, 'ipv4');
}
function validateOrigin(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('R37_INVALID_ORIGIN');
  }
  insist(
    typeof value === 'string' &&
      url.protocol === 'https:' &&
      url.origin === value &&
      !url.username &&
      !url.password &&
      !url.port &&
      !net.isIP(url.hostname) &&
      /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/u.test(
        url.hostname,
      ) &&
      !/\.(?:localhost|local|internal|test|invalid|onion)$/u.test(url.hostname),
    'INVALID_ORIGIN',
  );
  return url;
}
function validateTarget(target) {
  exact(
    target,
    ['accountId', 'environmentId', 'region', 'isolationReference', 'api', 'web'],
    'TARGET',
  );
  for (const field of ['accountId', 'environmentId', 'region', 'isolationReference'])
    insist(identifier(target[field]), 'TARGET_ID_REQUIRED');
  for (const name of ['api', 'web']) {
    const service = target[name];
    exact(service, ['origin', 'serviceId', 'addresses'], 'SERVICE_TARGET');
    validateOrigin(service.origin);
    insist(identifier(service.serviceId), 'SERVICE_ID_REQUIRED');
    insist(
      Array.isArray(service.addresses) &&
        service.addresses.length >= 1 &&
        service.addresses.length <= 4 &&
        new Set(service.addresses).size === service.addresses.length &&
        service.addresses.every(publicIpv4),
      'PUBLIC_IPV4_PIN_REQUIRED',
    );
  }
  if (target.api.origin === target.web.origin)
    insist(
      canonical(target.api.addresses) === canonical(target.web.addresses),
      'SAME_ORIGIN_DNS_PINS_DIFFER',
    );
}
function validateRelease(release) {
  exact(
    release,
    ['sourceSha', 'sourceTreeSha', 'images', 'apiConfigSha256', 'webConfigFingerprint'],
    'RELEASE',
  );
  insist(
    SHA.test(release.sourceSha) && SHA.test(release.sourceTreeSha),
    'IMMUTABLE_SOURCE_REQUIRED',
  );
  exact(release.images, ['api', 'web', 'migrator'], 'IMAGES');
  for (const image of Object.values(release.images))
    insist(
      typeof image === 'string' && /^[a-z0-9][a-z0-9./_-]{2,200}@sha256:[a-f0-9]{64}$/u.test(image),
      'IMMUTABLE_IMAGE_REQUIRED',
    );
  insist(new Set(Object.values(release.images)).size === 3, 'DISTINCT_IMAGE_IDENTITIES_REQUIRED');
  insist(
    HEX.test(release.apiConfigSha256) && HEX.test(release.webConfigFingerprint),
    'CONFIG_FINGERPRINT_REQUIRED',
  );
}
function validateBudgets(budgets) {
  exact(
    budgets,
    [
      'requestsPerSecond',
      'maxConnections',
      'maxRequests',
      'maxTotalBytes',
      'maxResponseBytes',
      'requestTimeoutMs',
      'maxDurationMs',
      'maxErrorRate',
      'maxConsecutiveErrors',
      'maxLatencyMs',
      'maxP95LatencyMs',
      'errorRateMinSamples',
    ],
    'BUDGETS',
  );
  for (const [name, min, max] of [
    ['requestsPerSecond', 1, 50],
    ['maxConnections', 1, 16],
    ['maxRequests', 1, 2000],
    ['maxTotalBytes', 65536, 256 * 1024 * 1024],
    ['maxResponseBytes', 1024, 1024 * 1024],
    ['requestTimeoutMs', 100, 15000],
    ['maxDurationMs', 1000, 3600000],
    ['maxConsecutiveErrors', 1, 10],
    ['maxLatencyMs', 1, 15000],
    ['maxP95LatencyMs', 1, 15000],
    ['errorRateMinSamples', 1, 20],
  ])
    integer(budgets[name], min, max, name);
  insist(
    typeof budgets.maxErrorRate === 'number' &&
      Number.isFinite(budgets.maxErrorRate) &&
      budgets.maxErrorRate >= 0 &&
      budgets.maxErrorRate <= 0.1,
    'INVALID_ERROR_RATE',
  );
  insist(
    budgets.maxP95LatencyMs <= budgets.maxLatencyMs &&
      budgets.maxLatencyMs <= budgets.requestTimeoutMs,
    'INCONSISTENT_LATENCY_LIMITS',
  );
}
function validateWorkload(workload, suite, budgets) {
  exact(
    workload,
    ['schema', 'datasetSha256', 'subjects', 'privateDocument', 'profiles', 'failure'],
    'WORKLOAD',
  );
  insist(
    workload.schema === 'hsm.hosted-workload/v1' && HEX.test(workload.datasetSha256),
    'SYNTHETIC_DATASET_REQUIRED',
  );
  exact(workload.subjects, ['customer', 'provider', 'admin'], 'SUBJECTS');
  const ids = [];
  for (const [role, subject] of Object.entries(workload.subjects)) {
    exact(subject, ['userId', 'roles', 'cookieSha256'], 'SYNTHETIC_SUBJECT');
    insist(
      identifier(subject.userId) &&
        Array.isArray(subject.roles) &&
        subject.roles.includes(role) &&
        subject.roles.length <= 3 &&
        new Set(subject.roles).size === subject.roles.length &&
        subject.roles.every((r) => ['customer', 'provider', 'admin'].includes(r)) &&
        HEX.test(subject.cookieSha256),
      'INVALID_SUBJECT',
    );
    // Permission-negative probes require actually separate non-admin subjects.
    insist(role === 'admin' || !subject.roles.includes('admin'), 'NEGATIVE_SUBJECT_HAS_ADMIN_ROLE');
    ids.push(subject.userId);
  }
  insist(new Set(ids).size === 3, 'SYNTHETIC_SUBJECTS_MUST_DIFFER');
  if (suite === 'SECURITY') {
    exact(workload.privateDocument, ['id', 'sha256'], 'PRIVATE_DOCUMENT');
    insist(
      identifier(workload.privateDocument.id) && HEX.test(workload.privateDocument.sha256),
      'SYNTHETIC_PRIVATE_DOCUMENT_REQUIRED',
    );
  } else insist(workload.privateDocument === null, 'UNEXPECTED_PRIVATE_DOCUMENT');
  insist(Array.isArray(workload.profiles), 'INVALID_PROFILES');
  if (suite === 'LOAD') {
    insist(workload.profiles.length === 3 && workload.failure === null, 'INVALID_LOAD_PROFILE');
    const names = ['normal', 'burst', 'post-burst-recovery'];
    for (const [i, profile] of workload.profiles.entries()) {
      exact(profile, ['name', 'requests', 'concurrency'], 'PROFILE');
      insist(profile.name === names[i], 'INVALID_PROFILE_ORDER');
      integer(profile.requests, 20, 600, 'PROFILE_REQUESTS');
      integer(profile.concurrency, 1, budgets.maxConnections, 'PROFILE_CONNECTIONS');
    }
    insist(
      workload.profiles.reduce((sum, p) => sum + p.requests, 0) + 11 <= budgets.maxRequests,
      'INSUFFICIENT_REQUEST_BUDGET',
    );
  } else {
    insist(workload.profiles.length === 0, 'UNEXPECTED_LOAD_PROFILE');
    if (suite === 'FAILURE_OBSERVATION') {
      exact(
        workload.failure,
        ['dependency', 'faultReference', 'samplesPerPhase', 'intervalMs'],
        'FAILURE_PROFILE',
      );
      insist(
        ['postgres', 'redis'].includes(workload.failure.dependency) &&
          identifier(workload.failure.faultReference),
        'FAULT_ADAPTER_UNSUPPORTED',
      );
      integer(workload.failure.samplesPerPhase, 2, 60, 'FAILURE_SAMPLES');
      integer(workload.failure.intervalMs, 1000, 30000, 'FAILURE_INTERVAL');
      insist(
        workload.failure.samplesPerPhase * 6 + 11 <= budgets.maxRequests,
        'INSUFFICIENT_REQUEST_BUDGET',
      );
    } else insist(workload.failure === null, 'UNEXPECTED_FAILURE_PROFILE');
  }
}
function validateAuthorization(payload, { now = Date.now(), allowExpired = false } = {}) {
  exact(
    payload,
    [
      'schema',
      'runId',
      'suite',
      'approverId',
      'operatorId',
      'stopOwnerId',
      'operatorKeySha256',
      'runnerId',
      'nonceDirectory',
      'issuedAt',
      'startsAt',
      'expiresAt',
      'target',
      'release',
      'deploymentSha256',
      'budgets',
      'workload',
    ],
    'AUTHORIZATION',
  );
  insist(
    payload.schema === 'hsm.hosted-authorization/v1' && SUITES.includes(payload.suite),
    'AUTHORIZATION_SCOPE',
  );
  for (const key of ['runId', 'approverId', 'operatorId', 'stopOwnerId', 'runnerId'])
    insist(identifier(payload[key]), 'NAMED_AUTHORITY_REQUIRED');
  insist(
    payload.operatorId !== payload.approverId &&
      HEX.test(payload.operatorKeySha256) &&
      HEX.test(payload.deploymentSha256),
    'INDEPENDENT_APPROVAL_REQUIRED',
  );
  insist(
    typeof payload.nonceDirectory === 'string' &&
      path.isAbsolute(payload.nonceDirectory) &&
      path.normalize(payload.nonceDirectory) === payload.nonceDirectory &&
      !payload.nonceDirectory.includes('\0'),
    'FIXED_NONCE_DIRECTORY_REQUIRED',
  );
  const issued = timestamp(payload.issuedAt),
    start = timestamp(payload.startsAt),
    end = timestamp(payload.expiresAt);
  insist(issued <= start && end > start && end - issued <= 3600000, 'AUTHORIZATION_WINDOW');
  if (!allowExpired)
    insist(issued <= now && now >= start && now < end, 'AUTHORIZATION_EXPIRED_OR_NOT_STARTED');
  validateTarget(payload.target);
  validateRelease(payload.release);
  validateBudgets(payload.budgets);
  insist(payload.budgets.maxDurationMs <= end - start, 'DURATION_EXCEEDS_WINDOW');
  validateWorkload(payload.workload, payload.suite, payload.budgets);
  return payload;
}
function verifyDeployment(envelope, bytes, pin, authorization, { now = Date.now() } = {}) {
  const payload = verifyEnvelope(envelope, bytes, pin);
  exact(
    payload,
    [
      'schema',
      'observerId',
      'observedAt',
      'targetSha256',
      'releaseSha256',
      'controlPlaneEvidenceSha256',
      'recordReference',
    ],
    'DEPLOYMENT_OBSERVATION',
  );
  insist(
    payload.schema === 'hsm.hosted-deployment/v1' &&
      identifier(payload.observerId) &&
      identifier(payload.recordReference) &&
      HEX.test(payload.controlPlaneEvidenceSha256),
    'DEPLOYMENT_PROVENANCE_REQUIRED',
  );
  insist(
    digest(payload) === authorization.deploymentSha256 &&
      payload.targetSha256 === digest(authorization.target) &&
      payload.releaseSha256 === digest(authorization.release),
    'DEPLOYMENT_SCOPE_MISMATCH',
  );
  insist(
    payload.observerId !== authorization.operatorId && pin !== authorization.operatorKeySha256,
    'INDEPENDENT_DEPLOYMENT_OBSERVER_REQUIRED',
  );
  const at = timestamp(payload.observedAt);
  insist(at <= now && now - at <= 15 * 60 * 1000, 'DEPLOYMENT_OBSERVATION_STALE');
  return payload;
}

function readFile(file, { privateFile = false, limit = 2 * 1024 * 1024 } = {}) {
  const resolved = path.resolve(file);
  insist(fs.realpathSync(resolved) === resolved, 'SYMLINKED_INPUT');
  const fd = fs.openSync(
    resolved,
    fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK,
  );
  try {
    const before = fs.fstatSync(fd, { bigint: true });
    insist(
      before.isFile() && before.nlink === 1n && before.size > 0n && before.size <= BigInt(limit),
      'BOUNDED_REGULAR_FILE_REQUIRED',
    );
    insist(
      (before.mode & (privateFile ? 0o077n : 0o022n)) === 0n &&
        (!privateFile || !process.getuid || before.uid === BigInt(process.getuid())),
      'INPUT_PERMISSIONS',
    );
    const chunks = [];
    let total = 0;
    while (true) {
      const buffer = Buffer.alloc(Math.min(65536, limit + 1 - total));
      const count = fs.readSync(fd, buffer, 0, buffer.length, total);
      if (count === 0) break;
      total += count;
      insist(total <= limit, 'INPUT_GREW_BEYOND_LIMIT');
      chunks.push(buffer.subarray(0, count));
    }
    const bytes = Buffer.concat(chunks);
    const after = fs.fstatSync(fd, { bigint: true });
    insist(
      bytes.length <= limit &&
        ['dev', 'ino', 'size', 'mtimeNs', 'ctimeNs'].every((key) => before[key] === after[key]),
      'INPUT_CHANGED',
    );
    return bytes;
  } finally {
    fs.closeSync(fd);
  }
}
function readJson(file, options) {
  try {
    return JSON.parse(readFile(file, options).toString('utf8'));
  } catch (error) {
    if (error.message.startsWith('R37_')) throw error;
    throw new Error('R37_INVALID_INPUT_JSON', { cause: error });
  }
}
function git(args) {
  const result = spawnSync('git', args, {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 10000,
    maxBuffer: 1024 * 1024,
  });
  insist(result.status === 0 && !result.error, 'SOURCE_CHECK_FAILED');
  return result.stdout.trim();
}
function gateFingerprint() {
  return digest(GATE_FILES.map((file) => [file, digest(fs.readFileSync(path.join(ROOT, file)))]));
}
function requireReady(authorization) {
  // No environment flag or caller callback can replace this real command.
  const result = spawnSync(
    process.execPath,
    [path.join(ROOT, '.github/scripts/g3-record.mjs'), '--ready', 'R37'],
    {
      cwd: ROOT,
      encoding: 'utf8',
      timeout: 10000,
      maxBuffer: 65536,
      env: { PATH: process.env.PATH },
    },
  );
  insist(result.status === 0 && !result.error, 'G3_NOT_READY');
  insist(
    git(['rev-parse', 'HEAD']) === authorization.release.sourceSha &&
      git(['rev-parse', 'HEAD^{tree}']) === authorization.release.sourceTreeSha &&
      git(['status', '--porcelain', '--untracked-files=normal']) === '',
    'SOURCE_NOT_CLEAN_OR_MISMATCHED',
  );
  const gate = JSON.parse(fs.readFileSync(path.join(ROOT, GATE_FILES[7]), 'utf8'));
  insist(SHA.test(gate.frozenBaseSha), 'G3_FROZEN_BASE_REQUIRED');
  git(['merge-base', '--is-ancestor', gate.frozenBaseSha, authorization.release.sourceSha]);
  return { frozenBaseSha: gate.frozenBaseSha, fingerprint: gateFingerprint() };
}

function main(args = process.argv.slice(2)) {
  insist(args.length === 4 && args[0] === '--check', 'USAGE_AUTHORIZE_CHECK');
  const authorization = validateAuthorization(
    verifyEnvelope(readJson(args[1]), readFile(args[2]), args[3]),
  );
  console.log(
    JSON.stringify({
      schema: 'hsm.hosted-preflight/v1',
      runId: authorization.runId,
      authorizationSha256: digest(authorization),
      status: 'AUTHORIZATION_VERIFIED_ONLY',
      networkRequests: 0,
      hostedAcceptance: false,
    }),
  );
}
if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(error.message.startsWith('R37_') ? error.message : 'R37_INPUT_UNREADABLE');
    process.exitCode = 1;
  }
}
module.exports = {
  ROOT,
  HEX,
  SHA,
  SUITES,
  insist,
  exact,
  canonical,
  digest,
  timestamp,
  integer,
  keyFingerprint,
  verifyEnvelope,
  publicIpv4,
  validateOrigin,
  validateAuthorization,
  verifyDeployment,
  readFile,
  readJson,
  gateFingerprint,
  requireReady,
  main,
};
