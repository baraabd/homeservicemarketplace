'use strict';

const fs = require('node:fs/promises');
const { createRequire } = require('node:module');
const net = require('node:net');
const path = require('node:path');
const { parseEnv } = require('node:util');
const { API_ENV_PATHS } = require('./api-endpoint.cjs');

const ROOT = path.resolve(__dirname, '../..');
const USAGE = 'Usage: node scripts/dev/redis-doctor.cjs [--help]';
const MAX_PROBE_MS = 10_000;

async function settings(root, environment) {
  const values = {};
  const sources = {};
  const credentials = {};
  let passwordConfigured = false;
  let passwordInvalid = false;
  let unusedUrlSource;
  // Keep the public connection fields separate from secrets at the input
  // boundary. A generic environment[key] copy can mix arbitrary secrets into
  // the values later used for diagnostics, even if the current key list is safe.
  const merge = (input, source) => {
    if (input.REDIS_HOST !== undefined) {
      values.REDIS_HOST = input.REDIS_HOST;
      sources.REDIS_HOST = source;
    }
    if (input.REDIS_PORT !== undefined) {
      values.REDIS_PORT = input.REDIS_PORT;
      sources.REDIS_PORT = source;
    }
    if (input.REDIS_DB !== undefined) {
      values.REDIS_DB = input.REDIS_DB;
      sources.REDIS_DB = source;
    }
    if (input.REDIS_TLS !== undefined) {
      values.REDIS_TLS = input.REDIS_TLS;
      sources.REDIS_TLS = source;
    }
    if (input.REDIS_CONNECT_TIMEOUT_MS !== undefined) {
      values.REDIS_CONNECT_TIMEOUT_MS = input.REDIS_CONNECT_TIMEOUT_MS;
      sources.REDIS_CONNECT_TIMEOUT_MS = source;
    }
    if (input.REDIS_PASSWORD !== undefined) {
      credentials.password = input.REDIS_PASSWORD || undefined;
      passwordConfigured = credentials.password !== undefined;
      passwordInvalid = passwordConfigured && typeof credentials.password !== 'string';
      sources.REDIS_PASSWORD = source;
    }
    // The URL is unused by the API. Retain its presence/source, never its value.
    if (input.REDIS_URL !== undefined) unusedUrlSource = source;
  };
  for (const file of [...API_ENV_PATHS].reverse()) {
    try {
      const parsed = parseEnv(await fs.readFile(path.join(root, file), 'utf8'));
      merge(parsed, file);
    } catch (error) {
      if (error.code !== 'ENOENT') throw new Error('api-env-unreadable', { cause: error });
    }
  }
  merge(environment, 'process environment');
  return { values, sources, credentials, passwordConfigured, passwordInvalid, unusedUrlSource };
}

function configuration(values) {
  const host = values.REDIS_HOST ?? 'localhost';
  const port = Number(values.REDIS_PORT ?? 6379);
  const db = Number(values.REDIS_DB ?? 0);
  const timeout = Number(values.REDIS_CONNECT_TIMEOUT_MS ?? 10_000);
  // Match env.schema.ts, including the absence of implicit whitespace trimming.
  const tls =
    typeof values.REDIS_TLS === 'boolean'
      ? values.REDIS_TLS
      : ['1', 'true', 'yes', 'on'].includes(String(values.REDIS_TLS ?? 'false').toLowerCase());
  const issues = [];
  // A pasted redis:// URL may contain a password. Never echo an invalid host.
  if (typeof host !== 'string' || (!net.isIP(host) && !/^[A-Za-z0-9._-]{1,253}$/u.test(host))) {
    issues.push([
      'REDIS_HOST',
      'must be a hostname or IP address, without a URL, credentials, port or path; use an unbracketed IPv6 address.',
    ]);
  }
  if (!Number.isInteger(port) || port < 1 || port > 65_535)
    issues.push(['REDIS_PORT', 'must be an integer from 1 to 65535.']);
  if (!Number.isInteger(db) || db < 0) issues.push(['REDIS_DB', 'must be a nonnegative integer.']);
  if (!Number.isInteger(timeout) || timeout < 1)
    issues.push(['REDIS_CONNECT_TIMEOUT_MS', 'must be a positive integer.']);
  return { host, port, db, tls, timeout, issues };
}

const DIAGNOSTICS = {
  auth: 'Redis rejected authentication. Check REDIS_PASSWORD and the server authentication settings.',
  'auth-required': 'Redis requires authentication. Configure REDIS_PASSWORD for this server.',
  'auth-not-configured':
    'A password was supplied, but this Redis server has no password configured. Check the selected Redis server and REDIS_PASSWORD source.',
  permission:
    'Redis denied a handshake or PING command. Check the Redis user permissions required by the API.',
  database: 'Redis rejected REDIS_DB. Check the database index supported by this server.',
  loading:
    'Redis is still loading its data and cannot serve PING yet. Wait for the intended Redis service to become ready, then retry the diagnostic.',
  dns: 'Redis hostname could not be resolved. Check REDIS_HOST; Docker and Railway private names are not normally reachable from a native Windows API.',
  refused:
    'Redis refused the connection. Start the intended Redis service and check REDIS_HOST, REDIS_PORT and its published host port.',
  'tls-certificate':
    'Redis TLS certificate verification failed. Check the configured hostname and trusted certificate chain; keep certificate verification enabled.',
  'tls-handshake':
    'Redis TLS negotiation failed. Check that REDIS_TLS matches the server transport and that the TLS endpoint and port are correct.',
  protocol:
    'The endpoint did not speak the expected Redis protocol. Check REDIS_HOST, REDIS_PORT and REDIS_TLS.',
  timeout:
    'Redis did not become ready and answer PING before the probe deadline. Check reachability, server readiness and the TLS/port combination.',
  closed:
    'Redis closed the connection before the probe completed. Check the server logs and the configured TLS/port and authentication settings.',
  response: 'Redis did not return PONG. Check the configured endpoint and server readiness.',
  connection:
    'The Redis connection check failed. Check the server logs and the selected connection settings.',
};

function classify(error) {
  const code = typeof error?.code === 'string' ? error.code : '';
  const rawMessage = typeof error?.message === 'string' ? error.message : '';
  const message = rawMessage.startsWith('Ready check failed: ')
    ? rawMessage.slice('Ready check failed: '.length)
    : rawMessage;
  if (/^WRONGPASS\b/iu.test(message)) return { issue: 'auth', priority: 100 };
  if (/^NOAUTH\b/iu.test(message)) return { issue: 'auth-required', priority: 100 };
  if (/^ERR AUTH\b.*\bwithout any password configured\b/iu.test(message))
    return { issue: 'auth-not-configured', priority: 100 };
  if (/^NOPERM\b/iu.test(message)) return { issue: 'permission', priority: 100 };
  if (/^LOADING\b/iu.test(message)) return { issue: 'loading', priority: 90 };
  if (/^ERR (?:DB index is out of range|invalid DB index)\b/iu.test(message))
    return { issue: 'database', priority: 90 };
  if (
    [
      'DEPTH_ZERO_SELF_SIGNED_CERT',
      'SELF_SIGNED_CERT_IN_CHAIN',
      'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
      'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
      'CERT_HAS_EXPIRED',
      'CERT_NOT_YET_VALID',
      'CERT_REVOKED',
      'ERR_TLS_CERT_ALTNAME_INVALID',
    ].includes(code)
  )
    return { issue: 'tls-certificate', priority: 90 };
  if (/^ERR_(?:SSL|TLS)_/u.test(code)) return { issue: 'tls-handshake', priority: 90 };
  if (/^Protocol error\b/iu.test(message)) return { issue: 'protocol', priority: 90 };
  if (['ENOTFOUND', 'EAI_AGAIN'].includes(code)) return { issue: 'dns', priority: 80 };
  if (code === 'ECONNREFUSED') return { issue: 'refused', priority: 80 };
  if (['ETIMEDOUT', 'HSM_REDIS_PROBE_TIMEOUT'].includes(code))
    return { issue: 'timeout', priority: 50 };
  if (
    ['ECONNRESET', 'EPIPE'].includes(code) ||
    /^(?:Connection is closed\.?|Stream isn't writeable)/u.test(message)
  )
    return { issue: 'closed', priority: 10 };
  return { issue: 'connection', priority: 0 };
}

async function probe(config, credentials, createClient) {
  const timeoutMs = Math.min(config.timeout, MAX_PROBE_MS);
  let client;
  let timer;
  let observed;
  const remember = (error) => {
    const candidate = classify(error);
    if (!observed || candidate.priority > observed.priority) observed = candidate;
  };
  try {
    client = createClient({
      host: config.host,
      port: config.port,
      password: credentials.password,
      db: config.db,
      tls: config.tls ? {} : undefined,
      connectTimeout: timeoutMs,
      lazyConnect: true,
      // The explicit PING below establishes server readiness. ioredis's INFO
      // ready check can retain loading-poll timers after disconnect and print
      // raw NOPERM responses directly to stderr. Keep this probe bounded and
      // its diagnostics controlled without changing the API configuration.
      enableReadyCheck: false,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 0,
      retryStrategy: () => null,
      reconnectOnError: () => false,
    });
    // ioredis can emit WRONGPASS/DNS/TLS first, then reject connect() with
    // "Connection is closed". Retain the useful classification, not raw text.
    // Keep this handler attached through disconnect so delayed errors cannot
    // become ioredis's unhandled stderr diagnostic.
    client.on('error', remember);
    // One deadline also covers PING. Per-command ioredis timers can outlive a
    // failed authentication handshake and delay CLI exit after disconnect.
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => {
        const error = new Error('redis-probe-deadline');
        error.code = 'HSM_REDIS_PROBE_TIMEOUT';
        reject(error);
      }, timeoutMs);
    });
    const connected = (async () => {
      await client.connect();
      return client.ping();
    })();
    const reply = await Promise.race([connected, deadline]);
    // ioredis can emit a SELECT error and still become ready on database 0.
    // A PONG on the wrong database must not certify the configured endpoint.
    if (observed) return { ok: false, issue: observed.issue };
    return reply === 'PONG' ? { ok: true } : { ok: false, issue: 'response' };
  } catch (error) {
    remember(error);
    return { ok: false, issue: observed.issue };
  } finally {
    clearTimeout(timer);
    // QUIT is a command that can wait on a failed connection. Disconnect
    // directly so both a hung handshake and a hung PING terminate promptly.
    try {
      client?.disconnect(false);
    } catch {
      // The diagnostic must never expose an exception containing private data.
    }
  }
}

/** Read-only connection check; never rewrites env files or changes Redis data. */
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
      'Read the API Redis configuration and check its exact endpoint with a bounded connection and PING. No files or Redis data are changed.',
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
  const { values, sources, credentials, passwordConfigured, passwordInvalid, unusedUrlSource } =
    resolved;
  const source = (key) => sources[key] ?? 'default';
  const config = configuration(values);
  if (passwordInvalid) config.issues.push(['REDIS_PASSWORD', 'must be a string.']);
  log(
    'INFO Precedence: process environment > apps/api/.env.local > apps/api/.env > .env.local > .env.',
  );
  if (unusedUrlSource !== undefined) {
    log(
      `WARN REDIS_URL is configured (${unusedUrlSource}), but the API uses REDIS_HOST/PORT/PASSWORD/DB/TLS instead. Its value is not displayed.`,
    );
  }
  for (const [key, message] of config.issues) log(`FAIL ${key} ${message} Source: ${source(key)}.`);
  if (config.issues.length) return { exitCode: 1, configured: false, connectionChecked: false };

  // Report only explicitly selected public fields and constant secret-presence
  // labels. The credentials object is passed to the probe, never the reporter.
  log(`INFO REDIS_HOST: ${config.host}; source: ${source('REDIS_HOST')}.`);
  log(`INFO REDIS_PORT: ${config.port}; source: ${source('REDIS_PORT')}.`);
  log(`INFO REDIS_DB: ${config.db}; source: ${source('REDIS_DB')}.`);
  log(`INFO REDIS_TLS: ${config.tls}; source: ${source('REDIS_TLS')}.`);
  log(
    `INFO REDIS_PASSWORD: ${passwordConfigured ? 'configured (hidden)' : 'not configured'}; source: ${source('REDIS_PASSWORD')}.`,
  );
  log(
    `INFO REDIS_CONNECT_TIMEOUT_MS: ${config.timeout}; source: ${source('REDIS_CONNECT_TIMEOUT_MS')}.`,
  );
  log(
    `INFO Connection and PING share a ${Math.min(config.timeout, MAX_PROBE_MS)} ms deadline; no reconnection or fallback endpoint is used.`,
  );
  if (config.host === 'redis' || config.host.endsWith('.railway.internal')) {
    log(
      'WARN This host normally requires the Docker or Railway private network. A native Windows API must use an endpoint reachable from Windows.',
    );
  }

  let factory = createClient;
  if (!factory) {
    try {
      const apiRequire = createRequire(path.join(root, 'apps/api/package.json'));
      const imported = apiRequire('ioredis');
      const Redis = imported.default ?? imported;
      factory = (options) => new Redis(options);
    } catch {
      log(
        'FAIL The API Redis driver is unavailable. Restore the declared workspace dependencies with pnpm dev:repair; this diagnostic does not install them.',
      );
      return { exitCode: 1, configured: true, connectionChecked: false };
    }
  }
  const result = await probe(config, credentials, factory);
  if (!result.ok) {
    log(`FAIL ${DIAGNOSTICS[result.issue]}`);
    return { exitCode: 1, configured: true, connectionChecked: true, issue: result.issue };
  }
  log(
    'PASS Redis connected with the API settings and answered PONG. API/database readiness and browser sign-in remain separate checks.',
  );
  return { exitCode: 0, configured: true, connectionChecked: true };
}

module.exports = { runDoctor };

if (require.main === module) {
  runDoctor({ args: process.argv.slice(2) })
    .then(({ exitCode }) => {
      process.exitCode = exitCode;
    })
    .catch(() => {
      console.error(
        'FAIL Redis diagnostics could not complete. Check the selected configuration and workspace dependencies.',
      );
      process.exitCode = 1;
    });
}
