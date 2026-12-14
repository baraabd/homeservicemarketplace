'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  EMAIL,
  USER_ID,
  MARKER,
  assertLocal,
  schedule,
  fixtureExists,
} = require('./provider-bot.cjs');

const environment = {
  NODE_ENV: 'development',
  APP_ENV: 'dev',
  DATABASE_URL: 'postgresql://localhost:5432/homeservicemarketplace?schema=public',
  JWT_ACCESS_SECRET: 'test',
  SMTP_HOST: 'localhost',
  SMTP_PORT: '1025',
};

test('local Bot requires a loopback development database and local SMTP capture', () => {
  assert.doesNotThrow(() => assertLocal(environment));
  for (const changed of [
    { NODE_ENV: 'production' },
    { NODE_ENV: 'staging' },
    { NODE_ENV: undefined },
    { APP_ENV: 'prod' },
    { APP_ENV: 'staging' },
    { RAILWAY_ENVIRONMENT: 'development' },
    { DATABASE_URL: 'postgresql://db.example.org/test' },
    { DATABASE_URL: 'postgresql://localhost/production' },
    { DATABASE_URL: 'postgresql://localhost/db?host=remote.example.org' },
    { DATABASE_URL: 'postgresql://localhost/db?%68ost=/var/run/postgresql' },
    { DATABASE_URL: 'postgresql://localhost@db.example.org/db' },
    { DATABASE_URL: 'postgresql://localhost,db.example.org/db' },
    { DATABASE_URL: 'postgresql://localhost/db?schema=test' },
    { SMTP_HOST: 'mail.example.org' },
    { SMTP_PORT: '587' },
  ])
    assert.throws(() => assertLocal({ ...environment, ...changed }), /local/iu);
});

test('one application per Bot, never resets a previously provisioned password', async () => {
  const fixture = {
    id: USER_ID,
    email: EMAIL,
    deletedAt: null,
    providerProfile: { reviewNotes: MARKER },
  };
  const existing = (row) => ({ user: { findFirst: async () => row } });
  assert.equal(await fixtureExists(existing(null)), false);
  assert.equal(await fixtureExists(existing(fixture)), true);
  for (const changed of [
    { id: 'existing' },
    { email: 'other@example.org' },
    { deletedAt: new Date() },
    { providerProfile: null },
  ]) {
    await assert.rejects(fixtureExists(existing({ ...fixture, ...changed })), /existing user/u);
  }
});

test('Aleppo schedule runs Sunday through Thursday 08:00 to 20:00 local time', () => {
  assert.deepEqual(
    schedule(),
    [0, 1, 2, 3, 4].map((dayOfWeek) => ({
      dayOfWeek,
      startMinute: 480,
      endMinute: 1200,
      timezone: 'Asia/Damascus',
    })),
  );
});

test('rejects a non-local environment before prompting, loading Prisma or revealing secrets', () => {
  const { spawnSync } = require('node:child_process');
  const { randomUUID } = require('node:crypto');
  const canary = randomUUID();
  const result = spawnSync(process.execPath, [require.resolve('./provider-bot.cjs')], {
    encoding: 'utf8',
    env: {
      ...process.env,
      ...environment,
      NODE_ENV: 'production',
      BOT_TEST_PASSWORD: canary,
      DATABASE_URL: `postgresql://sample:${canary}@localhost:5432/test`,
    },
  });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /requires a local development/u);
  assert.equal(result.stderr.includes(canary), false);
});
