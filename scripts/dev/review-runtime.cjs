'use strict';

const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { nativeApiEnvironment } = require('./start-api.cjs');
const ROOT = path.resolve(__dirname, '../..');

/** This launcher is for native local development, never production or remote databases. */
function assertLocalDevelopmentTarget(input) {
  if (input.NODE_ENV && input.NODE_ENV !== 'development')
    throw new Error('review-runtime-local-development-only');
  if (input.APP_ENV && input.APP_ENV !== 'dev')
    throw new Error('review-runtime-local-development-only');
  let database;
  try {
    database = new URL(input.DATABASE_URL);
  } catch {
    throw new Error('review-runtime-database-url-required');
  }
  if (
    !['postgres:', 'postgresql:'].includes(database.protocol) ||
    !['localhost', '127.0.0.1', '[::1]'].includes(database.hostname) ||
    database.searchParams.has('host')
  ) {
    throw new Error('review-runtime-local-database-required');
  }
}

function reviewEnvironment(input, inherited = input) {
  assertLocalDevelopmentTarget(input);
  if (input.STORAGE_DRIVER && !['local', 'b2'].includes(input.STORAGE_DRIVER)) {
    throw new Error('review-runtime-local-or-b2-storage-required');
  }
  return {
    ...inherited,
    STORAGE_DRIVER: input.STORAGE_DRIVER || 'local',
    NODE_ENV: 'development',
    APP_ENV: 'dev',
    EVIDENCE_SCANNER_DRIVER: 'clamav',
    EVIDENCE_SCAN_WORKER_ENABLED: 'true',
    EVIDENCE_SCAN_INTERVAL_MS: '5000',
    CLAMAV_HOST: '127.0.0.1',
    CLAMAV_PORT: '3310',
  };
}

// Validate file settings before starting the scanner. Nest loads the credentials
// itself, so no private file values are copied to Docker or the package manager.
async function reviewLaunch(root, environment) {
  const values = await nativeApiEnvironment(root, environment);
  const scanner = Object.fromEntries(
    Object.entries(environment).filter(([name]) => !/^(?:B2|S3|AWS)_/iu.test(name)),
  );
  return { api: reviewEnvironment(values, environment), scanner };
}

function run(command, args, env) {
  const windows = process.platform === 'win32';
  // Only constant repository commands go through cmd.exe, never user input or secrets.
  const result =
    windows && command === 'pnpm'
      ? spawnSync(
          'cmd.exe',
          ['/d', '/s', '/c', 'pnpm --filter @homeservicemarketplace/api dev:clean'],
          { cwd: ROOT, env, stdio: 'inherit' },
        )
      : spawnSync(command, args, { cwd: ROOT, env, stdio: 'inherit' });
  if (result.error || result.signal || result.status !== 0)
    throw new Error('review-runtime-command-failed');
}

async function main() {
  const { api, scanner } = await reviewLaunch(ROOT, process.env);
  // The separate project only starts the scanner. It does not recreate databases,
  // seed users, change file roots, migrate data, or remove any volume.
  run(
    'docker',
    [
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
    scanner,
  );
  console.log('Real local scanner ready. Starting the API with the scan worker enabled.');
  run('pnpm', ['--filter', '@homeservicemarketplace/api', 'dev:clean'], api);
}

module.exports = { assertLocalDevelopmentTarget, reviewEnvironment, reviewLaunch };
if (require.main === module) {
  main().catch((error) => {
    // Never print raw process.env, connection strings, or credentials.
    const safe = /^(review-runtime-|An API environment file|Local API )/u.test(error.message);
    console.error(safe ? error.message : 'review-runtime-failed');
    process.exitCode = 1;
  });
}
