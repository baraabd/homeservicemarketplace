#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '../../..');
const POLICY_ID = 'hsm-r38-offline-v1';
const PAYLOAD_TYPE = 'application/vnd.hsm.release-evidence.v1+json';
const REPOSITORY = 'baraabd/homeservicemarketplace';
const SHA = /^[a-f0-9]{40}$/u;
const HASH = /^[a-f0-9]{64}$/u;
const REQUIRED = Object.freeze({
  'protected-merge': ['release-owner'],
  ci: ['ci-producer'],
  build: ['build-producer'],
  G3: ['finance-owner', 'product-owner'],
  R34: ['reconciliation-owner'],
  R35: ['security-owner', 'finance-owner'],
  R36: ['recovery-owner'],
  R37: ['hosted-acceptance-owner', 'product-owner'],
  scope: ['product-owner'],
  rollback: ['recovery-owner'],
  operations: ['operations-owner'],
});
const HOLD_IDS = [
  'R16_POLICY_BLOCKED',
  'R16_FUNDING_AUTHORITY_BLOCKED',
  'R18-D2',
  'R18-D3',
  'R18-D8',
  'R18-D13',
  'R18-D19',
];
const LIMIT = 64 * 1024 * 1024;
const hash = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

function insist(condition, code) {
  if (!condition) throw Object.assign(new Error(`R38_${code}`), { code: `R38_${code}` });
}
function exact(value, keys, code = 'SHAPE_INVALID') {
  insist(
    value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      Object.keys(value).sort().join(',') === [...keys].sort().join(','),
    code,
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
      (typeof value === 'number' && Number.isFinite(value)),
    'JSON_VALUE_INVALID',
  );
  return JSON.stringify(value);
}
function same(left, right) {
  return canonical(left) === canonical(right);
}
function time(value) {
  insist(
    typeof value === 'string' &&
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/u.test(value) &&
      Number.isFinite(Date.parse(value)) &&
      new Date(value).toISOString().slice(0, 19) === value.slice(0, 19),
    'TIME_INVALID',
  );
  return Date.parse(value);
}
function fresh(value, now, maxAge) {
  const at = time(value);
  insist(at <= now + 30_000 && now - at <= maxAge * 1000, 'EVIDENCE_STALE');
}
function identifier(value) {
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/u.test(value);
}
function origin(value) {
  try {
    const url = new URL(value);
    return (
      url.protocol === 'https:' &&
      url.origin === value &&
      !url.username &&
      !url.password &&
      !url.port &&
      /[a-z]/iu.test(url.hostname) &&
      !url.hostname.includes(':') &&
      !/^(?:localhost|127\.)/u.test(url.hostname) &&
      !url.hostname.endsWith('.local')
    );
  } catch {
    return false;
  }
}
function validateIdentity(value) {
  exact(value, [
    'sourceSha',
    'treeSha',
    'g3SourceSha',
    'g3TreeSha',
    'images',
    'schemaSha256',
    'configSha256',
    'contractSha256',
    'target',
  ]);
  for (const key of ['sourceSha', 'treeSha', 'g3SourceSha', 'g3TreeSha'])
    insist(SHA.test(value[key]) && !/^0+$/u.test(value[key]), 'SOURCE_IDENTITY_INVALID');
  for (const key of ['schemaSha256', 'configSha256', 'contractSha256'])
    insist(HASH.test(value[key]) && !/^0+$/u.test(value[key]), 'IDENTITY_DIGEST_INVALID');
  exact(value.images, ['api', 'migrator', 'web', 'storage']);
  for (const image of Object.values(value.images))
    insist(
      typeof image === 'string' &&
        /^[a-z0-9][a-z0-9.-]*(?::[0-9]{1,5})?\/[a-z0-9][a-z0-9/._-]*@sha256:[a-f0-9]{64}$/u.test(
          image,
        ),
      'IMMUTABLE_IMAGE_REQUIRED',
    );
  exact(value.target, [
    'projectId',
    'environmentId',
    'apiServiceId',
    'webProjectId',
    'apiOrigin',
    'webOrigin',
  ]);
  for (const key of ['projectId', 'environmentId', 'apiServiceId', 'webProjectId'])
    insist(identifier(value.target[key]), 'TARGET_IDENTITY_INVALID');
  insist(origin(value.target.apiOrigin) && origin(value.target.webOrigin), 'TARGET_ORIGIN_INVALID');
}

// Every path component is inspected. A lexical containment check alone does
// not prevent a symlinked parent from redirecting reads or output publication.
function checkedAbsolute(filename, finalKind) {
  const absolute = path.resolve(filename);
  const root = path.parse(absolute).root;
  let current = root;
  const parts = absolute.slice(root.length).split(path.sep).filter(Boolean);
  for (let index = 0; index < parts.length; index += 1) {
    current = path.join(current, parts[index]);
    const stat = fs.lstatSync(current);
    insist(!stat.isSymbolicLink(), 'SYMLINK_REFUSED');
    const last = index === parts.length - 1;
    insist(last && finalKind === 'file' ? stat.isFile() : stat.isDirectory(), 'PATH_TYPE_INVALID');
  }
  return absolute;
}
function relative(value, prefix) {
  insist(
    typeof value === 'string' &&
      value.length < 512 &&
      value.split('/').every((part) => /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u.test(part)) &&
      (!prefix || value.startsWith(`${prefix}/`)),
    'ARTIFACT_PATH_INVALID',
  );
  return value;
}
function readBytes(root, name, maximum = LIMIT) {
  relative(name);
  const filename = checkedAbsolute(path.join(root, name), 'file');
  let fd;
  try {
    fd = fs.openSync(
      filename,
      fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0),
    );
    const before = fs.fstatSync(fd);
    const entry = fs.lstatSync(filename);
    insist(
      before.isFile() &&
        before.nlink === 1 &&
        before.size <= maximum &&
        before.dev === entry.dev &&
        before.ino === entry.ino,
      'FILE_IDENTITY_INVALID',
    );
    const bytes = fs.readFileSync(fd);
    const after = fs.fstatSync(fd);
    insist(
      bytes.length === before.size &&
        before.size === after.size &&
        before.mtimeMs === after.mtimeMs &&
        before.ctimeMs === after.ctimeMs,
      'FILE_CHANGED',
    );
    checkedAbsolute(filename, 'file');
    const finalEntry = fs.lstatSync(filename);
    insist(
      finalEntry.dev === before.dev &&
        finalEntry.ino === before.ino &&
        !finalEntry.isSymbolicLink(),
      'FILE_CHANGED',
    );
    return bytes;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}
function json(bytes) {
  try {
    return JSON.parse(bytes.toString('utf8'));
  } catch {
    insist(false, 'JSON_INVALID');
  }
}
function loadTrust(filename, bundleRoot, now) {
  const absolute = checkedAbsolute(filename, 'file');
  insist(
    absolute !== bundleRoot && !absolute.startsWith(`${bundleRoot}${path.sep}`),
    'TRUST_MUST_BE_INDEPENDENT',
  );
  const trust = json(readBytes(path.dirname(absolute), path.basename(absolute), 262144));
  exact(trust, [
    'schemaVersion',
    'policyId',
    'repository',
    'identity',
    'keys',
    'maxAgeSeconds',
    'browserCases',
    'gateCases',
    'scope',
    'rollout',
    'requiredBranchChecks',
  ]);
  insist(
    trust.schemaVersion === 1 && trust.policyId === POLICY_ID && trust.repository === REPOSITORY,
    'UNKNOWN_POLICY',
  );
  validateIdentity(trust.identity);
  insist(
    Number.isInteger(trust.maxAgeSeconds) &&
      trust.maxAgeSeconds >= 60 &&
      trust.maxAgeSeconds <= 1800,
    'FRESHNESS_POLICY_INVALID',
  );
  insist(
    Array.isArray(trust.keys) && trust.keys.length > 0 && trust.keys.length <= 32,
    'TRUST_KEYS_INVALID',
  );
  const ids = new Set();
  const fingerprints = new Set();
  const roles = new Set(Object.values(REQUIRED).flat());
  for (const key of trust.keys) {
    exact(key, ['id', 'publicKeyPem', 'roles', 'notBefore', 'notAfter']);
    insist(identifier(key.id) && !ids.has(key.id), 'TRUST_KEY_DUPLICATED');
    ids.add(key.id);
    insist(
      Array.isArray(key.roles) &&
        key.roles.length > 0 &&
        new Set(key.roles).size === key.roles.length &&
        key.roles.every((role) => roles.has(role)),
      'TRUST_ROLE_INVALID',
    );
    insist(
      typeof key.publicKeyPem === 'string' &&
        key.publicKeyPem.startsWith('-----BEGIN PUBLIC KEY-----') &&
        key.publicKeyPem.length < 4096,
      'PUBLIC_KEY_REQUIRED',
    );
    const publicKey = crypto.createPublicKey(key.publicKeyPem);
    insist(publicKey.asymmetricKeyType === 'ed25519', 'KEY_ALGORITHM_UNSUPPORTED');
    const fingerprint = hash(publicKey.export({ type: 'spki', format: 'der' }));
    insist(!fingerprints.has(fingerprint), 'TRUST_KEY_MATERIAL_DUPLICATED');
    fingerprints.add(fingerprint);
    insist(time(key.notBefore) <= now && time(key.notAfter) > now, 'TRUST_KEY_EXPIRED');
  }
  insist(
    Array.isArray(trust.requiredBranchChecks) &&
      ['CI gate', 'CodeQL'].every((name) => trust.requiredBranchChecks.includes(name)) &&
      new Set(trust.requiredBranchChecks).size === trust.requiredBranchChecks.length &&
      trust.requiredBranchChecks.every((name) => typeof name === 'string' && name.length <= 160),
    'BRANCH_POLICY_INVALID',
  );
  insist(
    Array.isArray(trust.browserCases) &&
      trust.browserCases.length >= 6 &&
      trust.browserCases.length <= 500 &&
      new Set(trust.browserCases.map((item) => item.id)).size === trust.browserCases.length,
    'BROWSER_POLICY_INVALID',
  );
  for (const item of trust.browserCases) {
    exact(item, ['id', 'role', 'locale', 'direction', 'engine', 'width', 'zoom', 'keyboard']);
    insist(
      identifier(item.id) &&
        ['admin', 'provider', 'customer'].includes(item.role) &&
        ['ar', 'en'].includes(item.locale) &&
        item.direction === (item.locale === 'ar' ? 'rtl' : 'ltr') &&
        ['chromium', 'firefox', 'webkit'].includes(item.engine) &&
        Number.isInteger(item.width) &&
        item.width >= 320 &&
        item.width <= 2560 &&
        [1, 2].includes(item.zoom) &&
        item.keyboard === true,
      'BROWSER_CASE_INVALID',
    );
  }
  for (const role of ['admin', 'provider', 'customer'])
    for (const locale of ['ar', 'en'])
      insist(
        trust.browserCases.some((item) => item.role === role && item.locale === locale),
        'BROWSER_ROLE_LANGUAGE_MISSING',
      );
  exact(trust.gateCases, ['G3', 'R34', 'R35', 'R36', 'R37']);
  for (const cases of Object.values(trust.gateCases))
    insist(
      Array.isArray(cases) &&
        cases.length > 0 &&
        cases.length <= 1000 &&
        cases.every(identifier) &&
        new Set(cases).size === cases.length,
      'GATE_CASE_POLICY_INVALID',
    );
  exact(trust.scope, ['enabledCapabilities', 'holdDecisions']);
  insist(
    Array.isArray(trust.scope.enabledCapabilities) &&
      trust.scope.enabledCapabilities.every(identifier) &&
      new Set(trust.scope.enabledCapabilities).size === trust.scope.enabledCapabilities.length,
    'CAPABILITY_SCOPE_INVALID',
  );
  insist(
    !['live-money', 'provider-payout', 'customer-funds'].some((capability) =>
      trust.scope.enabledCapabilities.includes(capability),
    ),
    'LIVE_SCOPE_UNSUPPORTED',
  );
  insist(
    Array.isArray(trust.scope.holdDecisions) &&
      new Set(trust.scope.holdDecisions.map((item) => item.id)).size ===
        trust.scope.holdDecisions.length &&
      HOLD_IDS.every((id) => trust.scope.holdDecisions.some((item) => item.id === id)),
    'R16_R18_HOLD_DROPPED',
  );
  for (const hold of trust.scope.holdDecisions) {
    exact(hold, ['id', 'capability', 'disposition', 'decisionSha256']);
    insist(
      identifier(hold.id) &&
        identifier(hold.capability) &&
        ['RESOLVED', 'EXCLUDED_DISABLED'].includes(hold.disposition) &&
        HASH.test(hold.decisionSha256),
      'SCOPE_DECISION_INVALID',
    );
    insist(
      hold.disposition !== 'EXCLUDED_DISABLED' ||
        !trust.scope.enabledCapabilities.includes(hold.capability),
      'IN_SCOPE_HOLD_UNRESOLVED',
    );
  }
  return trust;
}
function pae(payload) {
  return Buffer.concat([
    Buffer.from(`DSSEv1 ${Buffer.byteLength(PAYLOAD_TYPE)} ${PAYLOAD_TYPE} ${payload.length} `),
    payload,
  ]);
}
function decode(value, maxLength) {
  insist(
    typeof value === 'string' &&
      value.length <= maxLength &&
      /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u.test(value),
    'BASE64_INVALID',
  );
  const bytes = Buffer.from(value, 'base64');
  insist(bytes.toString('base64') === value, 'BASE64_INVALID');
  return bytes;
}
function verifyEnvelope(bytes, kind, trust, bindingSha256, now) {
  const envelope = json(bytes);
  exact(envelope, ['payloadType', 'payload', 'signatures']);
  insist(
    envelope.payloadType === PAYLOAD_TYPE &&
      Array.isArray(envelope.signatures) &&
      envelope.signatures.length <= trust.keys.length,
    'SIGNATURE_ENVELOPE_INVALID',
  );
  const body = decode(envelope.payload, 2 * 1024 * 1024);
  const payload = json(body);
  insist(Buffer.from(canonical(payload)).equals(body), 'PAYLOAD_NOT_CANONICAL');
  exact(payload, [
    'schemaVersion',
    'kind',
    'bindingSha256',
    'issuedAt',
    'expiresAt',
    'artifacts',
    'data',
  ]);
  insist(
    payload.schemaVersion === 1 && payload.kind === kind && payload.bindingSha256 === bindingSha256,
    'SIGNED_IDENTITY_MISMATCH',
  );
  fresh(payload.issuedAt, now, trust.maxAgeSeconds);
  insist(
    time(payload.expiresAt) > now &&
      time(payload.expiresAt) > time(payload.issuedAt) &&
      time(payload.expiresAt) - time(payload.issuedAt) <= trust.maxAgeSeconds * 1000,
    'SIGNATURE_EXPIRED',
  );
  const signers = new Set();
  const verifiedKeys = [];
  for (const signature of envelope.signatures) {
    exact(signature, ['keyid', 'sig']);
    insist(!signers.has(signature.keyid), 'SIGNER_DUPLICATED');
    signers.add(signature.keyid);
    const key = trust.keys.find((candidate) => candidate.id === signature.keyid);
    insist(
      key &&
        time(key.notBefore) <= time(payload.issuedAt) &&
        time(key.notAfter) >= time(payload.expiresAt),
      'SIGNER_UNTRUSTED',
    );
    const sig = decode(signature.sig, 88);
    insist(
      sig.length === 64 && crypto.verify(null, pae(body), key.publicKeyPem, sig),
      'SIGNATURE_INVALID',
    );
    verifiedKeys.push(key);
  }
  // A key can carry several trusted roles but can satisfy only one independent
  // approval. Find a complete matching; greedy selection depends on signature
  // order and rejects valid combinations of specialist and multi-role keys.
  const roleByKey = new Map();
  function assignRole(role, visited) {
    for (const key of verifiedKeys) {
      if (!key.roles.includes(role) || visited.has(key.id)) continue;
      visited.add(key.id);
      const previous = roleByKey.get(key.id);
      if (previous === undefined || assignRole(previous, visited)) {
        roleByKey.set(key.id, role);
        return true;
      }
    }
    return false;
  }
  insist(
    REQUIRED[kind].every((role) => assignRole(role, new Set())),
    'INDEPENDENT_APPROVAL_MISSING',
  );
  insist(
    Array.isArray(payload.artifacts) &&
      payload.artifacts.length > 0 &&
      payload.artifacts.length <= 2000,
    'ARTIFACT_INVENTORY_INVALID',
  );
  return payload;
}
async function ciPolicy() {
  const filename = path.join(ROOT, '.github/scripts/pr-acceptance.mjs');
  const [pr, wave, g3, protection] = await Promise.all([
    import(pathToFileURL(filename).href),
    import(pathToFileURL(path.join(ROOT, '.github/scripts/wave-gate.mjs')).href),
    import(pathToFileURL(path.join(ROOT, '.github/scripts/g3-record.mjs')).href),
    import(pathToFileURL(path.join(ROOT, '.github/scripts/production-governance.mjs')).href),
  ]);
  return {
    ...pr,
    sha256: hash(fs.readFileSync(filename)),
    g3RequiredEvidence: wave.G3_REQUIRED_EVIDENCE,
    readG3Bundle: g3.readBundle,
    g3RecordProblems: g3.recordProblems,
    requiredBranchChecks: protection.REQUIRED_CHECKS,
    requiredCheckPublishers: protection.REQUIRED_CHECK_PUBLISHERS,
    protectionSnapshotProblems: protection.protectionSnapshotProblems,
  };
}
function artifactJson(context, name) {
  relative(name, 'artifacts');
  const file = context.artifacts.get(name);
  insist(file && file.format === 'json', 'DECLARED_JSON_ARTIFACT_REQUIRED');
  return json(file.bytes);
}
function entryExists(filename) {
  try {
    fs.lstatSync(filename);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}
function verifyPublication(root, files) {
  insist(
    !entryExists(path.join(root, 'INCOMPLETE')) &&
      !entryExists(path.join(root, 'PUBLICATION.pending')),
    'PUBLICATION_INCOMPLETE',
  );
  if (!entryExists(path.join(root, 'PUBLICATION.json'))) return;
  const marker = json(readBytes(root, 'PUBLICATION.json', 2 * 1024 * 1024));
  exact(marker, ['schemaVersion', 'kind', 'committedAt', 'files']);
  time(marker.committedAt);
  insist(
    marker.schemaVersion === 1 &&
      marker.kind === 'SIGNED_EVIDENCE_BUNDLE' &&
      Array.isArray(marker.files) &&
      marker.files.length <= 5000 &&
      marker.files.length >= files.size,
    'PUBLICATION_INVENTORY_INVALID',
  );
  const seen = new Set();
  for (const entry of marker.files) {
    exact(entry, ['path', 'sha256', 'size']);
    relative(entry.path);
    insist(
      !seen.has(entry.path) && (files.has(entry.path) || entry.path === 'assessment.json'),
      'PUBLICATION_INVENTORY_INVALID',
    );
    seen.add(entry.path);
    const bytes = files.get(entry.path) || readBytes(root, entry.path, 262144);
    insist(
      entry.sha256 === hash(bytes) && entry.size === bytes.length,
      'PUBLICATION_DIGEST_MISMATCH',
    );
  }
  insist(
    [...files.keys()].every((name) => seen.has(name)),
    'PUBLICATION_INVENTORY_INVALID',
  );
}
async function validateCandidate({ root, trustPath, now = Date.now() }) {
  root = checkedAbsolute(root, 'directory');
  insist(
    !entryExists(path.join(root, 'INCOMPLETE')) &&
      !entryExists(path.join(root, 'PUBLICATION.pending')),
    'PUBLICATION_INCOMPLETE',
  );
  const trust = loadTrust(trustPath, root, now);
  const candidateBytes = readBytes(root, 'candidate.json', 262144);
  const candidate = json(candidateBytes);
  exact(candidate, [
    'schemaVersion',
    'policyId',
    'repository',
    'identity',
    'flags',
    'ciPolicySha256',
    'scopeSha256',
    'rolloutSha256',
    'browserMatrixSha256',
    'gateCasesSha256',
    'evidence',
  ]);
  insist(
    candidate.schemaVersion === 1 &&
      candidate.policyId === POLICY_ID &&
      candidate.repository === REPOSITORY,
    'UNKNOWN_POLICY',
  );
  validateIdentity(candidate.identity);
  insist(same(candidate.identity, trust.identity), 'INDEPENDENT_TARGET_MISMATCH');
  exact(candidate.flags, ['liveMoney', 'payouts', 'customerFunds']);
  insist(
    Object.values(candidate.flags).every((flag) => flag === false),
    'LIVE_FLAGS_FORBIDDEN',
  );
  const policy = await ciPolicy();
  insist(
    policy.requiredBranchChecks.every((name) => trust.requiredBranchChecks.includes(name)),
    'BRANCH_POLICY_INVALID',
  );
  insist(candidate.ciPolicySha256 === policy.sha256, 'UNKNOWN_CI_POLICY');
  insist(
    candidate.scopeSha256 === hash(canonical(trust.scope)) &&
      candidate.rolloutSha256 === hash(canonical(trust.rollout)) &&
      candidate.browserMatrixSha256 === hash(canonical(trust.browserCases)) &&
      candidate.gateCasesSha256 === hash(canonical(trust.gateCases)),
    'APPROVAL_BINDING_MISMATCH',
  );
  exact(candidate.evidence, Object.keys(REQUIRED), 'REQUIRED_GATE_MISSING');
  const { evidence: ignored, ...binding } = candidate;
  void ignored;
  const bindingSha256 = hash(canonical(binding));
  const files = new Map([['candidate.json', candidateBytes]]);
  const evidence = new Map();
  const artifacts = new Map();
  const envelopePaths = new Set();
  let totalBytes = candidateBytes.length;
  for (const kind of Object.keys(REQUIRED)) {
    const reference = candidate.evidence[kind];
    exact(reference, ['path', 'sha256']);
    relative(reference.path, 'evidence');
    insist(
      HASH.test(reference.sha256) && !envelopePaths.has(reference.path),
      'EVIDENCE_REFERENCE_INVALID',
    );
    envelopePaths.add(reference.path);
    const bytes = readBytes(root, reference.path, 2 * 1024 * 1024);
    insist(hash(bytes) === reference.sha256, 'EVIDENCE_DIGEST_MISMATCH');
    const payload = verifyEnvelope(bytes, kind, trust, bindingSha256, now);
    files.set(reference.path, bytes);
    evidence.set(kind, payload);
    totalBytes += bytes.length;
    const listed = new Set();
    for (const descriptor of payload.artifacts) {
      exact(descriptor, ['path', 'sha256', 'size', 'format']);
      relative(descriptor.path, 'artifacts');
      insist(
        HASH.test(descriptor.sha256) &&
          Number.isSafeInteger(descriptor.size) &&
          descriptor.size > 0 &&
          descriptor.size <= LIMIT &&
          ['json', 'binary'].includes(descriptor.format) &&
          !listed.has(descriptor.path),
        'ARTIFACT_DESCRIPTOR_INVALID',
      );
      listed.add(descriptor.path);
      const current = artifacts.get(descriptor.path);
      if (current) {
        insist(same(current.descriptor, descriptor), 'ARTIFACT_IDENTITY_CONFLICT');
        continue;
      }
      const artifact = readBytes(root, descriptor.path);
      insist(
        artifact.length === descriptor.size && hash(artifact) === descriptor.sha256,
        'ARTIFACT_DIGEST_MISMATCH',
      );
      artifacts.set(descriptor.path, { descriptor, bytes: artifact, format: descriptor.format });
      files.set(descriptor.path, artifact);
      totalBytes += artifact.length;
      insist(totalBytes <= 256 * 1024 * 1024, 'BUNDLE_SIZE_LIMIT');
    }
  }
  verifyPublication(root, files);
  return {
    candidate,
    candidateSha256: hash(candidateBytes),
    bindingSha256,
    trust,
    policy,
    evidence,
    artifacts,
    files,
    now,
  };
}
function summary(context) {
  return {
    status: 'SIGNED_BYTES_VALIDATED_OFFLINE',
    candidateSha256: context.candidateSha256,
    sourceSha: context.candidate.identity.sourceSha,
    treeSha: context.candidate.identity.treeSha,
    evidenceKinds: [...context.evidence.keys()],
    artifactCount: context.artifacts.size,
    remoteAcceptance: 'NOT_EVALUATED',
    productionDecision: 'NO_GO',
    deploymentAuthorized: false,
  };
}
function cliArgs(argv, allowOutput = false) {
  const expected = allowOutput ? ['--root', '--trust', '--output'] : ['--root', '--trust'];
  insist(
    argv.length === expected.length * 2 &&
      expected.every(
        (name, index) => argv[index * 2] === name && typeof argv[index * 2 + 1] === 'string',
      ),
    'CLI_ARGUMENTS_INVALID',
  );
  return { root: argv[1], trustPath: argv[3], ...(allowOutput && { output: argv[5] }) };
}
function printFailure(error) {
  console.error(error.code || 'R38_INPUT_OR_PROVENANCE_UNAVAILABLE');
  process.exitCode = 1;
}
if (require.main === module)
  Promise.resolve()
    .then(() => validateCandidate(cliArgs(process.argv.slice(2))))
    .then((context) => console.log(JSON.stringify(summary(context), null, 2)))
    .catch(printFailure);

module.exports = {
  ROOT,
  POLICY_ID,
  PAYLOAD_TYPE,
  REPOSITORY,
  REQUIRED,
  HOLD_IDS,
  SHA,
  HASH,
  hash,
  canonical,
  same,
  time,
  fresh,
  identifier,
  insist,
  exact,
  origin,
  checkedAbsolute,
  relative,
  readBytes,
  json,
  ciPolicy,
  pae,
  verifyEnvelope,
  artifactJson,
  entryExists,
  verifyPublication,
  validateCandidate,
  summary,
  cliArgs,
  printFailure,
};
