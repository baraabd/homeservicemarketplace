'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { reviewEnvironment, runReview } = require('./review-runtime.cjs');
const base = {
  CLAMAV_HOST: 'scanner.example.test',
  CLAMAV_TLS_DIR: '/private/tls',
  B2_BUCKET: 'test-bucket',
  B2_KEY_ID: 'fixture',
  B2_APPLICATION_KEY: 'fixture-only',
  DATABASE_URL: 'postgresql://local:fixture@localhost:5432/hsm',
  NODE_ENV: 'development',
  APP_ENV: 'dev',
};

test('uses a real scanner without modifying input or enforcement flags', () => {
  const input = {
    ...base,
    EVIDENCE_SCANNER_DRIVER: 'none',
    WORK_ACCESS_ENFORCED: 'true',
    VERIFICATION_ENFORCED: 'true',
  };
  const output = reviewEnvironment(input);
  assert.equal(input.EVIDENCE_SCANNER_DRIVER, 'none');
  assert.equal(output.EVIDENCE_SCANNER_DRIVER, 'clamav');
  assert.equal(output.EVIDENCE_SCAN_WORKER_ENABLED, 'true');
  assert.equal(output.WORK_ACCESS_ENFORCED, 'true');
  assert.equal(output.VERIFICATION_ENFORCED, 'true');
});
test('does not enable enforcement flags by implication', () => {
  const output = reviewEnvironment(base);
  assert.equal(output.WORK_ACCESS_ENFORCED, undefined);
  assert.equal(output.VERIFICATION_ENFORCED, undefined);
});
test('refuses production and staging rather than overriding their identity', () => {
  for (const mode of ['production', 'staging', 'test']) {
    assert.throws(() => reviewEnvironment({ ...base, NODE_ENV: mode }), /local-development-only/);
  }
  for (const mode of ['prod', 'staging', 'test']) {
    assert.throws(() => reviewEnvironment({ ...base, APP_ENV: mode }), /local-development-only/);
  }
});
test('refuses non-local databases without printing credentials', () => {
  assert.throws(
    () =>
      reviewEnvironment({ ...base, DATABASE_URL: 'postgresql://user:secret@db.example.test/hsm' }),
    {
      message: 'review-runtime-local-database-required',
    },
  );
});
test('refuses missing and malformed database URLs', () => {
  assert.throws(() => reviewEnvironment({}), /database-url-required/);
  assert.throws(
    () => reviewEnvironment({ DATABASE_URL: 'not-a-url-secret' }),
    /database-url-required/,
  );
});
test('accepts loopback IPv4 and IPv6 PostgreSQL URLs only', () => {
  for (const host of ['127.0.0.1', '[::1]']) {
    assert.equal(
      reviewEnvironment({ ...base, DATABASE_URL: `postgresql://local:fixture@${host}/hsm` })
        .CLAMAV_HOST,
      base.CLAMAV_HOST,
    );
  }
  assert.throws(
    () => reviewEnvironment({ ...base, DATABASE_URL: 'https://localhost/hsm' }),
    /local-database-required/,
  );
});

test('forces B2 with remote scanning even if an old shell selected local or S3', () => {
  for (const driver of [undefined, 'local', 's3', 'b2']) {
    const result = reviewEnvironment({ ...base, STORAGE_DRIVER: driver });
    assert.equal(result.STORAGE_DRIVER, 'b2');
    assert.equal(result.NATIVE_LOCAL_MEDIA, 'false');
    assert.equal(result.CLAMAV_PORT, '443');
    assert.equal(result.CLAMAV_HOST, base.CLAMAV_HOST);
    assert.equal(result.EVIDENCE_SCANNER_DRIVER, 'clamav');
  }
});

test('refuses incomplete B2 or online scanner configuration without revealing data', () => {
  for (const key of [
    'B2_BUCKET',
    'B2_KEY_ID',
    'B2_APPLICATION_KEY',
    'CLAMAV_HOST',
    'CLAMAV_TLS_DIR',
  ]) {
    assert.throws(
      () => reviewEnvironment({ ...base, [key]: '' }),
      (error) => error.message.includes(key) && !error.message.includes('fixture'),
    );
  }
});

test('the explicit review command launches only the API after online and B2 checks succeed', async (t) => {
  const fs = require('node:fs/promises');
  const path = require('node:path');
  const root = await fs.mkdtemp(path.join(require('node:os').tmpdir(), 'hsm-review-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, 'apps/api'), { recursive: true });
  await fs.writeFile(path.join(root, '.env'), 'STORAGE_DRIVER=local\n');
  await fs.writeFile(
    path.join(root, 'apps/api/.env.local'),
    Object.entries(base)
      .map(([k, v]) => k + '=' + v)
      .join('\n'),
  );
  const commands = [];
  const launch = (...args) => commands.push(args);
  await assert.rejects(
    runReview({
      root,
      environment: {},
      verify: async () => {
        throw new Error('unavailable');
      },
      launch,
    }),
    /unavailable/,
  );
  assert.equal(commands.length, 0);
  await runReview({
    root,
    environment: {},
    launch,
    verify: async (settings) => {
      assert.equal(settings.STORAGE_DRIVER, 'b2');
      assert.equal(settings.CLAMAV_HOST, base.CLAMAV_HOST);
      assert.equal(settings.B2_APPLICATION_KEY, base.B2_APPLICATION_KEY);
    },
  });
  assert.equal(commands.length, 1);
  const [[program, args, env]] = commands;
  assert.equal(program, 'pnpm');
  assert.equal(args.at(-1), 'dev:clean');
  assert.equal(env.STORAGE_DRIVER, 'b2');
  assert.equal(env.EVIDENCE_SCANNER_DRIVER, 'clamav');
  assert.equal(env.B2_APPLICATION_KEY, undefined);
  assert.equal(env.CLAMAV_TLS_DIR, undefined);
});

test('manual ShamCash command verifies private storage without scanner credentials or a live database', async () => {
  const environment = { ...base, CLAMAV_HOST: '', CLAMAV_TLS_DIR: '' };
  const launches = [];
  const verify = async (settings, manual) => {
    assert.equal(manual, true);
    assert.equal(settings.STORAGE_DRIVER, 'b2');
    assert.equal(settings.ANNUAL_SHAMCASH_MANUAL_REVIEW, 'true');
    assert.equal(settings.EVIDENCE_SCANNER_DRIVER, 'none');
    assert.equal(settings.EVIDENCE_SCAN_WORKER_ENABLED, 'false');
  };
  const launch = (...args) => launches.push(args);
  await runReview({ manual: true, environment, verify, launch });
  assert.equal(launches.length, 1);
  assert.equal(launches[0][2].ANNUAL_SHAMCASH_MANUAL_REVIEW, 'true');
  assert.equal(environment.ANNUAL_SHAMCASH_MANUAL_REVIEW, undefined);
  await assert.rejects(
    runReview({
      manual: true,
      environment,
      verify: async () => {
        throw new Error('B2 failed');
      },
      launch,
    }),
    /B2 failed/,
  );
  assert.equal(launches.length, 1);
  for (const change of [
    { B2_BUCKET: '' },
    { APP_ENV: 'prod' },
    { DATABASE_URL: 'postgres://host/db' },
  ]) {
    assert.throws(() => reviewEnvironment({ ...environment, ...change }, {}, true));
  }
});

test('manual checkout tolerates incomplete scanner settings but scanned review never falls back', () => {
  const partial = { ...base, CLAMAV_TLS_DIR: '', ANNUAL_SHAMCASH_MANUAL_REVIEW: 'true' };
  assert.equal(reviewEnvironment(partial, {}, true).EVIDENCE_SCANNER_DRIVER, 'none');
  assert.throws(() => reviewEnvironment(partial), /online-scanner-required/);
  const scanned = reviewEnvironment({ ...base, ANNUAL_SHAMCASH_MANUAL_REVIEW: 'true' });
  assert.equal(scanned.ANNUAL_SHAMCASH_MANUAL_REVIEW, 'false');
  assert.equal(scanned.EVIDENCE_SCANNER_DRIVER, 'clamav');
});
