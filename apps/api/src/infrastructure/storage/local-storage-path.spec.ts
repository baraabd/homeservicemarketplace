import { join, parse, sep } from 'node:path';
import { tmpdir } from 'node:os';
import type { AppConfigService } from '../../config/app-config.service';
import { LocalDiskStorageAdapter } from './local-disk-storage.adapter';
import { LocalDiskRestrictedStorageAdapter } from './local-disk-restricted-storage.adapter';

/** Path resolution only: no files or markers are written at the filesystem root. */
describe.each(['public', 'restricted'] as const)('%s local storage path containment', (kind) => {
  function resolveKey(root: string, key: string): string {
    const config = {
      get: (name: string) =>
        name === (kind === 'public' ? 'LOCAL_STORAGE_DIR' : 'RESTRICTED_STORAGE_DIR')
          ? root
          : undefined,
    } as unknown as AppConfigService;
    if (kind === 'public') return new LocalDiskStorageAdapter(config).absolutePathForKey(key);
    const adapter = new LocalDiskRestrictedStorageAdapter(config);
    const resolve = Reflect.get(adapter, 'absolutePathForKey') as (key: string) => string;
    return resolve.call(adapter, key);
  }

  it('resolves a valid key under the native filesystem root without doubling its separator', () => {
    // '/' on POSIX and a drive root such as 'C:\\' on Windows.
    const root = parse(tmpdir()).root;
    const key = 'verification/ref/photo.png';
    expect(resolveKey(root, key)).toBe(join(root, key));
  });

  it('accepts a configured trailing separator', () => {
    const root = join(tmpdir(), 'hsm-path-only');
    const key = 'verification/ref/photo.png';
    expect(resolveKey(`${root}${sep}`, key)).toBe(join(root, key));
  });

  it.each(['../outside.png', '/outside.png', 'verification/../../outside.png'])(
    'still rejects traversal or absolute keys: %s',
    (key) => {
      expect(() => resolveKey(parse(tmpdir()).root, key)).toThrow('invalid-key');
    },
  );
});
