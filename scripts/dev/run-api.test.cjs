'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'hsm API launch '));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  for (const relative of [
    'scripts/dev/run-api.cjs',
    'scripts/dev/start-api.cjs',
    'scripts/dev/review-runtime.cjs',
    'scripts/dev/api-endpoint.cjs',
    'scripts/runtime/toolchain.cjs',
  ]) {
    const target = path.join(root, relative);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.copyFile(path.resolve(__dirname, '../..', relative), target);
  }
  const cli = path.join(root, 'apps/api/node_modules/@nestjs/cli/bin/nest.js');
  await fs.mkdir(path.dirname(cli), { recursive: true });
  await fs.writeFile(
    cli,
    `console.log('LAUNCH_FIXTURE ' + JSON.stringify({
      args: process.argv.slice(2), cwd: process.cwd(),
      driver: process.env.STORAGE_DRIVER, origin: process.env.PUBLIC_API_URL,
      fileSecretExported: Object.hasOwn(process.env, 'HSM_TEST_PRIVATE_FILE_VALUE')
    }));
    process.exitCode = 7;\n`,
  );
  await fs.writeFile(
    path.join(root, '.env'),
    'DATABASE_URL=postgresql://localhost/hsm\nB2_BUCKET=test-bucket\nB2_KEY_ID=test-id\nB2_APPLICATION_KEY=private-fixture\n',
  );
  return root;
}

function run(root, extra = {}) {
  const env = { ...process.env };
  for (const key of [
    'NODE_ENV',
    'APP_ENV',
    'PORT',
    'STORAGE_DRIVER',
    'DATABASE_URL',
    'CLAMAV_HOST',
    'CLAMAV_TLS_DIR',
    'HSM_TEST_PRIVATE_FILE_VALUE',
  ])
    delete env[key];
  return spawnSync(process.execPath, [path.join(root, 'scripts/dev/run-api.cjs')], {
    cwd: os.tmpdir(),
    env: { ...env, ...extra },
    encoding: 'utf8',
    timeout: 15_000,
    windowsHide: true,
  });
}

test('PowerShell watcher path selects B2 despite legacy storage settings from another cwd and preserves child exit status', async (t) => {
  const root = await fixture(t);
  const envFile = path.join(root, 'apps/api/.env.local');
  const contents =
    'STORAGE_DRIVER=s3\nPUBLIC_API_URL=https://api.example.test\nPORT=40591\nHSM_TEST_PRIVATE_FILE_VALUE=private-fixture\n';
  await fs.writeFile(envFile, contents);
  const result = run(root, { STORAGE_DRIVER: 's3', PUBLIC_API_URL: 'https://old.example.test' });
  assert.equal(result.status, 7, result.stdout + result.stderr);
  const capture = result.stdout.match(/^LAUNCH_FIXTURE (.+)$/mu);
  assert.ok(capture, result.stdout + result.stderr);
  assert.deepEqual(JSON.parse(capture[1]), {
    args: ['start', '--watch', '--config', 'nest-cli.dev.json', '--path', 'tsconfig.dev.json'],
    cwd: path.join(root, 'apps/api'),
    driver: 'b2',
    origin: 'http://localhost:40591',
    fileSecretExported: false,
  });
  assert.doesNotMatch(result.stdout + result.stderr, /private-fixture|old\.example|api\.example/u);
  assert.equal(await fs.readFile(envFile, 'utf8'), contents);
});

test('PowerShell watcher selects B2 without forwarding private file values', async (t) => {
  const root = await fixture(t);
  const envFile = path.join(root, 'apps/api/.env.local');
  await fs.writeFile(
    envFile,
    'STORAGE_DRIVER=b2\nDATABASE_URL=postgresql://localhost/hsm\nPORT=40586\nHSM_TEST_PRIVATE_FILE_VALUE=private-fixture\n',
  );
  const result = run(root);
  assert.equal(result.status, 7, result.stdout + result.stderr);
  assert.match(result.stdout, /Backblaze B2 storage selected/u);
  const child = JSON.parse(result.stdout.match(/^LAUNCH_FIXTURE (.+)$/mu)[1]);
  assert.equal(child.driver, 'b2');
  assert.equal(child.origin, 'http://localhost:40586');
  assert.equal(child.fileSecretExported, false);
  assert.doesNotMatch(
    result.stdout + result.stderr,
    /private-fixture|Local disk storage selected/u,
  );
});

test('PowerShell watcher path refuses production before spawning any Nest child', async (t) => {
  const root = await fixture(t);
  await fs.writeFile(path.join(root, 'apps/api/.env.local'), 'APP_ENV=prod\nSTORAGE_DRIVER=b2\n');
  const result = run(root);
  assert.equal(result.status, 1);
  assert.match(
    result.stderr,
    /Local API development cannot run with a production or staging environment/u,
  );
  assert.doesNotMatch(result.stdout, /LAUNCH_FIXTURE/u);
  assert.ok(!result.stderr.includes(root));
});
