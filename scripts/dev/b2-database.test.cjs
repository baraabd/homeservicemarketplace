'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs/promises');
const path = require('node:path');
const { checkDatabase, DatabaseProblem } = require('./b2-database.cjs');

const secret = 'private-test-value';
const settings = {
  DATABASE_URL: 'postgresql://dev:' + secret + '@localhost:5432/homeservicemarketplace',
};
const migration = '20261213180000_b2_object_version';
const failure = (code) => Object.assign(new Error(secret), { code });

async function fixture() {
  const dirs = await fs.readdir(
    path.resolve(__dirname, '../../packages/database/prisma/migrations'),
    { withFileTypes: true },
  );
  const rows = dirs
    .filter((d) => d.isDirectory() && d.name !== migration)
    .map((d) => ({ name: d.name, unfinished: false }));
  let ready = false;
  const calls = [];
  const client = {
    $connect: async () => calls.push('connect'),
    $disconnect: async () => calls.push('disconnect'),
    b2ObjectVersion: {
      findUnique: async () => {
        calls.push('read');
        if (!ready) throw failure('P2021');
        return null;
      },
    },
    $queryRaw: async () => rows,
  };
  const log = (line) => assert.ok(!line.includes(secret));
  const migrate = (url) => {
    assert.equal(url, settings.DATABASE_URL);
    calls.push('deploy');
    ready = true;
  };
  const run = (options = {}, overrides = {}) =>
    checkDatabase(client, { ...settings, ...overrides }, { log, migrate, ...options });
  return { run, calls, rows, client };
}

test('DB check is read-only and deploy is explicit, verified and idempotent', async () => {
  const { run, calls } = await fixture();
  await assert.rejects(run(), /P2021.*pnpm b2:migrate/u);
  assert.deepEqual(calls, ['connect', 'read']);
  await run({ apply: true });
  assert.deepEqual(calls.slice(2), ['connect', 'read', 'disconnect', 'deploy', 'connect', 'read']);
  await run({ apply: true });
  assert.equal(calls.filter((c) => c === 'deploy').length, 1);
});

test('blocked databases and redirect options never connect or deploy', async () => {
  const { run, calls } = await fixture();
  for (const overrides of [
    { NODE_ENV: 'production' },
    { APP_ENV: 'staging' },
    { DATABASE_URL: 'postgresql://db.example.test/other' },
    { DATABASE_URL: settings.DATABASE_URL + '?host=remote' },
    { DATABASE_URL: settings.DATABASE_URL + '?port=6432' },
  ])
    await assert.rejects(run({ apply: true }, overrides));
  assert.deepEqual(calls, []);
});

test('unrelated pending changes, unreadable history, incomplete migrations and drift all prevent deployment', async () => {
  for (const change of [
    (f) => f.rows.pop(),
    (f) => f.rows.push({ name: migration, unfinished: false }),
    (f) => f.rows.push({ name: 'blocked', unfinished: true }),
    (f) => {
      f.client.$queryRaw = async () => {
        throw failure('P2010');
      };
    },
  ]) {
    const f = await fixture();
    change(f);
    await assert.rejects(
      f.run({ apply: true }),
      (err) => err instanceof DatabaseProblem && !err.message.includes(secret),
    );
    assert.deepEqual(f.calls, ['connect', 'read']);
  }
});

test('rechecks the model after deploy even when the subprocess reported success', async () => {
  const { run } = await fixture();
  await assert.rejects(run({ apply: true, migrate: () => {} }), /still missing/u);
});

test('classifies connection and schema errors without printing credentials or applying migrations', async () => {
  for (const code of ['P1000', 'P1001', 'P1003', 'P1010', 'P2022', secret]) {
    const { client, run, calls } = await fixture();
    if (code === 'P2022')
      client.b2ObjectVersion.findUnique = async () => {
        throw failure(code);
      };
    else
      client.$connect = async () => {
        throw Object.assign(new Error(secret), { errorCode: code });
      };
    await assert.rejects(run({ apply: true }), (err) => {
      assert.ok(err instanceof DatabaseProblem);
      assert.ok(!err.message.includes(secret));
      if (code !== secret) assert.ok(err.message.includes(code));
      return true;
    });
    assert.ok(!calls.includes('deploy'));
  }
});
