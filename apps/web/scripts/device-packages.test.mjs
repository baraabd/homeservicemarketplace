import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createDevicePackages,
  normalizeDeviceSpec,
  verifyUniversalApk,
} from './device-packages.mjs';

const device = {
  supportedAbis: ['arm64-v8a', 'armeabi-v7a'],
  supportedLocales: ['ar-SY', 'en-US'],
  screenDensity: 420,
  sdkVersion: 35,
};

test('keeps device targeting in preference order without copying device identifiers', () => {
  const raw = {
    ...device,
    supportedAbis: [...device.supportedAbis, 'arm64-v8a'],
    supportedLocales: ['ar-sy', 'en-us', 'en-US'],
    serial: 'not-for-artifacts',
  };
  assert.deepEqual(normalizeDeviceSpec(raw), device);
  const emulator = { ...device, supportedAbis: ['x86_64', 'x86'], sdkVersion: 24 };
  assert.deepEqual(normalizeDeviceSpec(emulator), emulator);
});

test('rejects invalid targeting before invoking any signing tool', () => {
  for (const patch of [
    { supportedAbis: [] },
    { supportedAbis: ['arm64-v8a', 'unknown'] },
    { supportedLocales: ['ar_SY'] },
    { supportedLocales: [] },
    { supportedLocales: 'en-US' },
    { sdkVersion: 23 },
    { sdkVersion: 35.5 },
    { screenDensity: 0 },
    { screenDensity: '420' },
  ])
    assert.throws(() => normalizeDeviceSpec({ ...device, ...patch }));
});

test('does not sign packages without an explicit upload certificate pin', () => {
  for (const pin of [undefined, '', 'not-a-pin', '00'.repeat(31)]) {
    const project = { env: { ANDROID_UPLOAD_SHA256: pin } };
    assert.throws(() => createDevicePackages({ project, spec: device }), /certificate SHA-256 pin/);
  }
});

test('cloud verification requires the complete certificate chain from the build', () => {
  for (const certificateChain of [
    undefined,
    [],
    ['AA'],
    ['a'.repeat(64), 'missing'],
    'a'.repeat(64),
  ]) {
    assert.throws(() => verifyUniversalApk({ certificateChain }), /verified certificate chain/);
  }
});
