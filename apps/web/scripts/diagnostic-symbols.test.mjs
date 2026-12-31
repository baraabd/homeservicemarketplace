import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { ciIdentity, fingerprintFile } from './mobile-evidence.mjs';
import { deobfuscate, diagnosticManifest } from './diagnostic-symbols.mjs';

const mapping =
  '# pg_map_id: 9ffc137\ncom.bamrak.client.Booking -> a.b:\n    1:1:void save():42:42 -> c\n';
const trace = 'java.lang.IllegalStateException\n    at a.b.c(SourceFile:1)';
const restored =
  'java.lang.IllegalStateException\n    at com.bamrak.client.Booking.save(Booking.java:42)';
const id = '16D23D0E-7691-44CD-81D3-4DFE4A2432DE';
const image = {
  uuid: id.toLowerCase().replaceAll('-', ''),
  loadAddress: '0x104000000',
  arch: 'arm64',
};
const frame = '0   App  0x104000123 0x104000000 + 291';

function fixture(t, platform = 'android', name = 'mapping.txt', build) {
  const evidenceDir = mkdtempSync(join(tmpdir(), 'diagnostic-test-'));
  t.after(() => rmSync(evidenceDir, { recursive: true, force: true }));
  const env = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    JAVA_HOME: process.env.JAVA_HOME || evidenceDir,
    ANDROID_HOME: process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || evidenceDir,
    GITHUB_RUN_ID: '534220',
    GITHUB_RUN_ATTEMPT: '2',
    GITHUB_SHA: 'a'.repeat(40),
    MOBILE_SOURCE_SHA: 'b'.repeat(40),
  };
  const path = join(evidenceDir, name);
  const crashImage = build ? build(evidenceDir) : image;
  if (!build) writeFileSync(path, platform === 'android' ? mapping : 'archive');
  const manifest = join(evidenceDir, 'manifest.json');
  const surface = 'unified';
  writeFileSync(
    manifest,
    JSON.stringify({
      ...ciIdentity(env, surface),
      platform,
      schema: 1,
      sourceSha: env.MOBILE_SOURCE_SHA,
      status: 'failed',
      files: { [name]: fingerprintFile(path) },
      ios: { uuids: [build ? crashImage.uuid : id] },
    }),
  );
  env.MOBILE_MANIFEST_SHA256 = fingerprintFile(manifest).sha256;
  return { evidenceDir, env, surface, platform, image: crashImage };
}

test('retrace checks run, attempt, platform, app, source, merge SHA, receipt and map before running', async (t) => {
  const options = fixture(t);
  const { env, evidenceDir } = options;
  const run = t.mock.fn();
  for (const surface of ['seeker', 'provider'])
    await assert.rejects(deobfuscate(trace, { ...options, surface }, run), /Invalid CI/);
  for (const patch of [
    { platform: 'ios' },
    ...Object.keys(env)
      .filter((key) => /^(?:GITHUB|MOBILE)_/u.test(key))
      .map((key) => ({ env: { ...env, [key]: key.includes('RUN_') ? '99' : 'c'.repeat(40) } })),
  ])
    await assert.rejects(deobfuscate(trace, { ...options, ...patch }, run), /manifest|identity/iu);
  await assert.rejects(
    deobfuscate(trace.replace('SourceFile', 'r8-map-id-abcd123'), options, run),
    /another mapping/,
  );
  writeFileSync(join(evidenceDir, 'mapping.txt'), mapping.replace('Booking', 'Missing'));
  await assert.rejects(deobfuscate(trace, options, run), /digest/);
  assert.equal(run.mock.callCount(), 0);
});

test('failed builds can be retraced with a private copy of verified bytes', async (t) => {
  const options = fixture(t);
  assert.equal(diagnosticManifest(options).status, 'failed');
  let file;
  const result = await deobfuscate(trace, options, (tool, args, input) => {
    file = args.at(-1);
    assert.ok(!file.startsWith(options.evidenceDir));
    assert.equal(readFileSync(file, 'utf8'), mapping);
    assert.equal(input, trace);
    assert.ok(!args.includes(trace));
    return restored + '\n';
  });
  assert.equal(result, restored);
  assert.equal(existsSync(file), false);
});

if (process.env.MOBILE_TEST_RETRACE === 'true') {
  test('Android SDK retrace restores class, method, source, line and indentation', async (t) => {
    assert.equal(await deobfuscate(trace, fixture(t)), restored);
  });
}

test('iOS checks crash UUID, architecture, program counter and archive UUID before calling atos', async (t) => {
  const options = fixture(t, 'ios', 'symbols.zip');
  const run = t.mock.fn((tool, [argument]) => {
    if (argument === '-p') return Buffer.from('DWARF');
    if (argument === 'dwarfdump') return 'UUID: ' + id + ' (x86_64) App';
    throw new Error('Unexpected atos invocation');
  });
  await assert.rejects(
    deobfuscate(frame, { ...options, image: { ...image, uuid: 'f'.repeat(32) } }, run),
    /image/,
  );
  await assert.rejects(deobfuscate(frame.replace('+ 291', '+ 290'), options, run), /address/);
  assert.equal(run.mock.callCount(), 0);
  await assert.rejects(deobfuscate(frame, options, run), /architecture/);
  assert.equal(run.mock.callCount(), 2);
});

test('iOS reads only the expected DWARF member and preserves unrelated frames', async (t) => {
  for (const name of ['symbols.zip', 'dSYMs.zip']) {
    const options = fixture(t, 'ios', name);
    const trace = frame + '\n1   libExample 0x1234';
    const result = await deobfuscate(trace, options, (tool, args) => {
      if (args[0] === '-p') {
        const prefix = name === 'dSYMs.zip' ? 'dSYMs/' : '';
        assert.equal(args.at(-1), prefix + 'App.app.dSYM/Contents/Resources/DWARF/App');
        return Buffer.from('DWARF');
      }
      if (args[0] === 'dwarfdump') return 'UUID: ' + id + ' (arm64) App';
      assert.equal(args[0], 'atos');
      assert.deepEqual(args.slice(-3), ['-l', '0x104000000', '0x104000123']);
      return 'Booking.save() (Booking.swift:42)\n';
    });
    assert.equal(
      result,
      '0   App  0x104000123 Booking.save() (Booking.swift:42)\n1   libExample 0x1234',
    );
  }
});

if (process.env.MOBILE_TEST_ATOS === 'true') {
  test('Apple tools recover a native function from a matching private dSYM', async (t) => {
    const options = fixture(t, 'ios', 'symbols.zip', (cwd) => {
      const run = (tool, args) =>
        execFileSync(tool, args, { cwd, timeout: 60000, killSignal: 'SIGKILL', encoding: 'utf8' });
      const xcrun = (...args) => run('/usr/bin/xcrun', args);
      // Compile without executing. Derive UUID, architecture, program counter
      // and Mach-O base from this exact binary on Apple silicon or Intel.
      writeFileSync(
        join(cwd, 'booking.c'),
        'int bookingSave(int n) { return n+1; }\nint main(void) { return bookingSave(0); }\n',
      );
      xcrun('clang', '-g', '-O0', '-c', 'booking.c', '-o', 'booking.o');
      xcrun('clang', 'booking.o', '-o', 'App');
      xcrun('dsymutil', 'App', '-o', 'App.app.dSYM');
      run('/usr/bin/ditto', ['-c', '-k', '--keepParent', 'App.app.dSYM', 'symbols.zip']);
      const [, uuid, arch] = /UUID: ([\da-f-]{36}) \((\w+)\)/iu.exec(
        xcrun('dwarfdump', '--uuid', 'App'),
      );
      const table = xcrun('nm', 'App');
      const base = /^([\da-f]+)\s+\w\s+__mh_execute_header$/imu.exec(table)[1];
      const pc = /^([\da-f]+)\s+\w\s+_bookingSave$/imu.exec(table)[1];
      return { uuid, arch, loadAddress: '0x' + base, pc: '0x' + pc };
    });
    const output = await deobfuscate('0 App ' + options.image.pc, options);
    assert.match(output, /bookingSave/u);
  });
}
