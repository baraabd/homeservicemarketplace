'use strict';

const assert = require('node:assert/strict');
const http = require('node:http');
const { test } = require('node:test');
const { runDoctor } = require('./api-runtime-doctor.cjs');
const { localApiLaunch } = require('./start-api.cjs');

const PRIVATE = 'private_runtime_fixture_do_not_print';
const AREA = '/v1/me/provider/work-area-change';

function current(request, response) {
  response.setHeader('content-type', 'application/json');
  if (request.url === '/health/live')
    response.end(JSON.stringify({ status: 'ok', sourceSha: 'a'.repeat(40), private: PRIVATE }));
  else if (request.url === '/health/ready') response.end('{"ready":true}');
  else
    response.writeHead(401).end(
      JSON.stringify({
        error: { code: 'AUTH_INVALID_CREDENTIALS', message: PRIVATE },
      }),
    );
}

async function fixture(t, override = () => false) {
  const calls = [];
  const server = http.createServer((request, response) => {
    calls.push({ method: request.method, url: request.url, headers: request.headers });
    if (!override(request, response)) current(request, response);
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  return {
    calls,
    async inspect(options = {}) {
      const messages = [];
      const result = await runDoctor({
        environment: { AUTH_TOKEN: PRIVATE },
        loadWebEnvironmentImpl: async () => ({ VITE_API_URL: origin }),
        timeoutMs: 2000,
        ...options,
        log: (message) => messages.push(message),
      });
      const output = messages.join('\n');
      assert.ok(!output.includes(PRIVATE));
      assert.ok(!JSON.stringify(result).includes(PRIVATE));
      return { ...result, output };
    },
  };
}

test('real HTTP distinguishes current protected routes from missing routes, without credentials or writes', async (t) => {
  const server = await fixture(t);
  const result = await server.inspect();
  assert.equal(result.exitCode, 0);
  assert.equal(result.results.length, 5);
  assert.equal(result.results.filter((entry) => entry.status === 401).length, 3);
  assert.match(result.output, /not authenticated workflow/u);
  assert.match(result.output, new RegExp('source SHA ' + 'a'.repeat(40), 'u'));
  assert.equal(server.calls.length, 5);
  assert.ok(
    server.calls.some((call) => call.url === '/v1/me/provider/work-area-cities?countryCode=SY'),
  );
  for (const call of server.calls) {
    assert.equal(call.method, 'GET');
    assert.equal(call.headers.authorization, undefined);
    assert.equal(call.headers.cookie, undefined);
  }
});

test('--expect-local accepts a matching native launch revision over HTTP', async (t) => {
  const launch = await localApiLaunch({
    environment: {
      NODE_ENV: 'development',
      APP_ENV: 'dev',
      PORT: '4000',
      DATABASE_URL: 'postgresql://localhost/hsm',
      B2_BUCKET: 'test-bucket',
      B2_KEY_ID: 'fixture-id',
      B2_APPLICATION_KEY: PRIVATE,
    },
  });
  const server = await fixture(t, (request, response) => {
    if (request.url !== '/health/live') return false;
    response.end(JSON.stringify({ status: 'ok', sourceSha: launch.env.HSM_SOURCE_SHA }));
    return true;
  });
  const result = await server.inspect({ args: ['--mode', 'development', '--expect-local'] });
  assert.equal(result.exitCode, 0);
  assert.equal(server.calls.length, 5);
  assert.ok(server.calls.every((call) => call.method === 'GET'));
});

for (const [label, sourceSha, issue] of [
  ['stale', '0'.repeat(40), 'revision-mismatch'],
  ['missing', null, 'revision-missing'],
  ['malformed', PRIVATE, 'revision-missing'],
]) {
  test(`--expect-local reports a ${label} revision even when the API is healthy`, async (t) => {
    const server = await fixture(t, (request, response) => {
      if (request.url !== '/health/live') return false;
      response.end(JSON.stringify({ status: 'ok', sourceSha }));
      return true;
    });
    const result = await server.inspect({ args: ['--expect-local'] });
    assert.equal(result.exitCode, 1);
    assert.equal(result.results.find((entry) => entry.path === '/health/live').issue, issue);
    assert.match(result.output, /dev:clean/u);
    assert.equal((await server.inspect()).exitCode, 0);
  });
}

test('--expect-local requires a loopback origin and a checkout before probing', async (t) => {
  const server = await fixture(t);
  const args = ['--expect-local'];
  const absent = await server.inspect({ args, root: __dirname });
  assert.equal(absent.checked, false);
  assert.equal(server.calls.length, 0);
  let requests = 0;
  const remote = await server.inspect({
    args,
    loadWebEnvironmentImpl: async () => ({ VITE_API_URL: 'https://remote.example.test' }),
    fetchImpl: async () => {
      requests++;
      throw new Error(PRIVATE);
    },
  });
  assert.equal(remote.checked, false);
  assert.equal(requests, 0);
});

for (const status of [404, 403, 200, 500, 302]) {
  test(`real HTTP reports incompatible protected route status ${status}`, async (t) => {
    const server = await fixture(t, (request, response) => {
      if (request.url !== AREA) return false;
      response.writeHead(status, { location: `/must-not-follow?token=${PRIVATE}` }).end(PRIVATE);
      return true;
    });
    const result = await server.inspect();
    assert.equal(result.exitCode, 1);
    assert.deepEqual(
      result.results.find((entry) => entry.path === AREA),
      {
        path: AREA,
        ok: false,
        status,
        issue: 'http',
      },
    );
    assert.equal(server.calls.length, 5);
    assert.ok(server.calls.every((call) => !call.url.includes('must-not-follow')));
    if (status === 404) assert.match(result.output, /does not expose the expected route/u);
    if (status === 302) assert.match(result.output, /redirects are not followed/u);
  });
}

for (const [body, contentType, issue] of [
  [JSON.stringify({ error: { code: PRIVATE } }), 'application/json', 'shape'],
  [PRIVATE, 'application/json', 'malformed-json'],
  [`<html>${PRIVATE}</html>`, 'text/html', 'html'],
  [PRIVATE.repeat(1024), 'application/json', 'too-large'],
]) {
  test(`real HTTP bounds and redacts ${issue} protected responses`, async (t) => {
    const server = await fixture(t, (request, response) => {
      if (request.url !== AREA) return false;
      response.writeHead(401, { 'content-type': contentType }).end(body);
      return true;
    });
    const result = await server.inspect();
    assert.equal(result.exitCode, 1);
    assert.equal(result.results.find((entry) => entry.path === AREA).issue, issue);
  });
}

test('real HTTP readiness failure cannot be hidden by registered routes', async (t) => {
  const server = await fixture(t, (request, response) => {
    if (request.url !== '/health/ready') return false;
    response.writeHead(503).end(PRIVATE);
    return true;
  });
  const result = await server.inspect();
  assert.equal(result.exitCode, 1);
  assert.equal(result.results.find((entry) => entry.path === '/health/ready').status, 503);
});

test('real HTTP response body timeout is bounded and reported without exception contents', async (t) => {
  const server = await fixture(t, (request, response) => {
    if (request.url !== AREA) return false;
    response.writeHead(401, { 'content-type': 'application/json' });
    response.write('{');
    return true;
  });
  const result = await server.inspect({ timeoutMs: 150 });
  assert.equal(result.exitCode, 1);
  assert.equal(result.results.find((entry) => entry.path === AREA).issue, 'timeout');
});

test('invalid options and failed environment loading do not issue HTTP or expose configuration', async (t) => {
  const server = await fixture(t);
  for (const args of [
    ['--token', PRIVATE],
    ['--mode', 'local'],
    ['--mode'],
    ['--mode', '../secret'],
    ['--expect-local', '--expect-local'],
  ]) {
    assert.equal((await server.inspect({ args })).checked, false);
  }
  const result = await server.inspect({
    loadWebEnvironmentImpl: async () => {
      throw new Error(PRIVATE);
    },
  });
  assert.equal(result.exitCode, 1);
  assert.equal(result.checked, false);
  assert.equal(server.calls.length, 0);
});
