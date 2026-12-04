'use strict';

const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { EventEmitter, once } = require('node:events');
const fs = require('node:fs/promises');
const { createRequire } = require('node:module');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');
const { test } = require('node:test');
const { runDoctor } = require('./redis-doctor.cjs');

const ROOT = path.resolve(__dirname, '../..');
const PRIVATE = 'private_fixture_must_not_be_printed';

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'hsm-redis-doctor-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}

async function write(root, file, values) {
  const target = path.join(root, file);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(
    target,
    Object.entries(values)
      .map(([key, value]) => `${key}=${value}`)
      .join('\n'),
  );
}

function client(overrides = {}) {
  const value = new EventEmitter();
  value.connect = async () => {};
  value.ping = async () => 'PONG';
  value.disconnections = 0;
  value.disconnect = () => {
    value.disconnections += 1;
  };
  return Object.assign(value, overrides);
}

async function inspect(root, options = {}) {
  const logs = [];
  const result = await runDoctor({
    root,
    environment: {},
    createClient: () => assert.fail('Unexpected Redis connection'),
    ...options,
    log: (message) => logs.push(message),
  });
  const output = logs.join('\n');
  assert.ok(
    !output.includes(PRIVATE),
    'diagnostics must not print private configuration or errors',
  );
  assert.ok(!JSON.stringify(result).includes(PRIVATE), 'results must not contain credentials');
  return { ...result, output };
}

test('help and invalid arguments do not read configuration or connect', async (t) => {
  const root = await fixture(t);
  await fs.mkdir(path.join(root, '.env'));
  const help = await inspect(root, { args: ['--help'] });
  assert.equal(help.exitCode, 0);
  assert.equal(help.connectionChecked, false);
  assert.match(help.output, /No files or Redis data are changed/u);
  const invalid = await inspect(root, { args: [PRIVATE] });
  assert.equal(invalid.exitCode, 1);
  assert.equal(invalid.connectionChecked, false);
});

test('API file precedence and process overrides select the exact connection without changing files or env', async (t) => {
  const root = await fixture(t);
  const files = [
    ['.env', { REDIS_HOST: 'root.example.test', REDIS_PORT: 6380, DATABASE_URL: PRIVATE }],
    ['.env.local', { REDIS_PORT: 6381, REDIS_DB: 1 }],
    ['apps/api/.env', { REDIS_PORT: 6382, REDIS_TLS: 'true', REDIS_PASSWORD: PRIVATE }],
    ['apps/api/.env.local', { REDIS_HOST: 'api.example.test', REDIS_PORT: 6383, REDIS_DB: 2 }],
  ];
  for (const [file, values] of files) await write(root, file, values);
  const snapshots = await Promise.all(
    files.map(([file]) => fs.readFile(path.join(root, file), 'utf8')),
  );
  const environment = Object.freeze({ REDIS_PORT: '6384', REDIS_DB: '3', REDIS_TLS: 'false' });
  let connection;
  const redis = client();
  const result = await inspect(root, {
    environment,
    createClient: (options) => {
      connection = options;
      return redis;
    },
  });
  assert.equal(result.exitCode, 0);
  assert.equal(connection.host, 'api.example.test');
  assert.equal(connection.port, 6384);
  assert.equal(connection.db, 3);
  assert.equal(connection.password, PRIVATE);
  assert.equal(connection.tls, undefined);
  assert.match(result.output, /REDIS_HOST: api.example.test; source: apps\/api\/\.env.local/u);
  assert.match(result.output, /REDIS_PORT: 6384; source: process environment/u);
  assert.match(result.output, /REDIS_PASSWORD: configured \(hidden\); source: apps\/api\/\.env\./u);
  assert.equal(redis.disconnections, 1);
  assert.deepEqual(environment, { REDIS_PORT: '6384', REDIS_DB: '3', REDIS_TLS: 'false' });
  assert.deepEqual(
    await Promise.all(files.map(([file]) => fs.readFile(path.join(root, file), 'utf8'))),
    snapshots,
  );
});

test('browser env cannot configure Redis and an empty password override stays empty', async (t) => {
  const root = await fixture(t);
  await write(root, 'apps/web/.env.local', { REDIS_HOST: PRIVATE, REDIS_PORT: 9999 });
  await write(root, '.env', { REDIS_PASSWORD: PRIVATE });
  let connection;
  const result = await inspect(root, {
    environment: { REDIS_PASSWORD: '' },
    createClient: (options) => {
      connection = options;
      return client();
    },
  });
  assert.equal(result.exitCode, 0);
  assert.equal(connection.host, 'localhost');
  assert.equal(connection.port, 6379);
  assert.equal(connection.password, undefined);
  assert.match(result.output, /REDIS_PASSWORD: not configured; source: process environment/u);
});

test('invalid connection settings are rejected without leaking values or attempting a connection', async (t) => {
  const root = await fixture(t);
  for (const values of [
    { REDIS_HOST: `redis://user:${PRIVATE}@localhost:6379` },
    { REDIS_HOST: '[::1]' },
    { REDIS_PORT: PRIVATE },
    { REDIS_PORT: '65536' },
    { REDIS_DB: '-1' },
    { REDIS_CONNECT_TIMEOUT_MS: '0' },
  ]) {
    await write(root, 'apps/api/.env.local', values);
    const result = await inspect(root);
    assert.equal(result.exitCode, 1);
    assert.equal(result.configured, false);
    assert.equal(result.connectionChecked, false);
    assert.match(result.output, /Source: apps\/api\/\.env.local/u);
  }
});

test('REDIS_URL is explicitly reported as unused without exposing its credentials', async (t) => {
  const root = await fixture(t);
  let connection;
  const result = await inspect(root, {
    environment: { REDIS_URL: `rediss://user:${PRIVATE}@ignored.example.test:6380` },
    createClient: (options) => {
      connection = options;
      return client();
    },
  });
  assert.equal(result.exitCode, 0);
  assert.equal(connection.host, 'localhost');
  assert.match(
    result.output,
    /REDIS_URL is configured \(process environment\), but the API uses REDIS_HOST/u,
  );
  assert.ok(!result.output.includes('ignored.example.test'));
});

test('private inputs stay out of public diagnostics while the selected password reaches Redis', async (t) => {
  const root = await fixture(t);
  const outputs = [];
  for (const version of ['first', 'second']) {
    for (const file of ['.env', '.env.local', 'apps/api/.env', 'apps/api/.env.local']) {
      await write(root, file, {
        REDIS_PASSWORD: `${PRIVATE}-${version}-${file}`,
        REDIS_URL: `rediss://user:${PRIVATE}-${version}@ignored.example.test:6380`,
        DATABASE_URL: `${PRIVATE}-${version}-database`,
      });
    }
    const expectedPassword = `${PRIVATE}-${version}-process`;
    const environment = Object.freeze({
      REDIS_HOST: 'public.example.test',
      REDIS_PORT: '6385',
      REDIS_DB: '4',
      REDIS_TLS: 'true',
      REDIS_CONNECT_TIMEOUT_MS: '2500',
      REDIS_PASSWORD: expectedPassword,
      REDIS_URL: `rediss://user:${PRIVATE}-${version}@another-ignored.example.test:6380`,
      JWT_ACCESS_SECRET: `${PRIVATE}-${version}-jwt`,
      get UNRELATED_SECRET() {
        return assert.fail('The diagnostic must not inspect unrelated private process settings');
      },
    });
    let connection;
    const result = await inspect(root, {
      environment,
      createClient: (options) => {
        connection = options;
        return client();
      },
    });
    assert.equal(result.exitCode, 0);
    assert.equal(connection.password, expectedPassword);
    assert.equal(connection.host, 'public.example.test');
    assert.equal(connection.port, 6385);
    assert.equal(connection.db, 4);
    assert.deepEqual(connection.tls, {});
    assert.match(result.output, /REDIS_HOST: public.example.test; source: process environment/u);
    assert.match(
      result.output,
      /REDIS_PASSWORD: configured \(hidden\); source: process environment/u,
    );
    assert.match(result.output, /REDIS_URL is configured \(process environment\)/u);
    assert.ok(!result.output.includes('ignored.example.test'));
    outputs.push(result.output);
  }
  assert.equal(
    outputs[0],
    outputs[1],
    'Only public settings and secret-presence metadata may be reported',
  );
});

test('an original DNS, TLS or authentication error survives the later generic connection close', async (t) => {
  const root = await fixture(t);
  const cases = [
    [{ code: 'ENOTFOUND', message: PRIVATE }, 'dns'],
    [{ code: 'EAI_AGAIN', message: PRIVATE }, 'dns'],
    [{ code: 'ECONNREFUSED', message: PRIVATE }, 'refused'],
    [{ code: 'CERT_HAS_EXPIRED', message: PRIVATE }, 'tls-certificate'],
    [{ code: 'ERR_SSL_WRONG_VERSION_NUMBER', message: PRIVATE }, 'tls-handshake'],
    [{ message: `WRONGPASS ${PRIVATE}` }, 'auth'],
    [{ message: `Ready check failed: NOAUTH ${PRIVATE}` }, 'auth-required'],
    [{ message: `Ready check failed: NOPERM ${PRIVATE}` }, 'permission'],
    [{ message: `Protocol error ${PRIVATE}` }, 'protocol'],
  ];
  for (const [original, issue] of cases) {
    const redis = client({
      async connect() {
        this.emit('error', original);
        throw new Error('Connection is closed.');
      },
    });
    const result = await inspect(root, { createClient: () => redis });
    assert.equal(result.issue, issue);
    assert.equal(result.exitCode, 1);
    assert.equal(redis.disconnections, 1);
  }
});

test('TLS verification stays enabled and the probe cannot inherit an unbounded connect timeout', async (t) => {
  const root = await fixture(t);
  let connection;
  const result = await inspect(root, {
    environment: { REDIS_TLS: 'yes', REDIS_CONNECT_TIMEOUT_MS: '600000' },
    createClient: (options) => {
      connection = options;
      return client();
    },
  });
  assert.equal(result.exitCode, 0);
  assert.deepEqual(connection.tls, {});
  assert.equal(connection.connectTimeout, 10000);
  assert.equal(connection.commandTimeout, undefined);
  assert.equal(connection.retryStrategy(1), null);
  assert.equal(connection.reconnectOnError(new Error(PRIVATE)), false);
  assert.match(result.output, /Connection and PING share a 10000 ms deadline/u);
});

test('hung connections and hung PINGs terminate at the deadline and disconnect exactly once', async (t) => {
  const root = await fixture(t);
  for (const phase of ['connect', 'ping']) {
    const redis = client({ [phase]: () => new Promise(() => {}) });
    const started = Date.now();
    const result = await inspect(root, {
      environment: { REDIS_CONNECT_TIMEOUT_MS: '40' },
      createClient: () => redis,
    });
    assert.equal(result.issue, 'timeout');
    assert.equal(result.exitCode, 1);
    assert.equal(redis.disconnections, 1);
    assert.ok(
      Date.now() - started < 1000,
      'a stalled Redis probe must not hang startup diagnostics',
    );
  }
});

test('unknown errors and unexpected PING replies stay private, and late errors have a listener', async (t) => {
  const root = await fixture(t);
  const throwing = client({
    async connect() {
      throw new Error(PRIVATE);
    },
    disconnect() {
      this.disconnections += 1;
      this.emit('error', new Error(PRIVATE));
    },
  });
  const failure = await inspect(root, { createClient: () => throwing });
  assert.equal(failure.issue, 'connection');
  assert.equal(throwing.disconnections, 1);
  const unexpected = client({ ping: async () => PRIVATE });
  const response = await inspect(root, { createClient: () => unexpected });
  assert.equal(response.issue, 'response');
  assert.equal(response.exitCode, 1);
  assert.equal(unexpected.disconnections, 1);
});

// Small local RESP fixture, driven by the actual installed ioredis driver.
// These tests exercise its AUTH/INFO/SELECT behavior rather than teaching a
// mock to reject in exactly the way the implementation expects.
function commandFrom(buffer) {
  const firstEnd = buffer.indexOf('\r\n');
  if (firstEnd < 0) return null;
  assert.equal(buffer[0], 42);
  const count = Number(buffer.subarray(1, firstEnd).toString());
  let offset = firstEnd + 2;
  const command = [];
  for (let i = 0; i < count; i += 1) {
    const end = buffer.indexOf('\r\n', offset);
    if (end < 0) return null;
    assert.equal(buffer[offset], 36);
    const length = Number(buffer.subarray(offset + 1, end).toString());
    if (buffer.length < end + 2 + length + 2) return null;
    command.push(buffer.subarray(end + 2, end + 2 + length).toString());
    offset = end + 2 + length + 2;
  }
  return { command, consumed: offset };
}

function realClient(options) {
  const apiRequire = createRequire(path.join(ROOT, 'apps/api/package.json'));
  const imported = apiRequire('ioredis');
  const Redis = imported.default ?? imported;
  return new Redis(options);
}

async function redisFixture(
  t,
  {
    password,
    rejectDb,
    closeOnPing = false,
    silentPing = false,
    loading = false,
    denyPing = false,
    denyInfo = false,
  } = {},
) {
  const commands = [];
  const sockets = new Set();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on('error', () => {});
    socket.on('close', () => sockets.delete(socket));
    let authenticated = !password;
    let buffer = Buffer.alloc(0);
    socket.on('data', (data) => {
      buffer = Buffer.concat([buffer, data]);
      let parsed;
      while ((parsed = commandFrom(buffer))) {
        buffer = buffer.subarray(parsed.consumed);
        const [name, ...args] = parsed.command;
        const command = name.toUpperCase();
        commands.push([command, ...args]);
        if (command === 'AUTH') {
          authenticated = args.at(-1) === password;
          socket.write(authenticated ? '+OK\r\n' : '-WRONGPASS invalid credentials\r\n');
        } else if (!authenticated) {
          socket.write('-NOAUTH Authentication required.\r\n');
        } else if (command === 'SELECT') {
          socket.write(args[0] === rejectDb ? '-ERR DB index is out of range\r\n' : '+OK\r\n');
        } else if (command === 'INFO') {
          if (denyInfo) socket.write(`-NOPERM ${PRIVATE}\r\n`);
          else {
            const info = loading
              ? 'redis_version:7.0.0\r\nloading:1\r\nloading_eta_seconds:3600\r\n'
              : 'redis_version:7.0.0\r\nloading:0\r\n';
            socket.write(`$${Buffer.byteLength(info)}\r\n${info}\r\n`);
          }
        } else if (command === 'PING') {
          if (closeOnPing) socket.destroy();
          else if (loading) socket.write(`-LOADING ${PRIVATE}\r\n`);
          else if (denyPing) socket.write(`-NOPERM ${PRIVATE}\r\n`);
          else if (!silentPing) socket.write('+PONG\r\n');
        } else {
          assert.equal(command, 'CLIENT', 'the probe must not write application data');
          socket.write('+OK\r\n');
        }
      }
    });
  });
  t.after(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise((resolve) => server.close(resolve));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const environment = {
    REDIS_HOST: '127.0.0.1',
    REDIS_PORT: String(server.address().port),
    REDIS_DB: '0',
    REDIS_PASSWORD: '',
    REDIS_TLS: 'false',
    REDIS_CONNECT_TIMEOUT_MS: '2000',
  };
  return { environment, commands, sockets };
}

test('real ioredis authenticates, selects the requested DB and receives PONG from the exact endpoint', async (t) => {
  const root = await fixture(t);
  const redis = await redisFixture(t, { password: PRIVATE });
  const result = await inspect(root, {
    environment: { ...redis.environment, REDIS_PASSWORD: PRIVATE, REDIS_DB: '2' },
    createClient: realClient,
  });
  assert.equal(result.exitCode, 0);
  assert.match(result.output, /answered PONG/u);
  assert.ok(redis.commands.some(([name]) => name === 'AUTH'));
  assert.ok(redis.commands.some(([name, db]) => name === 'SELECT' && db === '2'));
  assert.ok(redis.commands.some(([name]) => name === 'PING'));
});

test('real ioredis wrong-password and missing-password errors retain their causes after connect closes', async (t) => {
  const root = await fixture(t);
  const redis = await redisFixture(t, { password: 'expected-fixture-password' });
  for (const [password, issue] of [
    [PRIVATE, 'auth'],
    ['', 'auth-required'],
  ]) {
    const result = await inspect(root, {
      environment: { ...redis.environment, REDIS_PASSWORD: password },
      createClient: realClient,
    });
    assert.equal(result.exitCode, 1);
    assert.equal(result.issue, issue);
    assert.ok(!result.output.includes('Connection is closed'));
  }
});

test('real ioredis SELECT rejection cannot become a false PASS after a PONG on the default database', async (t) => {
  const root = await fixture(t);
  const redis = await redisFixture(t, { rejectDb: '30' });
  const result = await inspect(root, {
    environment: { ...redis.environment, REDIS_DB: '30' },
    createClient: realClient,
  });
  assert.equal(result.exitCode, 1);
  assert.equal(result.issue, 'database');
  assert.ok(redis.commands.some(([name]) => name === 'PING'));
  assert.ok(!result.output.includes('PASS Redis'));
});

test('real transport closure and an unanswered PING are failures and cannot keep the probe alive', async (t) => {
  const root = await fixture(t);
  for (const [mode, issue] of [
    ['closeOnPing', 'closed'],
    ['silentPing', 'timeout'],
  ]) {
    const redis = await redisFixture(t, { [mode]: true });
    const result = await inspect(root, {
      environment: { ...redis.environment, REDIS_CONNECT_TIMEOUT_MS: '200' },
      createClient: realClient,
    });
    assert.equal(result.exitCode, 1);
    assert.equal(result.issue, issue);
  }
});

test('real CLI reports a nonzero exit on Redis failure without printing exception or credential text', async (t) => {
  const redis = await redisFixture(t, { password: 'expected-fixture-password' });
  await assert.rejects(
    promisify(execFile)(process.execPath, [path.join(__dirname, 'redis-doctor.cjs')], {
      cwd: ROOT,
      env: {
        ...process.env,
        ...redis.environment,
        REDIS_PASSWORD: PRIVATE,
        REDIS_CONNECT_TIMEOUT_MS: '10000',
      },
      timeout: 5000,
    }),
    (error) => {
      assert.equal(error.code, 1);
      assert.match(error.stdout, /Redis rejected authentication/u);
      assert.ok(!error.stdout.includes(PRIVATE));
      assert.ok(!error.stderr.includes(PRIVATE));
      assert.ok(!error.stderr.includes('Connection is closed'));
      return true;
    },
  );
});

test('real CLI exits after LOADING or NOPERM without driver poll timers or raw stderr', async (t) => {
  for (const [options, expected] of [
    [{ loading: true }, /Redis is still loading its data/u],
    [{ denyPing: true, denyInfo: true }, /Redis denied a handshake or PING command/u],
  ]) {
    const redis = await redisFixture(t, options);
    await assert.rejects(
      promisify(execFile)(process.execPath, [path.join(__dirname, 'redis-doctor.cjs')], {
        cwd: ROOT,
        env: { ...process.env, ...redis.environment, REDIS_CONNECT_TIMEOUT_MS: '100' },
        timeout: 5000,
      }),
      (error) => {
        assert.equal(error.code, 1, 'driver loading retries must not keep the CLI alive');
        assert.match(error.stdout, expected);
        assert.ok(!error.stdout.includes(PRIVATE));
        assert.ok(!error.stderr.includes(PRIVATE));
        return true;
      },
    );
  }
});
