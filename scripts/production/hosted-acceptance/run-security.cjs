#!/usr/bin/env node
'use strict';

const { insist, canonical, digest } = require('./authorize-target.cjs');
const { runHosted, reportError } = require('./execution.cjs');
const {
  verifyWebBuildInfo,
  documentCsp,
  DOCUMENT_HEADER_CSP,
} = require('../security-app/web-build-identity.cjs');

function json(response) {
  insist(
    /^application\/json(?:;|$)/iu.test(response.headers['content-type'] ?? ''),
    'EXPECTED_JSON',
  );
  try {
    return JSON.parse(response.body.toString('utf8'));
  } catch {
    throw new Error('R37_INVALID_RESPONSE_JSON');
  }
}
function noStore(response) {
  return /(?:^|,)\s*no-store\s*(?:,|$)/iu.test(response.headers['cache-control'] ?? '');
}
function headersSafe(response, kind) {
  const headers = response.headers;
  const hsts = headers['strict-transport-security']?.match(/(?:^|;)\s*max-age=(\d+)(?:;|$)/iu);
  if (!hsts || Number(hsts[1]) <= 0 || headers['x-content-type-options'] !== 'nosniff')
    return false;
  if (kind === 'web') return headers['content-security-policy'] === DOCUMENT_HEADER_CSP;
  const policy = headers['content-security-policy'] ?? '';
  return (
    headers['referrer-policy'] === 'no-referrer' &&
    /(?:^|;)\s*default-src\s+'none'\s*(?:;|$)/u.test(policy) &&
    /(?:^|;)\s*frame-ancestors\s+'none'\s*(?:;|$)/u.test(policy) &&
    !policy.includes("'unsafe-eval'")
  );
}
function readiness(response, { degradedDependency = null } = {}) {
  const body = json(response);
  if (
    !body ||
    typeof body.ready !== 'boolean' ||
    !Array.isArray(body.dependencies) ||
    body.dependencies.length < 2 ||
    body.dependencies.length > 3
  )
    return false;
  const names = body.dependencies.map((item) => item?.name);
  if (
    new Set(names).size !== names.length ||
    !['postgres', 'redis'].every((name) => names.includes(name)) ||
    !names.every((name) => ['postgres', 'redis', 'mongo'].includes(name)) ||
    !body.dependencies.every((item) => ['up', 'down'].includes(item.status))
  )
    return false;
  const allUp = body.dependencies.every((item) => item.status === 'up');
  if (body.ready !== allUp || response.status !== (allUp ? 200 : 503)) return false;
  return degradedDependency
    ? body.dependencies.every((item) => item.name === degradedDependency || item.status === 'up')
    : allUp;
}
function subjectMatches(response, subject) {
  const body = json(response);
  return (
    body?.id === subject.userId &&
    body.status === 'ACTIVE' &&
    Array.isArray(body.roles) &&
    canonical([...body.roles].sort()) === canonical([...subject.roles].sort())
  );
}
async function verifyIdentity(execution, suffix) {
  const authorization = execution.authorization,
    phase = `identity-${suffix}`;
  await execution.phase(phase);
  await execution.request({
    id: `identity.api.${suffix}`,
    phase,
    path: '/health/live',
    check: (response) => {
      const body = json(response);
      return (
        body?.sourceSha === authorization.release.sourceSha &&
        body.status === 'ok' &&
        headersSafe(response, 'api')
      );
    },
  });
  await execution.request({
    id: `identity.ready.${suffix}`,
    phase,
    path: '/health/ready',
    check: readiness,
  });
  let derived;
  await execution.request({
    id: `identity.web.${suffix}`,
    phase,
    service: 'web',
    path: '/build-info.json',
    check: (response) => {
      const body = json(response);
      derived = verifyWebBuildInfo(body);
      return (
        body.sourceSha === authorization.release.sourceSha &&
        body.apiUrl === authorization.target.api.origin &&
        derived.fingerprint === authorization.release.webConfigFingerprint
      );
    },
  });
  await execution.request({
    id: `identity.document.${suffix}`,
    phase,
    service: 'web',
    path: '/',
    check: (response) =>
      /^text\/html(?:;|$)/iu.test(response.headers['content-type'] ?? '') &&
      headersSafe(response, 'web') &&
      documentCsp(response.body.toString('utf8')) === derived.policy,
  });
}
async function verifySubjects(execution) {
  await execution.phase('subjects');
  for (const [role, subject] of Object.entries(execution.authorization.workload.subjects)) {
    await execution.request({
      id: `subject.${role}`,
      phase: 'subjects',
      path: '/v1/auth/me',
      role,
      origin: execution.authorization.target.web.origin,
      check: (response) => subjectMatches(response, subject),
    });
  }
}
async function securityProtocol(execution) {
  const authorization = execution.authorization,
    origin = authorization.target.web.origin;
  await verifyIdentity(execution, 'start');
  // Send supplied session cookies only after anonymously observing both source
  // identities and the served document/configuration match on pinned TLS.
  await verifySubjects(execution);
  await execution.phase('security');
  const privatePath = `/v1/verification/documents/${authorization.workload.privateDocument.id}/content`;
  for (const [id, requestPath, role, status] of [
    ['anonymous.me', '/v1/auth/me', undefined, 401],
    ['anonymous.admin', '/v1/admin/users?limit=20', undefined, 401],
    ['anonymous.finance', '/v1/money/operations/summary', undefined, 401],
    ['anonymous.private', privatePath, undefined, 401],
    ['customer.admin', '/v1/admin/users?limit=20', 'customer', 403],
    ['provider.admin', '/v1/admin/users?limit=20', 'provider', 403],
    ['customer.finance', '/v1/money/operations/summary', 'customer', 403],
    ['provider.finance', '/v1/money/operations/summary', 'provider', 403],
    ['customer.private', privatePath, 'customer', 404],
  ])
    await execution.request({
      id,
      phase: 'security',
      path: requestPath,
      role,
      origin,
      expected: [status],
      check: (response) =>
        Boolean(json(response)) &&
        !/(?:postgres(?:ql)?:\/\/|BEGIN [A-Z ]*PRIVATE KEY|node_modules\/|"stack"\s*:)/u.test(
          response.body.toString('utf8'),
        ),
    });
  await execution.request({
    id: 'admin.finance',
    phase: 'security',
    path: '/v1/money/operations/summary',
    role: 'admin',
    origin,
    check: (response) => Boolean(json(response)) && noStore(response),
  });
  await execution.request({
    id: 'provider.private',
    phase: 'security',
    path: privatePath,
    role: 'provider',
    origin,
    check: (response) =>
      digest(response.body) === authorization.workload.privateDocument.sha256 &&
      noStore(response) &&
      /(?:^|,)\s*private\s*(?:,|$)/iu.test(response.headers['cache-control'] ?? '') &&
      response.headers['x-content-type-options'] === 'nosniff',
  });
  for (const [id, disallowed] of [
    ['cors.null', 'null'],
    ['cors.foreign', 'https://r37-unapproved.invalid'],
  ])
    await execution.request({
      id,
      phase: 'security',
      path: '/health/live',
      origin: disallowed,
      check: (response) => response.headers['access-control-allow-origin'] === undefined,
    });
  await execution.request({
    id: 'cors.allowed',
    phase: 'security',
    path: '/v1/auth/me',
    role: 'customer',
    origin,
    check: (response) =>
      authorization.target.api.origin === origin ||
      (response.headers['access-control-allow-origin'] === origin &&
        response.headers['access-control-allow-credentials'] === 'true'),
  });
  await execution.request({
    id: 'metrics.hidden',
    phase: 'security',
    path: '/metrics',
    expected: [404],
  });
  // Explicit fixed negative probe. A broken CSRF guard could revoke this one
  // synthetic session; this effect is part of the signed SECURITY protocol.
  await execution.request({
    id: 'csrf.customer.denied',
    phase: 'security',
    path: '/v1/auth/logout',
    method: 'POST',
    role: 'customer',
    origin,
    expected: [403],
    check: (response) => {
      const body = json(response);
      return (body?.error?.code ?? body?.code) === 'AUTH_CSRF_FAILED';
    },
  });
  await execution.request({
    id: 'csrf.customer.still-authenticated',
    phase: 'security',
    path: '/v1/auth/me',
    role: 'customer',
    origin,
    check: (response) => subjectMatches(response, authorization.workload.subjects.customer),
  });
  await verifyIdentity(execution, 'end');
}
if (require.main === module)
  runHosted(process.argv.slice(2), 'SECURITY', securityProtocol).catch(reportError);
module.exports = {
  json,
  readiness,
  subjectMatches,
  verifyIdentity,
  verifySubjects,
  securityProtocol,
};
