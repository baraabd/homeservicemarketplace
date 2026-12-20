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
// Run once:  node e2e/assets/vendor-prototype-assets.mjs
// Output:    e2e/assets/vendor/  + manifest.json (source, version, licence, sha256)
//
// The immutable reference files are never touched — interception happens at
// request time in the spec.

import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, 'vendor');
mkdirSync(OUT, { recursive: true });
if (!lstatSync(OUT).isDirectory()) throw new Error('Expected a local vendor directory');

// ── integrity: what is already pinned ──────────────────────────────────────
//
// Every byte below arrives over the network from a third-party CDN, and this
// script's whole job is to put those bytes on disk. That is only safe while
// the bytes are the ones already reviewed and pinned.
//
// So a re-run is a VERIFICATION, not a refresh: the previous manifest's
// SHA-256 is the expected value, and a download that does not match it is
// never written. Without this, a compromised or silently-updated CDN would
// rewrite the visual baselines and the change would show up as an unexplained
// pixel diff rather than as the supply-chain event it is.
//
// Deliberately opt-IN to accept new bytes, so bumping a pinned version is an
// explicit act that shows up in review:
//
//   REVENDOR_ACCEPT_NEW_HASHES=1 node e2e/assets/vendor-prototype-assets.mjs
const MANIFEST_PATH = join(OUT, 'manifest.json');
const ACCEPT_NEW = process.env.REVENDOR_ACCEPT_NEW_HASHES === '1';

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

// Bound the decoded body as it arrives, even when Content-Length is absent.
// No file is published until every member of this small set has been verified.
async function fetchVerified({ source, file, kind, licence }) {
  const expected = pinned.get(source);
  if (!expected && !ACCEPT_NEW) {
    throw new Error(
      `integrity: ${source} is not in the existing manifest.\n` +
        '  Re-run with REVENDOR_ACCEPT_NEW_HASHES=1 to pin it for the first time.',
    );
  }
  const res = await fetch(source, {
    headers: { 'User-Agent': UA },
    redirect: 'error',
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok || !res.body) throw new Error(`${source} -> ${res.status}`);
  const limit = kind === 'script' ? 2 * 1024 * 1024 : 512 * 1024;
  const chunks = [];
  let bytes = 0;
  for await (const chunk of res.body) {
    bytes += chunk.byteLength;
    if (bytes > limit) throw new Error('Asset exceeds size limit');
    chunks.push(chunk);
  }
  if (!bytes) throw new Error('Empty asset');
  const contents = Buffer.concat(chunks, bytes);
  const digest = sha256(contents);
  if (expected && expected !== digest) {
    throw new Error(`integrity: ${source} changed under a pinned URL. Refusing to overwrite.`);
  }
  if (kind === 'font' && contents.toString('latin1', 0, 4) !== 'wOF2') {
    throw new Error('Invalid WOFF2 font');
  }
  return { entry: { kind, source, file, licence, bytes, sha256: digest }, contents };
}

// Replace each path by rename, never by opening a pre-existing destination.
// Publish the manifest last so an interrupted update cannot claim success.
function publish(assets) {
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
    url: 'https://unpkg.com/lucide@1.17.0/dist/umd/lucide.js',
    file: 'lucide-1.17.0.umd.js',
    licence: 'ISC (lucide)',
  },
  {
    url: 'https://unpkg.com/@floating-ui/core@1.7.3/dist/floating-ui.core.umd.min.js',
    file: 'floating-ui.core-1.7.3.umd.min.js',
    licence: 'MIT (@floating-ui/core)',
  },
  {
    url: 'https://unpkg.com/@floating-ui/dom@1.7.4/dist/floating-ui.dom.umd.min.js',
    file: 'floating-ui.dom-1.7.4.umd.min.js',
    licence: 'MIT (@floating-ui/dom)',
  },
];

const assets = [];
for (const { url, file, licence } of SCRIPTS) {
  assets.push(await fetchVerified({ kind: 'script', source: url, file, licence }));
}

// ── 2. Inter and Cairo, and the CSS that names them ────────────────────────
//
// The same request the application makes (`src/styles/fonts.css`), so the
// vendored copy is the one production actually uses.
const FONT_CSS_URL =
  'https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700;800;900&family=Cairo:wght@300;400;500;600;700;800;900&display=swap';

// Verify the stylesheet before trusting any of its font references.
const stylesheet = await fetchVerified({
  kind: 'stylesheet',
  source: FONT_CSS_URL,
  file: 'fonts.css',
  licence: 'SIL Open Font License 1.1 (font data)',
});
const css = stylesheet.contents.toString('utf8');
const fontUrls = new Set([...css.matchAll(/url\(([^)]+)\)/gu)].map((m) => m[1]));
if (fontUrls.size > 32) throw new Error('Too many fonts');
for (const source of fontUrls) {
  if (
    !/^https:\/\/fonts\.gstatic\.com\/s\/(?:cairo|inter)\/v\d+\/[a-zA-Z0-9_-]+\.woff2$/u.test(
      source,
    )
  ) {
    throw new Error('Unapproved font reference');
  }
  const file = `font-${sha256(source).slice(0, 20)}.woff2`;
  assets.push(
    await fetchVerified({ kind: 'font', source, file, licence: 'SIL Open Font License 1.1' }),
  );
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

assets.push(stylesheet);
publish(assets);
console.log(`${assets.length} assets vendored into e2e/assets/vendor/`);
