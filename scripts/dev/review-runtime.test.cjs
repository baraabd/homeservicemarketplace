'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  probeScanner,
  reviewEnvironment,
  reviewOptions,
  runReview,
  verifyOnline,
} = require('./review-runtime.cjs');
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

test('strict mode refuses incomplete B2 or online scanner configuration without revealing data', () => {
  for (const key of [
    'B2_BUCKET',
    'B2_KEY_ID',
    'B2_APPLICATION_KEY',
    'CLAMAV_HOST',
    'CLAMAV_TLS_DIR',
  ]) {
    assert.throws(
      () => reviewEnvironment({ ...base, [key]: '' }, {}, { requireScanner: true }),
      (error) => error.message.includes(key) && !error.message.includes('fixture'),
    );
  }
});

test('the default command verifies storage and the receipt schema without applying migrations', async (t) => {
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
    verifyDatabase: async (settings, apply) => {
      assert.equal(settings.DATABASE_URL, base.DATABASE_URL);
      assert.equal(apply, false);
    },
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
  const verify = async (settings, skipScanner) => {
    assert.equal(skipScanner, true);
    assert.equal(settings.STORAGE_DRIVER, 'b2');
    assert.equal(settings.ANNUAL_SHAMCASH_MANUAL_REVIEW, 'true');
    assert.equal(settings.EVIDENCE_SCANNER_DRIVER, 'none');
    assert.equal(settings.EVIDENCE_SCAN_WORKER_ENABLED, 'false');
  };
  const launch = (...args) => launches.push(args);
  const verified = [];
  const verifyDatabase = async (settings, apply) => {
    assert.equal(settings.DATABASE_URL, environment.DATABASE_URL);
    verified.push(apply);
  };
  const runtime = { manual: true, environment, verify, verifyDatabase, launch };
  await runReview(runtime);
  assert.deepEqual(verified, [false]);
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
  await assert.rejects(
    runReview({
      ...runtime,
      verifyDatabase: async () => {
        throw new Error('schema missing');
      },
    }),
    /schema missing/,
  );
  assert.equal(launches.length, 1);
  await runReview({ ...runtime, ...reviewOptions(['--manual-shamcash', '--migrate']) });
  assert.deepEqual(verified, [false, true]);
  assert.equal(launches.length, 2);
  for (const change of [
    { B2_BUCKET: '' },
    { APP_ENV: 'prod' },
    { DATABASE_URL: 'postgres://host/db' },
  ]) {
    assert.throws(() => reviewEnvironment({ ...environment, ...change }, {}, { manual: true }));
  }
});

test('manual checkout tolerates incomplete scanner settings and strict review never falls back', () => {
  const partial = { ...base, CLAMAV_TLS_DIR: '', ANNUAL_SHAMCASH_MANUAL_REVIEW: 'true' };
  assert.equal(reviewEnvironment(partial, {}, { manual: true }).EVIDENCE_SCANNER_DRIVER, 'none');
  assert.throws(
    () => reviewEnvironment(partial, {}, { requireScanner: true }),
    /online-scanner-required/,
  );
  const scanned = reviewEnvironment({ ...base, ANNUAL_SHAMCASH_MANUAL_REVIEW: 'true' });
  assert.equal(scanned.ANNUAL_SHAMCASH_MANUAL_REVIEW, 'false');
  assert.equal(scanned.EVIDENCE_SCANNER_DRIVER, 'clamav');
});

test('the receipt migration command keeps automatic scanning and the default QR policy', async () => {
  const calls = [];
  await runReview({
    ...reviewOptions(['--migrate-receipts']),
    environment: base,
    verify: async (settings) => {
      assert.equal(settings.ANNUAL_SHAMCASH_MANUAL_REVIEW, 'false');
      assert.equal(settings.EVIDENCE_SCANNER_DRIVER, 'clamav');
    },
    verifyDatabase: async (_settings, apply) => calls.push(apply),
    launch: () => calls.push('launch'),
  });
  assert.deepEqual(calls, [true, 'launch']);
});

test('only explicit local receipt commands may request migration', () => {
  assert.deepEqual(reviewOptions([]), {});
  assert.deepEqual(reviewOptions(['--require-scanner']), { requireScanner: true });
  assert.deepEqual(reviewOptions(['--manual-shamcash']), { manual: true, apply: false });
  for (const args of [
    ['--migrate'],
    ['--require-scanner', '--manual-shamcash'],
    ['--require-scanner', '--migrate'],
    ['--require-scanner', '--migrate-receipts'],
    ['--migrate-receipts', '--unknown'],
    ['--manual-shamcash', '--unknown'],
    ['--manual-shamcash', '--migrate', '--migrate'],
  ])
    assert.throws(() => reviewOptions(args), /review-runtime-usage/u);
});

test('annual review applies only the pending receipt migration and its prerequisite, then rechecks', async () => {
  const { checkLocalMigration } = require('./local-migration.cjs');
  const fs = require('node:fs/promises');
  const path = require('node:path');
  const migration = '20261217070000_annual_receipt_fallback';
  const prerequisite = '20261216190000_annual_shamcash_statement_review';
  const dirs = await fs.readdir(
    path.resolve(__dirname, '../../packages/database/prisma/migrations'),
    { withFileTypes: true },
  );
  const clean = dirs
    .filter((dir) => dir.isDirectory() && dir.name !== migration)
    .map(({ name }) => ({ name }));
  let history = clean;
  let prerequisiteReady = true;
  let ready = false;
  const calls = [];
  const client = {
    $queryRaw: async () => history,
    $connect: async () => calls.push('connect'),
    $disconnect: async () => calls.push('disconnect'),
  };
  const requirement = {
    migration,
    prerequisite: { migration: prerequisite, probe: async () => prerequisiteReady },
    label: 'Annual receipt review',
    command: 'pnpm dev:review --migrate-receipts',
    probe: async () => ready,
  };
  const settings = { ...base, DATABASE_URL: base.DATABASE_URL + '?schema=review' };
  const check = (apply, migrate = () => calls.push('deploy'), target = settings) =>
    checkLocalMigration(client, target, requirement, {
      apply,
      migrate,
      log: (line) => assert.ok(!line.includes('fixture')),
    });

  for (const option of ['&host=remote', '&PORT=6432', '&schema=public'])
    await assert.rejects(
      check(true, undefined, { ...settings, DATABASE_URL: settings.DATABASE_URL + option }),
    );
  assert.deepEqual(calls, []);
  await assert.rejects(check(false), /pnpm dev:review --migrate-receipts/u);
  for (const invalidHistory of [
    [],
    clean.slice(1),
    [...clean, { name: migration }],
    [...clean, { name: 'another_branch' }],
    [...clean, { name: migration, unfinished: true }],
    [...clean, clean[0]],
  ]) {
    history = invalidHistory;
    await assert.rejects(check(true), /pending|drift|unfinished/u);
  }
  history = clean;
  prerequisiteReady = false;
  await assert.rejects(check(true), /drift/u);
  assert.ok(!calls.includes('deploy'));
  prerequisiteReady = true;
  await assert.rejects(check(true), /still missing/u);
  calls.length = 0;
  await check(true, (url) => {
    assert.equal(url, settings.DATABASE_URL);
    calls.push('deploy');
    ready = true;
  });
  assert.deepEqual(calls, ['connect', 'disconnect', 'deploy', 'connect']);
  await check(true);
  assert.equal(calls.filter((call) => call === 'deploy').length, 1);

  history = clean.filter((row) => row.name !== prerequisite);
  ready = false;
  await assert.rejects(check(false), new RegExp(prerequisite + ', ' + migration, 'u'));
  await check(true, () => {
    calls.push('deploy');
    ready = true;
  });
  assert.equal(calls.filter((call) => call === 'deploy').length, 2);
});

test('manual startup on an unbuilt checkout gives a safe recovery command', async (t) => {
  const fs = require('node:fs/promises');
  const path = require('node:path');
  const root = await fs.mkdtemp(path.join(require('node:os').tmpdir(), 'hsm-review-build-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await assert.rejects(
    runReview({
      root,
      environment: base,
      manual: true,
      verify: async () => {},
      launch: () => assert.fail('API must not launch without the compiled check'),
    }),
    { message: 'review-runtime-build-required. Stop the API and run pnpm b2:prepare.' },
  );
});

test('default review checks B2 and pauses only scanning across the dev:clean restart', async (t) => {
  const fs = require('node:fs/promises');
  const path = require('node:path');
  const { localApiLaunch } = require('./start-api.cjs');
  const root = await fs.mkdtemp(path.join(require('node:os').tmpdir(), 'hsm-scan-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, 'apps/api'), { recursive: true });
  const file = path.join(root, 'apps/api/.env.local');
  const contents = Object.entries(base)
    .map(([k, v]) => k + '=' + v)
    .join('\n');
  await fs.writeFile(file, contents);
  for (const overrides of [
    { CLAMAV_HOST: '', CLAMAV_TLS_DIR: '' },
    { CLAMAV_HOST: '  ' },
    { CLAMAV_TLS_DIR: '' },
  ]) {
    const environment = Object.freeze({
      ...overrides,
      EVIDENCE_SCANNER_DRIVER: 'clamav',
      EVIDENCE_SCAN_WORKER_ENABLED: 'true',
      VERIFICATION_ENFORCED: 'true',
      WORK_ACCESS_ENFORCED: 'true',
      ANNUAL_SHAMCASH_MANUAL_REVIEW: 'true',
    });
    let child;
    const steps = [];
    const runtime = {
      root,
      environment,
      verify: async (settings, skipScanner) => {
        assert.equal(skipScanner, true);
        assert.equal(settings.STORAGE_DRIVER, 'b2');
        assert.equal(settings.B2_APPLICATION_KEY, base.B2_APPLICATION_KEY);
        steps.push('storage');
      },
      verifyDatabase: (settings, apply) => {
        assert.equal(apply, false);
        assert.equal(settings.EVIDENCE_SCANNER_DRIVER, 'none');
        steps.push('schema');
      },
      warn: (message) => {
        assert.match(message, /Unscanned identity documents stay locked/);
        assert.match(message, /annual receipts go to manual review/);
        assert.doesNotMatch(message, /fixture|private|example\.test/);
        for (const key of Object.keys(overrides)) assert.ok(message.includes(key));
        steps.push('notice');
      },
      launch: (_command, _args, env) => {
        child = env;
        steps.push('launch');
      },
    };
    await runReview(runtime);
    assert.deepEqual(steps, ['storage', 'notice', 'schema', 'launch']);
    const { env } = await localApiLaunch({ root, environment: child, args: ['--clean'] });
    assert.equal(env.CLAMAV_HOST, '');
    assert.equal(env.CLAMAV_TLS_DIR, '');
    assert.equal(env.EVIDENCE_SCANNER_DRIVER, 'none');
    assert.equal(env.EVIDENCE_SCAN_WORKER_ENABLED, 'false');
    assert.equal(env.STORAGE_DRIVER, 'b2');
    assert.equal(env.B2_APPLICATION_KEY, undefined);
    assert.equal(env.ANNUAL_SHAMCASH_MANUAL_REVIEW, 'false');
    assert.equal(env.VERIFICATION_ENFORCED, 'true');
    assert.equal(env.WORK_ACCESS_ENFORCED, 'true');
    assert.equal(await fs.readFile(file, 'utf8'), contents);
    await assert.rejects(
      runReview({ ...runtime, requireScanner: true }),
      /online-scanner-required/,
    );
    await assert.rejects(
      runReview({
        ...runtime,
        verify: async () => {
          throw new Error('B2 denied');
        },
      }),
      /B2 denied/,
    );
    assert.equal(steps.length, 4);
    await assert.rejects(
      runReview({
        ...runtime,
        verifyDatabase: async () => {
          throw new Error('schema missing');
        },
      }),
      /schema missing/,
    );
    assert.deepEqual(steps.slice(4), ['storage', 'notice']);
  }
});

test('bad client setup pauses scanning, transient outages leave retries enabled, strict startup stops on either', async () => {
  class InvalidClient {
    constructor() {
      throw new Error('secret file path');
    }
  }
  class Unavailable {
    async ping() {
      throw new Error('secret gateway');
    }
  }
  class FailedScan {
    async ping() {
      return 'PONG\0';
    }
    async scan() {
      return { state: 'FAILED' };
    }
  }
  class FlaggedSample extends FailedScan {
    async scan() {
      return { state: 'INFECTED', signature: 'secret' };
    }
  }
  for (const [Scanner, override, paused] of [
    [FlaggedSample, {}, true],
    [InvalidClient, {}, true],
    [Unavailable, { CLAMAV_PORT: '65536' }, true],
    [Unavailable, { CLAMAV_TIMEOUT_MS: '-1' }, true],
    [Unavailable, {}, false],
    [FailedScan, {}, false],
  ]) {
    const launches = [];
    const warnings = [];
    const runtime = {
      environment: { ...base, ...override },
      verify: async (values, skipScanner) => {
        assert.equal(skipScanner, false);
        return verifyOnline(values, skipScanner, {
          Scanner,
          verifyStorage: async (config) => assert.equal(config.get('STORAGE_DRIVER'), 'b2'),
        });
      },
      verifyDatabase: (settings, apply) => {
        assert.equal(apply, false);
        assert.equal(settings.EVIDENCE_SCANNER_DRIVER, paused ? 'none' : 'clamav');
      },
      launch: (_command, _args, env) => launches.push(env),
      warn: (message) => warnings.push(message),
    };
    await runReview(runtime);
    assert.equal(warnings.length, 1);
    assert.doesNotMatch(warnings[0], /secret|fixture|example\.test/);
    assert.match(warnings[0], paused ? /Scanning paused/ : /will retry/);
    assert.equal(launches[0].EVIDENCE_SCANNER_DRIVER, paused ? 'none' : 'clamav');
    assert.equal(launches[0].EVIDENCE_SCAN_WORKER_ENABLED, String(!paused));
    assert.equal(launches[0].CLAMAV_HOST, paused ? '' : base.CLAMAV_HOST);
    assert.equal(launches[0].CLAMAV_TLS_DIR, paused ? '' : base.CLAMAV_TLS_DIR);
    assert.equal(launches[0].ANNUAL_SHAMCASH_MANUAL_REVIEW, 'false');
    await assert.rejects(
      runReview({ ...runtime, requireScanner: true }),
      /online-scanner-(invalid|unavailable|alert)/,
    );
    assert.equal(launches.length, 1);
  }
});

test('strict launch requires a successful ping and a clean synthetic scan', async () => {
  const events = [];
  class Ready {
    async ping() {
      events.push('ping');
      return 'PONG\0';
    }
    async scan({ assetId, bytes }) {
      events.push([assetId, bytes.toString()]);
      return { state: 'CLEAN' };
    }
  }
  await runReview({
    environment: base,
    requireScanner: true,
    verify: async (values, skipScanner) => {
      assert.equal(skipScanner, false);
      return probeScanner(values, Ready);
    },
    verifyDatabase: (_settings, apply) => {
      assert.equal(apply, false);
      events.push('schema');
    },
    warn: () => assert.fail('Unexpected warning'),
    launch: (_command, _args, env) => events.push(env.EVIDENCE_SCANNER_DRIVER),
  });
  assert.deepEqual(events, [
    'ping',
    ['readiness', 'HSM scanner readiness check'],
    'schema',
    'clamav',
  ]);
});

test('B2 access remains mandatory regardless of scanner availability', async () => {
  for (const paused of [true, false]) {
    const settings = reviewEnvironment(paused ? { ...base, CLAMAV_HOST: '' } : base);
    await assert.rejects(
      verifyOnline(settings, paused, {
        verifyStorage: async () => {
          throw new Error('private storage error');
        },
      }),
      /^Error: review-runtime-b2-unavailable\. Run node scripts\/dev\/check-b2\.cjs --access\.$/u,
    );
  }
});
