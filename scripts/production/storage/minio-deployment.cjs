#!/usr/bin/env node
'use strict';

// Offline comparison only. Neither an operator-provided hash nor an image
// label authenticates provenance. This checker never deploys, opens a volume,
// reads credentials or claims that a hosted network/restore test passed.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { readJsonFile } = require('../platform/validate-plan.cjs');

const GUARD = path.resolve(__dirname, '../../../infra/production/storage/minio/guard');
const HASH = /^[a-f0-9]{64}$/u;
const SOURCE = /^[a-f0-9]{40}$/u;
const IMAGE = /^[a-z0-9.-]+(?::[0-9]+)?\/[a-z0-9._/-]+@sha256:[a-f0-9]{64}$/u;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;

function requireCondition(condition, code) {
  if (!condition) {
    const error = new Error(code);
    error.code = code;
    throw error;
  }
}
function exact(value, fields, code) {
  requireCondition(
    value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      Object.keys(value).length === fields.length &&
      fields.every((field) => Object.hasOwn(value, field)),
    code,
  );
}
function hash(value) {
  return typeof value === 'string' && HASH.test(value) && !/^0+$/u.test(value);
}
function sha(value) {
  return typeof value === 'string' && SOURCE.test(value) && !/^0+$/u.test(value);
}
function image(value) {
  return (
    typeof value === 'string' &&
    IMAGE.test(value) &&
    !value.includes('//') &&
    !value.split('/').includes('..') &&
    hash(value.slice(value.lastIndexOf(':') + 1))
  );
}
function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') {
    return (
      '{' +
      Object.keys(value)
        .sort()
        .map((key) => JSON.stringify(key) + ':' + canonical(value[key]))
        .join(',') +
      '}'
    );
  }
  return JSON.stringify(value);
}
function digest(value) {
  return createHash('sha256').update(value).digest('hex');
}
function guardDigests() {
  return {
    configSha256: digest(fs.readFileSync(path.join(GUARD, 'nginx.conf'))),
    launcherSha256: digest(fs.readFileSync(path.join(GUARD, 'start.sh'))),
  };
}
function same(actual, expected, code) {
  requireCondition(canonical(actual) === canonical(expected), code);
}
function httpsOrigin(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.origin === value && !url.username && !url.password;
  } catch {
    return false;
  }
}

function validateArtifactPlan(plan) {
  exact(plan, ['schemaVersion', 'sourceSha', 'minio', 'nginx', 'guard'], 'MINIO_PLAN_FIELDS');
  requireCondition(plan.schemaVersion === 1 && sha(plan.sourceSha), 'MINIO_PLAN_SOURCE');
  exact(
    plan.minio,
    ['image', 'binarySha256', 'moduleVersion', 'sourceCommit', 'provenanceSha256'],
    'MINIO_ARTIFACT_FIELDS',
  );
  exact(plan.nginx, ['image', 'provenanceSha256'], 'MINIO_NGINX_FIELDS');
  exact(plan.guard, ['configSha256', 'launcherSha256'], 'MINIO_GUARD_FIELDS');
  requireCondition(image(plan.minio.image) && image(plan.nginx.image), 'MINIO_IMMUTABLE_IMAGES');
  requireCondition(plan.minio.image !== plan.nginx.image, 'MINIO_DISTINCT_IMAGES');
  requireCondition(hash(plan.minio.binarySha256), 'MINIO_BINARY_DIGEST');
  requireCondition(
    hash(plan.minio.provenanceSha256) && hash(plan.nginx.provenanceSha256),
    'MINIO_PROVENANCE_REQUIRED',
  );
  // RegExp.exec coerces arrays into strings. The verified build argument must
  // retain its exact JSON string identity instead of accepting a coerced value.
  const module =
    typeof plan.minio.moduleVersion === 'string' &&
    /^v0\.0\.0-[0-9]{14}-([a-f0-9]{12})$/u.exec(plan.minio.moduleVersion);
  requireCondition(
    module && sha(plan.minio.sourceCommit) && plan.minio.sourceCommit.startsWith(module[1]),
    'MINIO_MODULE_SOURCE_MISMATCH',
  );
  same(plan.guard, guardDigests(), 'MINIO_GUARD_SOURCE_MISMATCH');
  return {
    status: 'ARTIFACT_INPUTS_CHECKED',
    artifactPlanSha256: digest(canonical(plan)),
    deploymentStarted: false,
    provenanceAuthenticated: false,
    hostedAcceptance: 'NOT_EVALUATED',
    buildArgs: {
      MINIO_ARTIFACT_IMAGE: plan.minio.image,
      MINIO_BINARY_SHA256: plan.minio.binarySha256,
      MINIO_MODULE_VERSION: plan.minio.moduleVersion,
      MINIO_SOURCE_COMMIT: plan.minio.sourceCommit,
      MINIO_PROVENANCE_SHA256: plan.minio.provenanceSha256,
      NGINX_RUNTIME_IMAGE: plan.nginx.image,
      NGINX_PROVENANCE_SHA256: plan.nginx.provenanceSha256,
      SOURCE_SHA: plan.sourceSha,
      ARTIFACT_PLAN_SHA256: digest(canonical(plan)),
      GUARD_CONFIG_SHA256: plan.guard.configSha256,
      GUARD_LAUNCHER_SHA256: plan.guard.launcherSha256,
    },
  };
}

function validateDeployment(plan, expected, observed) {
  const artifact = validateArtifactPlan(plan);
  exact(
    expected,
    ['image', 'projectId', 'environmentId', 'serviceId', 'volumeId', 'storageTlsOrigin'],
    'MINIO_EXPECTED_TARGET_FIELDS',
  );
  requireCondition(image(expected.image), 'MINIO_DEPLOYED_IMAGE_DIGEST');
  for (const key of ['projectId', 'environmentId', 'serviceId', 'volumeId']) {
    requireCondition(
      typeof expected[key] === 'string' && UUID.test(expected[key]),
      'MINIO_EXPECTED_TARGET_INVALID',
    );
  }
  requireCondition(httpsOrigin(expected.storageTlsOrigin), 'MINIO_STORAGE_TLS_REQUIRED');
  exact(
    observed,
    [
      'schemaVersion',
      'image',
      'projectId',
      'environmentId',
      'serviceId',
      'sourceSha',
      'artifactPlanSha256',
      'entrypoint',
      'command',
      'user',
      'apiAddress',
      'consoleAddress',
      'ingressPort',
      'publicDomains',
      'tcpProxies',
      'volume',
      'storageTlsOrigin',
      'imageProvenanceSha256',
      'networkEvidenceSha256',
      'tlsEvidenceSha256',
    ],
    'MINIO_READBACK_FIELDS',
  );
  requireCondition(observed.schemaVersion === 1, 'MINIO_READBACK_SCHEMA');
  for (const key of ['image', 'projectId', 'environmentId', 'serviceId', 'storageTlsOrigin']) {
    same(observed[key], expected[key], 'MINIO_READBACK_TARGET_MISMATCH');
  }
  same(observed.sourceSha, plan.sourceSha, 'MINIO_READBACK_SOURCE_MISMATCH');
  same(
    observed.artifactPlanSha256,
    artifact.artifactPlanSha256,
    'MINIO_READBACK_ARTIFACT_MISMATCH',
  );
  same(observed.entrypoint, ['/opt/hsm-minio/start.sh'], 'MINIO_ENTRYPOINT_OVERRIDE');
  same(observed.command, [], 'MINIO_COMMAND_OVERRIDE');
  same(observed.user, '65532:65532', 'MINIO_RUNTIME_USER');
  same(observed.apiAddress, '127.0.0.1:19000', 'MINIO_API_BYPASS');
  same(observed.consoleAddress, '127.0.0.1:19001', 'MINIO_CONSOLE_BYPASS');
  same(observed.ingressPort, 9000, 'MINIO_INGRESS_PORT');
  same(observed.publicDomains, [], 'MINIO_PUBLIC_DOMAIN_REFUSED');
  same(observed.tcpProxies, [], 'MINIO_TCP_PROXY_REFUSED');
  same(observed.volume, { id: expected.volumeId, mountPath: '/data' }, 'MINIO_VOLUME_MISMATCH');
  for (const key of ['imageProvenanceSha256', 'networkEvidenceSha256', 'tlsEvidenceSha256']) {
    requireCondition(hash(observed[key]), 'MINIO_READBACK_EVIDENCE_REQUIRED');
  }
  return {
    status: 'DEPLOYMENT_DECLARATIONS_MATCH',
    artifactPlanSha256: artifact.artifactPlanSha256,
    deploymentStarted: false,
    provenanceAuthenticated: false,
    networkProbeExecuted: false,
    restoreVerified: false,
    hostedAcceptance: 'NOT_EVALUATED',
  };
}

function main(args = process.argv.slice(2)) {
  if (args.length === 1 && args[0] === '--guard-digests') return guardDigests();
  if (args.length === 2 && args[0] === '--check')
    return validateArtifactPlan(readJsonFile(args[1]));
  if (args.length === 4 && args[0] === '--check-deployment') {
    return validateDeployment(...args.slice(1).map((file) => readJsonFile(file)));
  }
  requireCondition(false, 'MINIO_USAGE');
}

if (require.main === module) {
  try {
    console.log(JSON.stringify(main(), null, 2));
  } catch (error) {
    const code = /^MINIO_[A-Z_]+$/u.test(error.code || '') ? error.code : 'MINIO_INPUT_INVALID';
    console.error(JSON.stringify({ status: 'REFUSED', code, deploymentStarted: false }));
    process.exitCode = 1;
  }
}

module.exports = { guardDigests, validateArtifactPlan, validateDeployment, main };
