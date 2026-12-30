import assert from 'node:assert/strict';
import { readFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import apps from '../mobile-apps.json' with { type: 'json' };
import { canEmulate, getAndroidDevice, installAndSmoke } from './device-android.mjs';

const env = { ANDROID_HOME: tmpdir(), MOBILE_AVD_NAME: 'bamrak' };
const app = apps[0];
const apks = ['base.apk', 'config.x86_64.apk', 'config.ar.apk'].map((name) => join(tmpdir(), name));
const spec = {
  supportedAbis: ['x86_64'],
  supportedLocales: ['ar-SY', 'en-US'],
  screenDensity: 420,
  sdkVersion: 35,
};
const usable = 'accel:\n0\nKVM (version 12) is installed and usable.\naccel';

function fixture(overrides = {}) {
  const calls = [];
  const logs = [];
  const commands = {
    'Acceleration check': usable,
    'Discover emulator ports': 'List of devices attached\nemulator-5554\tdevice',
    'Android startup': '1',
    'Confirm emulator identity': 'bamrak\nOK',
    'Install APK set': 'Success',
    'Read device clock': '1600000000',
    'Launch activity': 'Starting: Intent {}\nStatus: ok\nWaitTime: 121',
    'Read application PID': '4321',
    'Read crash events': '',
    'Remove smoke installation': 'Success',
    ...overrides,
  };
  const host = {
    platform: 'linux',
    checkKvm: () => true,
    launchEmulator(_, args) {
      calls.push(args);
      return { stopped: () => false, close: () => calls.push(['close']) };
    },
    deviceSpec: async (_, serial) => {
      calls.push(['get-device-spec', serial]);
      return { ...spec, otherField: 'ignored' };
    },
    async command(_, label, tool, args, timeout) {
      assert.ok(timeout > 0 && timeout <= 90000);
      assert.ok(tool.startsWith(env.ANDROID_HOME));
      calls.push(args);
      assert.ok(label in commands, label);
      return typeof commands[label] === 'function' ? commands[label]() : commands[label];
    },
    sleep: async (ms) => {
      calls.push(['sleep', ms]);
    },
  };
  const log = (line) => logs.push(line);
  const target = { env, log, device: { serial: 'lab-phone' }, apks, app };
  return { calls, logs, host, target };
}

test('no boot or ADB operation without a configured device and hardware acceleration', async () => {
  for (const probe of [
    () => false,
    () => {
      throw new Error('Permission denied');
    },
  ]) {
    const { host, calls, target } = fixture();
    host.checkKvm = probe;
    assert.equal(await getAndroidDevice(target, host), null);
    assert.deepEqual(calls, []);
  }
  for (const report of [
    '',
    'accel:\n1\nKVM unavailable',
    'accel:\n3\nKVM requires a CPU that supports vmx or svm\naccel',
    () => {
      throw new Error('timeout');
    },
  ]) {
    const { host, calls, target } = fixture({ 'Acceleration check': report });
    assert.equal(await getAndroidDevice(target, host), null);
    assert.deepEqual(calls, [['-accel-check']]);
  }
  const { host, calls, target } = fixture();
  assert.equal(await getAndroidDevice({ ...target, env: {} }, host), null);
  assert.deepEqual(calls, []);
});

test('native hypervisors use the SDK acceleration result outside Linux', async () => {
  const { host } = fixture({
    'Acceleration check': 'accel:\n0\nHypervisor.Framework OS X Version 13.2\naccel',
  });
  host.platform = 'darwin';
  host.checkKvm = () => false;
  assert.equal(await canEmulate(env, host), true);
});

test('explicit test device bypasses emulation and has no implicit fallback', async () => {
  const { host, calls, target } = fixture();
  target.env = { ...env, ANDROID_SERIAL: 'dedicated-device' };
  const device = await getAndroidDevice(target, host);
  assert.deepEqual(device.spec, spec);
  await device.close();
  assert.deepEqual(calls, [['get-device-spec', 'dedicated-device']]);
  host.deviceSpec = async () => {
    throw new Error('offline');
  };
  await assert.rejects(getAndroidDevice(target, host), /offline/);
});

test('accelerated boot reserves a free console port and checks the ready AVD before matching', async () => {
  let attempts = 0;
  const { host, calls, target } = fixture({
    'Android startup': () => (++attempts > 1 ? '1' : '0'),
  });
  const device = await getAndroidDevice(target, host);
  assert.equal(device.serial, 'emulator-5556');
  assert.equal(attempts, 2);
  assert.deepEqual(device.spec, spec);
  const args = calls.find((args) => args[0] === '-avd');
  assert.ok(args.includes('-read-only'));
  assert.equal(args[args.indexOf('-accel') + 1], 'on');
  assert.equal(args[args.indexOf('-port') + 1], '5556');
  await device.close();
  assert.deepEqual(calls.at(-1), ['close']);
});

test('boot timeout, wrong AVD and invalid specification all stop only the owned emulator', async () => {
  for (const fault of ['timeout', 'wrong-avd', 'spec']) {
    const { host, calls, target } = fixture({
      'Android startup': fault === 'timeout' ? '0' : '1',
      'Confirm emulator identity': fault === 'wrong-avd' ? 'unexpected' : 'bamrak',
    });
    if (fault === 'spec') host.deviceSpec = async () => ({ ...spec, supportedLocales: [] });
    await assert.rejects(getAndroidDevice(target, host), /timed out|identity|locale/);
    assert.ok(calls.length < 130);
    assert.deepEqual(calls.at(-1), ['close']);
  }
});

test('install transaction targets all splits, checks launch and samples the same PID for 12 seconds', async () => {
  const { host, calls, target, logs } = fixture({
    'Read crash events':
      '1599999999.99 am_crash: [0,4321,' + app.id + ',2]\n1600000004 am_anr: [0,42,other.app,1]',
  });
  await installAndSmoke(target, host);
  assert.deepEqual(calls[0], ['-s', 'lab-phone', 'install-multiple', '-R', ...apks]);
  assert.equal(calls.filter((args) => args.includes('install-multiple')).length, 1);
  assert.ok(calls.some((args) => args.includes(app.id + '/.MainActivity')));
  assert.equal(calls.filter((args) => args.includes('pidof')).length, 5);
  assert.equal(
    calls.filter((args) => args[0] === 'sleep').reduce((n, args) => n + args[1], 0),
    12000,
  );
  assert.deepEqual(calls.at(-1), ['-s', 'lab-phone', 'uninstall', app.id]);
  assert.ok(logs.every((line) => !line.includes('lab-phone')));
});

test('only an owned AVD can save a screen, including after a failed launch', async () => {
  const png = Buffer.from('89504e470d0a1a0a', 'hex');
  for (const fails of [false, true]) {
    const { host, target, calls } = fixture({
      'Capture emulator screen': png,
      'Launch activity': fails ? 'Error' : 'Status: ok',
    });
    target.device = await getAndroidDevice(target, host);
    const files = [];
    target.keep = (path, name) => files.push([name, readFileSync(path)]);
    if (fails) await assert.rejects(installAndSmoke(target, host), /Launcher/);
    else await installAndSmoke(target, host);
    assert.deepEqual(files, [['screen.png', png]]);
    target.env = { ...env, ANDROID_SERIAL: 'dedicated-device' };
    target.device = await getAndroidDevice(target, host);
    if (fails) await assert.rejects(installAndSmoke(target, host), /Launcher/);
    else await installAndSmoke(target, host);
    assert.equal(calls.filter((args) => args.includes('screencap')).length, 1);
  }
});

test('missing screenshot preserves the primary failure and still cleans up', async () => {
  const { host, target, logs, calls } = fixture({
    'Capture emulator screen': Buffer.alloc(0),
    'Launch activity': 'Error',
  });
  target.device = await getAndroidDevice(target, host);
  target.keep = () => assert.fail('never publish an invalid PNG');
  await assert.rejects(installAndSmoke(target, host), /Launcher/);
  assert.ok(logs.includes('No emulator screenshot available'));
  assert.ok(calls.at(-1).includes('uninstall'));
});

test('rejected installs cannot launch or remove a preexisting application', async () => {
  const { host, calls, target } = fixture({
    'Install APK set': 'Failure [INSTALL_FAILED_ALREADY_EXISTS]',
  });
  await assert.rejects(installAndSmoke({ ...target, apks: [] }, host), /Invalid/);
  await assert.rejects(installAndSmoke(target, host), /rejected/);
  assert.equal(calls.length, 1);
});

test('launch failure, process death, restart, ANR or crash cannot pass or leak logs', async () => {
  let probes = 0;
  for (const conditions of [
    { 'Launch activity': 'Error: sensitive device output' },
    { 'Read application PID': '' },
    { 'Read application PID': () => String(++probes) },
    { 'Read crash events': '1600000001.1 am_crash: [0,4321,' + app.id + ',2,sensitive]' },
    { 'Read crash events': '1600000002.1 am_anr: [0,4321,' + app.id + ',2,sensitive]' },
  ]) {
    const { host, calls, target, logs } = fixture({
      ...conditions,
      'Remove smoke installation': 'Failure',
    });
    await assert.rejects(installAndSmoke(target, host), /launcher|process|crash|application/i);
    assert.deepEqual(calls.at(-1), ['-s', 'lab-phone', 'uninstall', app.id]);
    assert.ok(logs.every((line) => !line.includes('sensitive')));
  }
});

test('raw vendor diagnostics and command arguments cannot escape the command boundary', async () => {
  const { target } = fixture();
  const dir = mkdtempSync(join(tmpdir(), 'adb-stub-'));
  try {
    mkdirSync(join(dir, 'platform-tools'));
    writeFileSync(
      join(dir, 'platform-tools', 'adb'),
      '#!/bin/sh\necho "private INSTALL_FAILED_INVALID_APK" >&2\nexit 1\n',
      { mode: 0o700 },
    );
    target.env = { ANDROID_HOME: dir };
    await assert.rejects(installAndSmoke(target), (error) => {
      assert.doesNotMatch(error.message, /private|lab-phone|base\.apk/);
      assert.match(error.message, /Install APK set failed/);
      return true;
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('fresh hosted emulator uses hardware virtualization and bounded headless resources', async () => {
  const { host, calls, target } = fixture();
  const device = await getAndroidDevice(
    { ...target, env: { ...env, MOBILE_HOSTED_AVD: 'true' } },
    host,
  );
  const args = calls.find((args) => args[0] === '-avd');
  assert.equal(args[args.indexOf('-accel') + 1], 'on');
  assert.equal(args[args.indexOf('-memory') + 1], '2048');
  assert.equal(args[args.indexOf('-gpu') + 1], 'swiftshader');
  assert.ok(!args.includes('-read-only'));
  await device.close();
});

test('the owned AVD reports the observed PID before uninstall even when launch later fails', async () => {
  const { host, target, calls, logs } = fixture({
    'Collect app diagnostics': 'private raw data',
    'Read crash events': '1600000002.1 am_crash: [0,4321,' + app.id + ',2,details]',
  });
  const capture = [];
  target.captureLog = (text, pid) => capture.push({ text, pid });
  await assert.rejects(installAndSmoke(target, host), /crash/);
  assert.deepEqual(capture, []);
  target.device = await getAndroidDevice(target, host);
  await assert.rejects(installAndSmoke(target, host), /crash/);
  assert.deepEqual(capture, [{ text: 'private raw data', pid: '4321' }]);
  assert.ok(logs.every((line) => !line.includes('private raw data')));
  assert.ok(calls.at(-1).includes('uninstall'));
});
