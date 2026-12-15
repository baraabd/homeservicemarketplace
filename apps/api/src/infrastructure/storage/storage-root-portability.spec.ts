import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalDiskRestrictedStorageAdapter } from './local-disk-restricted-storage.adapter';
import { RestrictedObjectAlreadyExistsError } from './restricted-object-storage.port';

import {
  LOCAL_STORAGE_ROOT_MARKER_DIRECTORY,
  STORAGE_ROOT_MARKER_KEY,
  StorageRootMismatchError,
  buildStorageRootMarker,
  ensureLocalRootMarker,
  readLocalRootMarker,
} from './storage-root';

// Cloud-synced Windows folders and some mounted development volumes reject
// hard links even though ordinary file creation and renames are supported.
jest.mock('node:fs/promises', () => ({
  ...jest.requireActual('node:fs/promises'),
  readFile: jest.fn(jest.requireActual('node:fs/promises').readFile),
  rm: jest.fn(jest.requireActual('node:fs/promises').rm),
  copyFile: jest.fn(jest.requireActual('node:fs/promises').copyFile),
  rename: jest.fn(jest.requireActual('node:fs/promises').rename),
  link: jest.fn(async () => {
    throw Object.assign(new Error('unsupported-volume'), { code: 'ENOTSUP' });
  }),
}));

describe('portable local root provisioning', () => {
  let root: string;
  beforeEach(async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'hsm-root-portable-'));
  });
  afterEach(async () => {
    jest.restoreAllMocks();
    await fs.rm(root, { recursive: true, force: true });
  });

  it('provisions without hard-link support and leaves only a complete marker', async () => {
    const marker = await ensureLocalRootMarker(root, 'public');
    expect(await readLocalRootMarker(root)).toEqual(marker);
    expect(await fs.readdir(root)).toEqual([LOCAL_STORAGE_ROOT_MARKER_DIRECTORY]);
  });

  it.each(['EPERM', 'EBUSY'])('recovers from a transient %s publishing a marker', async (code) => {
    jest.mocked(fs.rename).mockRejectedValueOnce(Object.assign(new Error('busy'), { code }));
    const marker = await ensureLocalRootMarker(root, 'public');
    expect(await readLocalRootMarker(root)).toEqual(marker);
    expect(await fs.readdir(root)).toEqual([LOCAL_STORAGE_ROOT_MARKER_DIRECTORY]);
  });

  it.each(['ENOTSUP', 'EPERM', 'EXDEV'])(
    'atomically publishes and erases private identity documents when hard links fail with %s',
    async (code) => {
      const storage = new LocalDiskRestrictedStorageAdapter({ get: () => root } as never);
      const key = 'verification/owner/image.png';
      const buffers = [Buffer.from('first image'), Buffer.from('second image')];
      const put = async (bytes: Buffer, index: number) => {
        const sourcePath = join(root, String(index));
        await fs.writeFile(sourcePath, bytes);
        return storage.putObjectFromFile({
          key,
          sourcePath,
          sizeBytes: bytes.length,
          contentType: 'image/png',
        });
      };
      const failure = Object.assign(new Error('unsupported-volume'), { code });
      jest.mocked(fs.link).mockRejectedValueOnce(failure).mockRejectedValueOnce(failure);
      const results = await Promise.allSettled(buffers.map(put));
      expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
      expect(results.find((result) => result.status === 'rejected')).toMatchObject({
        reason: expect.any(RestrictedObjectAlreadyExistsError),
      });
      const winner = buffers[results.findIndex((result) => result.status === 'fulfilled')];
      expect(await storage.head(key)).toEqual({ sizeBytes: winner.length });
      const chunks: Buffer[] = [];
      for await (const chunk of await storage.openReadStream(key)) chunks.push(Buffer.from(chunk));
      expect(Buffer.concat(chunks)).toEqual(winner);
      expect(await fs.readdir(join(root, 'verification', 'owner'))).toEqual(['image.png']);
      expect(await storage.eraseObject(key)).toMatchObject({ verifiedAbsent: true });
      expect(await storage.head(key)).toBeNull();
      expect(await fs.readdir(join(root, 'verification', 'owner'))).toEqual([]);
    },
  );

  it('survives a temporary camera-file lock and does not report a false failure after publication', async () => {
    const storage = new LocalDiskRestrictedStorageAdapter({ get: () => root } as never);
    const key = 'verification/owner/photo.png';
    const sourcePath = join(root, 'temporary');
    await ensureLocalRootMarker(root, 'restricted');
    await fs.writeFile(sourcePath, 'original');
    jest
      .mocked(fs.copyFile)
      .mockRejectedValueOnce(Object.assign(new Error('busy'), { code: 'EBUSY' }));
    const realRm = jest.requireActual<typeof fs>('node:fs/promises').rm;
    const cleanup = jest.spyOn(fs, 'rm').mockImplementation(async (path, options) => {
      if (path === sourcePath) throw Object.assign(new Error('temporary lock'), { code: 'EPERM' });
      return realRm(path, options);
    });
    try {
      await storage.putObjectFromFile({ key, sourcePath, sizeBytes: 8, contentType: 'image/png' });
      expect(await storage.head(key)).toEqual({ sizeBytes: 8 });
      expect(jest.mocked(fs.copyFile)).toHaveBeenCalledTimes(2);
      expect(cleanup.mock.calls.filter(([path]) => path === sourcePath)).toHaveLength(4);
      expect(await fs.readFile(join(root, key, '.content'), 'utf8')).toBe('original');
    } finally {
      cleanup.mockImplementation(realRm);
    }
  });

  it('does not replace legacy flat files on a non-linking volume', async () => {
    const storage = new LocalDiskRestrictedStorageAdapter({ get: () => root } as never);
    const key = 'verification/owner/image.png';
    await fs.mkdir(join(root, 'verification', 'owner'), { recursive: true });
    await fs.writeFile(join(root, key), 'legacy bytes');
    const sourcePath = join(root, 'new');
    await fs.writeFile(sourcePath, 'new bytes');
    await ensureLocalRootMarker(root, 'restricted');
    jest.mocked(fs.rename).mockClear();
    await expect(
      storage.putObjectFromFile({
        key,
        sourcePath,
        sizeBytes: 9,
        contentType: 'image/png',
      }),
    ).rejects.toBeInstanceOf(RestrictedObjectAlreadyExistsError);
    expect(fs.rename).not.toHaveBeenCalled();
    expect(await fs.readFile(join(root, key), 'utf8')).toBe('legacy bytes');
    expect(await fs.readFile(sourcePath, 'utf8')).toBe('new bytes');
  });

  it('gives concurrent creators one durable identity on a volume without hard links', async () => {
    const markers = await Promise.all(
      Array.from({ length: 16 }, () => ensureLocalRootMarker(root, 'public')),
    );
    expect(new Set(markers.map((marker) => marker.rootId)).size).toBe(1);
    expect(await readLocalRootMarker(root)).toEqual(markers[0]);
    expect(await fs.readdir(root)).toEqual([LOCAL_STORAGE_ROOT_MARKER_DIRECTORY]);
  });

  it('does not let concurrent public and restricted writers share a root', async () => {
    const outcomes = await Promise.allSettled([
      ensureLocalRootMarker(root, 'public'),
      ensureLocalRootMarker(root, 'restricted'),
    ]);
    expect(outcomes.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(outcomes.filter((result) => result.status === 'rejected')).toHaveLength(1);
    const rejection = outcomes.find((result) => result.status === 'rejected');
    expect(rejection?.status === 'rejected' && rejection.reason).toBeInstanceOf(
      StorageRootMismatchError,
    );
  });

  it('accepts a complete marker published between the missing read and directory check', async () => {
    const marker = buildStorageRootMarker('public');
    const absent = () => Object.assign(new Error('missing-before-publication'), { code: 'ENOENT' });
    jest
      .mocked(fs.readFile)
      .mockRejectedValueOnce(absent()) // No legacy marker.
      .mockImplementationOnce(async () => {
        // The competing publisher completes while this reader's old ENOENT
        // result is in flight. Its next stat will see the complete directory.
        const directory = join(root, LOCAL_STORAGE_ROOT_MARKER_DIRECTORY);
        await fs.mkdir(directory);
        await fs.writeFile(join(directory, STORAGE_ROOT_MARKER_KEY), JSON.stringify(marker));
        throw absent();
      });
    await expect(readLocalRootMarker(root)).resolves.toEqual(marker);
    await expect(ensureLocalRootMarker(root, 'public')).resolves.toEqual(marker);
  });

  it('keeps an existing legacy marker and its root identity unchanged', async () => {
    const legacy = buildStorageRootMarker('public');
    const text = JSON.stringify(legacy);
    await fs.writeFile(join(root, STORAGE_ROOT_MARKER_KEY), text);
    expect(await ensureLocalRootMarker(root, 'public')).toEqual(legacy);
    expect(await fs.readFile(join(root, STORAGE_ROOT_MARKER_KEY), 'utf8')).toBe(text);
    expect(await fs.readdir(root)).toEqual([STORAGE_ROOT_MARKER_KEY]);
  });

  it('refuses corrupted or conflicting marker identities instead of replacing them', async () => {
    await ensureLocalRootMarker(root, 'public');
    await fs.writeFile(
      join(root, STORAGE_ROOT_MARKER_KEY),
      JSON.stringify(buildStorageRootMarker('restricted')),
    );
    await expect(ensureLocalRootMarker(root, 'public')).rejects.toThrow(StorageRootMismatchError);
    await fs.rm(join(root, STORAGE_ROOT_MARKER_KEY));
    await fs.writeFile(
      join(root, LOCAL_STORAGE_ROOT_MARKER_DIRECTORY, STORAGE_ROOT_MARKER_KEY),
      'broken-json',
    );
    await expect(ensureLocalRootMarker(root, 'public')).rejects.toThrow(StorageRootMismatchError);
  });

  it('refuses an incomplete marker directory and ignores abandoned temporary directories', async () => {
    const abandoned = join(root, '.hsm-storage-root-stage-abandoned');
    await fs.mkdir(abandoned);
    await fs.writeFile(join(abandoned, STORAGE_ROOT_MARKER_KEY), 'incomplete');
    const marker = await ensureLocalRootMarker(root, 'public');
    expect(await readLocalRootMarker(root)).toEqual(marker);
    await fs.rm(join(root, LOCAL_STORAGE_ROOT_MARKER_DIRECTORY, STORAGE_ROOT_MARKER_KEY));
    await expect(readLocalRootMarker(root)).rejects.toThrow(StorageRootMismatchError);
  });

  it('propagates a real publication permission failure and permits a later retry', async () => {
    jest
      .mocked(fs.rename)
      .mockRejectedValueOnce(Object.assign(new Error('blocked'), { code: 'EACCES' }));
    await expect(ensureLocalRootMarker(root, 'public')).rejects.toMatchObject({ code: 'EACCES' });
    expect(await readLocalRootMarker(root)).toBeNull();
    expect(await fs.readdir(root)).toEqual([]);
    await expect(ensureLocalRootMarker(root, 'public')).resolves.toMatchObject({
      namespace: 'public',
    });
  });
});
