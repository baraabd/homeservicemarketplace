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

function nativeSettings(values) {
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
  if (!host || !directory) {
    // The API validates the mTLS files at boot. Incomplete configuration
    // must never enable scanning of unrelated documents.
    return { ...storage, EVIDENCE_SCANNER_DRIVER: 'none', EVIDENCE_SCAN_WORKER_ENABLED: 'false' };
  }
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
    ...nativeSettings(input),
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
function loadChecks() {
  const build = path.join(ROOT, 'apps/api/dist');
  try {
    const { ClamAvMalwareScanner } = require(
      path.join(build, 'modules/provider/verification/media/clamav-scanner.adapter.js'),
    );
    const { AnnualReceiptScanner } = require(
      path.join(build, 'modules/annual-plans/annual-receipt-scanner.js'),
    );
    const access = require(path.join(build, 'infrastructure/storage/b2-connection.js'));
    const { checkAccess } = require('./check-b2.cjs');
    return {
      verifyStorage: (config) => checkAccess(config, access),
      probe: async (config) => {
        const scanner = new ClamAvMalwareScanner(config);
        if ((await scanner.ping(AbortSignal.timeout(3000))) !== 'PONG\0') return false;
        return new AnnualReceiptScanner(scanner).check();
      },
    };
  } catch {
    throw new Error('review-runtime-build-required. Run pnpm b2:prepare.');
  }
}

async function verifyOnline(values, { probe, verifyStorage } = loadChecks(), log = console.log) {
  const config = { get: (name) => values[name] };
  // Only scanner outages are recoverable. Keep a configured driver active
  // so every new upload can detect recovery without restarting the API.
  const scanned =
    values.EVIDENCE_SCANNER_DRIVER === 'clamav' && (await probe(config).catch(() => false));
  try {
    await verifyStorage(config);
  } catch {
    throw new Error('review-runtime-b2-unavailable. Run node scripts/dev/check-b2.cjs --access.');
  }
  log('Private B2 bucket access verified.');
  if (scanned) log('Online ClamAV scan passed.');
  else log('Online ClamAV unavailable. Eligible annual receipts will go to manual review.');
}

// The compiled API owns the schema contract. A successful B2 check alone
// cannot establish whether the database accepts manually reviewed evidence.
async function verifyManualDatabase(values, apply, root) {
  const { checkLocalMigration, DatabaseProblem } = require('./local-migration.cjs');
  let client, readiness;
  try {
    const { PrismaClient } = require('./check-b2.cjs').loadRuntime(root);
    readiness = require(
      path.join(root, 'apps/api/dist/modules/annual-plans/shamcash-readiness.js'),
    );
    if (
      !readiness.SHAMCASH_MIGRATION ||
      typeof readiness.shamCashSchemaReady !== 'function' ||
      !readiness.ANNUAL_RECEIPT_MIGRATION ||
      typeof readiness.annualReceiptSchemaReady !== 'function'
    )
      throw new Error();
    client = new PrismaClient({ datasourceUrl: values.DATABASE_URL, log: [] });
  } catch {
    throw new Error('review-runtime-build-required. Stop the API and run pnpm b2:prepare.');
  }
  try {
    await checkLocalMigration(
      client,
      values,
      {
        migration: readiness.ANNUAL_RECEIPT_MIGRATION,
        prerequisite: {
          migration: readiness.SHAMCASH_MIGRATION,
          probe: readiness.shamCashSchemaReady,
        },
        probe: readiness.annualReceiptSchemaReady,
        label: 'Annual receipt review schema',
        command: 'pnpm dev:review --migrate-receipts',
      },
      { apply },
    );
  } catch (error) {
    if (error instanceof DatabaseProblem)
      throw new Error('review-runtime-database-not-ready. ' + error.message, { cause: error });
    throw error;
  } finally {
    await client.$disconnect();
  }
}

function reviewOptions(args) {
  if (!args.length) return {};
  if (args.length === 1 && args[0] === '--migrate-receipts') return { apply: true };
  if (
    args[0] !== '--manual-shamcash' ||
    args.length > 2 ||
    (args.length === 2 && args[1] !== '--migrate')
  )
    throw new Error(
      'review-runtime-usage. Run pnpm dev:review [--migrate-receipts | --manual-shamcash [--migrate]]',
    );
  return { manual: true, apply: args.length === 2 };
}

async function runReview({
  root = ROOT,
  environment = process.env,
  manual = false,
  apply = false,
  verify = verifyOnline,
  verifyDatabase = verifyManualDatabase,
  launch = run,
} = {}) {
  const values = await nativeApiEnvironment(root, environment);
  const api = reviewEnvironment(values, environment, manual);
  const settings = { ...values, ...api };
  await verify(settings);
  await verifyDatabase(settings, apply, root);
  launch('pnpm', ['--filter', '@homeservicemarketplace/api', 'dev:clean'], api);
}

module.exports = {
  assertLocalDevelopmentTarget,
  nativeApiEnvironment,
  nativeSettings,
  reviewEnvironment,
  reviewOptions,
  runReview,
  verifyOnline,
};
if (require.main === module) {
  Promise.resolve()
    .then(() => runReview(reviewOptions(process.argv.slice(2))))
    .catch((error) => {
      const controlled = /^(review-runtime-|Local API |An API environment file)/u.test(
        error?.message,
      );
      console.error(controlled ? error.message : 'review-runtime-failed');
      process.exitCode = 1;
    });
}
