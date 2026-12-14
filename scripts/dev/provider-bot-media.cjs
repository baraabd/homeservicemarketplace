'use strict';

const { randomUUID } = require('node:crypto');
const { mkdtemp, readFile, writeFile, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const {
  LocalDiskStorageAdapter,
} = require('../../apps/api/dist/infrastructure/storage/local-disk-storage.adapter');
const {
  LocalDiskRestrictedStorageAdapter,
} = require('../../apps/api/dist/infrastructure/storage/local-disk-restricted-storage.adapter');
const {
  validateStoredPortfolioImage,
} = require('../../apps/api/dist/infrastructure/storage/portfolio-image-validation');
const {
  PORTFOLIO_STAGING_PREFIX,
} = require('../../apps/api/dist/infrastructure/storage/portfolio-storage-policy');
const {
  avatarOwnerRef,
  AVATAR_KEY_PREFIX,
} = require('../../apps/api/dist/modules/provider/onboarding/avatar/avatar-policy');
const {
  portfolioOwnerRef,
} = require('../../apps/api/dist/modules/provider/portfolio/portfolio-policy');
const {
  buildEvidenceKey,
  hashEvidence,
} = require('../../apps/api/dist/modules/provider/verification/media/evidence-keys');

// Only the bundled watermarked test placeholder can enter this simulated case.
const IDENTITY_SHA256 = '4c778022fa1ff68db5f39bb3c7a1697bbde29296159fe1c2ae7cdeff5a29866a';
const contentType = 'image/jpeg';

async function prepareMedia(userId, env) {
  const config = { get: (name) => env[name] };
  const photos = new LocalDiskStorageAdapter(config);
  const restricted = new LocalDiskRestrictedStorageAdapter(config);
  const uploaded = [];
  const cleanup = () => Promise.all(uploaded.map(({ store, key }) => store.deleteObject(key)));
  const assets = [];
  const galleryIds = [];

  async function savePhoto(name, prefix) {
    const bytes = await readFile(join(__dirname, 'bot-media', name));
    const key = `${prefix}/${randomUUID()}.jpg`;
    const input = { key, contentType, sizeBytes: bytes.length };
    const { uploadUrl, fileUrl } = await photos.presignUpload(input);
    const query = new URL(uploadUrl).searchParams;
    await photos.acceptUpload({
      ...input,
      body: bytes,
      actualContentType: contentType,
      sig: query.get('sig'),
      exp: Number(query.get('exp')),
    });
    uploaded.push({ store: photos, key });
    const detectedMimeType = await validateStoredPortfolioImage(photos, {
      storageKey: key,
      contentType,
      sizeBytes: bytes.length,
    });
    const id = randomUUID();
    assets.push({
      id,
      storageKey: key,
      declaredMimeType: contentType,
      detectedMimeType,
      sizeBytes: bytes.length,
      visibility: 'PUBLIC',
    });
    return { id, fileUrl };
  }

  try {
    const identity = await readFile(join(__dirname, 'bot-media', 'identity.jpg'));
    if (hashEvidence(identity) !== IDENTITY_SHA256)
      throw new Error('Unexpected test identity bytes.');
    const secret = env.JWT_ACCESS_SECRET;
    const avatar = await savePhoto(
      'avatar.jpg',
      AVATAR_KEY_PREFIX + avatarOwnerRef(userId, secret),
    );
    const prefix = PORTFOLIO_STAGING_PREFIX + portfolioOwnerRef(userId, secret);
    for (let i = 1; i <= 6; i++) galleryIds.push((await savePhoto(i + '.jpg', prefix)).id);

    const caseId = randomUUID();
    const identityId = randomUUID();
    const key = buildEvidenceKey({ caseId, assetId: identityId, detectedMime: contentType });
    // The restricted adapter moves its source. Give it a private disposable copy.
    const directory = await mkdtemp(join(tmpdir(), 'hsm-bot-'));
    try {
      const sourcePath = join(directory, 'fixture.jpg');
      await writeFile(sourcePath, identity, { mode: 0o600, flag: 'wx' });
      await restricted.putObjectFromFile({
        key,
        sourcePath,
        contentType,
        sizeBytes: identity.length,
      });
      uploaded.push({ store: restricted, key });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
    const stream = await restricted.openReadStream(key, { sizeBytes: identity.length });
    if (hashEvidence(Buffer.concat(await stream.toArray())) !== IDENTITY_SHA256)
      throw new Error('Verification test media read failed.');
    assets.push({
      id: identityId,
      storageKey: key,
      visibility: 'RESTRICTED',
      declaredMimeType: contentType,
      detectedMimeType: contentType,
      sizeBytes: identity.length,
      sha256: IDENTITY_SHA256,
      verificationCaseId: caseId,
      scanState: 'CLEAN',
      scanSignature: 'local-fixture-placeholder',
      scannedAt: new Date(),
    });
    return { avatarUrl: avatar.fileUrl, galleryIds, caseId, identityId, assets, cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
}

module.exports = { prepareMedia };
