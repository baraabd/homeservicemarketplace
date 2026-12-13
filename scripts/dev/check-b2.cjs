'use strict';

// Explicit live check after the local API build. Only generated one-pixel
// fixtures are accepted. No user paths, object names or upload URLs are inputs.
const { randomBytes, randomUUID } = require('node:crypto');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { ROOT } = require('../runtime/toolchain.cjs');
const { nativeApiEnvironment } = require('./start-api.cjs');
const { validatedApiPort } = require('./api-endpoint.cjs');
const { assertLocalDevelopmentTarget } = require('./review-runtime.cjs');
const { checkDatabase, DatabaseProblem } = require('./b2-database.cjs');

const CONTENT_TYPE = 'image/png';
const PREFIXES = ['avatars', 'requests', 'portfolio-staging', 'verification'];

async function checkEnvironment(root, environment) {
  const values = await nativeApiEnvironment(root, environment);
  assertLocalDevelopmentTarget(values);
  if (values.STORAGE_DRIVER !== 'b2') throw new Error('B2 is not selected');
  return { ...values, PUBLIC_API_URL: `http://localhost:${validatedApiPort(values.PORT)}` };
}

function makeFixtures() {
  // Two equally sized, different one-pixel PNGs. The storage probe needs
  // known bytes, so it can run independently of native image codecs.
  return [
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAD0lEQVQIHQEEAPv/AAAAAAAEAAEvUrSNAAAAAElFTkSuQmCC',
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAD0lEQVQIHQEEAPv/AP8AAAMBAQDHBpJvAAAAAElFTkSuQmCC',
  ].map((png) => Buffer.from(png, 'base64'));
}

async function verifyBytes(stream, original) {
  let offset = 0;
  for await (const chunk of stream) {
    if (!original.subarray(offset, offset + chunk.length).equals(chunk)) throw new Error();
    offset += chunk.length;
  }
  if (offset !== original.length) throw new Error();
}

async function mediaOperations(media, origin, key, images) {
  const input = { key, contentType: CONTENT_TYPE, sizeBytes: images[0].length };
  const grant = await media.presignUpload(input);
  const url = new URL(grant.uploadUrl);
  const local = new URL(origin).origin;
  if (
    url.origin !== local ||
    url.pathname !== '/v1/media/uploads/' + key ||
    grant.fileUrl !== local + '/v1/media/files/' + key
  )
    throw new Error();
  return {
    write: (index) =>
      media.acceptUpload({
        ...input,
        sig: url.searchParams.get('sig'),
        exp: Number(url.searchParams.get('exp')),
        actualContentType: CONTENT_TYPE,
        body: images[index],
      }),
    duplicate: (error) => error?.code === 'EEXIST',
    read: () => media.readObjectStream(key),
    head: () => media.readObjectHead(key, 12),
    erase: () => media.deleteObject(key),
  };
}

async function evidenceOperations(evidence, key, images, directory) {
  await evidence.reserveObject(key);
  const sizeBytes = images[0].length;
  return {
    write: async (index) => {
      const sourcePath = path.join(directory, `probe-${index}.png`);
      await fs.writeFile(sourcePath, images[index], { flag: 'wx', mode: 0o600 });
      await evidence.putObjectFromFile({ key, sourcePath, sizeBytes, contentType: CONTENT_TYPE });
    },
    duplicate: (error) => error?.name === 'RestrictedObjectAlreadyExistsError',
    read: () => evidence.openReadStream(key, { sizeBytes }),
    head: () => evidence.head(key),
    erase: async () => {
      const receipt = await evidence.eraseObject(key);
      if (receipt?.scope !== 'PRIMARY_OBJECT_AND_VERSIONS' || receipt.verifiedAbsent !== true)
        throw new Error();
    },
  };
}

async function probe(operations, original) {
  let phase = 'write';
  let cleanup = true;
  try {
    await operations.write(0);
    phase = 'metadata';
    if ((await operations.head())?.sizeBytes !== original.length) throw new Error();
    phase = 'read';
    await verifyBytes(await operations.read(), original);
    phase = 'replay refusal';
    await assert.rejects(operations.write(1), operations.duplicate);
    phase = 'read after replay';
    await verifyBytes(await operations.read(), original);
  } catch (error) {
    // Even a UUID collision must never delete someone else's data.
    if (phase === 'write' && operations.duplicate(error)) cleanup = false;
    return phase;
  } finally {
    if (cleanup) {
      await operations.erase();
      assert.equal(await operations.head(), null);
    }
  }
  return null;
}

async function checkStorage({ media, evidence, origin, images, log }) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'hsm-b2-check-'));
  try {
    for (const prefix of PREFIXES) {
      const key = `${prefix}/${randomBytes(12).toString('hex')}/${randomUUID()}.png`;
      const operations =
        prefix === 'verification'
          ? await evidenceOperations(evidence, key, images, directory)
          : await mediaOperations(media, origin, key, images);
      let failure;
      try {
        failure = await probe(operations, images[0]);
      } catch {
        throw new ProbeFailed(`${prefix} cleanup. A synthetic image may remain in B2`);
      }
      if (failure) throw new ProbeFailed(`${prefix} ${failure}`);
      log(`PASS ${prefix} write, read, replay refusal and cleanup`);
    }
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
}

class ProbeFailed extends Error {}

// Read the key scope and bucket policy without constructing a database client
// or writing test objects. Use exactly the same boundary as the server.
async function checkAccess(config, { connectB2, assertB2Private }) {
  const session = await connectB2(config);
  try {
    await assertB2Private(session);
  } finally {
    session.client.destroy();
  }
}

// Load only the generated client, like postgres-doctor.cjs. The workspace
// database barrel also constructs a default client and imports seed tooling.
function loadRuntime(root) {
  let stage = 'Prisma Client generation';
  try {
    const { Prisma, PrismaClient } = require(path.join(root, 'packages/database/generated/prisma'));
    if (typeof PrismaClient !== 'function') throw new Error();
    stage = 'Prisma Client schema (missing B2ObjectVersion)';
    if (!Prisma?.ModelName?.B2ObjectVersion) throw new Error();
    stage = 'contracts build';
    require.resolve(path.join(root, 'packages/contracts/dist/index.js'));
    const api = path.join(root, 'apps/api/dist');
    stage = 'API configuration build (env.validation.js)';
    const { validateEnv } = require(path.join(api, 'config/env.validation.js'));
    if (typeof validateEnv !== 'function') throw new Error();
    stage = 'B2 adapter build (b2-storage.adapter.js)';
    const { B2StorageAdapter, B2RestrictedStorageAdapter } = require(
      path.join(api, 'infrastructure/storage/b2-storage.adapter.js'),
    );
    if (typeof B2StorageAdapter !== 'function' || typeof B2RestrictedStorageAdapter !== 'function')
      throw new Error();
    return { PrismaClient, validateEnv, B2StorageAdapter, B2RestrictedStorageAdapter };
  } catch {
    throw new ProbeFailed(stage + '. Stop the API and Prisma Studio, then run pnpm b2:prepare');
  }
}

async function main() {
  let step = 'local development settings. Check STORAGE_DRIVER=b2 and the local DATABASE_URL';
  let client, media, evidence, explainAccess;
  try {
    const mode = process.argv[2];
    if (
      process.argv.length > 3 ||
      ![undefined, '--local', '--database', '--migrate', '--access'].includes(mode)
    )
      throw new ProbeFailed(
        'usage. Run node scripts/dev/check-b2.cjs without arguments or with --local, --database, --migrate or --access',
      );
    if (mode === '--local') {
      loadRuntime(ROOT);
      console.log(
        'PASS B2 local build. Prisma Client and API modules loaded. No database or B2 requests.',
      );
      return;
    }
    const values = await checkEnvironment(ROOT, process.env);
    if (mode === '--access' || mode === undefined) {
      step = 'API storage build. Run pnpm --filter @homeservicemarketplace/api build';
      const storage = path.join(ROOT, 'apps/api/dist/infrastructure/storage');
      explainAccess = require(path.join(storage, 'b2-access-error.js')).b2AccessDiagnostic;
      if (
        ['B2_KEY_ID', 'B2_APPLICATION_KEY', 'B2_BUCKET'].some(
          (name) => process.env[name] !== undefined,
        )
      )
        console.log('INFO Shell B2 settings take precedence over local environment files.');
      if (mode === '--access') {
        const access = require(path.join(storage, 'b2-connection.js'));
        step = 'B2 access check';
        await checkAccess({ get: (name) => values[name] }, access);
        console.log(
          'PASS B2 key scope, file permissions and private bucket policy. No files written.',
        );
        return;
      }
    }
    const { PrismaClient, validateEnv, B2StorageAdapter, B2RestrictedStorageAdapter } =
      loadRuntime(ROOT);
    step = 'Prisma Client startup. Check local PostgreSQL configuration';
    client = new PrismaClient({ datasourceUrl: values.DATABASE_URL, log: [] });
    await checkDatabase(client, values, { apply: mode === '--migrate' });
    if (mode === '--database' || mode === '--migrate') return;
    const images = makeFixtures();
    step = 'API configuration. Verify the private bucket settings and scoped application key';
    const settings = validateEnv(values);
    const config = { get: (name) => settings[name] };
    step = 'B2 preparation. Verify connectivity, bucket privacy and application key permissions';
    media = new B2StorageAdapter(config, client);
    evidence = new B2RestrictedStorageAdapter(config, client);
    await checkStorage({
      media,
      evidence,
      origin: settings.PUBLIC_API_URL,
      images,
      log: console.log,
    });
  } catch (error) {
    // Only controlled stages reach the console. SDK and database errors can
    // contain signed URLs, credentials, private paths or object coordinates.
    if (error instanceof DatabaseProblem) throw new ProbeFailed(error.message);
    const reason = explainAccess?.(error);
    if (reason) throw new ProbeFailed(reason);
    throw error instanceof ProbeFailed ? error : new ProbeFailed(step);
  } finally {
    media?.close();
    evidence?.close();
    await client?.$disconnect();
  }
}

module.exports = { checkEnvironment, checkStorage, makeFixtures, loadRuntime, checkAccess };
if (require.main === module) {
  main().catch((error) => {
    console.error(
      'FAIL B2 check during ' + (error instanceof ProbeFailed ? error.message : 'shutdown'),
    );
    process.exitCode = 1;
  });
}
