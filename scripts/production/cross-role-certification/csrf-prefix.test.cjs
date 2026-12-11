'use strict';
// Transport-only regression tests: actual TypeScript helpers, no browser or
// service connection. Run after the frozen workspace install, not as CI proof.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const ts = require('../../../node_modules/typescript');
const ROOT = path.resolve(__dirname, '../../..');

function helpers(prefix, cookies, scope) {
  const requests = [];
  const env = {
    E2E_REAL_API: 'https://api.example.invalid',
    R35_BROWSER_BASE_URL: 'https://web.example.invalid',
    R35_EXECUTION_SCOPE: scope,
    ...(prefix === undefined ? {} : { E2E_AUTH_COOKIE_PREFIX: prefix }),
  };
  const cache = new Map();
  const fetch = async (url, init) => {
    requests.push({ url, ...init });
    const body = url.endsWith('/verification/case')
      ? { case: { id: 'case-01' } }
      : url.endsWith('/evidence/prepare')
        ? { assetId: 'asset-01' }
        : url.endsWith('/finalize')
          ? { documentId: 'document-01' }
          : {};
    return { status: 200, json: async () => body, headers: { getSetCookie: () => [] } };
  };
  function load(filename) {
    if (cache.has(filename)) return cache.get(filename).exports;
    const loaded = { exports: {} };
    cache.set(filename, loaded);
    const localRequire = createRequire(filename);
    const requireModule = (name) => {
      if (name.startsWith('.')) {
        const absolute = path.resolve(path.dirname(filename), name);
        if (fs.existsSync(absolute + '.ts')) return load(absolute + '.ts');
      }
      return localRequire(name);
    };
    const output = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
    }).outputText;
    vm.runInNewContext(
      output,
      {
        module: loaded,
        exports: loaded.exports,
        require: requireModule,
        process: { env },
        Buffer,
        URL,
        String,
        fetch,
        setTimeout,
        clearTimeout,
        AbortSignal,
        console,
      },
      { filename },
    );
    return loaded.exports;
  }
  const api = load(path.join(ROOT, 'apps/web/e2e/real-api.ts'));
  const fixture = load(path.join(ROOT, 'apps/web/e2e/post-r18-certification/fixtures.ts'));
  return {
    api,
    load,
    requests,
    jar: new Map(cookies.map(({ name, value }) => [name, value])),
    session: {
      context: {
        cookies: async () => cookies,
        request: {
          fetch: async (url, init) => {
            requests.push({ url, ...init });
            return { status: () => 200, text: async () => '{}', headers: () => ({}) };
          },
        },
      },
    },
    fixture,
  };
}
test('R35 request uses the configured staging namespace even when a production cookie is also present', async () => {
  const h = helpers('hsm_staging', [
    { name: 'hsm_csrf', value: 'public-prod-fixture' },
    { name: 'hsm_staging_csrf', value: 'public-stage-fixture' },
  ]);
  await h.fixture.request(h.session, '/v1/money/refund-requests', { method: 'POST', body: {} });
  assert.equal(h.requests[0].headers['X-CSRF-Token'], 'public-stage-fixture');
});
test('shared real API helper preserves default callers and supports exact configured namespaces', async () => {
  for (const prefix of [undefined, 'hsm_staging']) {
    const h = helpers(prefix, [
      { name: 'hsm_csrf', value: 'public-prod-fixture' },
      { name: 'hsm_staging_csrf', value: 'public-stage-fixture' },
    ]);
    await h.api.api(h.jar, '/v1/example', { method: 'POST', body: {} });
    assert.equal(
      h.requests[0].headers['X-CSRF-Token'],
      prefix ? 'public-stage-fixture' : 'public-prod-fixture',
    );
  }
});
test('binary verification upload uses the same configured CSRF authority', async () => {
  const h = helpers('hsm_staging', [
    { name: 'hsm_csrf', value: 'public-prod-fixture' },
    { name: 'hsm_staging_csrf', value: 'public-stage-fixture' },
  ]);
  const activation = h.load(path.join(ROOT, 'apps/web/e2e/phase3-activation.ts'));
  await activation.supplyEvidence({ jar: h.jar });
  const upload = h.requests.find((row) => row.method === 'PUT');
  assert.equal(upload.headers['X-CSRF-Token'], 'public-stage-fixture');
});
test('a configured namespace never falls back to another environment cookie', async () => {
  const h = helpers('hsm_staging', [{ name: 'hsm_csrf', value: 'public-prod-fixture' }]);
  await h.fixture.request(h.session, '/v1/example', { method: 'POST' });
  await h.api.api(h.jar, '/v1/example', { method: 'POST' });
  assert(h.requests.every((row) => !Object.hasOwn(row.headers, 'X-CSRF-Token')));
});
test('hosted calls without an approved namespace stop before any transport', async () => {
  const h = helpers(
    undefined,
    [{ name: 'hsm_csrf', value: 'public-prod-fixture' }],
    'AUTHORIZED_HOSTED',
  );
  await assert.rejects(
    () => h.fixture.request(h.session, '/v1/example', { method: 'POST' }),
    /approved cookie prefix/u,
  );
  await assert.rejects(
    () => h.api.api(h.jar, '/v1/example', { method: 'POST' }),
    /approved cookie prefix/u,
  );
  assert.equal(h.requests.length, 0);
});
for (const prefix of [' hsm_staging', 'HSM', 'hsm;other'])
  test('malformed session namespace is refused before transport: ' + prefix, async () => {
    const h = helpers(prefix, []);
    await assert.rejects(
      () => h.api.api(h.jar, '/v1/example', { method: 'POST' }),
      /lowercase cookie identifier/u,
    );
    assert.equal(h.requests.length, 0);
  });
