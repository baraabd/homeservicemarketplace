'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { checkoutSha, localApiLaunch } = require('./start-api.cjs');
const { startReviewScanner } = require('./review-runtime.cjs');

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

test('native dev activates real scans for the sample config only after ClamAV is ready', async (t) => {
  const root = await fixture(t);
  const sample = await fs.readFile(path.join(__dirname, '../../.env.example'), 'utf8');
  await fs.writeFile(path.join(root, '.env'), sample);
  const environment = Object.freeze({});
  let starts = 0;
  const launch = await localApiLaunch({
    root,
    environment,
    startScanner: () => {
      starts++;
    },
  });
  assert.equal(starts, 1);
  assert.equal(launch.env.EVIDENCE_SCANNER_DRIVER, 'clamav');
  assert.equal(launch.env.EVIDENCE_SCAN_WORKER_ENABLED, 'true');
  assert.equal(launch.env.EVIDENCE_SCAN_INTERVAL_MS, '5000');
  assert.equal(launch.env.CLAMAV_HOST, '127.0.0.1');
  assert.equal(launch.env.CLAMAV_PORT, '3310');
  assert.equal(launch.env.DATABASE_URL, undefined);
  assert.equal(launch.env.WORK_ACCESS_ENFORCED, undefined);
  assert.equal(launch.env.VERIFICATION_ENFORCED, undefined);
  assert.equal(await fs.readFile(path.join(root, '.env'), 'utf8'), sample);
});

test('native dev keeps uploads locked and reports recovery when local ClamAV fails', async (t) => {
  const root = await fixture(t);
  const messages = [];
  const launch = await localApiLaunch({
    root,
    environment: { DATABASE_URL: 'postgresql://localhost/hsm' },
    startScanner: () => {
      throw new Error('private-error');
    },
    warn: (message) => messages.push(message),
  });
  assert.equal(launch.env.EVIDENCE_SCANNER_DRIVER, undefined);
  assert.equal(launch.env.EVIDENCE_SCAN_WORKER_ENABLED, undefined);
  assert.match(messages.join(' '), /Docker Desktop.*restart the API/);
  assert.doesNotMatch(messages.join(' '), /private-error/);
});

test('native auto-start respects local opt-out, explicit settings and database boundaries', async (t) => {
  const root = await fixture(t);
  await fs.writeFile(path.join(root, '.env'), 'DATABASE_URL=postgresql://localhost/hsm\n');
  let starts = 0;
  for (const environment of [
    { HSM_LOCAL_REVIEW: 'off' },
    { EVIDENCE_SCAN_WORKER_ENABLED: 'false' },
    { EVIDENCE_SCANNER_DRIVER: 'none' },
    { EVIDENCE_SCANNER_DRIVER: 'clamav', CLAMAV_HOST: 'custom.example.test' },
    { EVIDENCE_SCAN_WORKER_ENABLED: 'invalid' },
    { APP_ENV: 'test' },
    { NODE_ENV: 'test' },
    { STORAGE_DRIVER: 's3' },
    { DATABASE_URL: 'postgresql://remote.example.test/hsm' },
    { DATABASE_URL: 'postgresql://localhost/hsm?host=remote.example.test' },
  ]) {
    const { env } = await localApiLaunch({
      root,
      environment,
      startScanner: () => {
        starts++;
      },
    });
    assert.equal(env.EVIDENCE_SCANNER_DRIVER, environment.EVIDENCE_SCANNER_DRIVER);
    assert.equal(env.EVIDENCE_SCAN_WORKER_ENABLED, environment.EVIDENCE_SCAN_WORKER_ENABLED);
    assert.equal(env.CLAMAV_HOST, environment.CLAMAV_HOST);
  }
  await fs.writeFile(
    path.join(root, 'apps/api/.env.local'),
    'DATABASE_URL=postgresql://remote.example.test/hsm\n',
  );
  await localApiLaunch({
    root,
    environment: {},
    startScanner: () => {
      starts++;
    },
  });
  assert.equal(starts, 0);
});

test('starts only the isolated scanner on a local Docker engine and waits for health', () => {
  for (const endpoint of [
    'unix:///var/run/docker.sock',
    'npipe:////./pipe/dockerDesktopLinuxEngine',
  ]) {
    const commands = [];
    startReviewScanner({
      environment: {},
      inspect: () => ({ status: 0, stdout: endpoint }),
      execute: (command, args) => commands.push([command, ...args]),
    });
    assert.deepEqual(commands, [
      [
        'docker',
        'compose',
        '-p',
        'hsm-review',
        '-f',
        'infra/docker/docker-compose.review.yml',
        'up',
        '-d',
        '--wait',
        '--wait-timeout',
        '300',
        'clamav',
      ],
    ]);
  }
});

test('refuses remote or unidentified Docker engines before launching a scanner', () => {
  for (const environment of [
    {},
    { DOCKER_HOST: 'tcp://engine.example.test:2376' },
    { DOCKER_HOST: 'unix:///var/run/docker.sock', DOCKER_CONTEXT: 'remote' },
  ]) {
    assert.throws(
      () =>
        startReviewScanner({
          environment,
          inspect: () => ({ status: 0, stdout: 'ssh://remote.example.test' }),
          execute: () => assert.fail('must not launch'),
        }),
      /local-docker-required/,
    );
  }
  assert.throws(
    () =>
      startReviewScanner({
        environment: {},
        inspect: () => ({ status: 1, stdout: 'unix:///var/run/docker.sock' }),
        execute: () => assert.fail('must not launch'),
      }),
    /local-docker-required/,
  );
});
