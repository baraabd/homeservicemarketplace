'use strict';

const path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');
const { ROOT } = require('../runtime/toolchain.cjs');
const { nativeScannerSettings, startReviewScanner } = require('./review-runtime.cjs');
const { readApiEnvironment, validatedApiPort } = require('./api-endpoint.cjs');

// Snapshot HEAD once when the watcher starts. Explicit .git also handles
// worktrees and prevents a source archive inheriting a parent checkout's SHA.
function checkoutSha(root) {
  try {
    const sha = execFileSync('git', ['--git-dir=.git', 'rev-parse', '--verify', 'HEAD'], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 3000,
      windowsHide: true,
    }).trim();
    return /^[a-f0-9]{40}$/u.test(sha) ? sha : undefined;
  } catch {
    // Native development also works without Git.
    return undefined;
  }
}

/**
 * Native development always stores media locally. Exporting these values
 * to the Nest child overrides old .env S3/CDN settings without rewriting any
 * private env file. Explicit disk roots keep their authority; the adapter
 * otherwise selects the project root and preserves a sole legacy store.
 * Production and storage integration commands do not use this launcher.
 */
async function localApiLaunch({
  root = ROOT,
  environment = process.env,
  args = [],
  startScanner,
  warn,
} = {}) {
  if (args.length > 1 || (args.length === 1 && args[0] !== '--clean')) {
    throw new Error('Usage: start-api.cjs [--clean]');
  }
  const values = await readApiEnvironment(root, environment);
  if (
    ['production', 'staging'].includes(values.NODE_ENV) ||
    ['prod', 'production', 'staging'].includes(values.APP_ENV)
  ) {
    throw new Error('Local API development cannot run with a production or staging environment.');
  }
  const port = validatedApiPort(values.PORT);
  const revision = checkoutSha(root);
  return {
    cwd: path.join(root, 'apps', 'api'),
    args: args.includes('--clean')
      ? ['start', '--watch']
      : ['start', '--watch', '--config', 'nest-cli.dev.json', '--path', 'tsconfig.dev.json'],
    // Let Nest read the other values through its existing validated loader.
    // Never log, rewrite, or forward private file values to the web process.
    env: {
      ...environment,
      ...nativeScannerSettings(values, environment, startScanner, warn),
      ...(revision && { HSM_SOURCE_SHA: revision }),
      STORAGE_DRIVER: 'local',
      NATIVE_LOCAL_MEDIA: 'true',
      PUBLIC_API_URL: `http://localhost:${port}`,
    },
  };
}

async function main() {
  const launch = await localApiLaunch({
    args: process.argv.slice(2),
    startScanner: startReviewScanner,
  });
  const nest = require.resolve('@nestjs/cli/bin/nest.js', { paths: [launch.cwd] });
  console.log(
    'Local media enabled: project disk storage, served by this API; no S3/CDN is required. Existing explicit or legacy disk roots are preserved.',
  );
  const child = spawn(process.execPath, [nest, ...launch.args], {
    cwd: launch.cwd,
    env: launch.env,
    stdio: 'inherit',
    shell: false,
    windowsHide: true,
  });
  const stop = (signal) => child.kill(signal);
  const interrupt = () => stop('SIGINT');
  const terminate = () => stop('SIGTERM');
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', terminate);
  child.once('error', () => {
    console.error('Local API could not start. Check the installed Nest CLI and runtime.');
    process.exitCode = 1;
  });
  child.once('close', (code, signal) => {
    process.removeListener('SIGINT', interrupt);
    process.removeListener('SIGTERM', terminate);
    process.exitCode = code ?? (signal === 'SIGINT' || signal === 'SIGTERM' ? 0 : 1);
  });
}

module.exports = { checkoutSha, localApiLaunch };

if (require.main === module) {
  main().catch((error) => {
    const controlled = /^(Usage: |Local API |API PORT |An API environment file)/u.test(
      error.message,
    );
    console.error(
      controlled ? error.message : 'Local API startup failed. Check dependencies and permissions.',
    );
    process.exitCode = 1;
  });
}
