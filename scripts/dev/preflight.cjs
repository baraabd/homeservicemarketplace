'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const net = require('node:net');
const { ROOT, toolchainProblems } = require('../runtime/toolchain.cjs');
const { workspaceStateProblems } = require('./workspace-state.cjs');
const { API_ENV_PATHS, apiPort: configuredApiPort } = require('./api-endpoint.cjs');

const OUTPUTS = [
  'main.js',
  'config/env.schema.js',
  'config/env.validation.js',
  'config/config.module.js',
];

async function apiPort(root = ROOT, environment = process.env) {
  return configuredApiPort(root, environment);
}

async function availablePort(port, host) {
  // A default-family listener may use IPv6 without excluding an existing
  // IPv4 listener on Windows. Check loopback directly, then other IPv4
  // interfaces, before retaining Node's default-family/fallback behavior.
  // Explicit-host callers (including Vite) keep their single-host probe.
  if (host === undefined) {
    for (const ipv4 of ['127.0.0.1', '0.0.0.0']) {
      if (!(await availablePort(port, ipv4))) return false;
    }
  }
  return new Promise((resolve) => {
    const server = net.createServer();
    const timer = setTimeout(() => {
      server.close(() => {});
      resolve(false);
    }, 3000);
    server.once('error', () => {
      clearTimeout(timer);
      resolve(false);
    });
    server.listen({ port, host, exclusive: true }, () => {
      clearTimeout(timer);
      server.close((error) => resolve(!error));
    });
  });
}

// Available before pnpm install. Dirents let us compare two directory trees
// without loading the compiler, executing modules or stat'ing every file.
async function relativeFiles(directory, pattern) {
  let entries;
  try {
    entries = await fs.readdir(directory, { recursive: true, withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  return entries
    .filter((entry) => entry.isFile() && pattern.test(entry.name))
    .map((entry) =>
      path.relative(directory, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'),
    );
}

async function missingApiOutputs(root = ROOT) {
  // Mirror apps/api/tsconfig.build.json (also inherited by tsconfig.dev.json).
  // A branch switch can leave all bootstrap files intact but drop a service
  // that the incremental compiler still considers emitted.
  const api = path.join(root, 'apps/api');
  const [sources, emitted] = await Promise.all([
    relativeFiles(path.join(api, 'src'), /\.ts$/u),
    relativeFiles(path.join(api, 'dist'), /\.js$/u),
  ]);
  const expected = new Set(OUTPUTS);
  for (const file of sources.sort()) {
    if (!file.endsWith('.spec.ts') && !file.endsWith('.d.ts'))
      expected.add(file.slice(0, -3) + '.js');
  }
  const present = new Set(emitted);
  return [...expected].filter((file) => !present.has(file));
}

async function prepareApiCache(root = ROOT, repair = true) {
  const missing = await missingApiOutputs(root);
  if (!missing.length) return { missing, cacheRemoved: false };
  const apiDirectory = path.join(root, 'apps/api');
  if ((await fs.lstat(apiDirectory)).isSymbolicLink())
    throw new Error('Refusing to modify a redirected API directory');
  const api = await fs.realpath(apiDirectory);
  const cacheDirectory = path.join(root, 'apps/api/.cache');
  let actualCache;
  try {
    actualCache = await fs.realpath(cacheDirectory);
  } catch (error) {
    if (error.code === 'ENOENT') return { missing, cacheRemoved: false };
    throw error;
  }
  if (actualCache !== path.join(api, '.cache'))
    throw new Error('Refusing to modify a redirected API cache directory');
  const cache = path.join(actualCache, 'api-dev.tsbuildinfo');
  try {
    const entry = await fs.lstat(cache);
    if (!entry.isFile() || entry.isSymbolicLink())
      throw new Error('Refusing to modify a non-regular API build cache');
  } catch (error) {
    if (error.code === 'ENOENT') return { missing, cacheRemoved: false };
    throw error;
  }
  if (repair) await fs.unlink(cache);
  return { missing, cacheRemoved: repair, cacheNeedsRepair: !repair };
}

async function main() {
  const args = process.argv.slice(2);
  if (args.some((arg) => !['--api', '--check-only'].includes(arg)))
    throw new Error('Use --api and/or --check-only');
  const problems = await toolchainProblems();
  if (problems.length) throw new Error(problems.join('; '));
  // A branch/schema or lockfile update can leave local generated code and
  // dependencies behind. Diagnose that before Nest starts watching or any
  // generated incremental cache is repaired. The doctor remains read-only.
  const workspaceProblems = await workspaceStateProblems(ROOT);
  if (workspaceProblems.length) {
    for (const problem of workspaceProblems) console.error(`FAIL ${problem}`);
    console.error(
      'Recovery: stop the API and web watchers, then run pnpm dev:repair from the repository root. See docs/development/workspace-recovery.md.',
    );
    process.exitCode = 1;
    return;
  }
  const port = await apiPort();
  const apiOnly = args.includes('--api');
  if (!apiOnly && port === 5173) throw new Error('API and web cannot both use port 5173');
  if (!(await availablePort(port)))
    throw new Error(
      `API port ${port} is occupied or unavailable. Stop only the related service yourself or configure another PORT; no process was killed.`,
    );
  if (!apiOnly && !(await availablePort(5173, 'localhost')))
    throw new Error(
      'Web port 5173 is occupied or unavailable. No process was killed and no fallback port was selected.',
    );
  const result = await prepareApiCache(ROOT, !args.includes('--check-only'));
  if (result.cacheRemoved)
    console.log(
      'Removed only the generated API incremental cache because compiled API files are missing. The next compiler run will regenerate them.',
    );
  if (result.cacheNeedsRepair)
    console.log(
      'API incremental cache needs repair; normal dev startup will remove only that generated cache.',
    );
  if (result.missing.length)
    console.log(
      'API build outputs are incomplete; build:deps and the compiler must finish before API readiness.',
    );
  console.log(
    'PASS dev preflight. This is not API, database or interactive-browser readiness; ports can change after this probe.',
  );
}
module.exports = {
  API_ENV_PATHS,
  OUTPUTS,
  apiPort,
  availablePort,
  missingApiOutputs,
  prepareApiCache,
};
if (require.main === module)
  main().catch((error) => {
    // Only controlled diagnostics, never filesystem exceptions containing private paths/values.
    const safe = /^(Use |Node |API |Web |An API |Refusing )/u.test(error.message);
    console.error(
      `FAIL ${safe ? error.message : 'Dev preflight failed; inspect runtime declarations and generated-cache permissions'}`,
    );
    process.exitCode = 1;
  });
