'use strict';

const path = require('node:path');
const { spawn } = require('node:child_process');
const { ROOT } = require('../runtime/toolchain.cjs');
const { readApiEnvironment, validatedApiPort } = require('./api-endpoint.cjs');

/** Read the same files as Nest. Never let a stale shell redirect a B2 checkout
 * to disk while its database still references objects in the private bucket. */
async function nativeApiEnvironment(root, environment) {
  const files = await readApiEnvironment(root, {});
  const values = { ...files, ...environment };
  for (const source of [files, environment]) {
    if (
      ['production', 'staging'].includes(source.NODE_ENV) ||
      ['prod', 'production', 'staging'].includes(source.APP_ENV)
    ) {
      throw new Error('Local API development cannot run with a production or staging environment.');
    }
  }
  if (files.STORAGE_DRIVER === 'b2' && values.STORAGE_DRIVER !== 'b2') {
    throw new Error(
      'Local API storage conflict. Clear the shell STORAGE_DRIVER override to use the configured Backblaze B2 storage.',
    );
  }
  if (values.STORAGE_DRIVER && !['local', 's3', 'b2'].includes(values.STORAGE_DRIVER)) {
    throw new Error('Local API storage configuration is invalid. Use STORAGE_DRIVER=local or b2.');
  }
  return values;
}

function mediaStartupMessage(driver) {
  return driver === 'b2'
    ? 'Backblaze B2 storage selected. The local API handles uploads and downloads.'
    : 'Local disk storage selected. The API preserves existing explicit or legacy media roots.';
}

async function localApiLaunch({ root = ROOT, environment = process.env, args = [] } = {}) {
  if (args.length > 1 || (args.length === 1 && args[0] !== '--clean')) {
    throw new Error('Usage: start-api.cjs [--clean]');
  }
  const values = await nativeApiEnvironment(root, environment);
  const port = validatedApiPort(values.PORT);
  return {
    cwd: path.join(root, 'apps', 'api'),
    args: args.includes('--clean')
      ? ['start', '--watch']
      : ['start', '--watch', '--config', 'nest-cli.dev.json', '--path', 'tsconfig.dev.json'],
    // Let Nest read the other values through its existing validated loader.
    // Never log, rewrite, or forward private file values to the web process.
    env: {
      ...environment,
      // Only an explicit B2 selection may use remote storage in native dev.
      // Legacy S3/CDN settings remain inert. Both modes use the local API.
      STORAGE_DRIVER: values.STORAGE_DRIVER === 'b2' ? 'b2' : 'local',
      PUBLIC_API_URL: `http://localhost:${port}`,
    },
  };
}

async function main() {
  const launch = await localApiLaunch({ args: process.argv.slice(2) });
  const nest = require.resolve('@nestjs/cli/bin/nest.js', { paths: [launch.cwd] });
  console.log(mediaStartupMessage(launch.env.STORAGE_DRIVER));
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

module.exports = { localApiLaunch, mediaStartupMessage, nativeApiEnvironment };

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
