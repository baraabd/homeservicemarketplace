import fsPromises, { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { checkMountedUploadRoots, diagnoseStorage } from './storage-doctor';
import { ensureLocalRootMarker } from './storage-root';

describe('read-only local storage diagnosis', () => {
  let directory: string;
  const config = (values: Record<string, unknown>) => ({ get: (key: string) => values[key] });
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'hsm-storage-doctor-'));
  });
  afterEach(async () => {
    jest.restoreAllMocks();
    await rm(directory, { force: true, recursive: true });
  });

  it('checks both fresh upload mounts and detects a denied or mislabelled volume without modifying it', async () => {
    const roots = { public: join(directory, 'media'), restricted: join(directory, 'private') };
    const check = () => checkMountedUploadRoots(roots, new AbortController().signal);
    await mkdir(roots.public);
    await expect(check()).rejects.toMatchObject({ code: 'ENOENT' });
    await mkdir(roots.restricted);
    await check();
    expect(await readdir(roots.public)).toEqual([]);
    expect(await readdir(roots.restricted)).toEqual([]);
    jest
      .spyOn(fsPromises, 'access')
      .mockRejectedValueOnce(Object.assign(new Error('denied'), { code: 'EACCES' }));
    await expect(check()).rejects.toMatchObject({ code: 'EACCES' });
    await check();
    await ensureLocalRootMarker(roots.restricted, 'public');
    await expect(check()).rejects.toThrow('storage-root-namespace-mismatch');
  });

  it('recognizes portable roots and reports only their non-secret identities', async () => {
    const publicRoot = join(directory, 'media');
    const restrictedRoot = join(directory, 'private');
    const marker = await ensureLocalRootMarker(publicRoot, 'public');
    await ensureLocalRootMarker(restrictedRoot, 'restricted');
    const report = await diagnoseStorage(
      config({
        LOCAL_STORAGE_DIR: publicRoot,
        RESTRICTED_STORAGE_DIR: restrictedRoot,
        JWT_ACCESS_SECRET: 'do-not-include-this-value',
      }),
    );
    expect(report.healthy).toBe(true);
    expect(report.namespaces[0]).toMatchObject({
      rootId: marker.rootId,
      marker: 'verified',
      rootSource: 'configured',
      configuredRelative: false,
    });
    expect(JSON.stringify(report)).not.toContain(directory);
    expect(JSON.stringify(report)).not.toContain('do-not-include-this-value');
  });

  it('reports an ambiguous workspace root without creating, deleting or choosing either one', async () => {
    const publicRoot = join(directory, '.media-uploads');
    const legacyRoot = join(directory, 'apps', 'api', '.media-uploads');
    await mkdir(legacyRoot, { recursive: true });
    await mkdir(publicRoot);
    await writeFile(join(publicRoot, 'retained-image.png'), 'canonical-image');
    await writeFile(join(legacyRoot, 'retained-image.png'), 'legacy-image');
    await writeFile(
      join(directory, 'package.json'),
      JSON.stringify({ name: 'homeservicemarketplace' }),
    );
    await writeFile(join(directory, 'pnpm-workspace.yaml'), 'packages:\n  - apps/*\n');
    jest.spyOn(process, 'cwd').mockReturnValue(join(directory, 'apps', 'api'));
    const report = await diagnoseStorage(config({}));
    expect(report.namespaces[0]).toMatchObject({
      marker: 'unverifiable',
      outcome: 'misconfigured',
      reason: 'ambiguous-default-roots',
    });
    expect(report.namespaces[1]).toMatchObject({
      marker: 'absent',
      rootSource: 'workspace-default',
    });
    expect(await readdir(publicRoot)).toEqual(['retained-image.png']);
    expect(await readdir(legacyRoot)).toEqual(['retained-image.png']);
    expect(await readFile(join(publicRoot, 'retained-image.png'), 'utf8')).toBe('canonical-image');
    expect(await readFile(join(legacyRoot, 'retained-image.png'), 'utf8')).toBe('legacy-image');
    expect(JSON.stringify(report)).not.toContain(directory);
  });

  it('diagnoses two empty directories as an unprovisioned canonical root without writing anything', async () => {
    const apiDirectory = join(directory, 'apps', 'api');
    const publicRoot = join(directory, '.media-uploads');
    const legacyRoot = join(apiDirectory, '.media-uploads');
    await mkdir(legacyRoot, { recursive: true });
    await mkdir(publicRoot);
    await writeFile(
      join(directory, 'package.json'),
      JSON.stringify({ name: 'homeservicemarketplace' }),
    );
    await writeFile(join(directory, 'pnpm-workspace.yaml'), 'packages:\n  - apps/*\n');
    const before = await readdir(directory, { recursive: true });
    const cwd = jest.spyOn(process, 'cwd');
    for (const launchDirectory of [directory, apiDirectory]) {
      cwd.mockReturnValue(launchDirectory);
      const report = await diagnoseStorage(config({}));
      expect(report.healthy).toBe(false);
      expect(report.namespaces).toEqual(
        ['public', 'restricted'].map((namespace) => ({
          namespace,
          driver: 'local',
          rootSource: 'workspace-default',
          marker: 'absent',
          rootId: null,
        })),
      );
      expect(JSON.stringify(report)).not.toContain(directory);
    }
    expect(await readdir(publicRoot)).toEqual([]);
    expect(await readdir(legacyRoot)).toEqual([]);
    expect(await readdir(directory, { recursive: true })).toEqual(before);
  });

  it('distinguishes a configured file from an absent root and never provisions either', async () => {
    const file = join(directory, 'file');
    await writeFile(file, 'not-a-storage-directory');
    const report = await diagnoseStorage(
      config({ LOCAL_STORAGE_DIR: file, RESTRICTED_STORAGE_DIR: join(directory, 'absent') }),
    );
    expect(report.namespaces[0]).toMatchObject({
      marker: 'unverifiable',
      outcome: 'misconfigured',
      reason: 'not-a-directory',
    });
    expect(report.namespaces[1]).toMatchObject({ marker: 'absent' });
    expect(await readdir(directory)).toEqual(['file']);
  });

  it('reports namespace mismatch without rewriting the existing marker', async () => {
    const marker = await ensureLocalRootMarker(directory, 'restricted');
    const report = await diagnoseStorage(
      config({ LOCAL_STORAGE_DIR: directory, RESTRICTED_STORAGE_DIR: directory }),
    );
    expect(report.healthy).toBe(false);
    expect(report.namespaces[0]).toMatchObject({ marker: 'mismatch', rootId: null });
    expect(report.namespaces[1]).toMatchObject({ marker: 'verified', rootId: marker.rootId });
  });

  it('flags explicit relative configuration so operators can pin the intended absolute root', async () => {
    jest.spyOn(process, 'cwd').mockReturnValue(directory);
    const report = await diagnoseStorage(
      config({ LOCAL_STORAGE_DIR: 'media', RESTRICTED_STORAGE_DIR: 'private' }),
    );
    expect(
      report.namespaces.every(
        (item) => item.configuredRelative === true && item.marker === 'absent',
      ),
    ).toBe(true);
    expect(await readdir(directory)).toEqual([]);
  });
});
