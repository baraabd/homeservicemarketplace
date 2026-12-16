'use strict';

const path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');
const { ROOT } = require('../runtime/toolchain.cjs');
const { nativeApiEnvironment, nativeSettings } = require('./review-runtime.cjs');
const { localRealtimeFlag, validatedApiPort } = require('./api-endpoint.cjs');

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

function mediaStartupMessage(settings) {
  const scanner =
    settings.EVIDENCE_SCANNER_DRIVER === 'clamav'
      ? 'Online ClamAV configured.'
      : 'Review paused. Configure CLAMAV_HOST and CLAMAV_TLS_DIR to enable online scanning.';
  if (settings.ANNUAL_SHAMCASH_MANUAL_REVIEW === 'true') {
    return (
      'Backblaze B2 storage selected. Manual ShamCash review enabled. ' +
      (settings.EVIDENCE_SCANNER_DRIVER === 'clamav'
        ? 'Other uploads use online scanning.'
        : 'Other scan-required uploads remain paused.')
    );
  }
  return 'Backblaze B2 storage selected. ' + scanner;
}

async function localApiLaunch({ root = ROOT, environment = process.env, args = [] } = {}) {
  if (args.length > 1 || (args.length === 1 && args[0] !== '--clean')) {
    throw new Error('Usage: start-api.cjs [--clean]');
  }
  const values = await nativeApiEnvironment(root, environment);
  const port = validatedApiPort(values.PORT);
  const revision = checkoutSha(root);
  const realtime = localRealtimeFlag(environment);
  return {
    cwd: path.join(root, 'apps', 'api'),
    args: args.includes('--clean')
      ? ['start', '--watch']
      : ['start', '--watch', '--config', 'nest-cli.dev.json', '--path', 'tsconfig.dev.json'],
    // Let Nest read the other values through its existing validated loader.
    // Never log, rewrite, or forward private file values to the web process.
    env: {
      ...environment,
      ...nativeSettings(values),
      ...(realtime !== undefined && { REALTIME_SOCKET_IO: realtime }),
      ...(revision && { HSM_SOURCE_SHA: revision }),
      PUBLIC_API_URL: `http://localhost:${port}`,
    },
  };
}

async function main() {
  const launch = await localApiLaunch({
    args: process.argv.slice(2),
  });
  const nest = require.resolve('@nestjs/cli/bin/nest.js', { paths: [launch.cwd] });
  console.log(mediaStartupMessage(launch.env));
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

module.exports = { checkoutSha, localApiLaunch, mediaStartupMessage };

if (require.main === module) {
  main().catch((error) => {
    const controlled =
      /^(Usage: |Local API |review-runtime-|API PORT |An API environment file)/u.test(
        error.message,
      );
    console.error(
      controlled ? error.message : 'Local API startup failed. Check dependencies and permissions.',
    );
    process.exitCode = 1;
  });
}
