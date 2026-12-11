'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { generateKeyPairSync, sign, createHash } = require('node:crypto');
const { validCiDatabaseTarget } = require('./ci-database.cjs');
const {
  parseArgs,
  canonical,
  guardCiEnvironment,
  readRegular,
  authorizeHosted,
  requireCanonicalGate,
  consumeApprovalNonce,
  approvedTargets,
  boundedGet,
  verifyRuntime,
  artifactFiles,
} = require('./run.cjs');
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const source = {
  head: 'a'.repeat(40),
  tree: 'b'.repeat(40),
  dirty: false,
  workingSourceSha256: 'c'.repeat(64),
  migrationsSha256: 'd'.repeat(64),
  contractsSha256: 'e'.repeat(64),
  lockSha256: 'f'.repeat(64),
};
function authority() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const now = Date.parse('2026-12-11T12:00:00Z');
  const manifest = {
    schemaVersion: 1,
    dataScope: 'DISPOSABLE_OWNED_TEST_ACCOUNTS',
    moneyScope: 'SANDBOX_SYNTHETIC_MANUAL_XTS',
    actualMailDelivery: true,
    privateInputDirectory: path.join(os.tmpdir(), 'r35-approved-inputs'),
    source,
    apiOrigin: 'https://api-r35.example.invalid',
    webOrigin: 'https://web-r35.example.invalid',
    credentialsSha256: '1'.repeat(64),
    authCookiePrefix: 'hsm_staging',
    sourceCi: {
      mode: 'PROTECTED_MERGE_PUSH',
      branch: 'develop',
      pullRequestNumber: 290,
      runId: 100,
      runAttempt: 1,
      artifactId: 200,
      summarySha256: '4'.repeat(64),
      archiveSha256: '5'.repeat(64),
    },
    webFiles: ['/index.html', '/assets/app.js'].map((path) => ({
      path,
      bytes: 10,
      sha256: '2'.repeat(64),
    })),
  };
  const payload = {
    schemaVersion: 1,
    scope: 'R35_HOSTED_ISOLATED_SYNTHETIC_LIFECYCLE',
    manifestSha256: sha(Buffer.from(JSON.stringify(manifest))),
    nonce: '3'.repeat(64),
    issuedAt: '2026-12-11T11:59:00Z',
    expiresAt: '2026-12-11T12:29:00Z',
  };
  const input = () => ({
    manifestBytes: Buffer.from(JSON.stringify(manifest)),
    approvalBytes: Buffer.from(
      JSON.stringify({
        payload,
        signature: sign(null, Buffer.from(canonical(payload)), privateKey).toString('base64'),
      }),
    ),
    keyBytes: publicKey.export({ type: 'spki', format: 'pem' }),
    trustedFingerprint: sha(publicKey.export({ type: 'spki', format: 'der' })),
    source,
    now,
  });
  const rebind = () => {
    payload.manifestSha256 = sha(Buffer.from(JSON.stringify(manifest)));
  };
  return { manifest, payload, input, rebind, now };
}
test('CLI has separate CI and explicitly authorized hosted modes', () => {
  assert.equal(parseArgs(['--ci', '--output', path.join(os.tmpdir(), 'evidence')])['--ci'], true);
});
for (const flags of [
  [],
  ['--ci', '--apply'],
  ['--ci', '--ci'],
  ['--ci', '--bypass'],
  ['--apply', '--output', path.join(os.tmpdir(), 'r35')],
  ['--ci', '--output', 'relative'],
  ['--ci', '--output', path.join(os.tmpdir(), 'r35'), '--manifest', 'ignored'],
])
  test('rejects incomplete or ambiguous CLI ' + flags.join(' '), () =>
    assert.throws(() => parseArgs(flags), /R35/u),
  );
test('canonical G3 gate runs before hosted authority and has no override', () => {
  let calls = 0;
  assert.throws(
    () =>
      requireCanonicalGate((_binary, args) => {
        calls += 1;
        assert.deepEqual(args.slice(-2), ['--ready', 'R35']);
        return { status: 1 };
      }),
    /canonical G3\/R35 readiness is blocked/u,
  );
  assert.equal(calls, 1);
  assert.throws(() => requireCanonicalGate(() => ({ status: 0, signal: 'SIGTERM' })), /blocked/u);
});
test('disposable CI requires explicit loopback database, Redis and ClamAV', () => {
  const env = {
    RUN_DB_INTEGRATION: '1',
    NODE_ENV: 'test',
    APP_ENV: 'test',
    DATABASE_URL: 'postgresql://test:test@127.0.0.1:5432/r35_ci_admin',
    REDIS_HOST: '127.0.0.1',
    REDIS_PORT: '6379',
    CLAMAV_HOST: '127.0.0.1',
    CLAMAV_PORT: '3310',
  };
  assert.doesNotThrow(() => guardCiEnvironment(env));
  for (const change of [
    { APP_ENV: 'production' },
    { DATABASE_URL: 'postgresql://test:test@remote.invalid:5432/r35_ci_admin' },
    { DATABASE_URL: 'postgresql://test:test@127.0.0.1:5432/retained_owner_data' },
    { REDIS_HOST: 'remote.invalid' },
    { CLAMAV_HOST: 'remote.invalid' },
  ])
    assert.throws(() => guardCiEnvironment({ ...env, ...change }), /R35/u);
});
test('R35 fixture accepts only the bounded pool parameters produced by the actual Jest setup', () => {
  const env = { DATABASE_URL: 'postgresql://test:test@127.0.0.1:5432/r35_ci_admin' };
  const setup = path.resolve(__dirname, '../../../apps/api/test/support/bound-db-pool.cjs');
  vm.runInNewContext(fs.readFileSync(setup, 'utf8'), { process: { env }, URL });
  assert.equal(new URL(env.DATABASE_URL).search, '?connection_limit=5&pool_timeout=20');
  assert.equal(validCiDatabaseTarget(env.DATABASE_URL, { allowBoundedPool: true }), true);
  assert.equal(validCiDatabaseTarget(env.DATABASE_URL), false);
});
test('Jest pool bounds never authorize another database, host, port or fragment', () => {
  for (const value of [
    'postgresql://test:test@remote.invalid:5432/r35_ci_admin',
    'postgresql://test:test@127.0.0.1:5432/retained_owner_data',
    'postgresql://test:test@127.0.0.1/r35_ci_admin',
    'postgresql://test:test@127.0.0.1:0/r35_ci_admin',
    'postgresql://127.0.0.1:5432/r35_ci_admin',
  ])
    assert.equal(
      validCiDatabaseTarget(value + '?connection_limit=5&pool_timeout=20', {
        allowBoundedPool: true,
      }),
      false,
    );
  assert.equal(
    validCiDatabaseTarget(
      'postgresql://test:test@127.0.0.1:5432/r35_ci_admin?connection_limit=5&pool_timeout=20#override',
      { allowBoundedPool: true },
    ),
    false,
  );
});
for (const query of [
  '?host=remote.invalid',
  '?hostaddr=192.0.2.1',
  '?schema=private',
  '?options=-csearch_path%3Dprivate',
  '?connection_limit=50&pool_timeout=20',
  '?connection_limit=5&pool_timeout=0',
  '?connection_limit=5',
  '?pool_timeout=20',
  '?connection_limit=5&pool_timeout=20&host=remote.invalid',
  '?connection_limit=5&connection_limit=5&pool_timeout=20',
  '?connection_limit=5&pool_timeout=20&pool_timeout=20',
])
  test(
    'bounded R35 pool support still rejects target or ambiguous parameter override ' + query,
    () => {
      assert.equal(
        validCiDatabaseTarget('postgresql://test:test@127.0.0.1:5432/r35_ci_admin' + query, {
          allowBoundedPool: true,
        }),
        false,
      );
    },
  );
test('valid independently signed unit approval binds exact source and target bytes', () => {
  const a = authority();
  const result = authorizeHosted(a.input());
  assert.equal(result.manifest.apiOrigin, a.manifest.apiOrigin);
  assert.equal(result.nonce, a.payload.nonce);
});
test('hosted authority rejects an approval which does not bind authentic source CI evidence', () => {
  const a = authority();
  delete a.manifest.sourceCi;
  a.rebind();
  assert.throws(() => authorizeHosted(a.input()), /source CI/u);
});
for (const prefix of [undefined, '', ' hsm_staging', 'HSM', 'hsm.staging', 'hsm;other'])
  test('hosted authority rejects an absent or ambiguous cookie prefix: ' + prefix, () => {
    const a = authority();
    a.manifest.authCookiePrefix = prefix;
    a.rebind();
    assert.throws(() => authorizeHosted(a.input()), /cookie prefix/u);
  });
for (const [label, mutate] of [
  [
    'expired approval',
    (a) => {
      a.payload.expiresAt = '2026-12-11T11:59:30Z';
    },
  ],
  [
    'future approval',
    (a) => {
      a.payload.issuedAt = '2026-12-11T12:01:00Z';
    },
  ],
  [
    'unbounded authority window',
    (a) => {
      a.payload.expiresAt = '2026-12-12T12:00:00Z';
    },
  ],
  [
    'missing nonce',
    (a) => {
      delete a.payload.nonce;
    },
  ],
  [
    'wrong operational scope',
    (a) => {
      a.payload.scope = 'PRODUCTION_ADMIN';
    },
  ],
  [
    'production data scope',
    (a) => {
      a.manifest.dataScope = 'RETAINED_DATA';
      a.rebind();
    },
  ],
  [
    'live money scope',
    (a) => {
      a.manifest.moneyScope = 'LIVE';
      a.rebind();
    },
  ],
  [
    'invented OTP source',
    (a) => {
      a.manifest.actualMailDelivery = false;
      a.rebind();
    },
  ],
  [
    'HTTP hosted origin',
    (a) => {
      a.manifest.apiOrigin = 'http://api.example.invalid';
      a.rebind();
    },
  ],
  [
    'credentials in URL',
    (a) => {
      a.manifest.apiOrigin = 'https://secret@api.example.invalid';
      a.rebind();
    },
  ],
  [
    'path traversal in asset',
    (a) => {
      a.manifest.webFiles[1].path = '/../private.js';
      a.rebind();
    },
  ],
  [
    'missing scripts',
    (a) => {
      a.manifest.webFiles.pop();
      a.rebind();
    },
  ],
  [
    'tampered source',
    (a) => {
      a.manifest.source = { ...source, head: '0'.repeat(40) };
      a.rebind();
    },
  ],
  [
    'unbound target bytes',
    (a) => {
      a.manifest.apiOrigin = 'https://changed.example.invalid';
    },
  ],
])
  test('hosted authority rejects ' + label, () => {
    const a = authority();
    mutate(a);
    assert.throws(() => authorizeHosted(a.input()), /R35/u);
  });
test('approval cannot supply its own trusted key or unsigned payload', () => {
  const a = authority();
  const input = a.input();
  input.trustedFingerprint = '0'.repeat(64);
  assert.throws(() => authorizeHosted(input), /trusted key/u);
  const tampered = a.input();
  const envelope = JSON.parse(tampered.approvalBytes);
  envelope.payload.nonce = 'f'.repeat(64);
  tampered.approvalBytes = Buffer.from(JSON.stringify(envelope));
  assert.throws(() => authorizeHosted(tampered), /signature/u);
});
test('regular inputs reject directories, oversize files and symlinks', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'r35-control-'));
  try {
    const file = path.join(directory, 'file.json');
    fs.writeFileSync(file, '{}');
    assert.equal(readRegular(file).toString(), '{}');
    assert.throws(() => readRegular(directory), /regular/u);
    assert.throws(() => readRegular(file, { max: 1 }), /regular/u);
    const link = path.join(directory, 'link.json');
    fs.symlinkSync(file, link);
    assert.throws(() => readRegular(link));
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
test('bounded HTTP refuses redirects, declared oversize and streamed oversize', async () => {
  await assert.rejects(
    boundedGet('https://unit.invalid', {
      request: async () =>
        new Response('', { status: 302, headers: { location: 'https://elsewhere.invalid' } }),
    }),
    /redirected/u,
  );
  await assert.rejects(
    boundedGet('https://unit.invalid', { maximum: 3, request: async () => new Response('1234') }),
    /exceeds/u,
  );
  await assert.rejects(
    boundedGet('https://unit.invalid', {
      maximum: 3,
      request: async () => new Response('1', { headers: { 'content-length': '4' } }),
    }),
    /exceeds/u,
  );
});
test('runtime identity compares actual API dependencies and served entry/chunk bytes', async () => {
  const api = 'https://api.example.invalid';
  const web = 'https://web.example.invalid';
  const entry = Buffer.from('<script type="module" src="/assets/app.js"></script>');
  const script = Buffer.from('const api = "' + api + '";');
  const files = [
    ['/index.html', entry],
    ['/assets/app.js', script],
  ].map(([path, bytes]) => ({ path, bytes: bytes.length, sha256: sha(bytes) }));
  const responses = new Map([
    [api + '/health/live', JSON.stringify({ status: 'ok', sourceSha: source.head })],
    [
      api + '/health/ready',
      JSON.stringify({
        ready: true,
        dependencies: [
          { name: 'postgres', status: 'up' },
          { name: 'redis', status: 'up' },
        ],
      }),
    ],
    [web + '/index.html', entry],
    [web + '/assets/app.js', script],
  ]);
  const request = async (url) => new Response(responses.get(url));
  assert.equal((await verifyRuntime(api, web, files, source, request)).api.sourceSha, source.head);
  responses.set(web + '/assets/app.js', Buffer.from('changed'));
  await assert.rejects(verifyRuntime(api, web, files, source, request), /artifact/u);
  responses.set(web + '/assets/app.js', script);
  responses.set(api + '/health/live', JSON.stringify({ status: 'ok', sourceSha: '0'.repeat(40) }));
  await assert.rejects(verifyRuntime(api, web, files, source, request), /source/u);
});
test('artifact enumeration hashes actual entry, JavaScript and CSS, without uploading screenshots', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'r35-artifacts-'));
  try {
    fs.mkdirSync(path.join(directory, 'assets'));
    fs.writeFileSync(path.join(directory, 'index.html'), 'entry');
    fs.writeFileSync(path.join(directory, 'assets', 'app.js'), 'script');
    fs.writeFileSync(path.join(directory, 'assets', 'app.css'), 'css');
    fs.writeFileSync(path.join(directory, 'sensitive.png'), 'not uploaded');
    const files = await artifactFiles(directory);
    assert.equal(files.length, 3);
    assert(files.every((file) => !file.path.endsWith('.png')));
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('approved nonce consumption is single use within its signed persistent directory', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'r35-nonce-'));
  try {
    const authorization = {
      manifest: { privateInputDirectory: await fs.promises.realpath(directory) },
      nonce: 'a'.repeat(64),
    };
    await consumeApprovalNonce(authorization, directory);
    await assert.rejects(consumeApprovalNonce(authorization, directory), { code: 'EEXIST' });
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
test('concurrent attempts cannot consume the same signed persistent nonce twice', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'r35-nonce-race-'));
  try {
    const authorization = {
      manifest: { privateInputDirectory: await fs.promises.realpath(directory) },
      nonce: 'b'.repeat(64),
    };
    const attempts = await Promise.allSettled([
      consumeApprovalNonce(authorization, directory),
      consumeApprovalNonce(authorization, directory),
    ]);
    assert.equal(attempts.filter((attempt) => attempt.status === 'fulfilled').length, 1);
    const failure = attempts.find((attempt) => attempt.status === 'rejected');
    assert.equal(failure.reason.code, 'EEXIST');
    assert.deepEqual(fs.readdirSync(directory), ['consumed-' + authorization.nonce]);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
test('copying credentials into a fresh directory cannot replay an approved nonce', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'r35-nonce-copy-'));
  try {
    await assert.rejects(
      consumeApprovalNonce(
        {
          manifest: { privateInputDirectory: path.join(directory, 'elsewhere') },
          nonce: 'a'.repeat(64),
        },
        directory,
      ),
      /signed persistent nonce directory/u,
    );
    assert.deepEqual(fs.readdirSync(directory), []);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

for (const [label, change] of [
  [
    'PostgreSQL host query override',
    { DATABASE_URL: 'postgresql://test:test@127.0.0.1:5432/r35_ci_admin?host=remote.invalid' },
  ],
  [
    'PostgreSQL fragment',
    { DATABASE_URL: 'postgresql://test:test@127.0.0.1:5432/r35_ci_admin#remote' },
  ],
  ['PostgreSQL missing credentials', { DATABASE_URL: 'postgresql://127.0.0.1:5432/r35_ci_admin' }],
  [
    'PostgreSQL missing explicit port',
    { DATABASE_URL: 'postgresql://test:test@127.0.0.1/r35_ci_admin' },
  ],
  ['PostgreSQL zero port', { DATABASE_URL: 'postgresql://test:test@127.0.0.1:0/r35_ci_admin' }],
  ['Redis host query override', { REDIS_URL: 'redis://127.0.0.1:6379/12?host=remote.invalid' }],
  ['Redis fragment', { REDIS_URL: 'redis://127.0.0.1:6379/12#remote' }],
  ['Redis zero port', { REDIS_URL: 'redis://127.0.0.1:0/12' }],
  ['Redis missing explicit port', { REDIS_URL: 'redis://127.0.0.1/12' }],
  ['Redis host-port overflow', { REDIS_PORT: '65536' }],
  ['ClamAV port zero', { CLAMAV_PORT: '0' }],
])
  test('isolated CI rejects ' + label, () => {
    const env = {
      RUN_DB_INTEGRATION: '1',
      NODE_ENV: 'test',
      APP_ENV: 'test',
      DATABASE_URL: 'postgresql://test:test@127.0.0.1:5432/r35_ci_admin',
      REDIS_HOST: '127.0.0.1',
      REDIS_PORT: '6379',
      CLAMAV_HOST: '127.0.0.1',
      CLAMAV_PORT: '3310',
    };
    assert.throws(() => guardCiEnvironment({ ...env, ...change }), /R35/u);
  });

for (const linkFallback of [false, true]) {
  test(
    'opened input identity rejects replacement before reading: fallback=' + linkFallback,
    (t) => {
      const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'r35-read-race-'));
      t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
      const file = path.join(directory, 'input');
      const other = path.join(directory, 'other');
      fs.writeFileSync(file, 'original');
      fs.writeFileSync(other, 'replacement');
      const input = linkFallback ? path.join(directory, 'link') : file;
      if (linkFallback) fs.symlinkSync(file, input);
      const open = fs.openSync;
      const read = fs.readSync;
      let inputFd;
      let reads = 0;
      t.mock.method(fs, 'openSync', (name, flags, ...rest) => {
        if (name !== input) return open(name, flags, ...rest);
        if (linkFallback) flags &= ~(fs.constants.O_NOFOLLOW || 0);
        inputFd = open(linkFallback ? input : other, flags, ...rest);
        return inputFd;
      });
      t.mock.method(fs, 'readSync', (fd, ...args) => {
        if (fd === inputFd) reads += 1;
        return read(fd, ...args);
      });
      assert.throws(() => readRegular(input), /regular/u);
      assert.equal(reads, 0);
      assert.throws(() => fs.fstatSync(inputFd), { code: 'EBADF' });
    },
  );
}
test('growing input is bounded and refused on the opened descriptor', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'r35-read-growth-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'input');
  fs.writeFileSync(file, 'original');
  const read = fs.readSync;
  let mutated = false;
  let requested = 0;
  t.mock.method(fs, 'readSync', (fd, buffer, offset, length, position) => {
    if (!mutated) {
      mutated = true;
      fs.appendFileSync(file, 'x'.repeat(4096));
    }
    requested += length;
    return read(fd, buffer, offset, length, position);
  });
  assert.throws(() => readRegular(file, { max: 32 }), /changed/u);
  assert(requested <= 33);
});
test('independent operator destinations must match the signed authority', () => {
  const a = authority();
  const authorization = authorizeHosted(a.input());
  const targets = { apiOrigin: a.manifest.apiOrigin, webOrigin: a.manifest.webOrigin };
  assert.deepEqual(approvedTargets(authorization, targets), targets);
  assert.throws(
    () => approvedTargets(authorization, { ...targets, webOrigin: 'https://other.invalid' }),
    /destinations/u,
  );
  assert.throws(
    () => approvedTargets(authorization, { ...targets, apiOrigin: 'http://127.0.0.1' }),
    /HTTPS/u,
  );
});
test('runtime requests follow served assets and never transmit an unreferenced private manifest path', async () => {
  const api = 'https://api.example.invalid';
  const web = 'https://web.example.invalid';
  const entry = Buffer.from('<script src="/assets/app.js"></script>');
  const script = Buffer.from('const api="' + api + '"; const dependencies=["assets/chunk.js"];');
  const chunk = Buffer.from('export const loaded=true;');
  const data = new Map([
    [api + '/health/live', JSON.stringify({ status: 'ok', sourceSha: source.head })],
    [
      api + '/health/ready',
      JSON.stringify({
        ready: true,
        dependencies: [
          { name: 'postgres', status: 'up' },
          { name: 'redis', status: 'up' },
        ],
      }),
    ],
    [web + '/index.html', entry],
    [web + '/assets/app.js', script],
    [web + '/assets/chunk.js', chunk],
  ]);
  const files = [
    ['/index.html', entry],
    ['/assets/app.js', script],
    ['/assets/chunk.js', chunk],
  ].map(([path, bytes]) => ({ path, bytes: bytes.length, sha256: sha(bytes) }));
  const requests = [];
  const request = async (url) => {
    requests.push(url);
    assert(data.has(url));
    return new Response(data.get(url));
  };
  assert.equal((await verifyRuntime(api, web, files, source, request)).web.files.length, 3);
  requests.length = 0;
  await assert.rejects(
    verifyRuntime(
      api,
      web,
      [...files, { path: '/private-unreferenced.js', bytes: 1, sha256: '0'.repeat(64) }],
      source,
      request,
    ),
    /complete approved/u,
  );
  assert(!requests.some((url) => url.includes('private-unreferenced')));
  const hostileEntry = Buffer.from('<script src="https://foreign.invalid/app.js"></script>');
  data.set(web + '/index.html', hostileEntry);
  const hostileFiles = [
    { path: '/index.html', bytes: hostileEntry.length, sha256: sha(hostileEntry) },
    files[1],
  ];
  await assert.rejects(
    verifyRuntime(api, web, hostileFiles, source, request),
    /unexpected destination/u,
  );
  assert(!requests.some((url) => url.includes('foreign.invalid')));
});

test('platform directory-open errors reject without disclosing the private filename', (t) => {
  const input = path.join(os.tmpdir(), 'private-operator-input');
  t.mock.method(fs, 'openSync', () => {
    throw Object.assign(new Error('EISDIR: open ' + input), { code: 'EISDIR' });
  });
  assert.throws(
    () => readRegular(input),
    (error) => {
      assert.match(error.message, /regular file/u);
      assert(!error.message.includes(input));
      return true;
    },
  );
});

test('evidence reads never create missing files or change existing contents and permissions', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'r35-read-only-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const missing = path.join(directory, 'missing-input.json');
  assert.throws(() => readRegular(missing), /regular file/u);
  assert.equal(fs.existsSync(missing), false);
  const input = path.join(directory, 'existing-input.json');
  fs.writeFileSync(input, '{"evidence":"unchanged"}', { mode: 0o600 });
  const descriptor = fs.openSync(
    input,
    fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0),
    0o600,
  );
  try {
    const before = fs.fstatSync(descriptor);
    assert.equal(readRegular(input).toString(), '{"evidence":"unchanged"}');
    const after = fs.fstatSync(descriptor);
    assert.equal(after.mode, before.mode);
    assert.equal(after.size, before.size);
    assert.equal(after.mtimeMs, before.mtimeMs);
    assert.equal(fs.readFileSync(descriptor, 'utf8'), '{"evidence":"unchanged"}');
  } finally {
    fs.closeSync(descriptor);
  }
});
