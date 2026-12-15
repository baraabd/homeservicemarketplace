'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');
const { spawnSync } = require('node:child_process');
const {
  checkAccess,
  checkEnvironment,
  checkStorage,
  loadRuntime,
  makeFixtures,
} = require('./check-b2.cjs');

const local = {
  DATABASE_URL: 'postgresql://localhost:5432/fixture',
  STORAGE_DRIVER: 'b2',
  PORT: '4015',
};
const origin = 'http://localhost:4015';
const privateFixture = 'private-fixture-must-never-be-printed';

test('access-only check validates the scoped key and privacy and always closes the client', async () => {
  for (const denied of [true, false]) {
    const calls = [];
    const session = { client: { destroy: () => calls.push('close') } };
    const result = checkAccess(local, {
      connectB2: async (config) => {
        assert.equal(config, local);
        calls.push('authorize');
        return session;
      },
      assertB2Private: async (connection) => {
        assert.equal(connection, session);
        calls.push('privacy');
        if (denied) throw new Error('B2_BUCKET_PUBLIC');
      },
    });
    if (denied) await assert.rejects(result, /B2_BUCKET_PUBLIC/u);
    else await result;
    assert.deepEqual(calls, ['authorize', 'privacy', 'close']);
  }
});

test('preflight identifies the exact missing build stage without leaking module errors', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'hsm b2 build '));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  async function write(name, code) {
    const file = path.join(root, name);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, code);
  }
  function fails(stage) {
    assert.throws(
      () => loadRuntime(root),
      (err) => {
        assert.ok(err.message.startsWith(stage));
        assert.match(err.message, /pnpm b2:prepare/u);
        assert.ok(!err.message.includes(privateFixture));
        assert.ok(!err.message.includes(root));
        return true;
      },
    );
  }
  fails('Prisma Client generation');
  await write(
    'packages/database/generated/prisma/index.js',
    'exports.PrismaClient = class {}; exports.Prisma = { ModelName: {} };',
  );
  fails('Prisma Client schema');
  const client = require(path.join(root, 'packages/database/generated/prisma'));
  client.Prisma.ModelName.B2ObjectVersion = 'B2ObjectVersion';
  fails('contracts build');
  await write('packages/contracts/dist/index.js', 'module.exports = {};');
  fails('API configuration build');
  await write('apps/api/dist/config/env.validation.js', 'exports.validateEnv = () => {};');
  const adapter = 'apps/api/dist/infrastructure/storage/b2-storage.adapter.js';
  await write(adapter, 'throw new Error("' + privateFixture + '");');
  fails('B2 adapter build');
  await write(
    adapter,
    'exports.B2StorageAdapter = class {}; exports.B2RestrictedStorageAdapter = class {};',
  );
  assert.equal(loadRuntime(root).PrismaClient, client.PrismaClient);
});

test('the replay probe uses distinct, equal-length one-pixel PNGs', () => {
  const [first, second] = makeFixtures();
  assert.notDeepEqual(first, second);
  assert.equal(first.length, second.length);
  for (const png of [first, second]) {
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.equal(png.readUInt32BE(16), 1);
    assert.equal(png.readUInt32BE(20), 1);
  }
});

test('live check selects B2 and a native development database before any network call', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'hsm-b2-gate-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, 'apps/api'), { recursive: true });
  await fs.writeFile(
    path.join(root, 'apps/api/.env.local'),
    'STORAGE_DRIVER=b2\nPUBLIC_API_URL=https://stale.example.test\n',
  );
  const environment = await checkEnvironment(root, {
    PORT: local.PORT,
    DATABASE_URL: local.DATABASE_URL,
  });
  assert.equal(environment.PUBLIC_API_URL, origin);
  assert.equal(
    (await checkEnvironment(root, { ...local, STORAGE_DRIVER: 'local' })).STORAGE_DRIVER,
    'b2',
  );
  for (const override of [
    { NODE_ENV: 'production' },
    { APP_ENV: 'staging' },
    { NODE_ENV: 'test' },
    { DATABASE_URL: 'postgresql://db.example.test/other' },
    { DATABASE_URL: 'postgresql://localhost/app?host=db.example.test' },
  ])
    await assert.rejects(checkEnvironment(root, { ...local, ...override }));
});

test('probe accepts no external key or filename and never logs an offending argument', () => {
  const result = spawnSync(
    process.execPath,
    [path.join(__dirname, 'check-b2.cjs'), privateFixture],
    { encoding: 'utf8' },
  );
  assert.equal(result.status, 1);
  assert.match(result.stderr, /without arguments/u);
  assert.ok(!(result.stdout + result.stderr).includes(privateFixture));
});

function fixture() {
  const stored = new Map();
  const removed = [];
  const paths = [];
  const logs = [];
  const read = async (key) => Readable.from([stored.get(key)]);
  const head = async (key) => (stored.has(key) ? { sizeBytes: stored.get(key).length } : null);
  const erase = async (key) => {
    stored.delete(key);
    removed.push(key);
  };
  const media = {
    presignUpload: async ({ key }) => ({
      uploadUrl: origin + '/v1/media/uploads/' + key + '?sig=fixture&exp=60',
      fileUrl: origin + '/v1/media/files/' + key,
    }),
    acceptUpload: async ({ key, body }) => {
      if (stored.has(key)) throw Object.assign(new Error(privateFixture), { code: 'EEXIST' });
      stored.set(key, body);
    },
    readObjectStream: read,
    readObjectHead: head,
    deleteObject: erase,
  };
  const evidence = {
    reserveObject: async (key) => assert.ok(key.startsWith('verification/')),
    putObjectFromFile: async ({ key, sourcePath }) => {
      paths.push(sourcePath);
      if (stored.has(key))
        throw Object.assign(new Error(privateFixture), {
          name: 'RestrictedObjectAlreadyExistsError',
        });
      stored.set(key, await fs.readFile(sourcePath));
    },
    head,
    openReadStream: read,
    eraseObject: async (key) => {
      await erase(key);
      return { scope: 'PRIMARY_OBJECT_AND_VERSIONS', verifiedAbsent: true };
    },
  };
  const run = () =>
    checkStorage({
      media,
      evidence,
      origin,
      images: [Buffer.from('abc'), Buffer.from('xyz')],
      log: (entry) => logs.push(entry),
    });
  return { run, media, evidence, stored, removed, logs, paths };
}

test('probe exercises all local adapter contracts and retires only its own four keys', async () => {
  const f = fixture();
  f.stored.set('unrelated', Buffer.from('untouched'));
  await f.run();
  assert.deepEqual(
    f.removed.map((key) => key.split('/')[0]),
    ['avatars', 'requests', 'portfolio-staging', 'verification'],
  );
  assert.deepEqual([...f.stored.keys()], ['unrelated']);
  assert.equal(f.logs.length, 4);
  assert.equal(f.paths.length, 2);
  for (const filename of f.paths) await assert.rejects(fs.stat(filename), { code: 'ENOENT' });
  assert.ok(f.removed.every((key) => !f.logs.join('').includes(key)));
});

test('wrong bytes, generic upload failure and a missing erasure receipt all fail safely', async () => {
  const f = fixture();
  f.media.readObjectStream = async () => Readable.from([Buffer.from('xyz')]);
  await assert.rejects(f.run(), { message: 'avatars read' });
  assert.equal(f.stored.size, 0);

  const g = fixture();
  g.media.acceptUpload = async () => {
    throw new Error(privateFixture);
  };
  await assert.rejects(g.run(), { message: 'avatars write' });
  assert.equal(g.removed.length, 1);

  const h = fixture();
  h.evidence.eraseObject = async () => ({ verifiedAbsent: false });
  await assert.rejects(h.run(), /verification cleanup/u);
  for (const filename of h.paths) await assert.rejects(fs.stat(filename), { code: 'ENOENT' });
});

test('first write collision never deletes a prior object and accepted replay fails the check', async () => {
  const f = fixture();
  f.media.acceptUpload = async () => {
    throw Object.assign(new Error(privateFixture), { code: 'EEXIST' });
  };
  await assert.rejects(f.run(), { message: 'avatars write' });
  assert.equal(f.removed.length, 0);

  const g = fixture();
  g.media.acceptUpload = async ({ key, body }) => g.stored.set(key, body);
  await assert.rejects(g.run(), { message: 'avatars replay refusal' });
  assert.equal(g.stored.size, 0);
});
