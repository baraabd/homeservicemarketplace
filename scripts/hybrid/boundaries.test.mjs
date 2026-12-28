import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkSource } from './boundaries.mjs';

test('container APIs stay at the application edge', () => {
  for (const source of [
    "import { Camera } from '@capacitor/camera'",
    "export * from '../../../apps/web/src/runtime/session'",
    "require('@aparajita/capacitor-secure-storage')",
    "void import('@revenuecat/purchases-capacitor')",
    "void import('@capacitor/network')",
    "type Camera = import('@capacitor/camera').CameraPlugin",
    'navigator.geolocation.watchPosition(cb)',
    'window.Capacitor.getPlatform()',
    'globalThis["localStorage"]',
  ])
    assert.ok(checkSource('packages/example/src/a.ts', source).length, source);
  assert.deepEqual(checkSource('packages/ui/src/t.tsx', 'const a = <p>Notification</p>'), []);
  assert.equal(checkSource('apps/web/src/app/example.ts', "import '@capacitor/core'").length, 1);
});
