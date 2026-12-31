import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { gzipSync, gunzipSync } from 'node:zlib';
import { appleIncident, farmLogs, legacyIncident, readLogs } from './diagnostic-logs.mjs';
import { publishDiagnostics, replay } from './mobile-diagnostics.mjs';
import { evidence, fingerprintFile } from './mobile-evidence.mjs';
import { recordWebBuild } from './web-diagnostics.mjs';
import { webSymbols } from './web-symbols.mjs';

function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), 'bamrak-log-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function web(t) {
  const dir = scratch(t);
  const dist = join(dir, 'dist');
  const input = join(dir, 'evidence');
  const log = join(dir, 'app.log.gz');
  const env = {
    GITHUB_RUN_ID: '843',
    GITHUB_RUN_ATTEMPT: '2',
    GITHUB_SHA: 'b'.repeat(40),
    MOBILE_EVIDENCE_DIR: input,
    GITHUB_STEP_SUMMARY: join(dir, 'summary.md'),
  };
  mkdirSync(input);
  mkdirSync(dist);
  writeFileSync(join(dist, 'index.html'), '<html></html>');
  const chunk = join(dist, 'ui-0abf7epd.js');
  writeFileSync(chunk, 'f()');
  writeFileSync(
    chunk + '.map',
    JSON.stringify({
      version: 3,
      names: [],
      mappings: 'AAAA',
      sources: ['/build/private/Checkout.tsx'],
      sourcesContent: ['sensitiveSource'],
    }),
  );
  env.MOBILE_MANIFEST_SHA256 = recordWebBuild('unified', dist, env);
  assert.ok(!existsSync(chunk + '.map'));
  const symbols = join(input, webSymbols);
  assert.doesNotMatch(gunzipSync(readFileSync(symbols)).toString(), /sensitiveSource|private/);
  const payload =
    'TypeError: checkout bearer sample\n    at f (https://localhost/assets/ui-0abf7epd.js:1:1)\n';
  writeFileSync(log, gzipSync(payload.repeat(3)));
  return { env, log, dir, symbols, args: ['web', 'unified', input, dir, log] };
}

test('replays a matching gzip web failure, preserving indentation while removing source data', async (t) => {
  const { args, dir, env } = web(t);
  const text = await replay(args, env);
  assert.match(text, /Run 843 · attempt 2/u);
  assert.match(text, /^ {8}at f \(Checkout\.tsx:1:1\)/mu);
  assert.equal(text.match(/TypeError/gu)?.length, 1);
  assert.doesNotMatch(text, /private|sample|localhost/u);
  assert.equal(readFileSync(join(dir, 'diagnostics.md'), 'utf8'), text);
  assert.ok(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8').endsWith(text));
});

test('refuses mismatched run, substituted map or missing out-of-band receipt before publication', async (t) => {
  const { args, env, symbols, dir } = web(t);
  await assert.rejects(replay(args, { ...env, GITHUB_RUN_ATTEMPT: '1' }), /identity/u);
  await assert.rejects(replay(args, { ...env, MOBILE_MANIFEST_SHA256: '' }), /receipt/u);
  writeFileSync(symbols, 'another build');
  await assert.rejects(replay(args, env), /symbols/u);
  assert.ok(!existsSync(join(dir, 'diagnostics.md')));
});

test('bounds UTF-8 output and keeps Markdown payloads inside literal lines', async (t) => {
  const { args, env, log } = web(t);
  writeFileSync(
    log,
    gzipSync(
      Array.from(
        { length: 500 },
        (_, i) => 'Error: ' + i + ' [click](test) ' + 'فشل'.repeat(35),
      ).join('\n'),
    ),
  );
  const text = await replay(args, env);
  assert.ok(Buffer.byteLength(text) <= 8192);
  assert.match(text, /truncated/u);
  assert.match(text, /^ {4}Error: 0 \[click\]/mu);
});

test('streams only recorded logs from a failed farm run and rejects substitutions', (t) => {
  const dir = scratch(t);
  const manifest = {
    appId: 'com.bamrak.client',
    surface: 'unified',
    runId: '14',
    attempt: '2',
    sha: 'a'.repeat(40),
    prefix: 'bamrak/14/2/unified/',
  };
  const path = '001-logcat.gz';
  const logfile = join(dir, path);
  writeFileSync(logfile, gzipSync('Error: app crash'));
  const { bytes, sha256 } = fingerprintFile(logfile);
  const result = {
    ...manifest,
    apkSha256: 'c'.repeat(64),
    status: 'failed',
    outputs: [
      { path, downloaded: true, size: bytes, sha256 },
      { path: '002-video.mp4', downloaded: true },
    ],
  };
  writeFileSync(join(dir, 'farm.json'), JSON.stringify(result));
  manifest.files = { 'universal.apk': { sha256: result.apkSha256 } };
  const logs = () => [...readLogs(farmLogs(dir, manifest))];
  assert.deepEqual(logs(), [{ text: 'Error: app crash', ips: false }]);
  writeFileSync(logfile, 'substituted');
  assert.throws(logs, /checksum/u);
  manifest.attempt = '1';
  assert.throws(logs, /another build/u);
});

test('reads zip logs without extracting files and limits decompression', (t) => {
  const dir = scratch(t);
  const path = join(dir, 'test.zip');
  writeFileSync(join(dir, 'logcat.txt'), 'scoped');
  writeFileSync(join(dir, 'movie.mp4'), 'other');
  execFileSync('python3', ['-I', '-m', 'zipfile', '-c', path, 'logcat.txt', 'movie.mp4'], {
    cwd: dir,
  });
  assert.deepEqual([...readLogs([{ path }])], [{ text: 'scoped', ips: false }]);
  writeFileSync(path, gzipSync(Buffer.alloc(17 * 1024 * 1024, 65)));
  assert.throws(() => [...readLogs([{ path }])]);
  writeFileSync(path, Buffer.from([31, 139, 0, 1]));
  assert.throws(() => [...readLogs([{ path }])]);
});

test('Apple incidents use the crashing thread, exact bundle and executable offsets only', () => {
  const id = 'com.bamrak.client';
  const image = {
    name: 'App',
    uuid: 'b'.repeat(32),
    arch: 'arm64',
    path: '/apps/App.app/App',
    base: 4096,
    size: 1024,
  };
  const frames = [
    { imageIndex: 0, imageOffset: 1 },
    { imageIndex: 1, imageOffset: 2 },
  ];
  const body = {
    bundleInfo: { CFBundleIdentifier: id },
    exception: { type: 'EXC_BAD_ACCESS' },
    faultingThread: 1,
    usedImages: [image, { name: 'External' }],
    threads: [{}, { frames }],
  };
  const report = () => JSON.stringify({ bundleID: id }) + '\n' + JSON.stringify(body);
  const incident = appleIncident(report(), id);
  assert.equal(incident.text, 'Crash EXC_BAD_ACCESS\n0 App 0x1001 0x1000 + 1');
  assert.equal(incident.image.uuid, image.uuid);
  assert.equal(appleIncident(report(), 'com.bamrak.professional'), null);
  frames[0].imageOffset = image.size;
  assert.throws(() => appleIncident(report(), id));
  const legacy =
    'Identifier: ' +
    id +
    '\nThread 0 Crashed:\n0 App 0x1001\n1 App 0x1002\n\nBinary Images:\n0x1000 - 0x2000 App arm64 <' +
    image.uuid +
    '> /apps/App.app/App\n';
  assert.equal(legacyIncident(legacy, id).text, 'Crash\n0 App 0x1001\n1 App 0x1002');
});

test('early native failure records the build stage even before symbols or an app process exist', async (t) => {
  for (const [platform, stage] of [
    ['android', 'bundleRelease'],
    ['ios', 'simulatorInstall'],
  ]) {
    const dir = scratch(t);
    const env = { GITHUB_SHA: 'a'.repeat(40), GITHUB_RUN_ID: '44', GITHUB_RUN_ATTEMPT: '2' };
    const report = evidence(env, { surface: 'unified', id: 'com.bamrak.client' }, platform, dir);
    report.stage(stage);
    const summary = await publishDiagnostics(
      { surface: 'unified', platform, env, evidenceDir: report.dir, outputDir: report.dir },
      [],
    );
    report.finish(false);
    assert.ok(summary.includes(stage));
    assert.match(summary, /No device logs available/u);
    assert.equal(JSON.parse(readFileSync(join(report.dir, 'manifest.json'))).status, 'failed');
  }
});
