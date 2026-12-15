import fs from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import os, { tmpdir } from 'node:os';
import { text } from 'node:stream/consumers';
import { dirname, join, sep } from 'node:path';

import type { AppConfigService } from '../../config/app-config.service';
import { LocalDiskRestrictedStorageAdapter } from './local-disk-restricted-storage.adapter';
import { LocalDiskStorageAdapter, signToken, validateKey } from './local-disk-storage.adapter';
import {
  RestrictedObjectAlreadyExistsError,
  RestrictedObjectIntegrityError,
} from './restricted-object-storage.port';
import { resolveLocalObject } from './local-storage-key';
import { StorageFaultError } from './storage-diagnostics';
import {
  STORAGE_ROOT_MARKER_KEY,
  StorageRootMismatchError,
  ensureLocalRootMarker,
  parseStorageRootMarker,
  readLocalRootMarker,
  resolveLocalRoot,
} from './storage-root';

// R20 — storage root identity. See storage-root.ts for the defect: a worker
// resolving a different root used to certify erasure of evidence it could not
// see.

function config(values: Record<string, unknown>): AppConfigService {
  return { get: (key: string) => values[key] } as unknown as AppConfigService;
}

describe('storage root identity (R20)', () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'hsm-r20-root-'));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('preserves explicit roots and uses cwd only outside a recognized workspace', () => {
    expect(resolveLocalRoot(root, '.x')).toEqual({ path: root, source: 'configured' });
    const cwd = jest.spyOn(process, 'cwd').mockReturnValue(root);
    try {
      expect(resolveLocalRoot(undefined, '.x')).toEqual({
        path: join(root, '.x'),
        source: 'cwd-default',
      });
    } finally {
      cwd.mockRestore();
    }
  });

  describe('workspace default compatibility', () => {
    let cwd: jest.SpyInstance;
    let api: string;
    beforeEach(async () => {
      api = join(root, 'apps', 'api');
      await mkdir(api, { recursive: true });
      await writeFile(
        join(root, 'package.json'),
        JSON.stringify({ name: 'homeservicemarketplace' }),
      );
      await writeFile(join(root, 'pnpm-workspace.yaml'), 'packages:\n  - apps/*\n');
      cwd = jest.spyOn(process, 'cwd').mockReturnValue(root);
    });
    afterEach(() => cwd.mockRestore());

    it('uses the same new public root from the repository and API working directories', () => {
      const fromRepository = resolveLocalRoot(undefined, '.media-uploads');
      cwd.mockReturnValue(api);
      const fromApi = resolveLocalRoot(undefined, '.media-uploads');
      expect(fromApi.path).toBe(fromRepository.path);
      expect(fromApi.path).toBe(join(root, '.media-uploads'));
      expect(fromApi.source).toBe('workspace-default');
    });

    it.each([
      ['/var/lib/hsm/media', '.media-uploads'],
      ['/var/lib/hsm/restricted', '.restricted-uploads'],
      ['/var/lib/hsm/media/', '.media-uploads'],
      [String.raw`\var\lib\hsm\restricted`, '.restricted-uploads'],
    ])('ignores a stale Docker %s path on Windows only when missing', (configured, name) => {
      const platform = jest.spyOn(os, 'platform').mockReturnValue('win32');
      const lstat = jest.spyOn(fs, 'lstatSync');
      try {
        lstat.mockImplementationOnce(() => {
          throw Object.assign(new Error('missing mount'), { code: 'ENOENT' });
        });
        expect(resolveLocalRoot(configured, name)).toEqual({
          path: join(root, name),
          source: 'workspace-default',
        });
        lstat.mockImplementationOnce(() => {
          throw Object.assign(new Error('access denied'), { code: 'EACCES' });
        });
        expect(() => resolveLocalRoot(configured, name)).toThrow(new StorageFaultError('denied'));
        expect(resolveLocalRoot(root, name)).toEqual({ path: root, source: 'configured' });
      } finally {
        lstat.mockRestore();
        platform.mockRestore();
      }
    });

    it('preserves a sole existing API-local root without moving its bytes', async () => {
      const legacy = join(api, '.media-uploads');
      await mkdir(legacy);
      await writeFile(join(legacy, 'old-image.png'), 'existing-image');
      const fromRepository = resolveLocalRoot(undefined, '.media-uploads');
      cwd.mockReturnValue(api);
      expect(resolveLocalRoot(undefined, '.media-uploads').path).toBe(legacy);
      expect(fromRepository).toEqual({ path: legacy, source: 'legacy-workspace-default' });
      expect(await readFile(join(legacy, 'old-image.png'), 'utf8')).toBe('existing-image');
    });

    it('preserves a sole empty API-local root without creating a competing store', async () => {
      const legacy = join(api, '.media-uploads');
      await mkdir(legacy);
      for (const directory of [root, api]) {
        cwd.mockReturnValue(directory);
        expect(resolveLocalRoot(undefined, '.media-uploads')).toEqual({
          path: legacy,
          source: 'legacy-workspace-default',
        });
      }
      expect(await readdir(legacy)).toEqual([]);
      await expect(readdir(join(root, '.media-uploads'))).rejects.toMatchObject({ code: 'ENOENT' });
    });

    it.each(['.media-uploads', '.restricted-uploads'])(
      'chooses the canonical %s root when both historical directories are empty',
      async (name) => {
        const canonical = join(root, name);
        const legacy = join(api, name);
        await mkdir(canonical);
        await mkdir(legacy);
        for (const directory of [root, api]) {
          cwd.mockReturnValue(directory);
          expect(resolveLocalRoot(undefined, name)).toEqual({
            path: canonical,
            source: 'workspace-default',
          });
        }
        expect(await readdir(canonical)).toEqual([]);
        expect(await readdir(legacy)).toEqual([]);
      },
    );

    it.each(['canonical', 'legacy'] as const)(
      'retains the populated %s root beside an empty unmarked duplicate',
      async (populated) => {
        const canonical = join(root, '.media-uploads');
        const legacy = join(api, '.media-uploads');
        await mkdir(canonical);
        await mkdir(legacy);
        const active = populated === 'canonical' ? canonical : legacy;
        const empty = populated === 'canonical' ? legacy : canonical;
        await writeFile(join(active, 'old-image.png'), 'existing-image');
        for (const directory of [root, api]) {
          cwd.mockReturnValue(directory);
          expect(resolveLocalRoot(undefined, '.media-uploads')).toEqual({
            path: active,
            source: populated === 'canonical' ? 'workspace-default' : 'legacy-workspace-default',
          });
        }
        expect(await readFile(join(active, 'old-image.png'), 'utf8')).toBe('existing-image');
        expect(await readdir(empty)).toEqual([]);
      },
    );

    it('retains a restricted root with only its identity marker beside an empty duplicate', async () => {
      const canonical = join(root, '.restricted-uploads');
      const legacy = join(api, '.restricted-uploads');
      await mkdir(canonical);
      const marker = await ensureLocalRootMarker(legacy, 'restricted');
      for (const directory of [root, api]) {
        cwd.mockReturnValue(directory);
        expect(resolveLocalRoot(undefined, '.restricted-uploads')).toEqual({
          path: legacy,
          source: 'legacy-workspace-default',
        });
      }
      expect(await readLocalRootMarker(legacy)).toEqual(marker);
      expect(await readdir(canonical)).toEqual([]);
    });

    it.each(['old-image.png', '.hsm-storage-root-stage-interrupted', 'unknown-entry'])(
      'treats the existing entry %s as authoritative even without a complete marker',
      async (entry) => {
        const canonical = join(root, '.media-uploads');
        const legacy = join(api, '.media-uploads');
        await mkdir(canonical);
        await mkdir(legacy);
        await writeFile(join(canonical, 'canonical-image.png'), 'canonical-image');
        // Even an empty child directory can belong to a prior/in-flight write;
        // only an entirely empty root may be discounted.
        if (entry === 'old-image.png') await writeFile(join(legacy, entry), 'legacy-image');
        else await mkdir(join(legacy, entry));
        for (const directory of [root, api]) {
          cwd.mockReturnValue(directory);
          expect(() => resolveLocalRoot(undefined, '.media-uploads')).toThrow(StorageFaultError);
        }
        expect(await readFile(join(canonical, 'canonical-image.png'), 'utf8')).toBe(
          'canonical-image',
        );
        expect(await readdir(legacy)).toEqual([entry]);
      },
    );

    it.each([
      ['EACCES', 'denied'],
      ['ENOENT', 'misconfigured'],
    ])(
      'refuses to infer emptiness when reading a duplicate root fails with %s',
      async (code, outcome) => {
        const canonical = join(root, '.media-uploads');
        const legacy = join(api, '.media-uploads');
        await mkdir(canonical);
        await mkdir(legacy);
        const readDirectory = jest.spyOn(fs, 'readdirSync').mockImplementation(() => {
          throw Object.assign(new Error('private storage diagnostic'), { code });
        });
        try {
          for (const directory of [root, api]) {
            cwd.mockReturnValue(directory);
            expect(() => resolveLocalRoot(undefined, '.media-uploads')).toThrow(
              new StorageFaultError(outcome as 'denied' | 'misconfigured'),
            );
          }
        } finally {
          readDirectory.mockRestore();
        }
        expect(await readdir(canonical)).toEqual([]);
        expect(await readdir(legacy)).toEqual([]);
      },
    );

    it('refuses ambiguous defaults instead of making one set of old media disappear', async () => {
      const canonical = join(root, '.media-uploads');
      const legacy = join(api, '.media-uploads');
      const canonicalMarker = await ensureLocalRootMarker(canonical, 'public');
      const legacyMarker = await ensureLocalRootMarker(legacy, 'public');
      expect(() => resolveLocalRoot(undefined, '.media-uploads')).toThrow(StorageFaultError);
      cwd.mockReturnValue(api);
      expect(() => resolveLocalRoot(undefined, '.media-uploads')).toThrow(StorageFaultError);
      // An explicit choice must leave both existing identities intact.
      expect(resolveLocalRoot(legacy, '.media-uploads').path).toBe(legacy);
      expect(await readLocalRootMarker(canonical)).toEqual(canonicalMarker);
      expect(await readLocalRootMarker(legacy)).toEqual(legacyMarker);
    });

    describe('private identity documents across two native stores', () => {
      const flags = {
        NODE_ENV: 'development',
        APP_ENV: 'dev',
        NATIVE_LOCAL_MEDIA: true,
        STORAGE_DRIVER: 'local',
      };
      const key = 'verification/owner/photo.png';
      const adapter = new LocalDiskRestrictedStorageAdapter(config(flags));
      let canonical: string;
      let legacy: string;
      beforeEach(async () => {
        canonical = join(root, '.restricted-uploads');
        legacy = join(api, '.restricted-uploads');
        await ensureLocalRootMarker(canonical, 'restricted');
        await ensureLocalRootMarker(legacy, 'restricted');
      });

      const local = {
        NODE_ENV: 'development',
        APP_ENV: 'dev',
        STORAGE_DRIVER: 'local',
        DATABASE_URL: 'postgresql://localhost:5432/local',
      };

      it('writes and reads a new private ID from either working directory without launcher flags', async () => {
        const direct = new LocalDiskRestrictedStorageAdapter(config(local));
        const sourcePath = join(root, 'staged');
        const bytes = Buffer.from('synthetic identity');
        await writeFile(sourcePath, bytes);
        cwd.mockReturnValue(api);
        await direct.putObjectFromFile({
          key,
          sourcePath,
          sizeBytes: bytes.length,
          contentType: 'image/png',
        });
        expect(await readdir(legacy)).toHaveLength(1);
        cwd.mockReturnValue(root);
        expect(await text(await direct.openReadStream(key))).toBe(bytes.toString());
        expect(await adapter.head(key)).toEqual({ sizeBytes: bytes.length });
      });

      it.each([
        { NATIVE_LOCAL_MEDIA: false },
        { NODE_ENV: 'test' },
        { NODE_ENV: 'production' },
        { APP_ENV: 'staging' },
        { STORAGE_DRIVER: 's3' },
        { DATABASE_URL: 'postgresql://remote.example/db' },
        { DATABASE_URL: 'postgresql://localhost/db?host=remote.example' },
        { DATABASE_URL: 'postgresql://localhost/db?HostAddr=192.0.2.1' },
        { DATABASE_URL: 'postgresql://localhost/db?socket=somewhere' },
        { DATABASE_URL: 'https://localhost/db' },
        { DATABASE_URL: 'invalid' },
        { PUBLIC_API_URL: 'https://remote.example' },
        { PUBLIC_API_URL: 'http://localhost:4000/path' },
        { PUBLIC_API_URL: 'not-an-origin' },
        { PUBLIC_API_URL: 'http://user@localhost' },
      ])(
        'refuses implicit recovery outside local verification development %#',
        async (override) => {
          const strict = new LocalDiskRestrictedStorageAdapter(config({ ...local, ...override }));
          await expect(strict.head(key)).rejects.toMatchObject({ name: 'ambiguous-default-roots' });
        },
      );

      it.each([
        ['postgres://[::1]:5432/local', 'http://[::1]:4000'],
        ['postgresql://localhost:5432/local?schema=public', ''],
        ['postgres://127.0.0.1/local', 'http://localhost:4000'],
      ])(
        'allows direct local development with loopback endpoints %#',
        async (DATABASE_URL, PUBLIC_API_URL) => {
          const direct = new LocalDiskRestrictedStorageAdapter(
            config({ ...local, DATABASE_URL, PUBLIC_API_URL }),
          );
          expect(await direct.head(key)).toBeNull();
        },
      );

      it('never infers permission for public images or other private namespaces', async () => {
        await ensureLocalRootMarker(join(root, '.media-uploads'), 'public');
        await ensureLocalRootMarker(join(api, '.media-uploads'), 'public');
        const strict = new LocalDiskRestrictedStorageAdapter(config(local));
        await expect(strict.head('financial-receipts/owner/image.png')).rejects.toThrow(
          StorageFaultError,
        );
        expect(() =>
          resolveLocalObject(config(local), 'public', 'avatars/owner/avatar.png'),
        ).toThrow(StorageFaultError);
      });

      it.each(['flat', 'portable'])(
        'reads, protects and erases a %s legacy object in place',
        async (layout) => {
          const path = join(legacy, key);
          const content = layout === 'flat' ? path : join(path, '.content');
          await mkdir(dirname(content), { recursive: true });
          await writeFile(content, 'original');
          const sourcePath = join(root, 'staged');
          await writeFile(sourcePath, 'new');
          await expect(
            adapter.putObjectFromFile({ key, sourcePath, sizeBytes: 3, contentType: 'image/png' }),
          ).rejects.toBeInstanceOf(RestrictedObjectAlreadyExistsError);
          expect(await adapter.head(key)).toEqual({ sizeBytes: 8 });
          expect(await text(await adapter.openReadStream(key))).toBe('original');
          expect(await readdir(canonical)).toHaveLength(1);
          await expect(adapter.eraseObject(key)).resolves.toMatchObject({ verifiedAbsent: true });
          await expect(readFile(content)).rejects.toMatchObject({ code: 'ENOENT' });
          expect(await adapter.head(key)).toBeNull();
        },
      );

      it('does not open, remove or certify a duplicate key in either private store', async () => {
        for (const dir of [canonical, legacy]) {
          await mkdir(dirname(join(dir, key)), { recursive: true });
          await writeFile(join(dir, key), 'same');
        }
        await expect(adapter.head(key)).rejects.toThrow(StorageFaultError);
        await expect(adapter.openReadStream(key)).rejects.toThrow(StorageFaultError);
        await expect(adapter.deleteObject(key)).rejects.toThrow(StorageFaultError);
        await expect(adapter.eraseObject(key)).rejects.toThrow('restricted-erasure-unconfirmed');
        for (const dir of [canonical, legacy])
          expect(await readFile(join(dir, key), 'utf8')).toBe('same');
      });

      it('refuses junctions and a peer marked public even if the requested key is new', async () => {
        const other = join(root, 'public');
        await ensureLocalRootMarker(other, 'public');
        await symlink(other, join(legacy, 'verification'), 'junction');
        await expect(adapter.head(key)).rejects.toThrow(StorageFaultError);
        await rm(legacy, { recursive: true });
        await ensureLocalRootMarker(legacy, 'public');
        await expect(adapter.head(key)).rejects.toThrow(StorageRootMismatchError);
        await expect(adapter.eraseObject(key)).rejects.toThrow('restricted-erasure-unconfirmed');
      });

      it('keeps other namespaces, workers and hosted runtimes on single-root rules', async () => {
        await expect(adapter.head('financial-receipts/owner/receipt.png')).rejects.toThrow(
          StorageFaultError,
        );
        for (const override of [
          { NATIVE_LOCAL_MEDIA: false },
          { NODE_ENV: 'production' },
          { APP_ENV: 'staging' },
          { STORAGE_DRIVER: 's3' },
        ]) {
          const strict = new LocalDiskRestrictedStorageAdapter(config({ ...flags, ...override }));
          await expect(strict.head(key)).rejects.toThrow(StorageFaultError);
        }
        const explicit = new LocalDiskRestrictedStorageAdapter(
          config({ ...flags, RESTRICTED_STORAGE_DIR: legacy }),
        );
        expect(await explicit.head(key)).toBeNull();
      });
    });

    it('normalizes a configured trailing separator and keeps relative configuration explicit', () => {
      expect(resolveLocalRoot(root + sep, '.media-uploads').path).toBe(root);
      expect(resolveLocalRoot('configured-media', '.media-uploads')).toEqual({
        path: join(root, 'configured-media'),
        source: 'configured',
      });
    });

    it('does not silently skip a broken default root that is a file', async () => {
      await writeFile(join(root, '.media-uploads'), 'not-a-directory');
      expect(() => resolveLocalRoot(undefined, '.media-uploads')).toThrow(StorageFaultError);
    });

    it('refuses a disconnected legacy root instead of silently creating a new store', async () => {
      await symlink(join(root, 'disconnected-volume'), join(api, '.media-uploads'), 'junction');
      expect(() => resolveLocalRoot(undefined, '.media-uploads')).toThrow(StorageFaultError);
      cwd.mockReturnValue(api);
      expect(() => resolveLocalRoot(undefined, '.media-uploads')).toThrow(StorageFaultError);
    });

    it('accepts two historical names only when they identify the same actual directory', async () => {
      const canonical = join(root, '.media-uploads');
      await mkdir(canonical);
      await symlink(canonical, join(api, '.media-uploads'), 'junction');
      expect(resolveLocalRoot(undefined, '.media-uploads')).toEqual({
        path: canonical,
        source: 'workspace-default',
      });
    });

    it('keeps the restricted default separate from existing public media', async () => {
      await mkdir(join(api, '.media-uploads'));
      const publicRoot = resolveLocalRoot(undefined, '.media-uploads');
      const restrictedRoot = resolveLocalRoot(undefined, '.restricted-uploads');
      expect(publicRoot.path).toBe(join(api, '.media-uploads'));
      expect(restrictedRoot.path).toBe(join(root, '.restricted-uploads'));
    });
  });

  it('parses strictly — garbage is a mismatch, never "absent"', () => {
    expect(() => parseStorageRootMarker('not json')).toThrow(StorageRootMismatchError);
    expect(() =>
      parseStorageRootMarker(JSON.stringify({ schema: 'hsm.storage-root/v1', namespace: 'x' })),
    ).toThrow(StorageRootMismatchError);
  });

  it('reads one Windows UTF-8 BOM without rewriting or accepting malformed markers', async () => {
    const original = await ensureLocalRootMarker(root, 'public');
    const file = join(root, STORAGE_ROOT_MARKER_KEY);
    const encoded = '\uFEFF' + JSON.stringify(original);
    await writeFile(file, encoded);
    expect(await ensureLocalRootMarker(root, 'public')).toEqual(original);
    expect(await readFile(file, 'utf8')).toBe(encoded);
    await writeFile(file, '\uFEFF{broken');
    await expect(ensureLocalRootMarker(root, 'public')).rejects.toThrow(StorageRootMismatchError);
  });

  it('creates one marker under concurrency: every racer agrees on the same root id', async () => {
    const results = await Promise.all(
      Array.from({ length: 12 }, () => ensureLocalRootMarker(root, 'restricted')),
    );
    expect(new Set(results.map((m) => m.rootId)).size).toBe(1);
    expect((await readLocalRootMarker(root))?.rootId).toBe(results[0].rootId);
  });

  it('refuses a root already marked for another namespace', async () => {
    await ensureLocalRootMarker(root, 'public');
    await expect(ensureLocalRootMarker(root, 'restricted')).rejects.toThrow(
      StorageRootMismatchError,
    );
  });

  it('makes the marker unaddressable as an object key', () => {
    expect(() => validateKey(STORAGE_ROOT_MARKER_KEY)).toThrow('invalid-key');
    expect(() => validateKey('verification/.evidence-stage-abc/complete.bin')).toThrow(
      'invalid-key',
    );
    expect(() => validateKey('requests/ref/0c1e.jpg')).not.toThrow();
  });

  describe('local restricted adapter', () => {
    const KEY = 'verification/case-r20/asset-r20.pdf';
    const BYTES = Buffer.from('%PDF-1.4 r20');

    async function put(adapter: LocalDiskRestrictedStorageAdapter): Promise<void> {
      const src = join(root, '..', `r20-src-${Date.now()}-${Math.random()}`);
      await writeFile(src, BYTES);
      await adapter.putObjectFromFile({
        key: KEY,
        sourcePath: src,
        contentType: 'application/pdf',
        sizeBytes: BYTES.length,
      });
    }

    it('REFUSES to certify erasure under a root that never held evidence', async () => {
      // The false-receipt defect: an empty or wrong root says "not here" about
      // everything. It must not become a verifiedAbsent receipt.
      const wrongRoot = join(root, 'wrong');
      const worker = new LocalDiskRestrictedStorageAdapter(
        config({ RESTRICTED_STORAGE_DIR: wrongRoot }),
      );
      await expect(worker.eraseObject(KEY)).rejects.toThrow('restricted-erasure-unconfirmed');
    });

    it('erases under an EXISTING empty root without provisioning it (disposable roots)', async () => {
      // The shape test/integration/evidence-retention uses: mkdtemp, then erase
      // before any write. An erase must neither refuse that nor write a marker.
      const worker = new LocalDiskRestrictedStorageAdapter(
        config({ RESTRICTED_STORAGE_DIR: root }),
      );
      await expect(worker.eraseObject(KEY)).resolves.toMatchObject({ verifiedAbsent: true });
      expect(await readLocalRootMarker(root)).toBeNull();
    });

    it('refuses erasure under a root marked for another namespace', async () => {
      await ensureLocalRootMarker(root, 'public');
      const worker = new LocalDiskRestrictedStorageAdapter(
        config({ RESTRICTED_STORAGE_DIR: root }),
      );
      await expect(worker.eraseObject(KEY)).rejects.toThrow('restricted-erasure-unconfirmed');
    });

    it('certifies erasure from a worker with only the explicit restricted root', async () => {
      const api = new LocalDiskRestrictedStorageAdapter(config({ RESTRICTED_STORAGE_DIR: root }));
      // Independent workers reject keys outside their narrow configuration.
      const worker = new LocalDiskRestrictedStorageAdapter({
        get: (name: string) => {
          if (name !== 'RESTRICTED_STORAGE_DIR') throw new Error('unexpected-worker-setting');
          return root;
        },
      } as unknown as AppConfigService);
      await put(api);
      expect((await api.describeRoot()).rootId).toBe((await worker.describeRoot()).rootId);
      expect(await worker.head(KEY)).toEqual({ sizeBytes: BYTES.length });
      expect(await text(await worker.openReadStream(KEY))).toBe(BYTES.toString());
      await expect(worker.eraseObject(KEY)).resolves.toEqual({
        scope: 'PRIMARY_OBJECT_AND_VERSIONS',
        verifiedAbsent: true,
      });
      expect(await api.head(KEY)).toBeNull();
    });

    it('adopts a pre-R20 root that holds evidence but no marker', async () => {
      await mkdir(join(root, 'verification', 'case-r20'), { recursive: true });
      await writeFile(join(root, KEY), BYTES);
      const worker = new LocalDiskRestrictedStorageAdapter(
        config({ RESTRICTED_STORAGE_DIR: root }),
      );
      await expect(worker.eraseObject(KEY)).resolves.toMatchObject({ verifiedAbsent: true });
      expect((await readLocalRootMarker(root))?.namespace).toBe('restricted');
    });

    it('refuses to write, read or delete evidence in a root marked public', async () => {
      await ensureLocalRootMarker(root, 'public');
      const api = new LocalDiskRestrictedStorageAdapter(config({ RESTRICTED_STORAGE_DIR: root }));
      await expect(put(api)).rejects.toThrow(StorageRootMismatchError);
      await expect(api.head(KEY)).rejects.toThrow(StorageRootMismatchError);
      await expect(api.openReadStream(KEY)).rejects.toThrow(StorageRootMismatchError);
      await expect(api.deleteObject(KEY)).rejects.toThrow(StorageRootMismatchError);
    });

    it('refuses a modified object instead of streaming it', async () => {
      const api = new LocalDiskRestrictedStorageAdapter(config({ RESTRICTED_STORAGE_DIR: root }));
      await put(api);
      await expect(api.openReadStream(KEY, { sizeBytes: BYTES.length + 1 })).rejects.toThrow(
        RestrictedObjectIntegrityError,
      );
      const stream = await api.openReadStream(KEY, { sizeBytes: BYTES.length });
      const chunks: Buffer[] = [];
      for await (const c of stream) chunks.push(Buffer.from(c));
      expect(Buffer.concat(chunks)).toEqual(BYTES);
    });

    it('answers a missing object with an opaque error that names no path', async () => {
      const api = new LocalDiskRestrictedStorageAdapter(config({ RESTRICTED_STORAGE_DIR: root }));
      const error = await api.openReadStream(KEY).then(
        () => null,
        (e: Error) => e,
      );
      expect(error?.message).toBe('restricted-storage-unavailable');
      expect(JSON.stringify(error)).not.toContain(root);
    });
  });

  describe('local public adapter', () => {
    const secret = 'r20-test-signing-secret-value-0123456789';
    function adapter(): LocalDiskStorageAdapter {
      return new LocalDiskStorageAdapter(
        config({ LOCAL_STORAGE_DIR: root, MEDIA_SIGNING_SECRET: secret, PORT: 4000 }),
      );
    }
    function signed(key: string, body: Buffer) {
      const exp = Math.floor(Date.now() / 1000) + 60;
      const sig = signToken({ secret, key, exp, contentType: 'image/png', sizeBytes: body.length });
      return {
        key,
        sig,
        exp,
        contentType: 'image/png',
        sizeBytes: body.length,
        body,
        actualContentType: 'image/png',
      };
    }

    it('makes avatars write-once: a replayed signed PUT cannot swap finalized bytes', async () => {
      const first = Buffer.from('first-avatar');
      const second = Buffer.from('other-bytes!');
      const key = 'avatars/ref/2f6c.png';
      await adapter().acceptUpload(signed(key, first));
      await expect(adapter().acceptUpload(signed(key, second))).rejects.toMatchObject({
        code: 'EEXIST',
      });
      expect(await readFile(join(root, key))).toEqual(first);
    });

    it('refuses to accept public uploads into a root marked restricted', async () => {
      await ensureLocalRootMarker(root, 'restricted');
      await expect(
        adapter().acceptUpload(signed('requests/ref/1.png', Buffer.from('x'))),
      ).rejects.toMatchObject({ name: 'StorageFaultError', outcome: 'misconfigured' });
    });

    it('never serves the marker through the public file path', async () => {
      await ensureLocalRootMarker(root, 'public');
      expect(await adapter().fileExists(STORAGE_ROOT_MARKER_KEY)).toBe(false);
    });
  });
});
