'use strict';

const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { readApiEnvironment } = require('./api-endpoint.cjs');
const ROOT = path.resolve(__dirname, '../..');

// All native entry points use the API file precedence. Do not copy secrets
// from those files into other processes or trust a stale shell storage override.
async function nativeApiEnvironment(root, environment) {
  const files = await readApiEnvironment(root, {});
  for (const source of [files, environment]) {
    if (
      ['production', 'staging'].includes(source.NODE_ENV) ||
      ['prod', 'production', 'staging'].includes(source.APP_ENV)
    ) {
      throw new Error('Local API development cannot run with a production or staging environment.');
    }
  }
  return { ...files, ...environment, STORAGE_DRIVER: 'b2' };
}

function assertLocalDevelopmentTarget(input) {
  if (
    (input.NODE_ENV && input.NODE_ENV !== 'development') ||
    (input.APP_ENV && input.APP_ENV !== 'dev')
  )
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
    [...database.searchParams.keys()].some((key) => /^(host|hostaddr)$/i.test(key))
  )
    throw new Error('review-runtime-local-database-required');
}

function nativeSettings(values, requireScanner = false) {
  assertLocalDevelopmentTarget(values);
  const missing = ['B2_BUCKET', 'B2_KEY_ID', 'B2_APPLICATION_KEY'].filter(
    (key) => !values[key]?.trim(),
  );
  if (missing.length)
    throw new Error(
      'Local API requires private Backblaze B2 settings. Missing ' + missing.join(', '),
    );
  const storage = { STORAGE_DRIVER: 'b2', NATIVE_LOCAL_MEDIA: 'false' };
  if (values.ANNUAL_SHAMCASH_MANUAL_REVIEW === 'true')
    storage.ANNUAL_SHAMCASH_MANUAL_REVIEW = 'true';
  const host = values.CLAMAV_HOST?.trim();
  const directory = values.CLAMAV_TLS_DIR?.trim();
  const manual = storage.ANNUAL_SHAMCASH_MANUAL_REVIEW === 'true';
  if (!requireScanner && ((!host && !directory) || (manual && (!host || !directory)))) {
    // A manual ShamCash session never marks unrelated documents as scanned.
    return { ...storage, EVIDENCE_SCANNER_DRIVER: 'none', EVIDENCE_SCAN_WORKER_ENABLED: 'false' };
  }
  if (!host || !directory)
    throw new Error(
      'review-runtime-online-scanner-required. Configure CLAMAV_HOST and CLAMAV_TLS_DIR.',
    );
  return {
    ...storage,
    EVIDENCE_SCANNER_DRIVER: 'clamav',
    EVIDENCE_SCAN_WORKER_ENABLED: 'true',
    EVIDENCE_SCAN_INTERVAL_MS: values.EVIDENCE_SCAN_INTERVAL_MS || '5000',
    CLAMAV_PORT: values.CLAMAV_PORT || '443',
  };
}

function reviewEnvironment(input, inherited = input, manual = false) {
  if (manual) {
    const settings = nativeSettings({ ...input, ANNUAL_SHAMCASH_MANUAL_REVIEW: 'true' });
    return { ...inherited, NODE_ENV: 'development', APP_ENV: 'dev', ...settings };
  }
  return {
    ...inherited,
    NODE_ENV: 'development',
    APP_ENV: 'dev',
    ...nativeSettings(input, true),
    ANNUAL_SHAMCASH_MANUAL_REVIEW: 'false',
  };
}

function run(command, args, env) {
  const options = { cwd: ROOT, env, stdio: 'inherit' };
  const result =
    process.platform === 'win32'
      ? spawnSync(
          'cmd.exe',
          ['/d', '/s', '/c', 'pnpm --filter @homeservicemarketplace/api dev:clean'],
          options,
        )
      : spawnSync(command, args, options);
  if (result.error || result.signal || result.status !== 0)
    throw new Error('review-runtime-command-failed');
}

// Probe the same compiled transport used by the API, with synthetic bytes only.
// This command never starts a local scanner or sends B2 credentials to ClamAV.
async function verifyOnline(values, manual = false) {
  const build = path.join(ROOT, 'apps/api/dist');
  let Scanner, access, checkAccess;
  try {
    if (!manual)
      Scanner = require(
        path.join(build, 'modules/provider/verification/media/clamav-scanner.adapter.js'),
      ).ClamAvMalwareScanner;
    access = require(path.join(build, 'infrastructure/storage/b2-connection.js'));
    checkAccess = require('./check-b2.cjs').checkAccess;
  } catch {
    throw new Error('review-runtime-build-required. Run pnpm b2:prepare.');
  }
  const config = { get: (name) => values[name] };
  if (!manual) {
    try {
      const scanner = new Scanner(config);
      if ((await scanner.ping(AbortSignal.timeout(8000))) !== 'PONG\0') throw new Error();
      const verdict = await scanner.scan({
        assetId: 'readiness',
        bytes: Buffer.from('HSM scanner readiness check'),
      });
      if (verdict.state !== 'CLEAN') throw new Error();
    } catch {
      throw new Error(
        'review-runtime-online-scanner-unavailable. Check CLAMAV_HOST, CLAMAV_PORT, CLAMAV_TLS_DIR and server health.',
      );
    }
  }
  try {
    await checkAccess(config, access);
  } catch {
    throw new Error('review-runtime-b2-unavailable. Run node scripts/dev/check-b2.cjs --access.');
  }
  console.log(
    manual
      ? 'ShamCash manual review enabled. Private B2 bucket access verified.'
      : 'Online ClamAV scan passed. Private B2 bucket access verified.',
  );
}

async function runReview({
  root = ROOT,
  environment = process.env,
  manual = false,
  verify = verifyOnline,
  launch = run,
} = {}) {
  const values = await nativeApiEnvironment(root, environment);
  const api = reviewEnvironment(values, environment, manual);
  await verify({ ...values, ...api }, manual);
  launch('pnpm', ['--filter', '@homeservicemarketplace/api', 'dev:clean'], api);
}

module.exports = {
  assertLocalDevelopmentTarget,
  nativeApiEnvironment,
  nativeSettings,
  reviewEnvironment,
  runReview,
  verifyOnline,
};
if (require.main === module) {
  runReview({ manual: process.argv[2] === '--manual-shamcash' }).catch((error) => {
    const controlled = /^(review-runtime-|Local API |An API environment file)/u.test(
      error?.message,
    );
    console.error(controlled ? error.message : 'review-runtime-failed');
    process.exitCode = 1;
  });
}
