// Sprint 09B.29 — vendor the assets the visual gate needs, once, deterministically.
//
// WHY THIS EXISTS
//
// The approved prototype pulls its icon set from unpkg at runtime, and neither
// it nor the implementation can be compared pixel-for-pixel while one of them
// is fetching over the network. Worse, the two disagree about FONTS: the
// prototype declares `font-family: Inter` / `Cairo` but ships no `@font-face`,
// so on a machine without those fonts installed it silently renders in Arial —
// while the implementation loads the real families from Google Fonts. That is a
// glyph-level difference on every screen and it is an artefact of the harness,
// not a design deviation.
//
// The reference's own delivery README settles the intent: "Ensure Cairo and
// Inter are available for correct Arabic/English rendering." So both surfaces
// are served the SAME pinned font files, and the icon script is pinned to the
// exact version the prototype names.
//
// Verify CDN pins (read-only): node e2e/assets/vendor-prototype-assets.mjs
// Install reviewed files (offline): set REVENDOR_SOURCE_DIR to a separate
// directory containing the filenames in vendor/manifest.json. New font files
// use font-<first 20 hex characters of SHA-256 of the source URL>.woff2.
// Only an offline import can create a pin, with REVENDOR_ACCEPT_NEW_HASHES=1.
// Output:    e2e/assets/vendor/  + manifest.json (source, version, licence, sha256)
//
// The immutable reference files are never touched — interception happens at
// request time in the spec.

import { createHash } from 'node:crypto';
import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, 'vendor');
const INPUT = process.env.REVENDOR_SOURCE_DIR;
const MANIFEST_PATH = join(OUT, 'manifest.json');
const ACCEPT_NEW = process.env.REVENDOR_ACCEPT_NEW_HASHES === '1';

if (existsSync(OUT) && !lstatSync(OUT).isDirectory())
  throw new Error('Expected a local vendor directory');

// A damaged inventory cannot silently downgrade an existing pin to first use.
const pinned = new Map();
if (existsSync(MANIFEST_PATH)) {
  try {
    const { entries } = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8'));
    if (!Array.isArray(entries)) throw new Error('Missing entries');
    for (const { source, sha256 } of entries) {
      if (
        typeof source !== 'string' ||
        !source ||
        pinned.has(source) ||
        !/^[0-9a-f]{64}$/u.test(sha256)
      ) {
        throw new Error('Invalid or duplicate pin');
      }
      pinned.set(source, sha256);
    }
  } catch {
    throw new Error('integrity: asset not in the existing manifest or malformed pin inventory');
  }
}

/** A modern Chrome UA, so Google Fonts serves woff2 rather than ttf. The
 *  capture browser is Chromium, so this is the format it would really get. */
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

const sizeLimit = (kind) => (kind === 'script' ? 2 * 1024 * 1024 : 512 * 1024);

function expectedHash(source, allowNew) {
  const expected = pinned.get(source);
  if (!expected && !allowNew) {
    throw new Error(
      `integrity: ${source} is not in the existing manifest.\n` +
        '  To add a new pin, supply reviewed local files and set REVENDOR_ACCEPT_NEW_HASHES=1.',
    );
  }
  return expected;
}

function checkAsset({ source, kind }, contents, expected) {
  if (!contents.length) throw new Error('Empty asset');
  if (contents.length > sizeLimit(kind)) throw new Error('Asset exceeds size limit');
  const digest = sha256(contents);
  if (expected && expected !== digest) {
    throw new Error(`integrity: ${source} changed under a pinned URL. Refusing to overwrite.`);
  }
  if (kind === 'font' && contents.toString('latin1', 0, 4) !== 'wOF2') {
    throw new Error('Invalid WOFF2 font');
  }
  return digest;
}

// CDN verification is read-only. Even a matching download cannot be installed.
async function verifyUpstream(asset) {
  const { source, kind } = asset;
  const expected = expectedHash(source, false);
  const res = await fetch(source, {
    headers: { 'User-Agent': UA },
    redirect: 'error',
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok || !res.body) throw new Error(`${source} -> ${res.status}`);
  const limit = sizeLimit(kind);
  const chunks = [];
  let bytes = 0;
  for await (const chunk of res.body) {
    bytes += chunk.byteLength;
    if (bytes > limit) throw new Error('Asset exceeds size limit');
    chunks.push(chunk);
  }
  const contents = Buffer.concat(chunks, bytes);
  checkAsset(asset, contents, expected);
  return kind === 'stylesheet' ? contents.toString('utf8') : undefined;
}

// Only regular files from the explicitly provided offline bundle can be installed.
// Names are fixed or derived locally from approved font URLs, never from paths in a manifest.
function readReviewed(asset) {
  const expected = expectedHash(asset.source, ACCEPT_NEW);
  const path = join(INPUT, asset.file);
  // Check and consume one handle. Bound memory even if the file grows during
  // the read and reject truncated or extended inputs before computing a pin.
  const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
  const fd = openSync(path, flags);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) throw new Error('Expected a regular asset file');
    if (!constants.O_NOFOLLOW) {
      const named = lstatSync(path);
      if (!named.isFile() || named.dev !== stat.dev || named.ino !== stat.ino) {
        throw new Error('Expected the original regular asset file');
      }
    }
    if (stat.size > sizeLimit(asset.kind)) throw new Error('Asset exceeds size limit');
    const buffer = Buffer.alloc(stat.size + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const count = readSync(fd, buffer, offset, buffer.length - offset, null);
      if (!count) break;
      offset += count;
    }
    if (offset !== stat.size) throw new Error('Asset size changed during import');
    const contents = buffer.subarray(0, offset);
    const digest = checkAsset(asset, contents, expected);
    return { entry: { ...asset, bytes: contents.length, sha256: digest }, contents };
  } finally {
    closeSync(fd);
  }
}

// Replace each path by rename, never by opening a pre-existing destination.
// Publish the manifest last so an interrupted update cannot claim success.
function publish(assets) {
  mkdirSync(OUT, { recursive: true });
  const staging = mkdtempSync(join(OUT, '.verified-'));
  try {
    const entries = [];
    for (const { entry, contents } of assets) {
      writeFileSync(join(staging, entry.file), contents, { flag: 'wx' });
      entries.push(entry);
    }
    const manifest = join(staging, 'manifest.json');
    writeFileSync(
      manifest,
      JSON.stringify({ generated: new Date().toISOString(), entries }, null, 2),
      { flag: 'wx' },
    );
    for (const { file } of entries) renameSync(join(staging, file), join(OUT, file));
    renameSync(manifest, MANIFEST_PATH);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

// ── 1. the prototype's pinned scripts ──────────────────────────────────────
//
// Exactly the versions `provider-onboarding-prototype.html` names. A different
// lucide version draws different icons, which is a silent baseline change.
const SCRIPTS = [
  {
    kind: 'script',
    source: 'https://unpkg.com/lucide@1.17.0/dist/umd/lucide.js',
    file: 'lucide-1.17.0.umd.js',
    licence: 'ISC (lucide)',
  },
  {
    kind: 'script',
    source: 'https://unpkg.com/@floating-ui/core@1.7.3/dist/floating-ui.core.umd.min.js',
    file: 'floating-ui.core-1.7.3.umd.min.js',
    licence: 'MIT (@floating-ui/core)',
  },
  {
    kind: 'script',
    source: 'https://unpkg.com/@floating-ui/dom@1.7.4/dist/floating-ui.dom.umd.min.js',
    file: 'floating-ui.dom-1.7.4.umd.min.js',
    licence: 'MIT (@floating-ui/dom)',
  },
];

// ── 2. Inter and Cairo, and the CSS that names them ────────────────────────
//
// The same request the application makes (`src/styles/fonts.css`), so the
// vendored copy is the one production actually uses.
const FONT_CSS_URL =
  'https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700;800;900&family=Cairo:wght@300;400;500;600;700;800;900&display=swap';

const stylesheet = {
  kind: 'stylesheet',
  source: FONT_CSS_URL,
  file: 'fonts.css',
  licence: 'SIL Open Font License 1.1 (font data)',
};

// Verify the stylesheet before trusting any of its font references.
function fontAssets(css) {
  const fontUrls = new Set([...css.matchAll(/url\(([^)]+)\)/gu)].map((m) => m[1]));
  if (fontUrls.size > 32) throw new Error('Too many fonts');
  return Array.from(fontUrls, (source) => {
    if (
      !/^https:\/\/fonts\.gstatic\.com\/s\/(?:cairo|inter)\/v\d+\/[a-zA-Z0-9_-]+\.woff2$/u.test(
        source,
      )
    ) {
      throw new Error('Unapproved font reference');
    }
    const file = `font-${sha256(source).slice(0, 20)}.woff2`;
    return { kind: 'font', source, file, licence: 'SIL Open Font License 1.1' };
  });
}

// The stylesheet keeps its ORIGINAL fonts.gstatic.com URLs, deliberately.
//
// Rewriting them to a relative path was the first attempt and it cannot work:
// the prototype's markup lives in a `srcdoc` iframe, so a relative URL resolves
// against the parent document — a `file://` URL, which Playwright does not
// intercept — and the prototype's own CSP `font-src` does not list `file:`
// either. Both failures are silent: the face is registered, never fetched, and
// the capture quietly renders Arial.
//
// `https://fonts.gstatic.com` is already in that CSP allowlist and is reliably
// interceptable, so the URLs stay as they are and the manifest maps each one to
// its local copy.

if (INPUT) {
  if (!lstatSync(INPUT).isDirectory()) throw new Error('Expected a reviewed input directory');
  const assets = SCRIPTS.map(readReviewed);
  const css = readReviewed(stylesheet);
  assets.push(...fontAssets(css.contents.toString('utf8')).map(readReviewed), css);
  publish(assets);
  console.log(`${assets.length} reviewed assets vendored into e2e/assets/vendor/`);
} else {
  for (const script of SCRIPTS) await verifyUpstream(script);
  const fonts = fontAssets(await verifyUpstream(stylesheet));
  for (const font of fonts) await verifyUpstream(font);
  console.log(
    `${SCRIPTS.length + fonts.length + 1} upstream assets verified without writing files`,
  );
}
