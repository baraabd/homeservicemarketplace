import { SourceMap } from 'node:module';
import { createHash } from 'node:crypto';
import { join, basename } from 'node:path';
import { readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { gzipSync, gunzipSync } from 'node:zlib';
import { readAsset } from './mobile-policy.mjs';

export const webSymbols = 'web-maps.json.gz';
const maxBytes = 48 * 1024 * 1024;
const hash = (data) => createHash('sha256').update(data).digest('hex');

// Harvest only hidden, content-hashed Vite chunks from a private build before
// Capacitor sync. Source text, absolute build paths and original URLs stay out.
export function collectWebSymbols(dist, destination) {
  const maps = new Map();
  for (const file of readdirSync(dist, { recursive: true, withFileTypes: true })) {
    if (!file.isFile() || !file.name.endsWith('.map')) continue;
    const path = join(file.parentPath, file.name);
    const chunk = basename(path, '.map');
    if (/^[\w.-]+-[\w-]{8,}\.js$/u.test(chunk)) {
      const javascript = readAsset(join(file.parentPath, chunk), maxBytes);
      const { version, mappings, sources, names } = JSON.parse(readAsset(path, maxBytes));
      if (
        version !== 3 ||
        typeof mappings !== 'string' ||
        !Array.isArray(sources) ||
        maps.has(chunk)
      )
        throw new Error('Invalid or ambiguous web source map');
      maps.set(chunk, {
        sha256: hash(javascript),
        map: {
          version,
          mappings,
          names,
          sources: sources.map((name) =>
            basename(String(name).replaceAll('\\', '/')).replace(/[^\w.-]/gu, '_'),
          ),
        },
      });
    }
    unlinkSync(path);
  }
  if (!maps.size) throw new Error('Missing private JavaScript maps');
  const data = Buffer.from(JSON.stringify(Object.fromEntries(maps)));
  if (data.length > maxBytes) throw new Error('Web symbol budget exceeded');
  writeFileSync(destination, gzipSync(data), { flag: 'wx', mode: 0o600 });
}

export function mapBrowserFrames(trace, dir, manifest) {
  const coordinates = /(?:assets\/)?([\w.-]+-[\w-]{8,}\.js):([1-9]\d{0,7}):([1-9]\d{0,7})\b/gu;
  if (!coordinates.test(trace) || !manifest.files[webSymbols]) return trace;
  const bytes = readAsset(join(dir, webSymbols), maxBytes);
  const expected = manifest.files[webSymbols];
  if (bytes.length !== expected.bytes || hash(bytes) !== expected.sha256)
    throw new Error('Web symbols do not match this build');
  const maps = JSON.parse(gunzipSync(bytes, { maxOutputLength: maxBytes }));
  const cache = new Map();
  return trace.replace(coordinates, (raw, file, line, column) => {
    if (!Object.hasOwn(maps, file)) return raw;
    if (!cache.has(file)) cache.set(file, new SourceMap(maps[file].map));
    const entry = cache.get(file).findEntry(Number(line) - 1, Number(column) - 1);
    if (!entry.originalSource || entry.generatedLine !== Number(line) - 1) return raw;
    return entry.originalSource + ':' + (entry.originalLine + 1) + ':' + (entry.originalColumn + 1);
  });
}
