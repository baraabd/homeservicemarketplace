'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { parseEnv } = require('node:util');
const { API_ENV_PATHS } = require('./api-endpoint.cjs');

const ROOT = path.resolve(__dirname, '../..');
const SETTINGS = [
  'REQUEST_INTAKE_AI_ENABLED',
  'OPENAI_API_KEY',
  'OPENAI_MODEL',
  'REQUEST_INTAKE_AI_TIMEOUT_MS',
];
const LIMITATION =
  'INFO Configuration presence is not live provider acceptance. No network request was made; credentials, model access and live connectivity were not verified.';

async function settings(root, environment) {
  const values = {};
  const sources = {};
  const merge = (input, source) => {
    for (const key of SETTINGS) {
      if (input[key] !== undefined) {
        values[key] = input[key];
        sources[key] = source;
      }
    }
  };
  // Match API_ENV_PATHS/Nest: the first file wins, including an explicit blank.
  // Only process values override it. No interpolation or application boot occurs.
  for (const file of [...API_ENV_PATHS].reverse()) {
    try {
      merge(parseEnv(await fs.readFile(path.join(root, file), 'utf8')), file);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  merge(environment, 'process environment');
  return { values, sources };
}

// Match only these fields of apps/api/src/config/env.schema.ts. Do not boot
// Nest or load unrelated settings, database clients, credentials or adapters.
function configuration(values) {
  const checks = [];
  const enabled = values.REQUEST_INTAKE_AI_ENABLED;
  const validEnabled = enabled === undefined || ['string', 'boolean'].includes(typeof enabled);
  const isEnabled =
    enabled === undefined ||
    enabled === true ||
    (typeof enabled === 'string' && ['1', 'true', 'yes', 'on'].includes(enabled.toLowerCase()));
  checks.push({
    key: 'REQUEST_INTAKE_AI_ENABLED',
    pass: validEnabled && isEnabled,
    reason: !validEnabled ? 'invalid' : isEnabled ? 'valid' : 'disabled',
  });
  for (const key of ['OPENAI_API_KEY', 'OPENAI_MODEL']) {
    const raw = values[key];
    const value = typeof raw === 'string' ? raw.trim() : raw;
    const missing = value === undefined || value === '';
    const valid =
      typeof value === 'string' &&
      (key === 'OPENAI_API_KEY'
        ? value.length >= 1 && value.length <= 512
        : /^[A-Za-z0-9][A-Za-z0-9._:/-]{1,199}$/u.test(value));
    checks.push({
      key,
      pass: !missing && valid,
      reason: missing ? 'missing' : valid ? 'valid' : 'invalid',
    });
  }
  let timeout;
  try {
    timeout = Number(values.REQUEST_INTAKE_AI_TIMEOUT_MS ?? 8000);
  } catch {
    timeout = NaN;
  }
  // Zod's default applies only to undefined, not null. Number(null) is zero.
  if (values.REQUEST_INTAKE_AI_TIMEOUT_MS === null) timeout = 0;
  const validTimeout = Number.isInteger(timeout) && timeout >= 500 && timeout <= 20_000;
  checks.push({
    key: 'REQUEST_INTAKE_AI_TIMEOUT_MS',
    pass: validTimeout,
    reason: validTimeout ? 'valid' : 'invalid',
  });
  return checks;
}

/** Local, read-only diagnostics. Return only fixed labels/flags, never values. */
async function runDoctor({
  root = ROOT,
  environment = process.env,
  args = [],
  log = console.log,
} = {}) {
  if (args.length) {
    log('FAIL Use node scripts/dev/request-intake-doctor.cjs without arguments.');
    log(LIMITATION);
    return { exitCode: 1, configured: false, connectionChecked: false, settings: [] };
  }
  let loaded;
  try {
    loaded = await settings(root, environment);
  } catch {
    // Filesystem/parser exceptions may contain absolute paths or private content.
    log('FAIL An API environment file could not be read. Check local file permissions and format.');
    log(LIMITATION);
    return { exitCode: 1, configured: false, connectionChecked: false, settings: [] };
  }
  const { values, sources } = loaded;
  const summary = SETTINGS.map((key) => ({
    key,
    presence:
      values[key] === undefined
        ? 'missing'
        : typeof values[key] === 'string' && values[key].trim() === ''
          ? 'blank'
          : 'present',
    // Sources are fixed repository-relative labels, never an inspected raw path.
    source: sources[key] ?? 'default',
  }));
  for (const item of summary)
    log(`INFO ${item.key}: ${item.presence} (value hidden) (source: ${item.source}).`);
  const checks = configuration(values);
  for (const check of checks) log(`${check.pass ? 'PASS' : 'FAIL'} ${check.key}: ${check.reason}.`);
  const configured = checks.every((check) => check.pass);
  log(
    `${configured ? 'PASS' : 'FAIL'} Request-intake AI local configuration ${configured ? 'is valid' : 'needs attention'}.`,
  );
  log(LIMITATION);
  return {
    exitCode: configured ? 0 : 1,
    configured,
    connectionChecked: false,
    settings: summary,
    checks,
  };
}

module.exports = { runDoctor };
if (require.main === module)
  runDoctor({ args: process.argv.slice(2) })
    .then(({ exitCode }) => {
      process.exitCode = exitCode;
    })
    .catch(() => {
      console.error(
        'FAIL Local AI configuration inspection could not finish. No provider connection was tested.',
      );
      process.exitCode = 1;
    });
