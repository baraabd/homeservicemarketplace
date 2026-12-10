'use strict';

// Requires a REAL NGINX executable and Linux process/network facilities.
// The backend is an inert signed-request fixture; it never opens /data and is
// not the R20 MinIO binary or an approved hosted artifact. Missing NGINX fails.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const net = require('node:net');
const { spawn, spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');

const GUARD = path.resolve(__dirname, '../../../infra/production/storage/minio/guard');
const UNSIGNED = 'STREAMING-UNSIGNED-PAYLOAD-TRAILER';
const NGINX = process.env.HSM_MINIO_TEST_NGINX || '/usr/sbin/nginx';
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');

// Synthetic SigV4 request verification exercises Host, path/query, signed
// headers and payload preservation. It does not certify real MinIO auth.
function signature(method, rawUrl, headers) {
  const { createHash, createHmac } = require('node:crypto');
  const sha = (data) => createHash('sha256').update(data).digest('hex');
  const hmac = (key, data) => createHmac('sha256', key).update(data).digest();
  const encode = (value) =>
    encodeURIComponent(value).replace(
      /[!'()*]/gu,
      (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase(),
    );
  const index = rawUrl.indexOf('?');
  const pathname = index === -1 ? rawUrl : rawUrl.slice(0, index);
  const query = index === -1 ? '' : rawUrl.slice(index + 1);
  const canonicalQuery = [...new URLSearchParams(query)]
    .map(([key, value]) => [encode(key), encode(value)])
    .sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]))
    .map(([key, value]) => key + '=' + value)
    .join('&');
  const names = ['host', 'x-amz-content-sha256', 'x-amz-date'];
  const canonicalHeaders = names.map((name) => name + ':' + headers[name].trim() + '\n').join('');
  const canonicalRequest = [
    method,
    pathname,
    canonicalQuery,
    canonicalHeaders,
    names.join(';'),
    headers['x-amz-content-sha256'],
  ].join('\n');
  const date = headers['x-amz-date'].slice(0, 8);
  const scope = date + '/us-east-1/s3/aws4_request';
  const signingKey = hmac(
    hmac(hmac(hmac('AWS4synthetic-test-secret', date), 'us-east-1'), 's3'),
    'aws4_request',
  );
  const value = hmac(
    signingKey,
    ['AWS4-HMAC-SHA256', headers['x-amz-date'], scope, sha(canonicalRequest)].join('\n'),
  ).toString('hex');
  return `AWS4-HMAC-SHA256 Credential=synthetic-test-access/${scope}, SignedHeaders=${names.join(';')}, Signature=${value}`;
}

function fixtureMain() {
  const http = require('node:http');
  const fs = require('node:fs');
  const path = require('node:path');
  const { createHash } = require('node:crypto');
  const args = process.argv.slice(2);
  const address = args[args.indexOf('--address') + 1];
  const consoleAddress = args[args.indexOf('--console-address') + 1];
  if (
    address !== '127.0.0.1:19000' ||
    consoleAddress !== '127.0.0.1:19001' ||
    process.env.MINIO_BROWSER !== 'off'
  )
    process.exit(91);
  const directory = process.env.HSM_MINIO_FIXTURE_DIR;
  const server = http.createServer((request, response) => {
    const bytes = [];
    request.on('data', (part) => bytes.push(part));
    request.on('end', () => {
      if (request.url === '/minio/health/ready') {
        response.end('ready');
        return;
      }
      const body = Buffer.concat(bytes);
      const payload = createHash('sha256').update(body).digest('hex');
      // The boundary assertion needs only the number of upstream requests.
      // Never persist request-controlled paths, headers or payloads, even in
      // this disposable fixture. Signed-byte checks stay in memory below.
      fs.appendFileSync(path.join(directory, 'requests.jsonl'), '{"received":true}\n');
      let accepted;
      try {
        accepted =
          request.headers.authorization === signature(request.method, request.url, request.headers);
        if (/^[a-f0-9]{64}$/u.test(request.headers['x-amz-content-sha256']))
          accepted &&= payload === request.headers['x-amz-content-sha256'];
      } catch {
        accepted = false;
      }
      response.statusCode = accepted ? 200 : 401;
      response.setHeader('content-type', 'application/json');
      response.end(
        JSON.stringify({
          url: request.url,
          host: request.headers.host,
          payload,
          contentHash: request.headers['x-amz-content-sha256'],
        }),
      );
    });
  });
  const consoleServer = http.createServer((_, response) => response.end('synthetic console'));
  server.listen(19000, '127.0.0.1', () => {
    consoleServer.listen(19001, '127.0.0.1', () => {
      fs.writeFileSync(
        path.join(directory, 'backend.json'),
        JSON.stringify({ pid: process.pid, address, consoleAddress, args }),
      );
    });
  });
  process.on('SIGTERM', () => server.close(() => consoleServer.close(() => process.exit(0))));
}

async function request({
  method = 'GET',
  url = '/minio/health/ready',
  headers = {},
  body = '',
  hostname = '127.0.0.1',
} = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { hostname, port: 9000, method, path: url, headers, agent: false },
      (res) => {
        const parts = [];
        res.on('data', (part) => parts.push(part));
        res.on('end', () =>
          resolve({ status: res.statusCode, body: Buffer.concat(parts).toString() }),
        );
      },
    );
    req.setTimeout(1500, () => req.destroy(new Error('fixture request timed out')));
    req.on('error', reject);
    req.end(body);
  });
}
function signed({
  method = 'PUT',
  url = '/bucket/test.txt',
  body = 'signed object bytes',
  contentHash = hash(body),
} = {}) {
  const headers = {
    host: 'storage.example.test:9000',
    'x-amz-content-sha256': contentHash,
    'x-amz-date': '20261210T120000Z',
  };
  headers.authorization = signature(method, url, headers);
  return { method, url, body, headers };
}
async function waitFor(check, timeout = 5000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await check()) return;
    await delay(25);
  }
  assert.fail('guard fixture condition did not become true');
}
function canConnect(host, port) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    const finish = (result) => {
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(500, () => finish(false));
    socket.on('error', () => finish(false));
    socket.on('connect', () => finish(true));
  });
}

async function processIdentity(pid) {
  try {
    const stat = await fsp.readFile(`/proc/${pid}/stat`, 'utf8');
    const fields = stat
      .slice(stat.lastIndexOf(')') + 2)
      .trim()
      .split(/\s+/u);
    return {
      pid,
      state: fields[0],
      parent: Number(fields[1]),
      group: Number(fields[2]),
      session: Number(fields[3]),
      started: fields[19],
    };
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ESRCH') return null;
    throw error;
  }
}
async function childPids(pid) {
  try {
    return (await fsp.readFile(`/proc/${pid}/task/${pid}/children`, 'utf8'))
      .trim()
      .split(/\s+/u)
      .filter(Boolean)
      .map(Number);
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ESRCH') return [];
    throw error;
  }
}

async function launch(t, { tamper = false, extraArgs = [], env = {} } = {}) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'hsm-minio-ingress-test-'));
  await Promise.all(
    ['nginx.conf', 'start.sh'].map((name) =>
      fsp.copyFile(path.join(GUARD, name), path.join(dir, name)),
    ),
  );
  await fsp.writeFile(
    path.join(dir, 'minio'),
    `#!${process.execPath}\n'use strict';\n${signature.toString()}\n(${fixtureMain.toString()})();\n`,
    { mode: 0o755 },
  );
  await fsp.symlink(NGINX, path.join(dir, 'nginx'));
  await fsp.symlink('/usr/bin/setsid', path.join(dir, 'setsid'));
  const manifest = await Promise.all(
    ['minio', 'nginx', 'setsid', 'nginx.conf', 'start.sh'].map(
      async (name) => `${hash(await fsp.readFile(path.join(dir, name)))}  ${name}\n`,
    ),
  );
  await fsp.writeFile(path.join(dir, 'bundle.sha256'), manifest.join(''));
  if (tamper)
    await fsp.appendFile(path.join(dir, 'nginx.conf'), '\n# changed after checksum binding\n');
  const child = spawn('/bin/sh', [path.join(dir, 'start.sh'), ...extraArgs], {
    detached: true,
    env: { ...process.env, ...env, HSM_MINIO_FIXTURE_DIR: dir },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (part) => {
    output += part;
  });
  child.stderr.on('data', (part) => {
    output += part;
  });
  // Only close guarantees that inherited stdout/stderr have fully drained.
  const closed = new Promise((resolve) =>
    child.once('close', (code, signal) => resolve({ code, signal })),
  );
  const ownedGroups = new Map();
  async function rememberChildren() {
    for (const pid of await childPids(child.pid)) {
      const identity = await processIdentity(pid);
      if (
        !identity ||
        identity.parent !== child.pid ||
        identity.group !== pid ||
        identity.session !== pid
      )
        continue;
      let members = ownedGroups.get(pid);
      if (!members) {
        members = new Map();
        ownedGroups.set(pid, members);
      }
      members.set(pid, identity.started);
      // Remember workers while their parent relationship is observable. A
      // killed NGINX master cannot make these become unrelated cleanup targets.
      for (const worker of await childPids(pid)) {
        const info = await processIdentity(worker);
        if (info && info.parent === pid && info.group === pid && info.session === pid)
          members.set(worker, info.started);
      }
    }
  }
  async function signalOwnedGroups(signal) {
    for (const [group, members] of ownedGroups) {
      let ownsLiveMember = false;
      for (const [pid, started] of members) {
        const identity = await processIdentity(pid);
        if (
          identity &&
          identity.started === started &&
          identity.group === group &&
          identity.session === group &&
          identity.state !== 'Z'
        ) {
          ownsLiveMember = true;
          break;
        }
      }
      // PID/start-time and observed ancestry bind cleanup to this fixture.
      // Never find targets by a process name or by who happens to own a port.
      if (ownsLiveMember) {
        try {
          process.kill(-group, signal);
        } catch (error) {
          if (error.code !== 'ESRCH') throw error;
        }
      }
    }
  }
  t.after(async () => {
    await rememberChildren();
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    await Promise.race([closed, delay(12000, undefined, { ref: false })]);
    await signalOwnedGroups('SIGKILL');
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await Promise.race([closed, delay(2000, undefined, { ref: false })]);
    await fsp.rm(dir, { recursive: true, force: true });
  });
  return {
    child,
    dir,
    closed,
    ownedChildPids: () => [...ownedGroups.keys()],
    output: () => output,
    async ready() {
      await waitFor(async () => {
        await rememberChildren();
        if (child.exitCode !== null) assert.fail('guard exited before readiness: ' + output);
        if (!fs.existsSync(path.join(dir, 'backend.json'))) return false;
        try {
          const ready = (await request()).status === 200;
          await rememberChildren();
          return ready && ownedGroups.size === 2;
        } catch {
          return false;
        }
      });
    },
    async backend() {
      return JSON.parse(await fsp.readFile(path.join(dir, 'backend.json'), 'utf8'));
    },
    async calls() {
      try {
        return (await fsp.readFile(path.join(dir, 'requests.jsonl'), 'utf8'))
          .trim()
          .split('\n')
          .filter(Boolean).length;
      } catch (error) {
        if (error.code === 'ENOENT') return 0;
        throw error;
      }
    },
  };
}

test(
  'real NGINX guard: request denial, signed forwarding, network isolation and fail-closed supervision',
  { timeout: 90000 },
  async (t) => {
    assert.equal(process.platform, 'linux', 'run this process/network suite on the Linux CI job');
    assert.notEqual(process.getuid(), 0, 'run the process fixture as a non-root user');
    assert.equal(
      path.isAbsolute(NGINX),
      true,
      'HSM_MINIO_TEST_NGINX must be an absolute executable path',
    );
    const version = spawnSync(NGINX, ['-v'], { encoding: 'utf8' });
    assert.equal(version.status, 0, 'real NGINX is required; this suite must not silently skip');
    t.diagnostic((version.stderr || version.stdout).trim());
    t.diagnostic('nginx executable sha256=' + hash(await fsp.readFile(NGINX)));
    for (const port of [9000, 19000, 19001])
      assert.equal(await canConnect('127.0.0.1', port), false, 'fixture ports must be unused');

    await t.test(
      'rejects every unsigned-trailer variant before any upstream request and preserves legitimate signed bytes',
      async (t) => {
        const instance = await launch(t, {
          env: {
            MINIO_ADDRESS: ':9000',
            MINIO_CONSOLE_ADDRESS: ':9001',
            MINIO_BROWSER: 'on',
            MINIO_CONFIG_ENV_FILE: '/does-not-exist',
            MINIO_OPTS: '--address :9000',
          },
        });
        await instance.ready();
        const cases = [
          {
            method: 'PUT',
            url: '/bucket/object',
            headers: {
              'X-Amz-Content-Sha256': UNSIGNED,
              'X-Amz-Meta-Snowball-Auto-Extract': 'true',
            },
          },
          {
            method: 'PUT',
            url: '/bucket/object?X-Amz-Credential=synthetic%2Fscope',
            headers: { 'x-amz-content-sha256': UNSIGNED },
          },
          {
            method: 'PUT',
            url: '/bucket/a%2Fb%3Fpart?%58-Amz-Credential=synthetic%2Fscope&uploadId=one&partNumber=1',
            headers: { 'x-amz-content-sha256': UNSIGNED },
          },
          {
            method: 'POST',
            url: '/bucket//%2E%2E/object',
            headers: { 'x-amz-content-sha256': UNSIGNED.toLowerCase() },
          },
          {
            method: 'GET',
            url: '/minio/health/ready',
            headers: { 'x-amz-content-sha256': UNSIGNED },
          },
          { method: 'HEAD', url: '/', headers: { 'x-amz-content-sha256': UNSIGNED } },
          {
            method: 'DELETE',
            url: '/bucket/object',
            headers: { 'x-amz-content-sha256': UNSIGNED },
          },
          {
            method: 'OPTIONS',
            url: '/bucket/object',
            headers: { 'x-amz-content-sha256': UNSIGNED },
          },
          { method: 'PUT', headers: { 'x-amz-content-sha256': ['UNSIGNED-PAYLOAD', UNSIGNED] } },
          { method: 'PUT', headers: { 'x-amz-content-sha256': [UNSIGNED, 'UNSIGNED-PAYLOAD'] } },
          { method: 'PUT', headers: { 'x-amz-content-sha256': `UNSIGNED-PAYLOAD, ${UNSIGNED}` } },
          { method: 'PUT', headers: { 'x-amz-content-sha256': `  ${UNSIGNED}\t` } },
          { method: 'PUT', hostname: '::1', headers: { 'x-amz-content-sha256': UNSIGNED } },
        ];
        for (const input of cases) {
          const before = await instance.calls();
          assert.equal((await request(input)).status, 403, JSON.stringify(input));
          assert.equal(await instance.calls(), before, 'a denied request must never reach MinIO');
        }
        const ordinary = signed({
          url: '/bucket/a%2Fb%20file.txt?versionId=x%2By%2Fz&partNumber=1',
          body: 'payload\u0000with\r\nraw bytes',
        });
        const forwarded = await request(ordinary);
        assert.equal(forwarded.status, 200);
        const observed = JSON.parse(forwarded.body);
        assert.equal(observed.url, ordinary.url);
        assert.equal(observed.host, ordinary.headers.host);
        assert.equal(observed.payload, hash(ordinary.body));
        const signedTrailer = signed({ contentHash: 'STREAMING-AWS4-HMAC-SHA256-PAYLOAD-TRAILER' });
        assert.equal(
          (await request(signedTrailer)).status,
          200,
          'the signed marker remains permitted',
        );
        assert.equal(
          (await request({ method: 'PUT', url: '/bucket/object', body: 'unsigned ordinary bytes' }))
            .status,
          401,
          'upstream auth errors are preserved',
        );

        const privateAddress = Object.values(os.networkInterfaces())
          .flat()
          .find((item) => item && !item.internal && item.family === 'IPv4')?.address;
        assert.ok(
          privateAddress,
          'an actual non-loopback interface is required for the bypass test',
        );
        assert.equal(
          (await request({ hostname: privateAddress })).status,
          200,
          'the guarded listener is reachable privately',
        );
        for (const port of [19000, 19001, 9001])
          assert.equal(
            await canConnect(privateAddress, port),
            false,
            'the backend/console must not be directly reachable',
          );
        assert.equal(await canConnect('127.0.0.1', 19000), true);
        assert.equal(await canConnect('127.0.0.1', 19001), true);
        instance.child.kill('SIGTERM');
        assert.deepEqual(await instance.closed, { code: 143, signal: null });
        for (const port of [9000, 19000, 19001])
          assert.equal(
            await canConnect('127.0.0.1', port),
            false,
            'TERM must remove every fixture listener',
          );
      },
    );

    await t.test('bundle tampering and command overrides fail before MinIO starts', async (t) => {
      const tampered = await launch(t, { tamper: true });
      assert.equal((await tampered.closed).code, 1);
      assert.match(tampered.output(), /BUNDLE_IDENTITY_MISMATCH/u);
      assert.equal(fs.existsSync(path.join(tampered.dir, 'backend.json')), false);
      const override = await launch(t, { extraArgs: ['--address', ':9000'] });
      assert.equal((await override.closed).code, 1);
      assert.match(override.output(), /COMMAND_OVERRIDE_REFUSED/u);
      assert.equal(fs.existsSync(path.join(override.dir, 'backend.json')), false);
    });

    for (const target of ['minio', 'nginx']) {
      await t.test(
        `a dead ${target} child closes both services and fails the supervisor`,
        async (t) => {
          const instance = await launch(t);
          await instance.ready();
          const minioPid = (await instance.backend()).pid;
          const pid =
            target === 'minio'
              ? minioPid
              : instance.ownedChildPids().find((child) => child !== minioPid);
          assert.ok(pid, 'the actual owned child must be located');
          assert.ok(
            instance.ownedChildPids().includes(pid),
            'only an observed fixture child can be killed',
          );
          process.kill(pid, 'SIGKILL');
          assert.equal((await instance.closed).code, 1);
          assert.match(instance.output(), /CHILD_EXITED/u);
          for (const port of [9000, 19000, 19001])
            await waitFor(async () => !(await canConnect('127.0.0.1', port)));
        },
      );
    }
  },
);
