import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  mkdtempSync,
  mkdirSync,
  copyFileSync,
  writeFileSync,
  readFileSync,
  readdirSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const source = fileURLToPath(new URL('./vendor-prototype-assets.mjs', import.meta.url));
const urls = [
  'https://unpkg.com/lucide@1.17.0/dist/umd/lucide.js',
  'https://unpkg.com/@floating-ui/core@1.7.3/dist/floating-ui.core.umd.min.js',
  'https://unpkg.com/@floating-ui/dom@1.7.4/dist/floating-ui.dom.umd.min.js',
  'https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700;800;900&family=Cairo:wght@300;400;500;600;700;800;900&display=swap',
];
const bytes = '/* inert vendoring fixture, never executed */';
const digest = createHash('sha256').update(bytes).digest('hex');

const font = 'https://fonts.gstatic.com/s/cairo/v31/test.woff2';
const css = `@font-face { src: url(${font}) }`;

function run(
  t,
  {
    manifest,
    acceptNew = false,
    stylesheet = bytes,
    oversized = false,
    fontBytes = 'wOF2test',
  } = {},
) {
  const dir = mkdtempSync(join(tmpdir(), 'hsm-vendor-pins-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const script = join(dir, 'vendor-prototype-assets.mjs');
  const out = join(dir, 'vendor');
  copyFileSync(source, script);
  mkdirSync(out);
  if (manifest !== undefined) writeFileSync(join(out, 'manifest.json'), manifest);
  writeFileSync(join(out, 'untouched.txt'), 'existing asset');
  // The actual script runs in a separate process with its sole network entry
  // point replaced. No real request, import of downloaded code or fixture
  // refresh occurs. The script writes only its test-owned temporary directory.
  const result = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '--eval',
      `
    import { pathToFileURL } from 'node:url';
    const allowed = new Set(${JSON.stringify([...urls, font])});
    globalThis.fetch = async (url, options) => {
      if (!allowed.has(url)) throw new Error('Unexpected fixture network source');
      if (options.redirect !== 'error' || !options.signal) throw new Error('Unbounded fetch');
      if (url === ${JSON.stringify(font)}) return new Response(${JSON.stringify(fontBytes)});
      if (url === ${JSON.stringify(urls[3])}) {
        return new Response(${oversized} ? 'a'.repeat(512 * 1024 + 1) : ${JSON.stringify(stylesheet)});
      }
      return new Response(${JSON.stringify(bytes)});
    };
    await import(pathToFileURL(process.argv[1]).href);
  `,
      script,
    ],
    {
      encoding: 'utf8',
      timeout: 5000,
      env: { ...process.env, REVENDOR_ACCEPT_NEW_HASHES: acceptNew ? '1' : '0' },
    },
  );
  assert.ifError(result.error);
  assert.equal(readFileSync(join(out, 'untouched.txt'), 'utf8'), 'existing asset');
  return { result, out };
}

for (const [name, manifest] of [
  ['missing', undefined],
  ['empty', JSON.stringify({ entries: [] })],
  ['malformed', '{broken'],
  [
    'unrelated',
    JSON.stringify({ entries: [{ source: 'https://unrelated.example.test', sha256: digest }] }),
  ],
]) {
  test(`refuses ${name} pin inventory without accepting new hashes`, (t) => {
    const { result, out } = run(t, { manifest });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /not in the existing manifest/u);
    assert.deepEqual(
      readdirSync(out).sort(),
      manifest === undefined ? ['untouched.txt'] : ['manifest.json', 'untouched.txt'],
    );
    if (manifest !== undefined)
      assert.equal(readFileSync(join(out, 'manifest.json'), 'utf8'), manifest);
  });
}

test('writes only bytes matching the complete reviewed pin inventory', (t) => {
  const manifest = JSON.stringify({ entries: urls.map((source) => ({ source, sha256: digest })) });
  const { result, out } = run(t, { manifest });
  assert.equal(result.status, 0, result.stderr);
  const saved = JSON.parse(readFileSync(join(out, 'manifest.json'), 'utf8'));
  assert.equal(saved.entries.length, 4);
  for (const entry of saved.entries) {
    assert.equal(entry.sha256, digest);
    assert.equal(readFileSync(join(out, entry.file), 'utf8'), bytes);
  }
});

test('a changed upstream hash cannot overwrite the existing inventory or asset', (t) => {
  const manifest = JSON.stringify({
    entries: urls.map((source) => ({ source, sha256: '0'.repeat(64) })),
  });
  const { result, out } = run(t, { manifest });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Refusing to overwrite/u);
  assert.deepEqual(readdirSync(out).sort(), ['manifest.json', 'untouched.txt']);
  assert.equal(readFileSync(join(out, 'manifest.json'), 'utf8'), manifest);
});

test('first-time pin creation requires the existing explicit operator opt-in', (t) => {
  const { result, out } = run(t, { acceptNew: true });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(readFileSync(join(out, 'manifest.json'), 'utf8')).entries.length, 4);
});

test('a late stylesheet mismatch leaves every script and the inventory untouched', (t) => {
  const manifest = JSON.stringify({ entries: urls.map((source) => ({ source, sha256: digest })) });
  const { result, out } = run(t, { manifest, stylesheet: css, acceptNew: true });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Refusing to overwrite/u);
  assert.deepEqual(readdirSync(out).sort(), ['manifest.json', 'untouched.txt']);
  assert.equal(readFileSync(join(out, 'manifest.json'), 'utf8'), manifest);
});

test('first use cannot repair an ambiguous pin by silently trusting new downloads', (t) => {
  const pin = { source: urls[0], sha256: digest };
  const manifest = JSON.stringify({ entries: [pin, pin] });
  const { result, out } = run(t, { manifest, acceptNew: true });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /malformed pin inventory/u);
  assert.equal(readFileSync(join(out, 'manifest.json'), 'utf8'), manifest);
});

for (const [label, opts, error] of [
  [
    'unapproved font reference',
    { stylesheet: 'url(https://example.test/fixture.woff2)' },
    /Unapproved font reference/u,
  ],
  ['unsupported font format', { stylesheet: css, fontBytes: bytes }, /Invalid WOFF2 font/u],
  ['oversized stylesheet', { oversized: true }, /size limit/u],
  ['empty stylesheet', { stylesheet: '' }, /Empty asset/u],
]) {
  test(`rejects ${label} before publishing any asset`, (t) => {
    const { result, out } = run(t, { acceptNew: true, ...opts });
    assert.equal(result.status, 1);
    assert.match(result.stderr, error);
    assert.deepEqual(readdirSync(out), ['untouched.txt']);
  });
}

test('verified fonts keep their deterministic filename and original stylesheet references', (t) => {
  const { result, out } = run(t, { acceptNew: true, stylesheet: css });
  assert.equal(result.status, 0, result.stderr);
  const { entries } = JSON.parse(readFileSync(join(out, 'manifest.json'), 'utf8'));
  const entry = entries.find((item) => item.source === font);
  assert.equal(
    entry.file,
    `font-${createHash('sha256').update(font).digest('hex').slice(0, 20)}.woff2`,
  );
  assert.equal(readFileSync(join(out, entry.file), 'utf8'), 'wOF2test');
  assert.equal(readFileSync(join(out, 'fonts.css'), 'utf8'), css);
});
