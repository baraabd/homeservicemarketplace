import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import apps from '../mobile-apps.json' with { type: 'json' };
import { availablePhone, nativeArchitecture } from './device-ios.mjs';
import { evidence, fingerprintFile } from './mobile-evidence.mjs';
import { verifyFarmInput } from './verify-farm-input.mjs';

function fixture(t) {
  const temp = mkdtempSync(join(tmpdir(), 'bamrak-receipt-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const dir = join(temp, 'artifacts');
  mkdirSync(dir);
  const env = {
    GITHUB_RUN_ID: '1234567890123456789',
    GITHUB_RUN_ATTEMPT: '2',
    GITHUB_SHA: 'a'.repeat(40),
    MOBILE_EVIDENCE_DIR: dir,
    ANDROID_STORE_PASSWORD: 'never-log-this',
  };
  const report = evidence(env, apps[0], 'android', temp);
  const file = join(temp, 'temporary');
  writeFileSync(file, 'placeholder');
  report.stage('android', { versionCode: 1 });
  report.keep(file, 'mapping.txt');
  report.stage('extract', { spec: { sdkVersion: 35 } });
  report.stage('integrity', { certificateChain: ['0'.repeat(64)] });
  report.keep(file, 'universal.apk');
  const manifest = join(dir, 'manifest.json');
  function finish(ok) {
    report.finish(ok);
    env.MOBILE_MANIFEST_SHA256 = fingerprintFile(manifest).sha256;
  }
  return { dir, env, report, file, manifest, finish };
}

test('failed installation retains the original run ID, attempt and mapping', (t) => {
  const { dir, env, report, file, manifest, finish } = fixture(t);
  report.stage('installAndLaunch');
  assert.throws(() => report.keep(file, 'private.p12'));
  finish(false);
  const output = readFileSync(manifest, 'utf8');
  assert.ok(!output.includes(env.ANDROID_STORE_PASSWORD));
  const result = JSON.parse(output);
  assert.equal(result.runId, env.GITHUB_RUN_ID);
  assert.equal(result.attempt, env.GITHUB_RUN_ATTEMPT);
  assert.equal(result.status, 'failed');
  assert.equal(result.stage, 'installAndLaunch');
  assert.deepEqual(result.files['mapping.txt'], fingerprintFile(file));
  assert.throws(() => verifyFarmInput(dir, apps[0].surface, env), /Wrong CI/);
  assert.throws(() => evidence(env, apps[0], 'android', dir), /EEXIST/);
});

test('rejects substitutions of app, run, commit, map, APK or manifest before cloud access', (t) => {
  const { dir, env, manifest, finish } = fixture(t);
  finish(true);
  const verify = t.mock.fn();
  const check = (patch = {}, app = apps[0]) =>
    verifyFarmInput(dir, app.surface, { ...env, ...patch }, verify);
  check();
  assert.equal(verify.mock.calls[0].arguments[0].app.id, apps[0].id);
  for (const patch of [
    { GITHUB_RUN_ATTEMPT: '3' },
    { GITHUB_RUN_ID: '23' },
    { GITHUB_SHA: 'b'.repeat(40) },
  ])
    assert.throws(() => check(patch), /Wrong CI/);
  for (const surface of ['seeker', 'provider'])
    assert.throws(() => check({}, { surface }), /Invalid CI/);
  for (const name of ['mapping.txt', 'universal.apk']) {
    writeFileSync(join(dir, name), 'changed');
    assert.throws(() => check(), /digest/);
    writeFileSync(join(dir, name), 'placeholder');
  }
  const receipt = JSON.parse(readFileSync(manifest));
  writeFileSync(manifest, JSON.stringify({ ...receipt, appId: 'com.bamrak.professional' }));
  assert.throws(
    () => check({ MOBILE_MANIFEST_SHA256: fingerprintFile(manifest).sha256 }),
    /Wrong CI/,
  );
  writeFileSync(manifest, '{}');
  assert.throws(() => check(), /Untrusted/);
  assert.equal(verify.mock.callCount(), 1);
});

test('selects a matching available iPhone and rejects translated simulator hosts', () => {
  const runtime = 'com.apple.CoreSimulator.SimRuntime.iOS-26-5';
  const model = 'com.apple.CoreSimulator.SimDeviceType.iPhone-17';
  const device = { deviceTypeIdentifier: model, isAvailable: true };
  assert.deepEqual(
    availablePhone({
      devices: {
        [runtime]: [device],
        ['com.apple.CoreSimulator.SimRuntime.iOS-27-0']: [{ ...device, isAvailable: false }],
      },
    }),
    { runtime, model },
  );
  assert.throws(() => availablePhone({ devices: {} }));
  assert.equal(nativeArchitecture('darwin', true, 'arm64'), 'arm64');
  assert.equal(nativeArchitecture('darwin', false, 'x64'), 'x86_64');
  assert.throws(() => nativeArchitecture('darwin', true, 'x64'));
  assert.throws(() => nativeArchitecture('linux', false, 'x64'));
});

test('local simulator outputs are captured without copying symbols or screenshots onto themselves', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'bamrak-local-ios-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const report = evidence({}, apps[0], 'ios', dir);
  for (const name of ['symbols.zip', 'screen.png']) {
    const source = join(dir, name);
    writeFileSync(source, 'simulator output');
    report.keep(source, name);
    assert.equal(readFileSync(source, 'utf8'), 'simulator output');
  }
  report.finish(true);
});
