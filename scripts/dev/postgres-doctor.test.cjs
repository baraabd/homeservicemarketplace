'use strict';

const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const fs = require('node:fs/promises');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { promisify } = require('node:util');
const { runDoctor } = require('./postgres-doctor.cjs');

const ROOT = path.resolve(__dirname, '../..');
const PRIVATE = 'private_fixture_must_not_be_printed';
const URL = `postgresql://fixture:${PRIVATE}@127.0.0.1:5432/${PRIVATE}?schema=${PRIVATE}`;
const execFileAsync = promisify(execFile);

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'hsm-postgres-doctor-'));
  await fs.mkdir(path.join(root, 'apps/api'), { recursive: true });
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}

async function write(root, file, text) {
  const target = path.join(root, file);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, text);
}

function client(overrides = {}) {
  return {
    connected: 0,
    queried: 0,
    disconnected: 0,
    async $connect() {
      this.connected += 1;
    },
    async $queryRaw(strings, ...values) {
      this.queried += 1;
      assert.deepEqual([...strings], ['SELECT 1 AS hsm_connection_ok']);
      assert.deepEqual(values, []);
      return [{ hsm_connection_ok: 1 }];
    },
    async $disconnect() {
      this.disconnected += 1;
    },
    ...overrides,
  };
}

async function inspect(root, options = {}) {
  const logs = [];
  const result = await runDoctor({
    root,
    environment: {},
    createClient: () => assert.fail('Unexpected database connection'),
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

test('help and invalid arguments never read configuration or connect', async (t) => {
  const root = await fixture(t);
  await fs.mkdir(path.join(root, '.env'));
  const help = await inspect(root, { args: ['--help'] });
  assert.equal(help.exitCode, 0);
  assert.equal(help.connectionChecked, false);
  assert.match(help.output, /No files, schema, data or services are changed/u);
  const invalid = await inspect(root, { args: [PRIVATE] });
  assert.equal(invalid.exitCode, 1);
  assert.equal(invalid.connectionChecked, false);
});

test('API precedence selects the untouched URL and leaves files and process input unchanged', async (t) => {
  const root = await fixture(t);
  const files = [
    ['.env', 'postgresql://root:private@root.example.test:5432/root'],
    ['.env.local', 'postgresql://root:private@root-local.example.test:5433/root'],
    ['apps/api/.env', 'postgresql://api:private@api.example.test:5434/api'],
    ['apps/api/.env.local', 'postgresql://api:private@api-local.example.test:5435/api'],
  ];
  for (const [file, url] of files)
    await write(root, file, `DATABASE_URL=${url}\nDATABASE_CONNECT_TIMEOUT_MS=4000\n`);
  const before = await Promise.all(
    files.map(([file]) => fs.readFile(path.join(root, file), 'utf8')),
  );
  const url = `postgresql://user:${PRIVATE}@selected.example.test:5436/${PRIVATE}?host=${PRIVATE}&port=5437&sslmode=require&sslaccept=strict&connection_limit=3&pool_timeout=2&${PRIVATE}=hidden`;
  const environment = Object.freeze({ DATABASE_URL: url, DATABASE_CONNECT_TIMEOUT_MS: '5000' });
  const database = client();
  let received;
  const result = await inspect(root, {
    environment,
    createClient: (options) => {
      received = options;
      return database;
    },
  });
  assert.equal(result.exitCode, 0);
  assert.deepEqual(received, { datasourceUrl: url, log: [], errorFormat: 'minimal' });
  assert.match(
    result.output,
    /authority host: selected\.example\.test; port: 5436; source: process environment/u,
  );
  assert.match(result.output, /additional options: present \(hidden\)/u);
  assert.match(result.output, /host\/port query option can override the URL authority/u);
  assert.match(result.output, /5000 ms deadline/u);
  assert.deepEqual([database.connected, database.queried, database.disconnected], [1, 1, 1]);
  assert.deepEqual(environment, { DATABASE_URL: url, DATABASE_CONNECT_TIMEOUT_MS: '5000' });
  assert.deepEqual(
    await Promise.all(files.map(([file]) => fs.readFile(path.join(root, file), 'utf8'))),
    before,
  );

  let selected;
  const fromFile = await inspect(root, {
    createClient: (options) => {
      selected = options.datasourceUrl;
      return client();
    },
  });
  assert.equal(selected, files[3][1]);
  assert.match(fromFile.output, /source: apps\/api\/\.env.local/u);
});

test('only relevant API settings are read and browser configuration cannot select the database', async (t) => {
  const root = await fixture(t);
  await write(root, 'apps/web/.env.local', `DATABASE_URL=${URL}`);
  assert.equal((await inspect(root)).configured, false);
  const environment = {
    DATABASE_URL: URL,
    get UNRELATED_SECRET() {
      return assert.fail('Unrelated environment values must not be read');
    },
  };
  const result = await inspect(root, { environment, createClient: () => client() });
  assert.equal(result.exitCode, 0);
});

test('unreadable environment files fail safely before creating a client', async (t) => {
  const root = await fixture(t);
  await fs.mkdir(path.join(root, 'apps/api/.env'));
  const result = await inspect(root, { environment: { DATABASE_URL: URL } });
  assert.equal(result.configured, false);
  assert.equal(result.connectionChecked, false);
  assert.match(result.output, /environment file could not be read/u);
});

test('invalid settings fail without printing the DSN or invalid timeout', async (t) => {
  const root = await fixture(t);
  for (const environment of [
    {},
    { DATABASE_URL: '' },
    { DATABASE_URL: PRIVATE },
    { DATABASE_URL: `redis://fixture:${PRIVATE}@localhost:6379/0` },
    { DATABASE_URL: `postgresql://fixture:${PRIVATE}@localhost:99999/db` },
    { DATABASE_URL: `postgresql://fixture:${PRIVATE}@localhost/db\n` },
    { DATABASE_URL: URL, DATABASE_CONNECT_TIMEOUT_MS: PRIVATE },
    { DATABASE_URL: URL, DATABASE_CONNECT_TIMEOUT_MS: '0' },
    { DATABASE_URL: URL, DATABASE_CONNECT_TIMEOUT_MS: '2.5' },
  ]) {
    const result = await inspect(root, { environment });
    assert.equal(result.exitCode, 1);
    assert.equal(result.configured, false);
    assert.equal(result.connectionChecked, false);
  }
});

test('IPv6 authority is reported safely and TLS/pool options are not rewritten', async (t) => {
  const root = await fixture(t);
  const url = `postgres://user:${PRIVATE}@[::1]:5433/${PRIVATE}?sslmode=verify-full&sslidentity=${PRIVATE}&sslpassword=${PRIVATE}&pool_timeout=60`;
  let selected;
  const result = await inspect(root, {
    environment: { DATABASE_URL: url, DATABASE_CONNECT_TIMEOUT_MS: '60000' },
    createClient: (options) => {
      selected = options.datasourceUrl;
      return client();
    },
  });
  assert.equal(result.exitCode, 0);
  assert.equal(selected, url);
  assert.match(result.output, /authority host: \[::1\]; port: 5433/u);
  assert.match(result.output, /10000 ms deadline/u);
});

test('private credential, database, option and error changes cannot change the public diagnostic', async (t) => {
  const root = await fixture(t);
  const outputs = [];
  for (const suffix of ['first', 'second']) {
    const secret = `${PRIVATE}_${suffix}`;
    const database = client({
      async $connect() {
        throw Object.assign(new Error(`password ${secret} SQL ${secret}`), {
          errorCode: 'P1000',
          meta: { database: secret },
        });
      },
    });
    const result = await inspect(root, {
      environment: {
        DATABASE_URL: `postgresql://${secret}:${secret}@db.example.test/${secret}?schema=${secret}&${secret}=${secret}`,
      },
      createClient: () => database,
    });
    assert.equal(result.issue, 'authentication');
    assert.equal(database.disconnected, 1);
    outputs.push(result.output);
  }
  assert.equal(outputs[0], outputs[1]);
});

for (const [code, issue] of [
  ['P1000', 'authentication'],
  ['P1001', 'unavailable'],
  ['P1002', 'timeout'],
  ['P1003', 'database'],
  ['P1008', 'timeout'],
  ['P1010', 'permission'],
  ['P1011', 'tls'],
  ['P1012', 'configuration'],
  ['P1013', 'configuration'],
  ['P1017', 'closed'],
  ['P2024', 'pool'],
  ['P2037', 'connections'],
  ['ECONNREFUSED', 'unavailable'],
  ['ENOTFOUND', 'dns'],
  ['ECONNRESET', 'closed'],
  ['ERR_TLS_CERT_ALTNAME_INVALID', 'tls'],
  [PRIVATE, 'connection'],
]) {
  test(`driver error category ${issue} is controlled and cleanup always runs (${code === PRIVATE ? 'unknown' : code})`, async (t) => {
    const root = await fixture(t);
    for (const field of ['code', 'errorCode']) {
      const database = client({
        async $queryRaw() {
          throw { [field]: code, message: PRIVATE, meta: { secret: PRIVATE } };
        },
      });
      const result = await inspect(root, {
        environment: { DATABASE_URL: URL },
        createClient: () => database,
      });
      assert.equal(result.exitCode, 1);
      assert.equal(result.issue, issue);
      assert.equal(result.connectionChecked, true);
      assert.equal(database.disconnected, 1);
    }
  });
}

test('a connected server must return the actual probe result to pass', async (t) => {
  const root = await fixture(t);
  for (const value of [null, [], [{ hsm_connection_ok: 0 }], [{ unexpected: PRIVATE }]]) {
    const database = client({
      async $queryRaw() {
        return value;
      },
    });
    const result = await inspect(root, {
      environment: { DATABASE_URL: URL },
      createClient: () => database,
    });
    assert.equal(result.issue, 'response');
    assert.equal(database.disconnected, 1);
  }
});

test('a hanging connection times out, disconnects, and cannot issue a late query', async (t) => {
  const root = await fixture(t);
  let release;
  const database = client({
    $connect: () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  });
  const result = await inspect(root, {
    environment: { DATABASE_URL: URL, DATABASE_CONNECT_TIMEOUT_MS: '10' },
    createClient: () => database,
  });
  assert.equal(result.issue, 'timeout');
  assert.equal(database.disconnected, 1);
  release();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(database.queried, 0);
});

test('the same deadline also bounds a hanging query and cleanup is attempted', async (t) => {
  const root = await fixture(t);
  const database = client({ $queryRaw: () => new Promise(() => {}) });
  const started = Date.now();
  const result = await inspect(root, {
    environment: { DATABASE_URL: URL, DATABASE_CONNECT_TIMEOUT_MS: '10' },
    createClient: () => database,
  });
  assert.equal(result.issue, 'timeout');
  assert.equal(database.disconnected, 1);
  assert.ok(Date.now() - started < 1500);
});

test('successful query with rejected or stuck disconnect is not reported as a clean pass', async (t) => {
  const root = await fixture(t);
  for (const disconnect of [
    async () => {
      throw new Error(PRIVATE);
    },
    () => new Promise(() => {}),
  ]) {
    const started = Date.now();
    const result = await inspect(root, {
      environment: { DATABASE_URL: URL },
      createClient: () => client({ $disconnect: disconnect }),
    });
    assert.equal(result.issue, 'cleanup');
    assert.equal(result.exitCode, 1);
    assert.ok(Date.now() - started < 2500);
  }
});

test('missing generated driver fails safely without installation or database access', async (t) => {
  const root = await fixture(t);
  const result = await inspect(root, {
    environment: { DATABASE_URL: URL },
    createClient: undefined,
  });
  assert.equal(result.issue, 'driver');
  assert.equal(result.connectionChecked, false);
  assert.deepEqual(await fs.readdir(root), ['apps']);
});

test('isolated CLI suppresses all driver output and exits despite leftover driver handles', async (t) => {
  const root = await fixture(t);
  await write(
    root,
    'packages/database/generated/prisma/index.js',
    `
    console.log('${PRIVATE} stdout');
    console.error('${PRIVATE} stderr');
    module.exports.PrismaClient = class {
      constructor(options) {
        if (options.datasourceUrl !== '${URL}') throw new Error('${PRIVATE} URL was changed');
        if (process.env.DATABASE_URL || process.env.HSM_UNRELATED_TEST_SECRET || process.env.HSM_TEST_ROOT || process.env.NODE_OPTIONS)
          throw new Error('${PRIVATE} unrelated environment inherited');
        setInterval(() => {}, 60000);
      }
      async $connect() {}
      async $queryRaw() { return [{ hsm_connection_ok: 1 }]; }
      async $disconnect() {}
    };
  `,
  );
  const result = await execFileAsync(
    process.execPath,
    [
      '-e',
      `require(process.env.HSM_DOCTOR_MODULE).runDoctor({root:process.env.HSM_TEST_ROOT}).then(r=>{process.exitCode=r.exitCode;})`,
    ],
    {
      env: {
        ...process.env,
        HSM_TEST_ROOT: root,
        HSM_UNRELATED_TEST_SECRET: PRIVATE,
        HSM_DOCTOR_MODULE: path.join(__dirname, 'postgres-doctor.cjs'),
        DATABASE_URL: URL,
        DATABASE_CONNECT_TIMEOUT_MS: '500',
      },
      timeout: 5000,
    },
  );
  assert.match(result.stdout, /PASS PostgreSQL connected/u);
  assert.equal(result.stderr, '');
  assert.ok(!result.stdout.includes(PRIVATE));
});

test('isolated worker has a hard deadline even when driver initialization blocks the event loop', async (t) => {
  const root = await fixture(t);
  await write(root, 'packages/database/generated/prisma/index.js', 'while (true) {}');
  const started = Date.now();
  const result = await inspect(root, {
    environment: { DATABASE_URL: URL, DATABASE_CONNECT_TIMEOUT_MS: '20' },
    createClient: undefined,
  });
  assert.equal(result.exitCode, 1);
  assert.equal(result.issue, 'timeout');
  assert.ok(Date.now() - started < 4000, 'only the owned child must be terminated at the deadline');
});

async function realDriver(t) {
  try {
    require.resolve(path.join(ROOT, 'packages/database/generated/prisma'));
    return true;
  } catch {
    if (process.env.HSM_REQUIRE_REAL_TESTS === '1')
      assert.fail('The real generated Prisma client is required for this test');
    t.skip(
      'Generated Prisma client is not available; run database generate to enable real-driver coverage',
    );
    return false;
  }
}

test('real Prisma driver reports a refused loopback endpoint without leaking its URL', async (t) => {
  if (!(await realDriver(t))) return;
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  const result = await inspect(ROOT, {
    environment: {
      DATABASE_URL: `postgresql://fixture:${PRIVATE}@127.0.0.1:${port}/${PRIVATE}?connect_timeout=1`,
      DATABASE_CONNECT_TIMEOUT_MS: '5000',
    },
    createClient: undefined,
  });
  assert.equal(result.issue, 'unavailable');
  assert.equal(result.connectionChecked, true);
});

test('real Prisma driver stalled during handshake is bounded and leaves no open socket', async (t) => {
  if (!(await realDriver(t))) return;
  const sockets = new Set();
  let connections = 0;
  const server = net.createServer((socket) => {
    connections += 1;
    sockets.add(socket);
    socket.on('error', () => {});
    socket.on('data', () => {});
    socket.on('close', () => sockets.delete(socket));
  });
  t.after(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise((resolve) => server.close(resolve));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const started = Date.now();
  const result = await inspect(ROOT, {
    environment: {
      DATABASE_URL: `postgresql://fixture:${PRIVATE}@127.0.0.1:${port}/${PRIVATE}?connect_timeout=60&pool_timeout=60`,
      DATABASE_CONNECT_TIMEOUT_MS: '1000',
    },
    createClient: undefined,
  });
  assert.equal(result.issue, 'timeout');
  assert.ok(connections > 0, 'the real engine must have opened the fixture socket');
  assert.ok(Date.now() - started < 5000);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(sockets.size, 0, 'the diagnostic cannot leave the Prisma engine connection alive');
});
