import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { associationFiles } from '../app-associations.ts';
import { verifyAssociations } from './associations.mjs';

const host = new URL('https://app.example.test');
const digest = (value) => Array(32).fill(value).join(':');
const env = {
  HSM_WEB_ORIGIN: host.origin,
  APPLE_TEAM_ID: 'A123456789',
  CLIENT_ANDROID_SHA256: digest('AB') + ', ' + digest('cd'),
};
const apple = 'apple-app-site-association';
const android = 'assetlinks.json';

async function fixture(t) {
  const webDir = await mkdtemp(join(tmpdir(), 'bamrak-associations-'));
  t.after(() => rm(webDir, { recursive: true, force: true }));
  const files = structuredClone(associationFiles(env, { required: true }));
  const directory = join(webDir, '.well-known');
  await mkdir(directory);
  for (const [name, data] of Object.entries(files))
    await writeFile(join(directory, name), JSON.stringify(data));
  return { files, directory, options: { webDir, host, env, live: false } };
}

test('the verified release covers both roles on one app identity and Play signing key rotation', async (t) => {
  const { files, options } = await fixture(t);
  assert.deepEqual(files[apple].applinks.details, [
    {
      appID: 'A123456789.com.bamrak.client',
      paths: [
        '/home',
        '/home/bookings/*',
        '/home/messages/*',
        '/home/requests/*',
        '/r/customer/*',
        '/provider',
        '/provider/bookings/*',
        '/provider/messages/*',
        '/provider/bids/*',
        '/provider/requests/*',
        '/r/provider/*',
      ],
    },
  ]);
  assert.deepEqual(
    files[android].map((row) => row.target),
    [
      {
        namespace: 'android_app',
        package_name: 'com.bamrak.client',
        sha256_cert_fingerprints: [digest('AB'), digest('CD')],
      },
    ],
  );
  const requests = t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('offline');
  });
  await verifyAssociations(options);
  assert.equal(requests.mock.callCount(), 0);
});

test('release rejects incomplete and malformed identities or unsafe origins before network access', async (t) => {
  const { options } = await fixture(t);
  const requests = t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('offline');
  });
  for (const patch of [
    { APPLE_TEAM_ID: '' },
    { APPLE_TEAM_ID: 'A12345x789' },
    { CLIENT_ANDROID_SHA256: undefined },
    { CLIENT_ANDROID_SHA256: digest('aa') + ',' + digest('AA') },
    { CLIENT_ANDROID_SHA256: 'upload-certificate' },
    { HSM_WEB_ORIGIN: 'https://other.example.test' },
  ])
    await assert.rejects(verifyAssociations({ ...options, env: { ...env, ...patch }, live: true }));
  for (const origin of [
    'http://app.example.test',
    'https://user@app.example.test',
    'https://app.example.test/path',
    'https://app.example.test:8443',
  ])
    await assert.rejects(verifyAssociations({ ...options, host: new URL(origin), live: true }));
  assert.equal(requests.mock.callCount(), 0);
});

test('the first platform can ship independently and cannot substitute the other identity', async (t) => {
  const { options } = await fixture(t);
  for (const [platform, other, key, file] of [
    ['android', 'ios', 'APPLE_TEAM_ID', android],
    ['ios', 'android', 'CLIENT_ANDROID_SHA256', apple],
  ]) {
    const single = { ...env, [key]: undefined };
    const documents = associationFiles(single, { required: platform });
    assert.deepEqual(Object.keys(documents), [file]);
    await verifyAssociations({ ...options, env: single, platform });
    await assert.rejects(
      verifyAssociations({ ...options, env: single, platform: other }),
      /Missing/,
    );
  }
  await assert.rejects(verifyAssociations({ ...options, platform: 'unknown' }), /Unknown/);
});

test('refuses malformed, overbroad or stale files on disk', async (t) => {
  const { files, directory, options } = await fixture(t);
  for (const [name, document] of [
    [apple, '<html>fallback</html>'],
    [apple, '{"applinks":{},' + JSON.stringify(files[apple]).slice(1)],
    [apple, JSON.stringify(files[apple]).replace('/home/bookings/*', '/*')],
    [apple, JSON.stringify(files[apple]).replace('A123456789', 'A000000001')],
    [apple, JSON.stringify(files[apple]) + ' '.repeat(128 * 1024)],
    [android, JSON.stringify(files[android]).replace('com.bamrak.client', 'com.evil.app')],
    [android, JSON.stringify(files[android]).replace(digest('AB'), digest('42'))],
    [android, JSON.stringify([...files[android], ...files[android]])],
    [
      android,
      JSON.stringify(files[android]).replace('common.handle_all_urls', 'common.get_login_creds'),
    ],
  ]) {
    await writeFile(join(directory, name), document);
    await assert.rejects(verifyAssociations(options), /association/);
    await writeFile(join(directory, name), JSON.stringify(files[name]));
  }
  await rm(join(directory, android));
  await assert.rejects(verifyAssociations(options), /ENOENT/);
});

test('refuses a link to a valid association file outside the publication directory', async (t) => {
  const { files, directory, options } = await fixture(t);
  const external = join(options.webDir, 'copy.json');
  await writeFile(external, JSON.stringify(files[apple]));
  await rm(join(directory, apple));
  await symlink(external, join(directory, apple));
  await assert.rejects(verifyAssociations(options), /ELOOP|Asset changed/);
});

test('checks both HTTPS endpoints directly without sending credentials', async (t) => {
  const { files, options } = await fixture(t);
  const requests = t.mock.method(globalThis, 'fetch', async (url, request) => {
    assert.equal(request.redirect, 'error');
    assert.equal(request.credentials, 'omit');
    assert.deepEqual(request.headers, { Accept: 'application/json' });
    return new Response(JSON.stringify(files[url.pathname.split('/').pop()], null, 2), {
      headers: { 'content-type': 'application/json; charset=utf-8' },
    });
  });
  await verifyAssociations({ ...options, live: true });
  assert.deepEqual(
    requests.mock.calls.map((call) => call.arguments[0].href),
    [apple, android].map((name) => host.origin + '/.well-known/' + name),
  );
});

test('refuses redirects, HTML rewrites, invalid responses and a remote signing mismatch', async (t) => {
  const { files, options } = await fixture(t);
  for (const response of [
    Response.redirect(host.origin + '/login'),
    new Response(JSON.stringify(files[apple])),
    new Response(null, { status: 404 }),
    new Response('<html>fallback</html>', { headers: { 'content-type': 'application/json' } }),
    Response.json({ ...files[apple], secret: 'sample' }),
    Response.json(' '.repeat(128 * 1024)),
    Response.json(files[android].slice(1)),
  ]) {
    const requests = t.mock.method(globalThis, 'fetch', async (url) =>
      url.pathname.endsWith(apple) ? Response.json(files[apple]) : response,
    );
    await assert.rejects(
      verifyAssociations({ ...options, live: true }),
      /association|direct HTTPS/,
    );
    requests.mock.restore();
  }
});
