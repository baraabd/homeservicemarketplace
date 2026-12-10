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

function run(t, { manifest, acceptNew = false } = {}) {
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
    const allowed = new Set(${JSON.stringify(urls)});
    globalThis.fetch = async (url) => {
      if (!allowed.has(String(url))) throw new Error('Unexpected fixture network source');
      return { ok: true, arrayBuffer: async () => new TextEncoder().encode(${JSON.stringify(bytes)}).buffer };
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
