'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const https = require('node:https');
const tls = require('node:tls');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { fixture, protocolTransport } = require('./fixtures.test-support.cjs');
const { validateSpec, pinAddress, requestHttps } = require('./transport.cjs');
const { createLocalExecution } = require('./execution.cjs');
const { securityProtocol } = require('./run-security.cjs');
const { verifyEvidence } = require('./verify-evidence.cjs');

let certificate, key, certificateDirectory;
test.before(() => {
  certificateDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'r37-tls-'));
  const result = spawnSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'ec',
      '-pkeyopt',
      'ec_paramgen_curve:prime256v1',
      '-nodes',
      '-keyout',
      path.join(certificateDirectory, 'key.pem'),
      '-out',
      path.join(certificateDirectory, 'cert.pem'),
      '-days',
      '1',
      '-subj',
      '/CN=api.hsm-acceptance.example.com',
      '-addext',
      'subjectAltName=DNS:api.hsm-acceptance.example.com,DNS:web.hsm-acceptance.example.com',
    ],
    { encoding: 'utf8', timeout: 5000 },
  );
  assert.equal(result.status, 0, 'disposable local TLS certificate generation must succeed');
  certificate = fs.readFileSync(path.join(certificateDirectory, 'cert.pem'));
  key = fs.readFileSync(path.join(certificateDirectory, 'key.pem'));
});
test.after(() => fs.rmSync(certificateDirectory, { recursive: true, force: true }));
async function localServer(t, handler) {
  const server = https.createServer({ key, cert: certificate, minVersion: 'TLSv1.2' }, handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(
    () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(resolve);
      }),
  );
  return {
    port: server.address().port,
    secureContext: tls.createSecureContext({ ca: certificate, minVersion: 'TLSv1.2' }),
  };
}
function request(options, extra) {
  return requestHttps(
    {
      host: 'api.hsm-acceptance.example.com',
      address: '127.0.0.1',
      path: '/health/live',
      method: 'GET',
      headers: {},
      signal: AbortSignal.timeout(1000),
      maxResponseBytes: 1024,
      ...options,
    },
    extra,
  );
}

test('only canonical exact public DNS answers may be pinned', async () => {
  const service = fixture().payload.target.api;
  const signal = AbortSignal.timeout(1000);
  assert.deepEqual(await pinAddress(service, signal, async () => ['8.8.8.8']), {
    host: new URL(service.origin).hostname,
    address: '8.8.8.8',
  });
  for (const answers of [
    ['127.0.0.1'],
    ['169.254.169.254'],
    ['8.8.8.8', '10.0.0.1'],
    ['1.1.1.1'],
    ['::1'],
    [],
  ])
    await assert.rejects(
      pinAddress(service, signal, async () => answers),
      /DNS_(UNSAFE_ADDRESS|PIN_CHANGED)/,
    );
});
test('DNS rebinding is checked on each new connection and stalled DNS is cancellable', async () => {
  const service = fixture().payload.target.api;
  let count = 0;
  const resolver = async () => (++count === 1 ? ['8.8.8.8'] : ['10.0.0.1']);
  await pinAddress(service, AbortSignal.timeout(1000), resolver);
  await assert.rejects(pinAddress(service, AbortSignal.timeout(1000), resolver), /UNSAFE/);
  const controller = new AbortController();
  const pending = pinAddress(service, controller.signal, () => new Promise(() => {}));
  controller.abort();
  await assert.rejects(pending, /ABORTED/);
});
test('fixed route/method/header boundary prevents metadata, providers, credentials and arbitrary fault controls', () => {
  const a = fixture().payload;
  validateSpec({ service: 'api', path: '/health/live', method: 'GET' }, a);
  for (const spec of [
    { service: 'api', path: 'https://api.stripe.com/v1/charges', method: 'GET' },
    { service: 'api', path: '/health/live?url=http://169.254.169.254', method: 'GET' },
    { service: 'api', path: '/admin/stop-redis', method: 'POST' },
    { service: 'api', path: '/health/live', method: 'DELETE' },
    {
      service: 'api',
      path: '/health/live',
      method: 'GET',
      headers: { authorization: 'Bearer fixture' },
    },
    {
      service: 'api',
      path: '/health/live',
      method: 'GET',
      headers: { cookie: 'a=b\r\nHost: attacker' },
    },
    { service: 'web', path: '/', method: 'GET', headers: { cookie: 'a=b' } },
  ])
    assert.throws(() => validateSpec(spec, a), /R37_/);
});
test('real local TLS transport verifies certificate/name, pinned address and bounded bytes', async (t) => {
  const options = await localServer(t, (req, res) => {
    assert.equal(req.headers.host, 'api.hsm-acceptance.example.com');
    assert.equal(req.headers['accept-encoding'], 'identity');
    res.end('observed');
  });
  const result = await request({}, options);
  assert.equal(result.body.toString(), 'observed');
  assert.equal(result.responseBytes, 8);
  assert.match(result.peerKeySha256, /^[a-f0-9]{64}$/);
  assert.match(result.tls, /^TLSv1\.[23]$/);
  assert.equal(result.address, '127.0.0.1');
  await assert.rejects(request({ host: 'wrong-name.example.com' }, options), /HTTPS_FAILED/);
  await assert.rejects(request({}, { port: options.port }), /HTTPS_FAILED/);
});
test('raw CA and arbitrary request-option injection are rejected before a connection', async (t) => {
  let requests = 0;
  const options = await localServer(t, (_req, res) => {
    requests++;
    res.end('local fixture');
  });
  for (const injected of [
    { ca: certificate },
    { rejectUnauthorized: false },
    { checkServerIdentity: () => undefined },
    { servername: 'unapproved.example.com' },
    { headers: { host: 'unapproved.example.com' } },
    { request: https.request },
    { secureContext: {} },
  ]) {
    await assert.rejects(
      async () => request({}, { port: options.port, ...injected }),
      /UNAPPROVED_TLS_OPTION|INVALID_TLS_CONTEXT/,
    );
  }
  assert.equal(requests, 0);
});
test('real local transport rejects redirects without following location or leaking cookies', async (t) => {
  let hits = 0;
  const options = await localServer(t, (_req, res) => {
    hits++;
    res.writeHead(302, { location: 'https://127.0.0.1/private' });
    res.end();
  });
  await assert.rejects(
    request({ headers: { cookie: 'fixture=secret' } }, options),
    /REDIRECT_REFUSED/,
  );
  assert.equal(hits, 1);
});
test('declared oversize, chunked oversize and compression fail closed', async (t) => {
  for (const kind of ['declared', 'chunked', 'compressed']) {
    const options = await localServer(t, (_req, res) => {
      if (kind === 'declared') res.setHeader('content-length', '999999');
      if (kind === 'compressed') res.setHeader('content-encoding', 'gzip');
      if (kind === 'chunked') {
        res.write('x'.repeat(700));
        res.end('y'.repeat(700));
      } else res.end('data');
    });
    await assert.rejects(request({}, options), /RESPONSE_TOO_LARGE|ENCODING_REFUSED/);
  }
});
test('real local stalled body is cancelled by an absolute timeout', async (t) => {
  const options = await localServer(t, (_req, res) => {
    res.writeHead(200);
    res.flushHeaders();
  });
  await assert.rejects(
    request({ signal: AbortSignal.timeout(40) }, options),
    /ABORTED|INTERRUPTED/,
  );
});
test('complete security protocol crosses real disposable HTTPS and retains strictly local signed provenance', async (t) => {
  const f = fixture();
  const adapter = protocolTransport(f);
  const options = await localServer(t, (req, res) => {
    adapter
      .transport(
        {
          service: req.headers.host.startsWith('web.') ? 'web' : 'api',
          path: req.url,
          method: req.method,
          headers: req.headers,
        },
        new AbortController().signal,
      )
      .then((result) => {
        res.writeHead(result.status, result.headers);
        res.end(result.body);
      })
      .catch(() => {
        res.writeHead(500);
        res.end();
      });
  });
  const transport = (spec, signal) =>
    requestHttps(
      {
        host: new URL(f.payload.target[spec.service].origin).hostname,
        address: '127.0.0.1',
        path: spec.path,
        method: spec.method,
        headers: spec.headers,
        signal,
        maxResponseBytes: f.payload.budgets.maxResponseBytes,
      },
      options,
    );
  const report = await createLocalExecution(f.payload, {
    credentials: f.credentials,
    privateKey: f.operator.privateKey,
    transport,
  }).run(securityProtocol);
  assert.equal(report.payload.status, 'COMPLETED', report.payload.stopReason);
  assert.equal(adapter.calls.length, 28);
  assert.equal(
    verifyEvidence(
      report,
      f.authorization,
      f.approver.publicKey,
      f.approver.pin,
      f.operator.publicKey,
    ).scope,
    'LOCAL_CONTROL_TEST',
  );
  assert.ok(
    report.payload.observations.every((event) => event.address === 'LOCAL' && event.tls === null),
  );
});
