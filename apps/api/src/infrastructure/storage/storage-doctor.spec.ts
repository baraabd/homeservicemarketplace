import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { diagnoseStorage } from './storage-doctor';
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
    await mkdir(join(directory, 'apps', 'api', '.media-uploads'), { recursive: true });
    await mkdir(join(directory, '.media-uploads'));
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
    expect(await readdir(join(directory, '.media-uploads'))).toEqual([]);
    expect(await readdir(join(directory, 'apps', 'api', '.media-uploads'))).toEqual([]);
    expect(JSON.stringify(report)).not.toContain(directory);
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
