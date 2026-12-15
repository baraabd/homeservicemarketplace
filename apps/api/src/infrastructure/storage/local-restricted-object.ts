import { copyFile, link, lstat, mkdtemp, rm, rmdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { publishLocalDirectory, retryLocalOperation } from './local-publication';
import { RestrictedObjectAlreadyExistsError } from './restricted-object-storage.port';

// Some Windows and mounted development volumes support atomic directory
// publication but reject hard links. A dot-leading component cannot be
// addressed as a storage key. Old and new clients still use the same key.
const CONTENT = '.content';
const NO_LINK = new Set(['EXDEV', 'EPERM', 'ENOSYS', 'ENOTSUP', 'EOPNOTSUPP', 'EINVAL', 'EACCES']);

/**
 * Keep the original file layout wherever possible. On a non-linking volume
 * publish a fully populated directory, which rename cannot overwrite with
 * another non-empty directory. Never copy into the final key: a concurrent
 * reader must see either the entire object or nothing.
 */
export async function publishRestrictedObject(source: string, target: string): Promise<void> {
  // On Windows a directory rename can replace a regular file. Keep all
  // new Windows writers on one layout so a competing hard link cannot
  // appear between checking a legacy file and publishing the directory.
  if (process.platform !== 'win32') {
    try {
      await link(source, target);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'EEXIST') throw new RestrictedObjectAlreadyExistsError();
      if (!code || !NO_LINK.has(code)) throw error;
    }
  }

  if (await localRestrictedContent(target)) throw new RestrictedObjectAlreadyExistsError();
  const staged = await mkdtemp(join(dirname(target), '.evidence-stage-'));
  try {
    await retryLocalOperation(() => copyFile(source, join(staged, CONTENT)));
    try {
      await publishLocalDirectory(staged, target);
    } catch (error) {
      // Windows may return EPERM for an existing destination, POSIX may
      // return ENOTDIR for a legacy file. Verify there really is a winner.
      if (await localRestrictedContent(target)) throw new RestrictedObjectAlreadyExistsError();
      throw error;
    }
  } finally {
    await rm(staged, { force: true, recursive: true, maxRetries: 3 });
  }
}

/** Resolve only complete legacy files and complete portable objects. */
export async function localRestrictedContent(target: string): Promise<string | null> {
  const entry = await lstat(target).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (!entry) return null;
  if (entry.isFile()) return target;
  if (entry.isDirectory()) {
    const path = join(target, CONTENT);
    const content = await lstat(path).catch(() => null);
    if (content?.isFile()) return path;
  }
  throw new Error('restricted-storage-unavailable');
}

export async function deleteRestrictedObject(target: string): Promise<void> {
  const path = await localRestrictedContent(target);
  if (!path) return;
  await rm(path, { force: true });
  // Never recursively erase an object path. Unexpected contents must block
  // a successful erasure receipt.
  if (path !== target) {
    await rmdir(target).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
  }
}
