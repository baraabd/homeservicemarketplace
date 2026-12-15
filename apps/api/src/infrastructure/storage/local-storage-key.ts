import { lstatSync } from 'node:fs';
import { isAbsolute, join, normalize, relative, sep } from 'node:path';
import type { AppConfigService } from '../../config/app-config.service';
import { classifyStorageFault, StorageFaultError } from './storage-diagnostics';
import { resolveLocalRoot } from './storage-root';

type LocalNamespace = 'public' | 'restricted';

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

// A direct Nest start does not receive the launcher's flags. Infer local
// development only for verification documents, never for a remote database
// or a database URL whose query can override the host.
function hasLocalEndpoints(config: AppConfigService): boolean {
  try {
    const database = new URL(config.get('DATABASE_URL'));
    if (
      !['postgres:', 'postgresql:'].includes(database.protocol) ||
      !LOOPBACK.has(database.hostname) ||
      [...database.searchParams.keys()].some((key) => /^(?:host|hostaddr|socket)$/iu.test(key))
    )
      return false;
    const origin = config.get('PUBLIC_API_URL');
    if (!origin) return true;
    const api = new URL(origin);
    return (
      ['http:', 'https:'].includes(api.protocol) &&
      LOOPBACK.has(api.hostname) &&
      !api.username &&
      !api.password &&
      api.pathname === '/' &&
      !api.search &&
      !api.hash
    );
  } catch {
    return false;
  }
}

function nativeNamespace(
  config: AppConfigService,
  namespace: LocalNamespace,
): LocalNamespace | undefined {
  if (
    config.get('NODE_ENV') !== 'development' ||
    config.get('APP_ENV') !== 'dev' ||
    config.get('STORAGE_DRIVER') !== 'local'
  )
    return undefined;
  const native = config.get('NATIVE_LOCAL_MEDIA');
  if (native === true) return namespace;
  if (native === undefined && namespace === 'restricted' && hasLocalEndpoints(config)) {
    return namespace;
  }
  return undefined;
}

/** Reject keys that could escape the storage root, hide their nature
 *  in null-byte truncation tricks, or are simply invalid. Throws so a
 *  bad key never silently produces a sensible-looking path. */
export function validateKey(key: string): void {
  if (!key || typeof key !== 'string') throw new Error('invalid-key');
  if (key.length > 200) throw new Error('invalid-key');
  if (key.includes('\0')) throw new Error('invalid-key');
  if (key.startsWith('/') || key.startsWith('\\')) throw new Error('invalid-key');
  // Block aliases before filesystem normalization: empty segments collapse
  // repeated slashes, and dot segments can change the selected namespace.
  // This also catches already-decoded `%2e%2e` path traversal.
  const parts = key.split(/[\\/]/);
  for (const p of parts) {
    if (!p || p === '..' || p === '.') throw new Error('invalid-key');
    // R20 — no dot-leading segment. Server-minted keys never have one, and
    // refusing them keeps storage-internal files (the root marker, evidence
    // staging directories) unaddressable from every route and adapter.
    if (p.startsWith('.')) throw new Error('invalid-key');
  }
  // Restrict charset to a portable subset: alnum, dash, underscore,
  // dot, slash. Stricter than POSIX filename rules and avoids cross-
  // platform footguns (Windows reserved chars, etc.).
  if (!/^[A-Za-z0-9._/-]+$/.test(key)) throw new Error('invalid-key');
}

/**
 * Local development can have files in two historical directories. Resolve
 * only the exact server key in its own namespace. A key with two owners is
 * ambiguous even if both copies have the same size. No search or migration.
 */
export function resolveLocalObject(
  config: AppConfigService,
  namespace: LocalNamespace,
  key: string,
) {
  validateKey(key);
  const restricted = namespace === 'restricted';
  const eligible = restricted
    ? /^verification\/[^/]+\/[^/]+$/u.test(key)
    : /^(?:avatars|requests|portfolio|portfolio-staging)\//u.test(key);
  const { path: canonical, legacyPath: legacy } = resolveLocalRoot(
    config.get(restricted ? 'RESTRICTED_STORAGE_DIR' : 'LOCAL_STORAGE_DIR'),
    restricted ? '.restricted-uploads' : '.media-uploads',
    {
      nativeNamespace: () => (eligible ? nativeNamespace(config, namespace) : undefined),
    },
  );
  if (!legacy) return { root: canonical, path: keyPathWithinRoot(canonical, key) };

  const inCanonical = containsLocalObject(canonical, key, namespace);
  const inLegacy = containsLocalObject(legacy, key, namespace);
  if (inCanonical && inLegacy) throw new StorageFaultError('misconfigured');
  // New keys use the project store. Replays always meet the existing
  // object in its original store, where exclusive publication still applies.
  const root = inLegacy ? legacy : canonical;
  return { root, path: keyPathWithinRoot(root, key), peer: inLegacy ? canonical : legacy };
}

/** The key has already passed validateKey at both callers. relative() also
 * handles filesystem roots, where appending a separator would produce '//'. */
function keyPathWithinRoot(root: string, key: string): string {
  const joined = normalize(join(root, key));
  const fromRoot = relative(root, joined);
  if (fromRoot === '..' || fromRoot.startsWith(`..${sep}`) || isAbsolute(fromRoot)) {
    throw new Error('path-escape');
  }
  return joined;
}

// Called only for a validated key across two native development roots.
// Check each component so junctions, disconnected links and obstructions
// cannot silently look like missing objects or redirect another store's I/O.
function containsLocalObject(root: string, key: string, namespace: LocalNamespace): boolean {
  const segments = key.split('/');
  let current = root;
  try {
    if (!lstatSync(root).isDirectory()) throw new StorageFaultError('misconfigured');
    for (const [index, segment] of segments.entries()) {
      current = join(current, segment);
      const entry = lstatSync(current, { throwIfNoEntry: false });
      if (!entry) return false;
      const leaf = index === segments.length - 1;
      // Private portable objects are directories containing a .content
      // file. The restricted adapter checks that file before using it.
      const object = entry.isFile() || (namespace === 'restricted' && entry.isDirectory());
      if (!(leaf ? object : entry.isDirectory())) throw new StorageFaultError('misconfigured');
    }
    return true;
  } catch (error) {
    const outcome = classifyStorageFault(error);
    throw new StorageFaultError(outcome === 'missing' ? 'misconfigured' : outcome);
  }
}
