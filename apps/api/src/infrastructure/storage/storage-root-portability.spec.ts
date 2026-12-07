import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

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
