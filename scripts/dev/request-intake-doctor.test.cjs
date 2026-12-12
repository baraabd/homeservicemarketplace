'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { API_ENV_PATHS } = require('./api-endpoint.cjs');
const { runDoctor } = require('./request-intake-doctor.cjs');

const PRIVATE = 'private_fixture_do_not_print_this';
const MODEL = 'fixture-model-do-not-print';
const COMPLETE = Object.freeze({ OPENAI_API_KEY: PRIVATE, OPENAI_MODEL: MODEL });

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'hsm-intake-doctor-private-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}
async function write(root, file, values) {
  const target = path.join(root, file);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(
    target,
    Object.entries(values)
      .map(([key, value]) => `${key}=${JSON.stringify(value)}`)
      .join('\n'),
  );
}
async function inspect(root, options = {}) {
  const messages = [];
  const result = await runDoctor({
    root,
    environment: {},
    ...options,
    log: (message) => messages.push(message),
  });
  const output = messages.join('\n');
  for (const privateValue of [PRIVATE, MODEL, root]) {
    assert.ok(
      !output.includes(privateValue),
      'diagnostic output must not contain a secret, model value or absolute path',
    );
    assert.ok(
      !JSON.stringify(result).includes(privateValue),
      'the result must not retain private values',
    );
  }
  assert.equal(result.connectionChecked, false);
  assert.match(output, /Configuration presence is not live provider acceptance/u);
  return { ...result, output };
}

test('reports absent provider settings while applying enabled and timeout defaults', async (t) => {
  const root = await fixture(t);
  const result = await inspect(root);
  assert.equal(result.exitCode, 1);
  assert.equal(result.configured, false);
  assert.deepEqual(
    result.checks.map((check) => [check.key, check.pass]),
    [
      ['REQUEST_INTAKE_AI_ENABLED', true],
      ['OPENAI_API_KEY', false],
      ['OPENAI_MODEL', false],
      ['REQUEST_INTAKE_AI_TIMEOUT_MS', true],
    ],
  );
  assert.match(result.output, /OPENAI_API_KEY: missing/u);
  assert.match(result.output, /OPENAI_MODEL: missing/u);
});

test('complete local configuration succeeds without claiming connectivity or modifying inputs', async (t) => {
  const root = await fixture(t);
  await write(root, '.env', { ...COMPLETE, DATABASE_URL: PRIVATE });
  const before = await fs.readFile(path.join(root, '.env'), 'utf8');
  const result = await inspect(root);
  assert.equal(result.exitCode, 0);
  assert.equal(result.configured, true);
  assert.match(result.output, /OPENAI_API_KEY: present \(value hidden\) \(source: \.env\)/u);
  assert.equal(await fs.readFile(path.join(root, '.env'), 'utf8'), before);
  assert.deepEqual(await fs.readdir(root), ['.env']);
  assert.ok(!result.output.includes('DATABASE_URL'));
});

test('uses the exact API_ENV_PATHS precedence including blank overrides and process precedence', async (t) => {
  const root = await fixture(t);
  for (const [index, file] of [...API_ENV_PATHS].reverse().entries()) {
    await write(root, file, { ...COMPLETE, OPENAI_API_KEY: index % 2 ? '' : PRIVATE });
    const result = await inspect(root);
    assert.equal(result.settings.find((setting) => setting.key === 'OPENAI_API_KEY').source, file);
    assert.equal(result.exitCode, index % 2 ? 1 : 0);
  }
  const restored = await inspect(root, { environment: { OPENAI_API_KEY: PRIVATE } });
  assert.equal(restored.exitCode, 0);
  assert.equal(
    restored.settings.find((setting) => setting.key === 'OPENAI_API_KEY').source,
    'process environment',
  );
  const masked = await inspect(root, { environment: { OPENAI_API_KEY: '  ' } });
  assert.equal(masked.exitCode, 1);
  assert.equal(
    masked.settings.find((setting) => setting.key === 'OPENAI_API_KEY').presence,
    'blank',
  );
  const undefinedOverride = await inspect(root, { environment: { OPENAI_API_KEY: undefined } });
  assert.equal(
    undefinedOverride.settings.find((setting) => setting.key === 'OPENAI_API_KEY').source,
    'apps/api/.env.local',
  );
});

test('trims provider values like optionalProviderSetting but does not expand environment placeholders', async (t) => {
  const root = await fixture(t);
  const padded = await inspect(root, {
    environment: { OPENAI_API_KEY: ` ${PRIVATE} `, OPENAI_MODEL: `\t${MODEL}\t` },
  });
  assert.equal(padded.exitCode, 0);
  for (const key of ['OPENAI_API_KEY', 'OPENAI_MODEL']) {
    const blank = await inspect(root, { environment: { ...COMPLETE, [key]: '\t ' } });
    assert.equal(blank.exitCode, 1);
    assert.equal(blank.checks.find((check) => check.key === key).reason, 'missing');
  }
  await write(root, '.env', { ...COMPLETE, OPENAI_MODEL: '${HIDDEN_MODEL}', HIDDEN_MODEL: MODEL });
  const unexpanded = await inspect(root);
  assert.equal(unexpanded.exitCode, 1);
  assert.ok(!unexpanded.output.includes('HIDDEN_MODEL'));
});

test('matches enabled truthy/default semantics without echoing malformed values', async (t) => {
  const root = await fixture(t);
  for (const enabled of [undefined, true, '1', 'true', 'TrUe', 'yes', 'YES', 'on'])
    assert.equal(
      (await inspect(root, { environment: { ...COMPLETE, REQUEST_INTAKE_AI_ENABLED: enabled } }))
        .exitCode,
      0,
    );
  for (const enabled of [false, 'false', '0', 'off', '', ' true ', PRIVATE, 1, null]) {
    const result = await inspect(root, {
      environment: { ...COMPLETE, REQUEST_INTAKE_AI_ENABLED: enabled },
    });
    assert.equal(result.exitCode, 1);
    assert.equal(
      result.checks.find((check) => check.key === 'REQUEST_INTAKE_AI_ENABLED').pass,
      false,
    );
  }
});

test('validates trimmed key length and exact model identifier grammar without disclosing invalid values', async (t) => {
  const root = await fixture(t);
  for (const apiKey of ['x'.repeat(512), ` ${'x'.repeat(512)} `])
    assert.equal(
      (await inspect(root, { environment: { ...COMPLETE, OPENAI_API_KEY: apiKey } })).exitCode,
      0,
    );
  for (const apiKey of ['x'.repeat(513), 42, null])
    assert.equal(
      (await inspect(root, { environment: { ...COMPLETE, OPENAI_API_KEY: apiKey } })).exitCode,
      1,
    );
  for (const model of ['ab', 'model/name:2026-12.1', 'a'.repeat(200)])
    assert.equal(
      (await inspect(root, { environment: { ...COMPLETE, OPENAI_MODEL: model } })).exitCode,
      0,
    );
  for (const model of [
    'a',
    '_bad',
    'bad model',
    'bad?secret=' + PRIVATE,
    'a'.repeat(201),
    42,
    null,
  ]) {
    const result = await inspect(root, { environment: { ...COMPLETE, OPENAI_MODEL: model } });
    assert.equal(result.exitCode, 1);
    assert.equal(result.checks.find((check) => check.key === 'OPENAI_MODEL').reason, 'invalid');
  }
});

test('matches coercing integer timeout bounds, including blank and invalid input', async (t) => {
  const root = await fixture(t);
  for (const timeout of [undefined, 500, '500', '20000', 20000, '8e3', '0x1f40'])
    assert.equal(
      (await inspect(root, { environment: { ...COMPLETE, REQUEST_INTAKE_AI_TIMEOUT_MS: timeout } }))
        .exitCode,
      0,
    );
  for (const timeout of [499, '20001', 8000.5, 'Infinity', '', ' ', PRIVATE, null])
    assert.equal(
      (await inspect(root, { environment: { ...COMPLETE, REQUEST_INTAKE_AI_TIMEOUT_MS: timeout } }))
        .exitCode,
      1,
    );
});

test('refuses unreadable environment input without revealing its filesystem path or error', async (t) => {
  const root = await fixture(t);
  await fs.mkdir(path.join(root, '.env'));
  const result = await inspect(root, { environment: COMPLETE });
  assert.equal(result.exitCode, 1);
  assert.match(result.output, /environment file could not be read/u);
  assert.ok(!result.output.includes('EISDIR'));
});

test('does not execute network code and refuses unexpected CLI arguments without printing them', async (t) => {
  const root = await fixture(t);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = () => assert.fail('configuration doctor must not contact a provider');
  try {
    assert.equal((await inspect(root, { environment: COMPLETE })).exitCode, 0);
    const result = await inspect(root, { environment: COMPLETE, args: [PRIVATE] });
    assert.equal(result.exitCode, 1);
    assert.match(result.output, /without arguments/u);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
