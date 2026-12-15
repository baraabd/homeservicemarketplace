'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { checkoutSha, localApiLaunch } = require('./start-api.cjs');

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'hsm-local-api-'));
  await fs.mkdir(path.join(root, 'apps', 'api'), { recursive: true });
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}

test('native startup reports this checkout revision and never searches parent directories', async () => {
  const root = path.resolve(__dirname, '../..');
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  const environment = Object.freeze({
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
    STORAGE_DRIVER: 'local',
    NATIVE_LOCAL_MEDIA: 'true',
    PATH: 'unchanged',
    PUBLIC_API_URL: 'http://localhost:4010',
  });
  assert.ok(!JSON.stringify(launch).includes(privateValue));
  assert.equal(await fs.readFile(file, 'utf8'), contents);
  assert.equal(environment.STORAGE_DRIVER, 's3');
});

test('the actual process port wins and explicit disk roots remain authoritative', async (t) => {
  const root = await fixture(t);
  await fs.writeFile(path.join(root, '.env'), 'PORT=4020\n');
  const diskRoot = path.join(root, 'existing-media');
  const launch = await localApiLaunch({
    root,
    environment: { PORT: '4030', LOCAL_STORAGE_DIR: diskRoot },
  });
  assert.equal(launch.env.PUBLIC_API_URL, 'http://localhost:4030');
  assert.equal(launch.env.LOCAL_STORAGE_DIR, diskRoot);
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

test('API dev scripts use the local profile while production entry points remain explicit', async () => {
  const pkg = JSON.parse(
    await fs.readFile(path.join(__dirname, '../../apps/api/package.json'), 'utf8'),
  );
  for (const command of ['dev', 'dev:fast', 'dev:clean']) {
    assert.match(pkg.scripts[command], /node \.\.\/\.\.\/scripts\/dev\/start-api\.cjs/u);
  }
  assert.equal(pkg.scripts['start:prod'], 'node dist/main');
  assert.equal(pkg.scripts.start, 'node dist/main');
});
