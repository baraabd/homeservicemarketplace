'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { webRealtimeDefines } = require('./api-endpoint.cjs');
const { checkoutSha, localApiLaunch } = require('./start-api.cjs');
const b2 = {
  DATABASE_URL: 'postgresql://localhost/hsm',
  B2_BUCKET: 'test-bucket',
  B2_KEY_ID: 'fixture-id',
  B2_APPLICATION_KEY: 'fixture-only',
};

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'hsm-local-api-'));
  await fs.mkdir(path.join(root, 'apps', 'api'), { recursive: true });
  await fs.writeFile(
    path.join(root, '.env.local'),
    Object.entries(b2)
      .map(([k, v]) => k + '=' + v)
      .join('\n'),
  );
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}

test('native startup reports this checkout revision and never searches parent directories', async () => {
  const root = path.resolve(__dirname, '../..');
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  const environment = Object.freeze({
    ...b2,
    NODE_ENV: 'development',
    APP_ENV: 'dev',
    PORT: '4000',
    HSM_SOURCE_SHA: 'stale-revision',
  });
  const launch = await localApiLaunch({ root, environment });
  assert.equal(launch.env.HSM_SOURCE_SHA, head);
  assert.equal(environment.HSM_SOURCE_SHA, 'stale-revision');
  assert.equal(checkoutSha(__dirname), undefined);
});

test('native dev overrides inherited S3 and remote upload URLs without modifying configuration', async (t) => {
  const root = await fixture(t);
  const privateValue = 'private-fixture-not-to-be-exported';
  const contents = [
    'STORAGE_DRIVER=s3',
    'PUBLIC_API_URL=https://api.example.test',
    'PORT=4010',
    `S3_SECRET_ACCESS_KEY=${privateValue}`,
    'LOCAL_STORAGE_DIR=existing-media',
    '',
  ].join('\n');
  const file = path.join(root, 'apps', 'api', '.env.local');
  await fs.writeFile(file, contents);
  const environment = Object.freeze({ STORAGE_DRIVER: 's3', PATH: 'unchanged' });
  const launch = await localApiLaunch({ root, environment });
  assert.equal(launch.cwd, path.join(root, 'apps', 'api'));
  assert.deepEqual(launch.env, {
    STORAGE_DRIVER: 'b2',
    NATIVE_LOCAL_MEDIA: 'false',
    REALTIME_SOCKET_IO: 'true',
    EVIDENCE_SCANNER_DRIVER: 'none',
    EVIDENCE_SCAN_WORKER_ENABLED: 'false',
    PATH: 'unchanged',
    PUBLIC_API_URL: 'http://localhost:4010',
  });
  assert.ok(!JSON.stringify(launch).includes(privateValue));
  assert.equal(await fs.readFile(file, 'utf8'), contents);
  assert.equal(environment.STORAGE_DRIVER, 's3');
});

test('legacy disk paths cannot change the B2 driver or process port', async (t) => {
  const root = await fixture(t);
  await fs.writeFile(path.join(root, '.env'), 'PORT=4020\n');
  const diskRoot = path.join(root, 'existing-media');
  const launch = await localApiLaunch({
    root,
    environment: { PORT: '4030', LOCAL_STORAGE_DIR: diskRoot },
  });
  assert.equal(launch.env.PUBLIC_API_URL, 'http://localhost:4030');
  assert.equal(launch.env.STORAGE_DRIVER, 'b2');
  assert.equal(launch.env.NATIVE_LOCAL_MEDIA, 'false');
  assert.equal(launch.env.PORT, '4030');
});

test('default and clean watch modes both run in the API directory without a shell command', async (t) => {
  const root = await fixture(t);
  const standard = await localApiLaunch({ root, environment: {} });
  assert.equal(standard.env.PUBLIC_API_URL, 'http://localhost:4000');
  assert.deepEqual(standard.args, [
    'start',
    '--watch',
    '--config',
    'nest-cli.dev.json',
    '--path',
    'tsconfig.dev.json',
  ]);
  const clean = await localApiLaunch({ root, environment: {}, args: ['--clean'] });
  assert.deepEqual(clean.args, ['start', '--watch']);
  for (const args of [['--prod'], ['--clean', '--clean']]) {
    await assert.rejects(localApiLaunch({ root, environment: {}, args }), /Usage:/u);
  }
});

test('local Vite and Nest share one default and shell opt-out despite legacy file flags', async (t) => {
  const root = await fixture(t);
  const file = path.join(root, 'apps/api/.env');
  const contents = 'REALTIME_SOCKET_IO=false\nREALTIME_ALLOW_SINGLE_INSTANCE=false\n';
  await fs.writeFile(file, contents);
  for (const [environment, expected] of [
    [{}, 'true'],
    [{ REALTIME_SOCKET_IO: 'false' }, 'false'],
    [{ REALTIME_SOCKET_IO: 'false', VITE_REALTIME_SOCKET_IO: 'true' }, 'false'],
    [{ REALTIME_SOCKET_IO: 'true' }, 'true'],
    [{ CI: 'true' }, undefined],
  ]) {
    const { env } = await localApiLaunch({ root, environment });
    assert.equal(env.REALTIME_SOCKET_IO, expected);
    assert.equal(env.REALTIME_ALLOW_SINGLE_INSTANCE, undefined);
    for (const host of ['localhost', '127.0.0.1', '[::1]']) {
      const defines = webRealtimeDefines({
        origin: `http://${host}:4010`,
        command: 'serve',
        mode: 'development',
        environment,
      });
      assert.deepEqual(
        defines,
        expected ? { 'import.meta.env.VITE_REALTIME_SOCKET_IO': JSON.stringify(expected) } : {},
      );
    }
  }
  assert.equal(await fs.readFile(file, 'utf8'), contents);
});

test('Vite keeps explicit shell overrides and never enables sockets for other targets', () => {
  const dev = {
    command: 'serve',
    mode: 'development',
    origin: 'http://localhost:4000',
    environment: {},
  };
  assert.deepEqual(
    webRealtimeDefines({ ...dev, environment: { VITE_REALTIME_SOCKET_IO: 'false' } }),
    {
      'import.meta.env.VITE_REALTIME_SOCKET_IO': JSON.stringify('false'),
    },
  );
  for (const settings of [
    { command: 'build' },
    { isPreview: true },
    { mode: 'test' },
    { mode: 'staging' },
    { environment: { NODE_ENV: 'production' } },
    { environment: { APP_ENV: 'prod' } },
    { origin: 'https://localhost.example.test' },
    { origin: undefined },
  ])
    assert.deepEqual(webRealtimeDefines({ ...dev, ...settings }), {});
});

test('production and staging declarations cannot silently switch to a local dev backend', async (t) => {
  const root = await fixture(t);
  for (const [key, value] of [
    ['NODE_ENV', 'production'],
    ['NODE_ENV', 'staging'],
    ['APP_ENV', 'prod'],
    ['APP_ENV', 'production'],
    ['APP_ENV', 'staging'],
  ]) {
    const file = path.join(root, 'apps', 'api', '.env.local');
    await fs.writeFile(file, `${key}=${value}\n`);
    await assert.rejects(localApiLaunch({ root, environment: {} }), /production or staging/u);
    await fs.rm(file);
    await assert.rejects(
      localApiLaunch({ root, environment: { [key]: value } }),
      /production or staging/u,
    );
  }
});

test('API dev scripts use the B2 profile while production entry points remain explicit', async () => {
  const pkg = JSON.parse(
    await fs.readFile(path.join(__dirname, '../../apps/api/package.json'), 'utf8'),
  );
  for (const command of ['dev', 'dev:fast', 'dev:clean']) {
    assert.match(pkg.scripts[command], /node \.\.\/\.\.\/scripts\/dev\/start-api\.cjs/u);
  }
  assert.equal(pkg.scripts['start:prod'], 'node dist/main');
  assert.equal(pkg.scripts.start, 'node dist/main');
});

test('native dev uses only the online scanner for both watch modes, without exposing file secrets', async (t) => {
  const root = await fixture(t);
  const sample = await fs.readFile(path.join(__dirname, '../../.env.example'), 'utf8');
  await fs.writeFile(path.join(root, '.env'), sample);
  const file = path.join(root, 'apps/api/.env.local');
  const contents =
    'CLAMAV_HOST=scanner.example.test\nCLAMAV_TLS_DIR=/private/tls\nCLAMAV_PORT=8443\n';
  await fs.writeFile(file, contents);
  for (const args of [[], ['--clean']]) {
    const { env } = await localApiLaunch({
      root,
      args,
      environment: { STORAGE_DRIVER: 'local', EVIDENCE_SCANNER_DRIVER: 'none' },
    });
    assert.equal(env.STORAGE_DRIVER, 'b2');
    assert.equal(env.NATIVE_LOCAL_MEDIA, 'false');
    assert.equal(env.EVIDENCE_SCANNER_DRIVER, 'clamav');
    assert.equal(env.EVIDENCE_SCAN_WORKER_ENABLED, 'true');
    assert.equal(env.CLAMAV_PORT, '8443');
    assert.equal(env.CLAMAV_TLS_DIR, undefined);
    assert.equal(env.B2_APPLICATION_KEY, undefined);
    assert.equal(env.DATABASE_URL, undefined);
    assert.equal(env.WORK_ACCESS_ENFORCED, undefined);
    assert.equal(env.VERIFICATION_ENFORCED, undefined);
  }
  assert.equal(await fs.readFile(file, 'utf8'), contents);
});

test('native dev never selects disk when B2 is incomplete or changes a remote database', async (t) => {
  const root = await fixture(t);
  for (const environment of [
    { B2_KEY_ID: '' },
    { B2_BUCKET: '' },
    { B2_APPLICATION_KEY: '' },
    { DATABASE_URL: 'postgresql://remote.example.test/hsm' },
    { DATABASE_URL: 'postgresql://localhost/hsm?hostaddr=198.51.100.1' },
    { NODE_ENV: 'test' },
  ]) {
    await assert.rejects(localApiLaunch({ root, environment }), /B2 settings|review-runtime-/);
  }
});

test('development startup keeps B2 and suspends the scan worker on partial scanner configuration', async (t) => {
  const root = await fixture(t);
  for (const environment of [
    { CLAMAV_HOST: 'scanner.example.test' },
    { CLAMAV_TLS_DIR: '/private' },
  ]) {
    const { env } = await localApiLaunch({ root, environment });
    assert.equal(env.STORAGE_DRIVER, 'b2');
    assert.equal(env.EVIDENCE_SCANNER_DRIVER, 'none');
    assert.equal(env.EVIDENCE_SCAN_WORKER_ENABLED, 'false');
  }
});
