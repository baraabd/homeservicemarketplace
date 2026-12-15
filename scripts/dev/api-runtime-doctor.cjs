'use strict';

const path = require('node:path');
const { webApiEndpoint } = require('./api-endpoint.cjs');
const { loadWebEnvironment, readJson, discard } = require('./auth-connection-doctor.cjs');
const { checkoutSha } = require('./start-api.cjs');

const ROOT = path.resolve(__dirname, '../..');
const USAGE =
  'Usage: node scripts/dev/api-runtime-doctor.cjs [--mode development] [--expect-local]';
const PROBES = [
  { path: '/health/live', kind: 'live' },
  { path: '/health/ready', kind: 'ready' },
  { path: '/v1/me/provider/work-area-change', kind: 'protected' },
  { path: '/v1/me/provider/work-area-cities?countryCode=SY', kind: 'protected' },
  { path: '/v1/money/access', kind: 'protected' },
];

async function probe({ origin, path: pathname, kind, fetchImpl, timeoutMs, expectedSha }) {
  try {
    const response = await fetchImpl(`${origin}${pathname}`, {
      method: 'GET',
      headers: { accept: 'application/json' },
      redirect: 'manual',
      credentials: 'omit',
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
    });
    const status = response.status;
    const expected = kind === 'protected' ? 401 : 200;
    if (status !== expected) {
      await discard(response);
      return { path: pathname, ok: false, status, issue: 'http' };
    }
    const body = await readJson(response);
    if (body.issue) return { path: pathname, ok: false, status, issue: body.issue };
    const ok =
      kind === 'protected'
        ? body.data?.error?.code === 'AUTH_INVALID_CREDENTIALS'
        : kind === 'ready'
          ? body.data?.ready === true
          : body.data?.status === 'ok';
    // Never print arbitrary response bodies, messages or exception text. A
    // server-configured SHA is informational, not an attestation of local code.
    const sourceSha =
      kind === 'live' &&
      typeof body.data?.sourceSha === 'string' &&
      /^[a-f0-9]{40}$/u.test(body.data.sourceSha)
        ? body.data.sourceSha
        : undefined;
    if (kind === 'live' && ok && expectedSha && sourceSha !== expectedSha) {
      return {
        path: pathname,
        ok: false,
        status,
        sourceSha,
        issue: sourceSha ? 'revision-mismatch' : 'revision-missing',
      };
    }
    return { path: pathname, ok, status, ...(ok ? { sourceSha } : { issue: 'shape' }) };
  } catch (error) {
    return {
      path: pathname,
      ok: false,
      issue: ['AbortError', 'TimeoutError'].includes(error?.name) ? 'timeout' : 'network',
    };
  }
}

function describe(result) {
  if (result.ok)
    return `HTTP ${result.status}${result.status === 401 ? '; protected route is registered' : ''}`;
  if (result.issue === 'http') {
    if (result.status === 404)
      return 'HTTP 404; this running API does not expose the expected route';
    if (result.status >= 300 && result.status < 400)
      return `HTTP ${result.status}; redirects are not followed`;
    return `HTTP ${result.status}; unexpected response`;
  }
  return {
    shape: 'JSON does not match the endpoint contract',
    html: 'HTML response; check the API origin and routing',
    'malformed-json': 'response is not valid JSON',
    'too-large': 'response exceeds the 16 KiB diagnostic limit',
    'revision-mismatch': 'running API revision differs from this checkout',
    'revision-missing': 'running API did not report a valid launch revision',
    timeout: 'request timed out',
    network: 'connection failed; check the running API, address and TLS configuration',
  }[result.issue];
}

/** Read-only compatibility checks using the API origin the web dev server uses. */
async function runDoctor({
  root = ROOT,
  environment = process.env,
  args = [],
  loadWebEnvironmentImpl = loadWebEnvironment,
  fetchImpl = globalThis.fetch,
  timeoutMs = 10_000,
  log = console.log,
} = {}) {
  if (args.length === 1 && args[0] === '--help') {
    log(USAGE);
    log('Run after starting the API, in the same environment as the web dev server.');
    log('--expect-local compares the native watcher launch revision with this checkout.');
    return { exitCode: 0, checked: false };
  }
  const expectLocal = args.includes('--expect-local');
  const options = args.filter((arg) => arg !== '--expect-local');
  if (
    args.length - options.length > 1 ||
    (options.length !== 0 &&
      (options.length !== 2 ||
        options[0] !== '--mode' ||
        !/^[A-Za-z0-9_-]{1,64}$/u.test(options[1]) ||
        options[1] === 'local')) ||
    !Number.isInteger(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > 30_000
  ) {
    log(`FAIL ${USAGE}`);
    return { exitCode: 1, checked: false };
  }
  const mode = options[1] ?? 'development';
  let endpoint;
  try {
    endpoint = await webApiEndpoint({
      root,
      webEnvironment: await loadWebEnvironmentImpl(root, environment, mode),
      apiEnvironment: environment,
      command: 'serve',
      mode,
    });
    if (!endpoint.origin) throw new Error('no-origin');
  } catch {
    log(
      'FAIL Could not resolve the Vite API origin. Check installed pinned Node/Vite, PORT and VITE_API_URL.',
    );
    return { exitCode: 1, checked: false };
  }
  let expectedSha;
  if (expectLocal) {
    if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(endpoint.origin).hostname)) {
      log('FAIL --expect-local requires a loopback API origin. Check VITE_API_URL.');
      return { exitCode: 1, checked: false };
    }
    expectedSha = checkoutSha(root);
    if (!expectedSha) {
      log('FAIL Cannot read the Git revision of this checkout. Check Git and the project root.');
      return { exitCode: 1, checked: false };
    }
    log(`INFO Local checkout expects API launch revision ${expectedSha}.`);
  }
  log(
    `INFO API origin: ${endpoint.origin}. No cookies, tokens, writes or provider messages are sent.`,
  );
  const results = await Promise.all(
    PROBES.map((entry) =>
      probe({ ...entry, origin: endpoint.origin, fetchImpl, timeoutMs, expectedSha }),
    ),
  );
  for (const result of results) {
    log(`${result.ok ? 'PASS' : 'FAIL'} GET ${result.path}: ${describe(result)}.`);
    if (result.sourceSha) log(`INFO Running API reports source SHA ${result.sourceSha}.`);
  }
  const exitCode = results.every((result) => result.ok) ? 0 : 1;
  log(
    'INFO A protected-route 401 verifies registration, not authenticated workflow or message delivery.',
  );
  if (results.some((result) => result.issue?.startsWith('revision-')))
    log(
      'INFO Stop the old API watcher, then run pnpm --filter @homeservicemarketplace/api dev:clean from this checkout and repeat the check.',
    );
  else if (exitCode)
    log(
      'INFO Confirm the API origin and selected revision. Stop your API watcher, prepare Prisma, apply pending local migrations, then restart. See docs/development/workspace-recovery.md.',
    );
  return { exitCode, checked: true, endpoint, results };
}

module.exports = { runDoctor };

if (require.main === module) {
  runDoctor({ args: process.argv.slice(2) }).then(
    ({ exitCode }) => {
      process.exitCode = exitCode;
    },
    () => {
      console.error('FAIL Runtime diagnostics could not complete. No configuration was changed.');
      process.exitCode = 1;
    },
  );
}
