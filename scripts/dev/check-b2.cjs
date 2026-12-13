'use strict';

// Explicit live check after the local API build. Only generated one-pixel
// fixtures are accepted. No user paths, object names or upload URLs are inputs.
const { randomBytes, randomUUID } = require('node:crypto');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { createRequire } = require('node:module');
const os = require('node:os');
const path = require('node:path');
const { ROOT } = require('../runtime/toolchain.cjs');
const { nativeApiEnvironment } = require('./start-api.cjs');
const { validatedApiPort } = require('./api-endpoint.cjs');
const { assertLocalDevelopmentTarget } = require('./review-runtime.cjs');

const CONTENT_TYPE = 'image/png';
const PREFIXES = ['avatars', 'requests', 'portfolio-staging', 'verification'];

async function checkEnvironment(root, environment) {
  const values = await nativeApiEnvironment(root, environment);
  assertLocalDevelopmentTarget(values);
  if (values.STORAGE_DRIVER !== 'b2') throw new Error('B2 is not selected');
  return { ...values, PUBLIC_API_URL: `http://localhost:${validatedApiPort(values.PORT)}` };
}

async function makeFixtures(sharp) {
  const images = await Promise.all(
    [0, 255].map((r) =>
      sharp({ create: { width: 1, height: 1, channels: 3, background: { r, g: 0, b: 0 } } })
        .png({ compressionLevel: 0 })
        .toBuffer(),
    ),
  );
  if (images[0].length !== images[1].length || images[0].equals(images[1])) throw new Error();
  return images;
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

async function main() {
  let step = 'local development settings. Check STORAGE_DRIVER=b2 and the local DATABASE_URL';
  let client, media, evidence;
  try {
    if (process.argv.length !== 2)
      throw new ProbeFailed('usage. Run node scripts/dev/check-b2.cjs without arguments');
    const values = await checkEnvironment(ROOT, process.env);
    step = 'API build. Build the API and generate Prisma Client first';
    const requireApi = createRequire(path.join(ROOT, 'apps/api/package.json'));
    const { PrismaClient } = requireApi('@homeservicemarketplace/database');
    const { validateEnv } = requireApi('./dist/config/env.validation.js');
    const { B2StorageAdapter, B2RestrictedStorageAdapter } = requireApi(
      './dist/infrastructure/storage/b2-storage.adapter.js',
    );
    const images = await makeFixtures(requireApi('sharp'));
    step = 'API configuration. Verify the private bucket settings and scoped application key';
    const settings = validateEnv(values);
    const config = { get: (name) => settings[name] };
    step = 'local PostgreSQL connection or B2 migration';
    client = new PrismaClient({ datasourceUrl: settings.DATABASE_URL, log: [] });
    await client.b2ObjectVersion.findUnique({
      where: { keyHash: randomBytes(32).toString('hex') },
    });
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
    throw error instanceof ProbeFailed ? error : new ProbeFailed(step);
  } finally {
    media?.close();
    evidence?.close();
    await client?.$disconnect();
  }
}

module.exports = { checkEnvironment, checkStorage, makeFixtures };
if (require.main === module) {
  main().catch((error) => {
    console.error(
      'FAIL B2 check during ' + (error instanceof ProbeFailed ? error.message : 'shutdown'),
    );
    process.exitCode = 1;
  });
}
