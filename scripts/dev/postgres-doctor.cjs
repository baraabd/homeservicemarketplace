'use strict';

const { fork } = require('node:child_process');
const fs = require('node:fs/promises');
const net = require('node:net');
const path = require('node:path');
const { parseEnv } = require('node:util');
const { API_ENV_PATHS } = require('./api-endpoint.cjs');

const ROOT = path.resolve(__dirname, '../..');
const USAGE = 'Usage: node scripts/dev/postgres-doctor.cjs [--help]';
const MAX_PROBE_MS = 10_000;
const CLEANUP_MS = 1_000;
const CHILD_GRACE_MS = 500;
const URL_OPTIONS = [
  'host',
  'port',
  'sslmode',
  'sslaccept',
  'sslcert',
  'sslidentity',
  'sslpassword',
  'connection_limit',
  'pool_timeout',
  'connect_timeout',
  'socket_timeout',
  'pgbouncer',
  'schema',
];

const DIAGNOSTICS = {
  authentication:
    'PostgreSQL rejected authentication. Check the credentials for the selected DATABASE_URL source.',
  unavailable:
    'PostgreSQL is not reachable at the configured endpoint. Check the intended service, published port and network from the API host.',
  timeout:
    'The PostgreSQL connection or read-only query exceeded the diagnostic deadline. Check server readiness and network reachability.',
  database:
    'The database selected by DATABASE_URL does not exist on the server. Check the selected configuration; this diagnostic creates nothing.',
  permission:
    'The database account does not have the required access. Check its permissions for the selected database.',
  tls: 'PostgreSQL TLS negotiation or certificate verification failed. Check the endpoint, TLS options and trusted certificates; keep verification enabled.',
  configuration:
    'Prisma rejected the PostgreSQL connection configuration. Check DATABASE_URL format and its connection options.',
  pool: 'Prisma could not obtain a connection before its pool timeout. Check database availability and active connections before changing pool limits.',
  connections:
    'The database refused additional connections. Inspect server and application connection usage before changing limits.',
  closed:
    'The database connection closed before the check completed. Inspect PostgreSQL restarts and network availability.',
  dns: 'The database hostname could not be resolved. Check whether it requires a Docker or Railway private network.',
  response: 'The database did not return the expected read-only probe result.',
  driver:
    'The generated Prisma client is unavailable. Restore the declared workspace dependencies and run the existing database generate command.',
  cleanup:
    'The query completed, but Prisma did not disconnect cleanly within the cleanup deadline. The isolated diagnostic process was stopped.',
  worker:
    'The isolated database diagnostic could not complete. Check the local Node runtime and generated Prisma client.',
  connection:
    'The PostgreSQL connection check failed. Inspect the selected configuration and database service logs.',
};

const ERROR_CATEGORIES = {
  P1000: 'authentication',
  P1001: 'unavailable',
  P1002: 'timeout',
  P1003: 'database',
  P1008: 'timeout',
  P1010: 'permission',
  P1011: 'tls',
  P1012: 'configuration',
  P1013: 'configuration',
  P1017: 'closed',
  P2024: 'pool',
  P2037: 'connections',
  ECONNREFUSED: 'unavailable',
  EHOSTUNREACH: 'unavailable',
  ENETUNREACH: 'unavailable',
  ENOTFOUND: 'dns',
  EAI_AGAIN: 'dns',
  ETIMEDOUT: 'timeout',
  ECONNRESET: 'closed',
  EPIPE: 'closed',
  CERT_HAS_EXPIRED: 'tls',
  CERT_NOT_YET_VALID: 'tls',
  DEPTH_ZERO_SELF_SIGNED_CERT: 'tls',
  SELF_SIGNED_CERT_IN_CHAIN: 'tls',
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: 'tls',
  UNABLE_TO_GET_ISSUER_CERT_LOCALLY: 'tls',
  ERR_TLS_CERT_ALTNAME_INVALID: 'tls',
  HSM_POSTGRES_PROBE_TIMEOUT: 'timeout',
};

function category(error) {
  // Initialization errors use errorCode; query errors use code. Never parse or
  // print driver messages: they may contain the DSN, SQL, database or credentials.
  for (const code of [error?.errorCode, error?.code]) {
    if (typeof code === 'string' && Object.hasOwn(ERROR_CATEGORIES, code))
      return ERROR_CATEGORIES[code];
  }
  return 'connection';
}

async function settings(root, environment) {
  let url;
  let timeout;
  const sources = {};
  const merge = (input, source) => {
    if (input.DATABASE_URL !== undefined) {
      url = input.DATABASE_URL;
      sources.url = source;
    }
    if (input.DATABASE_CONNECT_TIMEOUT_MS !== undefined) {
      timeout = input.DATABASE_CONNECT_TIMEOUT_MS;
      sources.timeout = source;
    }
  };
  for (const file of [...API_ENV_PATHS].reverse()) {
    try {
      merge(parseEnv(await fs.readFile(path.join(root, file), 'utf8')), file);
    } catch (error) {
      if (error.code !== 'ENOENT') throw new Error('api-env-unreadable', { cause: error });
    }
  }
  merge(environment, 'process environment');
  return { url, timeout: Number(timeout ?? 10_000), sources };
}

function publicConfiguration(value) {
  if (
    typeof value !== 'string' ||
    [...value].some(
      (character) => character.charCodeAt(0) <= 0x20 || character.charCodeAt(0) === 0x7f,
    )
  )
    return null;
  try {
    const url = new URL(value);
    if (!['postgres:', 'postgresql:'].includes(url.protocol)) return null;
    const host = url.hostname;
    const ip = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
    if (!net.isIP(ip) && !/^[A-Za-z0-9._-]{1,253}$/u.test(host)) return null;
    const port = Number(url.port || 5432);
    if (!Number.isInteger(port) || port < 1 || port > 65_535) return null;
    const options = URL_OPTIONS.filter((key) => url.searchParams.has(key));
    // Unknown option names can themselves contain secrets. Report presence
    // only; all option VALUES, database names and credentials remain private.
    const additionalOptions = [...url.searchParams.keys()].some(
      (key) => !URL_OPTIONS.includes(key),
    );
    return { host, port, options, additionalOptions };
  } catch {
    return null;
  }
}

async function bounded(operation, timeoutMs) {
  let timer;
  try {
    return await Promise.race([
      Promise.resolve().then(operation),
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          const error = new Error('postgres-probe-deadline');
          error.code = 'HSM_POSTGRES_PROBE_TIMEOUT';
          reject(error);
        }, timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function probe(url, timeoutMs, createClient) {
  let client;
  let stopped = false;
  let connectionChecked = false;
  let result;
  try {
    client = createClient({ datasourceUrl: url, log: [], errorFormat: 'minimal' });
    connectionChecked = true;
    const rows = await bounded(async () => {
      await client.$connect();
      // A late connection after a timeout must not begin a new query.
      if (stopped) return null;
      return client.$queryRaw`SELECT 1 AS hsm_connection_ok`;
    }, timeoutMs);
    result =
      Array.isArray(rows) && rows.length === 1 && rows[0]?.hsm_connection_ok === 1
        ? { ok: true, connectionChecked }
        : { ok: false, issue: 'response', connectionChecked };
  } catch (error) {
    result = { ok: false, issue: category(error), connectionChecked };
  } finally {
    stopped = true;
    if (client) {
      try {
        await bounded(() => client.$disconnect(), CLEANUP_MS);
      } catch {
        if (result?.ok) result = { ok: false, issue: 'cleanup', connectionChecked };
      }
    }
  }
  return result;
}

function safeResult(value) {
  if (value?.ok === true && value.connectionChecked === true)
    return { ok: true, connectionChecked: true };
  if (
    value?.ok === false &&
    typeof value.issue === 'string' &&
    Object.hasOwn(DIAGNOSTICS, value.issue)
  )
    return { ok: false, issue: value.issue, connectionChecked: value.connectionChecked === true };
  return { ok: false, issue: 'worker', connectionChecked: false };
}

function workerEnvironment() {
  // Keep platform lookup, native-engine and certificate settings. Unrelated
  // application credentials, debug hooks and NODE_OPTIONS are not needed by
  // this isolated driver; DATABASE_URL is sent only through IPC below.
  const environment = {};
  for (const key of [
    'PATH',
    'SystemRoot',
    'WINDIR',
    'COMSPEC',
    'PATHEXT',
    'HOME',
    'USERPROFILE',
    'LOCALAPPDATA',
    'APPDATA',
    'TEMP',
    'TMP',
    'TMPDIR',
    'LD_LIBRARY_PATH',
    'DYLD_LIBRARY_PATH',
    'SSL_CERT_FILE',
    'SSL_CERT_DIR',
    'NODE_EXTRA_CA_CERTS',
    'PRISMA_QUERY_ENGINE_LIBRARY',
    'PRISMA_QUERY_ENGINE_BINARY',
    'PRISMA_CLIENT_ENGINE_TYPE',
  ]) {
    if (process.env[key] !== undefined) environment[key] = process.env[key];
  }
  return environment;
}

async function isolatedProbe(root, url, timeoutMs) {
  // Promise.race cannot cancel Prisma's engine I/O. Run the real driver in a
  // child, pass the untouched URL over private IPC (never command arguments),
  // and stop only this child if connect/query/disconnect remains stuck.
  return new Promise((resolve) => {
    let child;
    let timer;
    let result;
    try {
      child = fork(__filename, ['--probe-child'], {
        cwd: path.join(root, 'apps/api'),
        env: workerEnvironment(),
        execArgv: [],
        stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      });
      timer = setTimeout(
        () => {
          result = {
            ok: false,
            issue: result?.ok ? 'cleanup' : 'timeout',
            connectionChecked: result?.connectionChecked === true,
          };
          child.kill('SIGKILL');
        },
        timeoutMs + CLEANUP_MS + CHILD_GRACE_MS,
      );
      child.once('message', (message) => {
        result = safeResult(message);
      });
      child.once('error', () => {
        result = { ok: false, issue: 'worker', connectionChecked: false };
      });
      // Wait until it has actually exited, not just until a reply arrived.
      child.once('close', () => {
        clearTimeout(timer);
        resolve(result ?? { ok: false, issue: 'worker', connectionChecked: false });
      });
      child.send({ root, url, timeoutMs }, (error) => {
        if (error) {
          result = { ok: false, issue: 'worker', connectionChecked: false };
          child.kill('SIGKILL');
        }
      });
    } catch {
      clearTimeout(timer);
      child?.kill('SIGKILL');
      resolve({ ok: false, issue: 'worker', connectionChecked: false });
    }
  });
}

async function childProbe(message) {
  if (
    typeof message?.root !== 'string' ||
    typeof message.url !== 'string' ||
    !Number.isInteger(message.timeoutMs) ||
    message.timeoutMs < 1 ||
    message.timeoutMs > MAX_PROBE_MS
  )
    return { ok: false, issue: 'worker', connectionChecked: false };
  let PrismaClient;
  try {
    ({ PrismaClient } = require(path.join(message.root, 'packages/database/generated/prisma')));
    if (typeof PrismaClient !== 'function') throw new Error('missing-generated-client');
  } catch {
    return { ok: false, issue: 'driver', connectionChecked: false };
  }
  return probe(message.url, message.timeoutMs, (options) => new PrismaClient(options));
}

/** Read-only: one connection and one constant query; no migrations or writes. */
async function runDoctor({
  root = ROOT,
  environment = process.env,
  args = [],
  createClient,
  log = console.log,
} = {}) {
  if (args.length === 1 && args[0] === '--help') {
    log(USAGE);
    log(
      'Check the API PostgreSQL configuration with its generated Prisma client. No files, schema, data or services are changed.',
    );
    return { exitCode: 0, connectionChecked: false };
  }
  if (args.length) {
    log(`FAIL ${USAGE}`);
    return { exitCode: 1, connectionChecked: false };
  }
  let resolved;
  try {
    resolved = await settings(root, environment);
  } catch {
    log('FAIL An API environment file could not be read. Check its permissions and format.');
    return { exitCode: 1, configured: false, connectionChecked: false };
  }
  const config = publicConfiguration(resolved.url);
  log(
    'INFO Precedence: process environment > apps/api/.env.local > apps/api/.env > .env.local > .env.',
  );
  if (!config) {
    log(
      `FAIL DATABASE_URL must be a PostgreSQL connection URL. Source: ${resolved.sources.url ?? 'not configured'}. Its value is hidden.`,
    );
    return { exitCode: 1, configured: false, connectionChecked: false };
  }
  if (!Number.isInteger(resolved.timeout) || resolved.timeout < 1) {
    log(
      `FAIL DATABASE_CONNECT_TIMEOUT_MS must be a positive integer. Source: ${resolved.sources.timeout ?? 'default'}.`,
    );
    return { exitCode: 1, configured: false, connectionChecked: false };
  }
  const timeoutMs = Math.min(resolved.timeout, MAX_PROBE_MS);
  log(
    `INFO DATABASE_URL authority host: ${config.host}; port: ${config.port}; source: ${resolved.sources.url}.`,
  );
  log(
    `INFO URL options present: ${config.options.join(', ') || 'none'}; additional options: ${config.additionalOptions ? 'present (hidden)' : 'none'}. All values are hidden.`,
  );
  log(
    'INFO Prisma receives DATABASE_URL unchanged and interprets all its options; a host/port query option can override the URL authority reported above.',
  );
  log(
    `INFO Connection and read-only query share a ${timeoutMs} ms deadline; cleanup is bounded to ${CLEANUP_MS} ms. Timeout source: ${resolved.sources.timeout ?? 'default'}.`,
  );
  const result = createClient
    ? await probe(resolved.url, timeoutMs, createClient)
    : await isolatedProbe(root, resolved.url, timeoutMs);
  if (!result.ok) {
    log(`FAIL ${DIAGNOSTICS[result.issue]}`);
    return {
      exitCode: 1,
      configured: true,
      connectionChecked: result.connectionChecked,
      issue: result.issue,
    };
  }
  log(
    'PASS PostgreSQL connected and completed the read-only query. This one probe does not establish sustained availability, application schema readiness or OTP delivery.',
  );
  return { exitCode: 0, configured: true, connectionChecked: true };
}

function connectionDiagnostic(error) {
  const code = [error?.errorCode, error?.code].find(
    (value) => typeof value === 'string' && Object.hasOwn(ERROR_CATEGORIES, value),
  );
  return (code ? code + '. ' : '') + DIAGNOSTICS[category(error)];
}

module.exports = { runDoctor, connectionDiagnostic };

if (require.main === module) {
  if (process.argv[2] === '--probe-child' && typeof process.send === 'function') {
    process.once('message', (message) => {
      childProbe(message)
        .catch(() => ({ ok: false, issue: 'worker', connectionChecked: false }))
        .then((result) => {
          process.send(safeResult(result), () => process.exit(0));
        });
    });
    process.once('disconnect', () => process.exit(1));
  } else {
    runDoctor({ args: process.argv.slice(2) })
      .then(({ exitCode }) => {
        process.exitCode = exitCode;
      })
      .catch(() => {
        console.error(
          'FAIL PostgreSQL diagnostics could not complete. No configuration or database data was changed.',
        );
        process.exitCode = 1;
      });
  }
}
