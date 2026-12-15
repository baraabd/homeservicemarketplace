'use strict';

const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { readApiEnvironment } = require('./api-endpoint.cjs');
const ROOT = path.resolve(__dirname, '../..');

const LOCAL_SCANNER = Object.freeze({
  EVIDENCE_SCANNER_DRIVER: 'clamav',
  EVIDENCE_SCAN_WORKER_ENABLED: 'true',
  EVIDENCE_SCAN_INTERVAL_MS: '5000',
  CLAMAV_HOST: '127.0.0.1',
  CLAMAV_PORT: '3310',
});

/** This launcher is for native local development, never production or remote databases. */
function reviewEnvironment(input) {
  if (
    (input.NODE_ENV && input.NODE_ENV !== 'development') ||
    (input.APP_ENV && input.APP_ENV !== 'dev')
  ) {
    throw new Error('review-runtime-local-development-only');
  }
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
  ) {
    throw new Error('review-runtime-local-database-required');
  }
  if (input.STORAGE_DRIVER && input.STORAGE_DRIVER !== 'local') {
    throw new Error('review-runtime-local-storage-required');
  }
  return { ...input, NODE_ENV: 'development', APP_ENV: 'dev', ...LOCAL_SCANNER };
}

function run(command, args, env) {
  // Only constant repository commands go through cmd.exe, never user input or secrets.
  const options = { cwd: ROOT, env, stdio: 'inherit' };
  const result =
    process.platform === 'win32' && command === 'pnpm'
      ? spawnSync(
          'cmd.exe',
          ['/d', '/s', '/c', 'pnpm --filter @homeservicemarketplace/api dev:clean'],
          options,
        )
      : spawnSync(command, args, options);
  if (result.error || result.signal || result.status !== 0)
    throw new Error('review-runtime-command-failed');
}

function startReviewScanner({
  environment = process.env,
  inspect = spawnSync,
  execute = run,
} = {}) {
  // A remote Docker engine could report a healthy remote container while an
  // unrelated process owns the local port. Only use a local Docker socket.
  let endpoint = environment.DOCKER_HOST;
  if (!endpoint || environment.DOCKER_CONTEXT) {
    const context = inspect(
      'docker',
      ['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}'],
      { encoding: 'utf8', windowsHide: true, timeout: 5000, env: environment },
    );
    endpoint = context.status === 0 ? context.stdout?.trim() : undefined;
  }
  if (!endpoint || !/^(?:unix|npipe):\/\//i.test(endpoint)) {
    throw new Error('review-runtime-local-docker-required');
  }
  // Start only this project's scanner. Never trust a listener just because port
  // 3310 is open, or pass API env file values to Compose as process variables.
  console.log('Waiting for local ClamAV. The first launch may take several minutes.');
  execute(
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
    environment,
  );
  console.log('Local ClamAV ready. Identity scans are enabled.');
}

/** Upgrade the legacy sample's none/false defaults only on native development.
 * Preserve explicit shell overrides and custom scanner configurations. */
function nativeScannerSettings(values, environment, start, warn = console.warn) {
  if (
    !start ||
    (values.HSM_LOCAL_REVIEW ?? 'auto') !== 'auto' ||
    environment.EVIDENCE_SCANNER_DRIVER !== undefined ||
    environment.EVIDENCE_SCAN_WORKER_ENABLED !== undefined ||
    (values.EVIDENCE_SCANNER_DRIVER ?? 'none') !== 'none' ||
    (values.EVIDENCE_SCAN_WORKER_ENABLED ?? 'false') !== 'false' ||
    values.CLAMAV_HOST ||
    values.CLAMAV_PORT ||
    (values.EVIDENCE_SCAN_INTERVAL_MS && values.EVIDENCE_SCAN_INTERVAL_MS !== '60000')
  )
    return {};
  try {
    reviewEnvironment(values);
  } catch {
    // Includes tests, remote databases and non-local storage configurations.
    return {};
  }
  try {
    start();
    return LOCAL_SCANNER;
  } catch {
    warn(
      'Identity review paused. Check Docker Desktop and port 3310, then restart the API. Pending documents stay locked.',
    );
    return {};
  }
}

async function main() {
  // The explicit launcher requires a healthy scanner. It reads the same file
  // precedence as the native watcher, including apps/api/.env.local.
  reviewEnvironment(await readApiEnvironment(ROOT));
  startReviewScanner();
  run('pnpm', ['--filter', '@homeservicemarketplace/api', 'dev:clean'], {
    ...process.env,
    ...LOCAL_SCANNER,
  });
}

module.exports = { reviewEnvironment, nativeScannerSettings, startReviewScanner };
if (require.main === module) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : 'review-runtime-failed');
    process.exitCode = 1;
  });
}
