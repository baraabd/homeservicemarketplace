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
    remote = false,
    requireHandle = false,
    directoryInsteadOfFile = false,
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
  const input = join(dir, 'reviewed');
  if (!remote) {
    mkdirSync(input);
    for (const scriptFile of [
      'lucide-1.17.0.umd.js',
      'floating-ui.core-1.7.3.umd.min.js',
      'floating-ui.dom-1.7.4.umd.min.js',
    ]) {
      writeFileSync(join(input, scriptFile), bytes);
    }
    if (directoryInsteadOfFile) mkdirSync(join(input, 'fonts.css'));
    else
      writeFileSync(join(input, 'fonts.css'), oversized ? 'a'.repeat(512 * 1024 + 1) : stylesheet);
    writeFileSync(
      join(input, `font-${createHash('sha256').update(font).digest('hex').slice(0, 20)}.woff2`),
      fontBytes,
    );
  }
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
    import fs from 'node:fs';
    import { syncBuiltinESMExports } from 'node:module';
    if (${requireHandle}) {
      const read = fs.readFileSync;
      fs.readFileSync = (file, ...args) => {
        if(typeof file === 'string' && file.includes('reviewed')) throw new Error('Opened reviewed asset by path');
        return read(file, ...args);
      };
      syncBuiltinESMExports();
    }
    const allowed = new Set(${JSON.stringify([...urls, font])});
    globalThis.fetch = async (url, options) => {
      if (!${remote}) throw new Error('Offline imports must never fetch');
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
      env: {
        ...process.env,
        REVENDOR_SOURCE_DIR: remote ? '' : input,
        REVENDOR_ACCEPT_NEW_HASHES: acceptNew ? '1' : '0',
      },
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

test('a changed local hash cannot overwrite the existing inventory or asset', (t) => {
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

test('first use cannot repair an ambiguous pin by silently trusting new inputs', (t) => {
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

test('online verification never publishes even digest-matched remote bytes', (t) => {
  const manifest = JSON.stringify({ entries: urls.map((source) => ({ source, sha256: digest })) });
  const { result, out } = run(t, { manifest, remote: true });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /verified/u);
  assert.deepEqual(readdirSync(out).sort(), ['manifest.json', 'untouched.txt']);
  assert.equal(readFileSync(join(out, 'manifest.json'), 'utf8'), manifest);
});

test('online verification rejects a changed upstream stylesheet without publishing', (t) => {
  const manifest = JSON.stringify({ entries: urls.map((source) => ({ source, sha256: digest })) });
  const { result, out } = run(t, { manifest, remote: true, stylesheet: css });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Refusing to overwrite/u);
  assert.deepEqual(readdirSync(out).sort(), ['manifest.json', 'untouched.txt']);
  assert.equal(readFileSync(join(out, 'manifest.json'), 'utf8'), manifest);
});

test('online verification cannot accept an unreviewed download even with opt-in', (t) => {
  const { result, out } = run(t, { remote: true, acceptNew: true });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /not in the existing manifest/u);
  assert.deepEqual(readdirSync(out), ['untouched.txt']);
});

test('online verification bounds the response before checking its digest', (t) => {
  const manifest = JSON.stringify({ entries: urls.map((source) => ({ source, sha256: digest })) });
  const { result, out } = run(t, { manifest, remote: true, oversized: true });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /size limit/u);
  assert.deepEqual(readdirSync(out).sort(), ['manifest.json', 'untouched.txt']);
});

test('every installed visual fixture matches its reviewed byte length and SHA-256 pin', () => {
  const vendor = fileURLToPath(new URL('./vendor/', import.meta.url));
  const manifest = JSON.parse(readFileSync(join(vendor, 'manifest.json'), 'utf8'));
  assert.ok(manifest.entries.length > 0);
  const files = new Set();
  for (const { file, bytes: expectedBytes, sha256 } of manifest.entries) {
    assert.match(file, /^[a-zA-Z0-9._-]+\.(?:js|css|woff2)$/u);
    assert.ok(!files.has(file), file);
    files.add(file);
    const contents = readFileSync(join(vendor, file));
    assert.equal(contents.length, expectedBytes, file);
    assert.equal(createHash('sha256').update(contents).digest('hex'), sha256, file);
  }
  assert.deepEqual([...files, 'manifest.json'].sort(), readdirSync(vendor).sort());
});

test('offline validation and reading use the same open file handle', (t) => {
  const { result, out } = run(t, { acceptNew: true, requireHandle: true });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(join(out, 'fonts.css'), 'utf8'), bytes);
});

test('rejects a directory supplied in place of a reviewed file before publishing', (t) => {
  const { result, out } = run(t, { acceptNew: true, directoryInsteadOfFile: true });
  assert.notEqual(result.status, 0);
  assert.deepEqual(readdirSync(out), ['untouched.txt']);
});
