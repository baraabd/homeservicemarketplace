import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { link, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

import { type StorageNamespace } from './storage-diagnostics';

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
// Defaults are now anchored to the API package, retaining a unique existing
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
  source: 'configured' | 'package-default' | 'legacy-workspace-default';
}

/** More than one historic root exists: an operator must select the real store.
 * Never merge, search per key, or delete through a fallback root. */
export class StorageRootResolutionError extends Error {
  constructor(readonly reason: 'ambiguous' | 'configuration-required') {
    super(`storage-root-${reason}`);
    this.name = 'StorageRootResolutionError';
  }
}

export function resolveLocalRoot(
  configured: string | undefined,
  defaultDirName: string,
): ResolvedLocalRoot {
  if (configured && configured.length > 0) {
    // resolve also removes trailing separators. The old normalized `root/`
    // became `root//` in the adapter's containment check and refused valid keys.
    return { path: resolve(configured), source: 'configured' };
  }
  return resolveDefaultLocalRoot(apiPackageRoot(), defaultDirName);
}

/** The two supported historic startup layouts only, never an object-key fallback.
 * This decision is shared by the API, workers and doctor. A unique old workspace
 * store is retained intact; competing stores require an explicit absolute path. */
export function resolveDefaultLocalRoot(
  apiRoot: string,
  defaultDirName: string,
): ResolvedLocalRoot {
  const canonical = resolve(apiRoot, defaultDirName);
  const workspace = resolve(apiRoot, '../..');
  const legacy = join(workspace, defaultDirName);
  if (!existsSync(join(workspace, 'pnpm-workspace.yaml'))) {
    return { path: canonical, source: 'package-default' };
  }
  const populated = (path: string) => {
    try {
      return readdirSync(path).length > 0;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
      throw error;
    }
  };
  const canonicalPopulated = populated(canonical);
  const legacyPopulated = populated(legacy);
  if (canonicalPopulated && legacyPopulated) {
    if (realpathSync(canonical) !== realpathSync(legacy))
      throw new StorageRootResolutionError('ambiguous');
  }
  if (!canonicalPopulated && legacyPopulated) {
    return { path: legacy, source: 'legacy-workspace-default' };
  }
  return { path: canonical, source: 'package-default' };
}

function apiPackageRoot(): string {
  let directory = __dirname;
  for (;;) {
    const manifest = join(directory, 'package.json');
    if (existsSync(manifest)) {
      const pkg: unknown = JSON.parse(readFileSync(manifest, 'utf8'));
      const name = (pkg as { name?: unknown } | null)?.name;
      if (name === '@homeservicemarketplace/api') return directory;
      // Isolated compiled builds may sit directly in the workspace.
      if (name === 'homeservicemarketplace' && existsSync(join(directory, 'apps/api/package.json')))
        return join(directory, 'apps/api');
    }
    const parent = dirname(directory);
    if (parent === directory) throw new StorageRootResolutionError('configuration-required');
    directory = parent;
  }
}

/** The marker in a local root, or null when the root has none yet. */
export async function readLocalRootMarker(root: string): Promise<StorageRootMarker | null> {
  let text: string;
  try {
    text = await readFile(join(root, STORAGE_ROOT_MARKER_KEY), 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
  return parseStorageRootMarker(text);
}

/**
 * Return this root's marker, creating it if the root has none.
 *
 * Creation is a hard link from a fully written temporary file, so a concurrent
 * reader never sees half a marker and two processes racing to create one end
 * up agreeing on the winner's root id rather than each keeping their own.
 */
export async function ensureLocalRootMarker(
  root: string,
  namespace: StorageNamespace,
): Promise<StorageRootMarker> {
  const existing = await readLocalRootMarker(root);
  if (existing) return assertMarkerNamespace(existing, namespace);

  await mkdir(root, { recursive: true });
  const target = join(root, STORAGE_ROOT_MARKER_KEY);
  const temp = join(root, `.hsm-storage-root.${randomUUID()}.tmp`);
  await writeFile(temp, JSON.stringify(buildStorageRootMarker(namespace)), { flag: 'wx' });
  try {
    await link(temp, target);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
  } finally {
    await rm(temp, { force: true });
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
