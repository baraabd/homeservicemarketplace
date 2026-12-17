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

// dev:clean and Nest each read the API files again. Override stale scanner
// values only in the child so a partial configuration cannot re-arm the worker.
const pausedScanner = {
  CLAMAV_HOST: '',
  CLAMAV_TLS_DIR: '',
  CLAMAV_PORT: '443',
  CLAMAV_TIMEOUT_MS: '30000',
  EVIDENCE_SCANNER_DRIVER: 'none',
  EVIDENCE_SCAN_WORKER_ENABLED: 'false',
};

function missingScannerSettings(values) {
  return ['CLAMAV_HOST', 'CLAMAV_TLS_DIR'].filter((key) => !values[key]?.trim());
}

function scannerSetupMessage(missing) {
  return (
    'Missing ' +
    missing.join(', ') +
    '. Check PowerShell overrides and apps/api/.env.local. See docs/development/backblaze-b2.md.'
  );
}

function nativeSettings(values, { requireScanner = false, review = false } = {}) {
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
  const missingScanner = missingScannerSettings(values);
  if (missingScanner.length) {
    if (requireScanner)
      throw new Error(
        'review-runtime-online-scanner-required. ' + scannerSetupMessage(missingScanner),
      );
    if (review || missingScanner.length === 1 || storage.ANNUAL_SHAMCASH_MANUAL_REVIEW === 'true')
      return { ...storage, ...pausedScanner };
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

function reviewEnvironment(
  input,
  inherited = input,
  { manual = false, requireScanner = false } = {},
) {
  const values = { ...input, ANNUAL_SHAMCASH_MANUAL_REVIEW: String(manual) };
  return {
    ...inherited,
    NODE_ENV: 'development',
    APP_ENV: 'dev',
    ...nativeSettings(values, { review: true, requireScanner }),
    ANNUAL_SHAMCASH_MANUAL_REVIEW: values.ANNUAL_SHAMCASH_MANUAL_REVIEW,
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

// Probe only synthetic content through the API's authenticated transport.
// A transport with usable credentials can recover through the existing worker.
async function probeScanner(values, Scanner) {
  const port = Number(values.CLAMAV_PORT);
  const timeout = Number(values.CLAMAV_TIMEOUT_MS ?? 30000);
  if (
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535 ||
    !Number.isSafeInteger(timeout) ||
    timeout < 1 ||
    timeout > 2147483647
  )
    return {
      pause: true,
      message: 'review-runtime-online-scanner-invalid. Check CLAMAV_PORT and CLAMAV_TIMEOUT_MS.',
    };
  let scanner;
  try {
    scanner = new Scanner({ get: (name) => values[name] });
  } catch {
    return {
      pause: true,
      message:
        'review-runtime-online-scanner-invalid. Check the DNS name in CLAMAV_HOST and the absolute CLAMAV_TLS_DIR containing ca.pem, client.pem and client.key.',
    };
  }
  try {
    if ((await scanner.ping(AbortSignal.timeout(8000))) !== 'PONG\0') throw new Error();
    const verdict = await scanner.scan({
      assetId: 'readiness',
      bytes: Buffer.from('HSM scanner readiness check'),
    });
    if (verdict.state === 'CLEAN') return;
    if (verdict.state === 'INFECTED')
      return {
        pause: true,
        message:
          'review-runtime-online-scanner-alert. The gateway flagged the readiness sample. Investigate before resuming scans.',
      };
  } catch {
    // Network and TLS errors may contain private hostnames or file paths.
  }
  return {
    pause: false,
    message:
      'review-runtime-online-scanner-unavailable. Check the gateway, port, certificates and server health.',
  };
}

function loadChecks(skipScanner) {
  const build = path.join(ROOT, 'apps/api/dist');
  let Scanner, access, checkAccess;
  try {
    if (!skipScanner) {
      Scanner = require(
        path.join(build, 'modules/provider/verification/media/clamav-scanner.adapter.js'),
      ).ClamAvMalwareScanner;
      if (typeof Scanner !== 'function') throw new Error();
    }
    access = require(path.join(build, 'infrastructure/storage/b2-connection.js'));
    checkAccess = require('./check-b2.cjs').checkAccess;
  } catch {
    throw new Error('review-runtime-build-required. Run pnpm b2:prepare.');
  }
  return { Scanner, verifyStorage: (config) => checkAccess(config, access) };
}

async function verifyOnline(
  values,
  skipScanner = false,
  { Scanner, verifyStorage } = loadChecks(skipScanner),
) {
  try {
    await verifyStorage({ get: (name) => values[name] });
  } catch {
    throw new Error('review-runtime-b2-unavailable. Run node scripts/dev/check-b2.cjs --access.');
  }
  console.log('Private B2 bucket access verified.');
  if (skipScanner) return;
  const issue = await probeScanner(values, Scanner);
  if (!issue) console.log('Online ClamAV scan passed.');
  return issue;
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
  if (args.length === 1 && args[0] === '--require-scanner') return { requireScanner: true };
  if (
    args[0] !== '--manual-shamcash' ||
    args.length > 2 ||
    (args.length === 2 && args[1] !== '--migrate')
  )
    throw new Error(
      'review-runtime-usage. Run pnpm dev:review [--require-scanner | --migrate-receipts | --manual-shamcash [--migrate]]',
    );
  return { manual: true, apply: args.length === 2 };
}

async function runReview({
  root = ROOT,
  environment = process.env,
  manual = false,
  apply = false,
  requireScanner = false,
  warn = console.warn,
  verify = verifyOnline,
  verifyDatabase = verifyManualDatabase,
  launch = run,
} = {}) {
  const values = await nativeApiEnvironment(root, environment);
  const api = reviewEnvironment(values, environment, { manual, requireScanner });
  const paused = api.EVIDENCE_SCANNER_DRIVER === 'none';
  const issue = await verify({ ...values, ...api }, paused);
  if (issue && requireScanner) throw new Error(issue.message);
  if (issue?.pause) Object.assign(api, pausedScanner);
  if (paused || issue) {
    const reason = paused ? scannerSetupMessage(missingScannerSettings(values)) : issue.message;
    const recovery =
      api.EVIDENCE_SCAN_WORKER_ENABLED === 'true'
        ? 'The worker will retry pending documents.'
        : 'Scanning paused. Configure online ClamAV and restart with pnpm dev:review --require-scanner.';
    warn(
      'WARN ' +
        reason +
        ' Unscanned identity documents stay locked. Eligible annual receipts go to manual review. ' +
        recovery,
    );
  }
  await verifyDatabase({ ...values, ...api }, apply, root);
  launch('pnpm', ['--filter', '@homeservicemarketplace/api', 'dev:clean'], api);
}

module.exports = {
  assertLocalDevelopmentTarget,
  nativeApiEnvironment,
  nativeSettings,
  probeScanner,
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
