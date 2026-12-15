import { randomUUID } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { platform } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import { publishLocalDirectory } from './local-publication';
import {
  classifyStorageFault,
  StorageFaultError,
  type StorageNamespace,
} from './storage-diagnostics';

// R20 — storage ROOT identity.
//
// THE DEFECT
//
// Every process that touches media resolves its own root: the API, the
// evidence-retention worker, the dispute worker, a second API replica. For the
// local driver the default was `<cwd>/.restricted-uploads`, so an API started
// from `apps/api` and a worker started from the repository root disagree about
// where evidence lives. For S3 the equivalent is a worker given a different —
// existing, empty — bucket name.
//
// Reads fail loudly in that situation, which is fine. ERASURE does not: the
// local adapter certified `verifiedAbsent` whenever `head()` said "not here",
// and "not here" is exactly what a wrong root says about everything. A worker
// pointed at the wrong root would therefore issue a retention erasure receipt
// for a passport that was still on disk.
//
// THE FIX
//
// Defaults are now anchored to the workspace root, retaining a unique existing
// workspace store and refusing ambiguous roots. Each root also carries a
// small marker naming the namespace it was provisioned
// for and a random, non-secret root id. Two processes that print the same root
// id are provably looking at the same storage; a write that finds a marker for
// a DIFFERENT namespace refuses (restricted evidence can never land in the
// public root because an env var was copied); and the local restricted
// adapter refuses to certify absence under a root that has never held
// evidence.
//
// The marker key starts with a dot. `validateKey` refuses dot-leading
// segments, so no server-minted key and no public route can address it.

export const STORAGE_ROOT_MARKER_KEY = '.hsm-storage-root.json';
// Local roots use an atomically published non-empty directory. Unlike hard
// links, directory renames work on Windows/cloud-synced development volumes.
// Existing JSON markers remain authoritative and are never rewritten.
export const LOCAL_STORAGE_ROOT_MARKER_DIRECTORY = '.hsm-storage-root';
export const STORAGE_ROOT_MARKER_SCHEMA = 'hsm.storage-root/v1';

export interface StorageRootMarker {
  schema: typeof STORAGE_ROOT_MARKER_SCHEMA;
  namespace: StorageNamespace;
  /** Random and non-secret: safe to log, compare and put in an inventory. */
  rootId: string;
  createdAt: string;
}

const NAMESPACES: readonly StorageNamespace[] = ['public', 'portfolio-staging', 'restricted'];

/** A marker that names a different namespace than the caller expects. */
export class StorageRootMismatchError extends Error {
  constructor() {
    super('storage-root-namespace-mismatch');
    this.name = 'StorageRootMismatchError';
  }
}

export class LocalStorageRootConfigurationError extends StorageFaultError {
  constructor(
    readonly reason: 'ambiguous-default-roots' | 'not-a-directory' | 'unavailable-default-root',
  ) {
    super('misconfigured');
    this.name = reason; // Bounded reason visible in redacted storage.fault logs.
  }
}

export function buildStorageRootMarker(namespace: StorageNamespace): StorageRootMarker {
  return {
    schema: STORAGE_ROOT_MARKER_SCHEMA,
    namespace,
    rootId: randomUUID(),
    createdAt: new Date().toISOString(),
  };
}

/** Parse strictly. Anything unexpected is a misconfigured root, not "absent". */
export function parseStorageRootMarker(text: string): StorageRootMarker {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new StorageRootMismatchError();
  }
  const m = value as Partial<StorageRootMarker> | null;
  if (
    !m ||
    m.schema !== STORAGE_ROOT_MARKER_SCHEMA ||
    !NAMESPACES.includes(m.namespace as StorageNamespace) ||
    typeof m.rootId !== 'string' ||
    !/^[0-9a-f-]{36}$/.test(m.rootId) ||
    typeof m.createdAt !== 'string'
  ) {
    throw new StorageRootMismatchError();
  }
  return {
    schema: STORAGE_ROOT_MARKER_SCHEMA,
    namespace: m.namespace as StorageNamespace,
    rootId: m.rootId,
    createdAt: m.createdAt,
  };
}

export function assertMarkerNamespace(
  marker: StorageRootMarker,
  expected: StorageNamespace,
): StorageRootMarker {
  if (marker.namespace !== expected) throw new StorageRootMismatchError();
  return marker;
}

// ─── Local roots ───────────────────────────────────────────────────────────

export interface ResolvedLocalRoot {
  path: string;
  /** Only adapters that check both stores for each native development key opt in. */
  legacyPath?: string;
  source: 'configured' | 'workspace-default' | 'legacy-workspace-default' | 'cwd-default';
}

export function resolveLocalRoot(
  configured: string | undefined,
  defaultDirName: string,
  options: { nativeNamespace?: () => 'public' | 'restricted' | undefined } = {},
): ResolvedLocalRoot {
  // A copied Compose setting on native Windows resolves to e.g. C:\var,
  // outside the project. Only ignore the two known Linux container paths
  // when the corresponding native directory demonstrably does not exist.
  // Existing or inaccessible roots never trigger a silent switch.
  const containerPath = configured?.replaceAll('\\', '/').replace(/\/+$/u, '');
  const unmountedContainerPath =
    configured &&
    platform() === 'win32' &&
    ((defaultDirName === '.media-uploads' && containerPath === '/var/lib/hsm/media') ||
      (defaultDirName === '.restricted-uploads' && containerPath === '/var/lib/hsm/restricted')) &&
    !existingDirectoryIdentity(resolve(process.cwd(), configured));
  if (configured && !unmountedContainerPath) {
    // Keep an explicitly relative path relative to the caller, but always
    // return an absolute path without a trailing separator. Otherwise the
    // adapter's containment check can reject valid keys on Windows/POSIX.
    return { path: resolve(process.cwd(), configured), source: 'configured' };
  }
  const workspace = localWorkspaceRoot(process.cwd());
  if (!workspace) return { path: resolve(process.cwd(), defaultDirName), source: 'cwd-default' };

  // Only the two historical locations in THIS checkout are considered. No
  // object lookup, cross-namespace fallback, copy, delete or recursive scan.
  // An empty, unmarked directory is not a competing store. Retain the sole
  // populated root, or choose the canonical location when both are empty.
  // Markers, unfinished writes and unknown entries make a root
  // authoritative: two such roots must still fail closed so cleanup
  // cannot certify absence from only half of the stored media.
  const canonical = join(workspace, defaultDirName);
  const legacy = join(workspace, 'apps', 'api', defaultDirName);
  const canonicalIdentity = existingDirectoryIdentity(canonical);
  const legacyIdentity = existingDirectoryIdentity(legacy);
  if (canonicalIdentity && legacyIdentity && canonicalIdentity !== legacyIdentity) {
    const canonicalEmpty = isEmptyLocalRoot(canonical);
    const legacyEmpty = isEmptyLocalRoot(legacy);
    if (!canonicalEmpty && !legacyEmpty) {
      // A single-root consumer (including the storage doctor) must still
      // refuse ambiguity. Native adapters check both stores for each key.
      // Only ask for dev settings here. Workers with an explicit root use
      // a strict configuration that deliberately excludes those settings.
      const namespace = options.nativeNamespace?.();
      if (
        (namespace === 'public' && defaultDirName === '.media-uploads') ||
        (namespace === 'restricted' && defaultDirName === '.restricted-uploads')
      ) {
        return { path: canonical, legacyPath: legacy, source: 'workspace-default' };
      }
      throw new LocalStorageRootConfigurationError('ambiguous-default-roots');
    }
    if (canonicalEmpty && !legacyEmpty) {
      return { path: legacy, source: 'legacy-workspace-default' };
    }
  }
  if (!canonicalIdentity && legacyIdentity) {
    return { path: legacy, source: 'legacy-workspace-default' };
  }
  return { path: canonical, source: 'workspace-default' };
}

function localWorkspaceRoot(start: string): string | null {
  let directory = resolve(start);
  for (;;) {
    try {
      const pkg: unknown = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'));
      if (
        (pkg as { name?: unknown } | null)?.name === 'homeservicemarketplace' &&
        statSync(join(directory, 'pnpm-workspace.yaml')).isFile()
      )
        return directory;
    } catch (error) {
      if (!(error instanceof SyntaxError) && (error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throwLocalRootFault(error);
      }
    }
    const parent = dirname(directory);
    if (parent === directory) return null;
    directory = parent;
  }
}

function existingDirectoryIdentity(path: string): string | null {
  let entryExists = false;
  try {
    // A disconnected junction/symlink is an existing configured location, not
    // permission to create a different empty store and strand its old media.
    lstatSync(path);
    entryExists = true;
    if (!statSync(path).isDirectory())
      throw new LocalStorageRootConfigurationError('not-a-directory');
    return realpathSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      if (entryExists) throw new LocalStorageRootConfigurationError('unavailable-default-root');
      return null;
    }
    return throwLocalRootFault(error);
  }
}

function isEmptyLocalRoot(path: string): boolean {
  try {
    // Explorer and Finder add these files to otherwise unused folders.
    // Only ignore regular files with those exact names. Identity markers,
    // symlinks, staged objects and unknown entries remain authoritative.
    return readdirSync(path, { withFileTypes: true }).every(
      (entry) =>
        entry.isFile() && /^(?:desktop\.ini|thumbs\.db|\.ds_store|\.gitkeep)$/i.test(entry.name),
    );
  } catch (error) {
    // Unreadable or disappearing directories are never evidence of emptiness.
    return throwLocalRootFault(error);
  }
}

function throwLocalRootFault(error: unknown): never {
  if (error instanceof StorageFaultError) throw error;
  const outcome = classifyStorageFault(error);
  throw new StorageFaultError(outcome === 'missing' ? 'misconfigured' : outcome);
}

/** The marker in a local root, or null when the root has none yet. */
export async function readLocalRootMarker(root: string): Promise<StorageRootMarker | null> {
  const legacy = await readMarker(join(root, STORAGE_ROOT_MARKER_KEY));
  const directory = join(root, LOCAL_STORAGE_ROOT_MARKER_DIRECTORY);
  let portable = await readMarker(join(directory, STORAGE_ROOT_MARKER_KEY));
  if (!portable) {
    // An existing but incomplete marker directory is corrupt, not a new root.
    try {
      await stat(directory);
      // Another process may have atomically published the complete directory
      // after our ENOENT read and before stat. Re-read before declaring damage.
      portable = await readMarker(join(directory, STORAGE_ROOT_MARKER_KEY));
      if (!portable) throw new StorageRootMismatchError();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  if (
    legacy &&
    portable &&
    (legacy.rootId !== portable.rootId || legacy.namespace !== portable.namespace)
  ) {
    throw new StorageRootMismatchError();
  }
  return legacy ?? portable;
}

async function readMarker(path: string): Promise<StorageRootMarker | null> {
  try {
    // Windows PowerShell can prepend a UTF-8 BOM to a valid JSON marker.
    // Accept that encoding without changing or relaxing the marker schema.
    return parseStorageRootMarker((await readFile(path, 'utf8')).replace(/^\uFEFF/u, ''));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
}

/**
 * Return this root's marker, creating it if the root has none.
 *
 * Publish a fully written, non-empty directory with one atomic rename. A
 * competing creator cannot replace a non-empty directory, so every caller
 * reads the winner's marker. This needs neither hard-link support nor a lock
 * that a crashed process could leave behind and block all future uploads.
 */
export async function ensureLocalRootMarker(
  root: string,
  namespace: StorageNamespace,
): Promise<StorageRootMarker> {
  const existing = await readLocalRootMarker(root);
  if (existing) return assertMarkerNamespace(existing, namespace);

  await mkdir(root, { recursive: true, mode: namespace === 'restricted' ? 0o700 : 0o755 });
  const target = join(root, LOCAL_STORAGE_ROOT_MARKER_DIRECTORY);
  const temp = await mkdtemp(join(root, '.hsm-storage-root-stage-'));
  try {
    await writeFile(
      join(temp, STORAGE_ROOT_MARKER_KEY),
      JSON.stringify(buildStorageRootMarker(namespace)),
      { flag: 'wx' },
    );
    try {
      await publishLocalDirectory(temp, target);
    } catch (error) {
      // POSIX returns ENOTEMPTY/EEXIST; Windows may return EPERM when the
      // destination already exists. Only an actual complete winning marker
      // makes a failed rename successful; permissions errors still propagate.
      const winner = await readLocalRootMarker(root);
      if (!winner) throw error;
      return assertMarkerNamespace(winner, namespace);
    }
  } finally {
    await rm(temp, { force: true, recursive: true });
  }
  const settled = await readLocalRootMarker(root);
  if (!settled) throw new StorageRootMismatchError();
  return assertMarkerNamespace(settled, namespace);
}

/** True when `dir` exists and is a directory. */
export async function isDirectory(dir: string): Promise<boolean> {
  try {
    return (await stat(dir)).isDirectory();
  } catch {
    return false;
  }
}
