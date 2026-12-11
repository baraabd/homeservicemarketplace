'use strict';

// Test-only, newly generated keys. No credential, provider endpoint or approval.
const { generateKeyPairSync, sign } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { after } = require('node:test');
const { canonical, digest, keyFingerprint } = require('./authorize-target.cjs');
const { webBuildInfo } = require('../security-app/web-build-identity.cjs');
const { buildWebCsp } = require('../security-app/web-csp.cjs');
const nonceDirectories = new Set();
after(() => {
  for (const directory of nonceDirectories) fs.rmSync(directory, { recursive: true, force: true });
});

function signingKey() {
  const pair = generateKeyPairSync('ed25519');
  return {
    privateKey: pair.privateKey,
    publicKey: pair.publicKey.export({ type: 'spki', format: 'pem' }),
    pin: keyFingerprint(pair.publicKey),
  };
}
function envelope(payload, key) {
  return {
    payload,
    signature: sign(null, Buffer.from(canonical(payload)), key.privateKey).toString('base64'),
  };
}
function fixture(suite = 'SECURITY', now = Date.now()) {
  // Every synthetic authorization has its own real private nonce directory.
  // No test can accidentally claim a predictable shared path in the temp root.
  const nonceDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'r37-fixture-nonces-'));
  nonceDirectories.add(nonceDirectory);
  const approver = signingKey(),
    deployer = signingKey(),
    operator = signingKey();
  const env = {
    VITE_API_URL: 'https://api.hsm-acceptance.example.com',
    VITE_PROVIDER_ONBOARDING_V2: 'true',
    VITE_STRIPE_SANDBOX_ENABLED: 'false',
  };
  const html = `<html><head><meta http-equiv="Content-Security-Policy" content="${buildWebCsp(env)}"></head><body>Local control fixture</body></html>`;
  const build = webBuildInfo({ sourceSha: 'a'.repeat(40), env, html });
  const target = {
    accountId: 'account-fixture',
    environmentId: 'synthetic-only',
    region: 'fixture-region',
    isolationReference: 'fixture-isolation',
    api: { origin: env.VITE_API_URL, serviceId: 'api-fixture', addresses: ['8.8.8.8'] },
    web: {
      origin: 'https://web.hsm-acceptance.example.com',
      serviceId: 'web-fixture',
      addresses: ['1.1.1.1'],
    },
  };
  const release = {
    sourceSha: 'a'.repeat(40),
    sourceTreeSha: 'b'.repeat(40),
    images: Object.fromEntries(
      ['api', 'web', 'migrator'].map((name) => [
        name,
        `ghcr.io/fixture/${name}@sha256:${'c'.repeat(64)}`,
      ]),
    ),
    apiConfigSha256: 'd'.repeat(64),
    webConfigFingerprint: build.configFingerprint,
  };
  const deployment = {
    schema: 'hsm.hosted-deployment/v1',
    observerId: 'fixture-deployment-observer',
    observedAt: new Date(now - 1000).toISOString(),
    targetSha256: digest(target),
    releaseSha256: digest(release),
    controlPlaneEvidenceSha256: 'e'.repeat(64),
    recordReference: 'fixture-control-plane-record',
  };
  const credentials = Object.fromEntries(
    ['customer', 'provider', 'admin'].map((role) => [
      role,
      `hsm_at=fixture-${role}; hsm_csrf=fixture-csrf-${role}`,
    ]),
  );
  const payload = {
    schema: 'hsm.hosted-authorization/v1',
    runId: 'r37-fixture-001',
    suite,
    approverId: 'fixture-approver',
    operatorId: 'fixture-operator',
    stopOwnerId: 'fixture-stop-owner',
    operatorKeySha256: operator.pin,
    runnerId: require('node:os').hostname(),
    nonceDirectory,
    issuedAt: new Date(now - 2000).toISOString(),
    startsAt: new Date(now - 1000).toISOString(),
    expiresAt: new Date(now + 600000).toISOString(),
    target,
    release,
    deploymentSha256: digest(deployment),
    budgets: {
      requestsPerSecond: 50,
      maxConnections: 4,
      maxRequests: 100,
      maxTotalBytes: 16 * 1024 * 1024,
      maxResponseBytes: 65536,
      requestTimeoutMs: 2000,
      maxDurationMs: 60000,
      maxErrorRate: 0.1,
      maxConsecutiveErrors: 2,
      maxLatencyMs: 2000,
      maxP95LatencyMs: 1500,
      errorRateMinSamples: 5,
    },
    workload: {
      schema: 'hsm.hosted-workload/v1',
      datasetSha256: 'f'.repeat(64),
      subjects: Object.fromEntries(
        Object.entries(credentials).map(([role, cookie]) => [
          role,
          { userId: `fixture-${role}`, roles: [role], cookieSha256: digest(cookie) },
        ]),
      ),
      privateDocument:
        suite === 'SECURITY'
          ? { id: 'fixture-private-document', sha256: digest('synthetic private bytes') }
          : null,
      profiles:
        suite === 'LOAD'
          ? ['normal', 'burst', 'post-burst-recovery'].map((name, i) => ({
              name,
              requests: 20,
              concurrency: i === 1 ? 4 : 2,
            }))
          : [],
      failure:
        suite === 'FAILURE_OBSERVATION'
          ? {
              dependency: 'redis',
              faultReference: 'external-fault-fixture',
              samplesPerPhase: 2,
              intervalMs: 1000,
            }
          : null,
    },
  };
  return {
    payload,
    authorization: envelope(payload, approver),
    deployment: envelope(deployment, deployer),
    approver,
    deployer,
    operator,
    credentials,
    html,
    build,
    now,
  };
}
function response(body, status = 200, headers = {}) {
  const bytes = Buffer.isBuffer(body)
    ? body
    : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
  return {
    status,
    body: bytes,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'strict-transport-security': 'max-age=300',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
      ...headers,
    },
    responseBytes: bytes.length,
    bodySha256: digest(bytes),
    address: 'LOCAL',
    tls: null,
    peerKeySha256: null,
  };
}
function protocolTransport(f, change = () => undefined) {
  const calls = [];
  const transport = async (spec, signal) => {
    calls.push(spec);
    if (signal.aborted) throw new Error('R37_REQUEST_ABORTED');
    const role = Object.entries(f.credentials).find(
      ([, cookie]) => cookie === spec.headers?.cookie,
    )?.[0];
    let result;
    if (spec.path === '/health/live')
      result = response({ status: 'ok', sourceSha: f.payload.release.sourceSha });
    else if (spec.path === '/health/ready')
      result = response({
        ready: true,
        dependencies: [
          { name: 'postgres', status: 'up' },
          { name: 'redis', status: 'up' },
        ],
      });
    else if (spec.path === '/build-info.json') result = response(f.build);
    else if (spec.path === '/')
      result = response(f.html, 200, {
        'content-type': 'text/html',
        'content-security-policy': require('../security-app/web-build-identity.cjs')
          .DOCUMENT_HEADER_CSP,
      });
    else if (spec.path === '/v1/auth/me')
      result = role
        ? response({
            id: f.payload.workload.subjects[role].userId,
            status: 'ACTIVE',
            roles: [role],
          })
        : response({ error: { code: 'AUTH_REQUIRED' } }, 401);
    else if (spec.path === '/v1/auth/logout')
      result = response({ error: { code: 'AUTH_CSRF_FAILED' } }, 403);
    else if (spec.path === '/metrics') result = response({}, 404);
    else if (spec.path.startsWith('/v1/verification/documents/'))
      result =
        role === 'provider'
          ? response(Buffer.from('synthetic private bytes'), 200, {
              'content-type': 'application/octet-stream',
              'cache-control': 'private, no-store',
            })
          : response({}, role ? 404 : 401);
    else if (spec.path.startsWith('/v1/admin/') || spec.path.startsWith('/v1/money/'))
      result = response({ items: [] }, role === 'admin' ? 200 : role ? 403 : 401, {
        'cache-control': 'private, no-store',
      });
    else result = response({ items: [] });
    if (spec.headers?.origin === f.payload.target.web.origin)
      result.headers = {
        ...result.headers,
        'access-control-allow-origin': spec.headers.origin,
        'access-control-allow-credentials': 'true',
      };
    return (await change(spec, result, calls.length, signal)) ?? result;
  };
  return { transport, calls };
}
module.exports = { signingKey, envelope, fixture, response, protocolTransport };
