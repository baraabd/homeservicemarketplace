import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rootCertificates } from 'node:tls';
import { fileURLToPath } from 'node:url';
import apps from '../mobile-apps.json' with { type: 'json' };
import { buildIOS, configureIOS, verifyIOS } from './ios-release.mjs';
import { releaseSettings, verifyEffectiveSettings } from './ios/project.mjs';
import {
  checkCredentials,
  checkEntitlements,
  checkProfile,
  checkSignedInfo,
  checkSymbolIdentifiers,
  distributionName,
} from './ios/signing.mjs';
import { usageDescriptions } from './mobile-permissions.mjs';

const host = new URL('https://app.example.test');
const settings = { versionName: '1.2.3', versionCode: 87, host, release: true, env: {} };
const project = 'App/App.xcodeproj/project.pbxproj';
const info = 'App/App/Info.plist';
const bridge = 'App/App/capacitor.config.json';
const template = fileURLToPath(
  new URL('../node_modules/@capacitor/cli/assets/ios-spm-template.tar.gz', import.meta.url),
);

function fixture(t, app, overrides = {}) {
  const iosDir = mkdtempSync(join(tmpdir(), 'bamrak-ios-test-'));
  t.after(() => rmSync(iosDir, { recursive: true, force: true }));
  const read = (file) => readFileSync(join(iosDir, file), 'utf8');
  const write = (file, value) => writeFileSync(join(iosDir, file), value);
  execFileSync('tar', ['-xzf', template, '-C', iosDir]);
  mkdirSync(join(iosDir, 'App/App/public/assets'), { recursive: true });
  write('App/App/public/index.html', '<meta name="viewport" content="viewport-fit=cover">');
  write(
    'App/App/public/assets/main.css',
    '[dir=rtl]{padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)}',
  );
  write(project, read(project).replaceAll('com.getcapacitor.App', app.id));
  const plugins = {
    SecureStorage: 'AparajitaCapacitorSecureStorage',
    CAPCameraPlugin: 'CapacitorCamera',
    AppPlugin: 'CapacitorApp',
    GeolocationPlugin: 'CapacitorGeolocation',
    PushNotificationsPlugin: 'CapacitorPushNotifications',
    CAPNetworkPlugin: 'CapacitorNetwork',
    PurchasesPlugin: 'RevenuecatPurchasesCapacitor',
  };
  write(
    bridge,
    JSON.stringify({
      appId: app.id,
      appName: app.name,
      packageClassList: Object.keys(plugins),
      loggingBehavior: 'none',
      ios: { webContentsDebuggingEnabled: false },
      server: { cleartext: false },
    }),
  );
  write(
    'App/CapApp-SPM/Package.swift',
    Object.values(plugins)
      .map((name) => '.product(name: "' + name + '")')
      .join('\n'),
  );
  const opts = { iosDir, app, ...settings, ...overrides };
  configureIOS(opts);
  return { opts, read, write };
}

for (const app of apps) {
  test(
    app.surface +
      ' production APNs, manual distribution and size optimization are isolated from development',
    (t) => {
      const { opts, read } = fixture(t, app);
      verifyIOS(opts);
      assert.match(read(project), /DEAD_CODE_STRIPPING = "YES"/u);
      assert.match(read(project), /SWIFT_OPTIMIZATION_LEVEL = "-Osize"/u);
      assert.match(read('App/App/App.entitlements'), /<string>production<\/string>/u);
      assert.match(read('App/App/App.development.entitlements'), /<string>development<\/string>/u);
      assert.match(read(info), /NSAllowsArbitraryLoads<\/key><false\/>/u);
      assert.throws(() => buildIOS(opts), /APPLE_TEAM_ID/u);
      assert.throws(
        () => verifyIOS({ ...opts, env: { APNS_PRODUCTION: 'false' } }),
        /production APNs/u,
      );
    },
  );
}
test('unsigned developer previews retain development APNs and a production-only Release configuration', (t) => {
  const { opts, read } = fixture(t, apps[0], { release: false });
  assert.match(read('App/App/App.entitlements'), /<string>development<\/string>/u);
  assert.match(read('App/App/App.production.entitlements'), /<string>production<\/string>/u);
  assert.throws(() => buildIOS(opts), /preview/u);
});

test('tampering with generated native settings fails closed before signing', (t) => {
  const { opts, read, write } = fixture(t, apps[0]);
  for (const [file, before, after] of [
    [project, 'CAPACITOR_DEBUG = "false"', 'CAPACITOR_DEBUG = "true"'],
    [project, 'DEAD_CODE_STRIPPING = "YES"', 'DEAD_CODE_STRIPPING = "NO"'],
    [project, 'CODE_SIGN_STYLE = "Manual"', 'CODE_SIGN_STYLE = Automatic'],
    [info, 'NSAllowsArbitraryLoads</key><false/>', 'NSAllowsArbitraryLoads</key><true/>'],
    [info, 'NSCameraUsageDescription', 'MissingPurpose'],
    [bridge, '"cleartext":false', '"cleartext":true'],
    [bridge, '"webContentsDebuggingEnabled":false', '"webContentsDebuggingEnabled":true'],
    [bridge, opts.app.name, 'BAmrak Pro'],
    [bridge, 'SecureStorage', 'UnsafeStorage'],
    [bridge, 'PurchasesPlugin', 'MissingPlugin'],
    ['App/App/public/index.html', 'viewport-fit=cover', 'viewport-fit=auto'],
    ['App/App/public/assets/main.css', '[dir=rtl]', '[dir=ltr]'],
    ['App/App/public/assets/main.css', 'safe-area-inset-left', 'missing-inset'],
    ['App/App/App.entitlements', 'app.example.test', 'another.example.test'],
    ['App/App/App.entitlements', 'production', 'development'],
    ['App/App/AppDelegate.swift', 'capacitorDidRegisterForRemoteNotifications', 'missingCallback'],
    ['App/App/SceneDelegate.swift', 'continue: userActivity', 'missingContinuation'],
    ['App/App/SceneDelegate.swift', 'willConnectTo: session', 'missingLaunchContinuation'],
    ['App/CapApp-SPM/Package.swift', 'CapacitorGeolocation', 'MissingGPS'],
    ['App/CapApp-SPM/Package.swift', 'RevenuecatPurchasesCapacitor', 'MissingBilling'],
  ]) {
    const original = read(file);
    write(file, original.replace(before, after));
    assert.throws(() => verifyIOS(opts), Error, before);
    write(file, original);
  }
});

const team = 'A1B2C3D4E5';
const expected = { app: apps[0], team, domain: host.hostname };
const entitlements = {
  'application-identifier': team + '.' + expected.app.id,
  'com.apple.developer.team-identifier': team,
  'aps-environment': 'production',
  'com.apple.developer.associated-domains': ['applinks:' + host.hostname],
};

test('effective settings from the device target reject signing, stripping and debug overrides', () => {
  const identity = 'Apple Distribution: Example (' + team + ')';
  const target = { ...expected, uuid: 'A1B2C3D4-E5F6-7890-ABCD-EF1234567890' };
  const active = {
    ...releaseSettings,
    DEVELOPMENT_TEAM: team,
    CODE_SIGN_IDENTITY: identity,
    PRODUCT_BUNDLE_IDENTIFIER: target.app.id,
    PROVISIONING_PROFILE_SPECIFIER: target.uuid,
    OTHER_LDFLAGS: '-ObjC',
  };
  verifyEffectiveSettings(active, target, identity);
  for (const patch of [
    { CODE_SIGN_IDENTITY: 'Apple Development' },
    { CODE_SIGNING_ALLOWED: 'NO' },
    { OTHER_LDFLAGS: '' },
    { SWIFT_ACTIVE_COMPILATION_CONDITIONS: 'DEBUG' },
    { GCC_PREPROCESSOR_DEFINITIONS: 'DEBUG=1' },
    { OTHER_SWIFT_FLAGS: '-DDEBUG' },
    { STRIP_INSTALLED_PRODUCT: 'NO' },
    { DEAD_CODE_STRIPPING: 'NO' },
    { PROVISIONING_PROFILE_SPECIFIER: '' },
  ])
    assert.throws(() => verifyEffectiveSettings({ ...active, ...patch }, target, identity));
});

test('distribution refuses wildcards on signed domains, debug entitlements, shared keychains and unrelated profiles', () => {
  checkEntitlements(entitlements, expected);
  checkEntitlements(
    { ...entitlements, 'com.apple.developer.associated-domains': '*' },
    expected,
    true,
  );
  for (const patch of [
    { 'get-task-allow': true },
    { 'com.apple.security.get-task-allow': true },
    { 'keychain-access-groups': [team + '.shared'] },
    { 'aps-environment': 'development' },
    { 'application-identifier': team + '.com.bamrak.professional' },
    { 'com.apple.developer.associated-domains': '*' },
  ])
    assert.throws(
      () => checkEntitlements({ ...entitlements, ...patch }, expected),
      /entitlements/u,
    );
  const profile = {
    UUID: 'A1B2C3D4-E5F6-7890-ABCD-EF1234567890',
    TeamIdentifier: [team],
    Platform: ['iOS'],
    CreationDate: '2026-01-10',
    ExpirationDate: '2027-01-10',
    Entitlements: { ...entitlements, 'beta-reports-active': true },
  };
  assert.throws(() => checkProfile(profile, expected, Date.parse('2026-08-01')), /identity/u);
  // Use only the public DER data from a bundled certificate as a matching
  // fixture. Trust, Keychain access and code signing run only on a real Mac.
  const certificate = new X509Certificate(rootCertificates[0]);
  const identity = certificate.fingerprint.replaceAll(':', '');
  const selected = { ...profile, DeveloperCertificates: [certificate.raw.toString('base64')] };
  assert.equal(
    checkProfile(selected, { ...expected, identity }, Date.parse('2026-08-01')),
    profile.UUID,
  );
  assert.throws(
    () =>
      checkProfile(selected, { ...expected, identity: 'A'.repeat(40) }, Date.parse('2026-08-01')),
    /identity/u,
  );
  for (const patch of [
    { ExpirationDate: '2026-07-01' },
    { ProvisionedDevices: ['example'] },
    { ProvisionsAllDevices: true },
    { Entitlements: entitlements },
  ])
    assert.throws(
      () => checkProfile({ ...profile, ...patch }, expected, Date.parse('2026-08-01')),
      /profile/u,
    );
  assert.throws(() => checkCredentials({ APPLE_TEAM_ID: team }), /fingerprint/u);
});

test('only the configured distribution identity can be selected from a Keychain listing', () => {
  const identity = 'A'.repeat(40);
  const commonName = 'Apple Distribution: Example (' + team + ')';
  const line = '  1) ' + identity + ' "' + commonName + '"';
  assert.equal(distributionName(line, { team, identity }), commonName);
  for (const other of [
    line.replace('Distribution', 'Development'),
    line.replace(team, 'XXX'),
    line.replace(identity, 'B'.repeat(40)),
    line + ' (expired)',
  ])
    assert.throws(() => distributionName(other, { team, identity }), /Keychain/u);
});

test('exported symbols must match the executable UUID and architecture', () => {
  const uuid = 'UUID: 12ABAC10-1234-4300-8AAC-FDED01231456 (arm64) ';
  checkSymbolIdentifiers(uuid + 'App', uuid + 'App.app.dSYM/Contents/Resources/DWARF/App');
  for (const other of ['', uuid.replace('12AB', '34CD'), uuid.replace('arm64', 'x86_64')])
    assert.throws(() => checkSymbolIdentifiers(uuid, other), /dSYM/u);
});

test('signed app verification enforces the SDK floor, app version, ATS and privacy purpose strings', () => {
  const opts = { ...settings, app: apps[0] };
  const data = {
    CFBundleExecutable: 'App',
    CFBundleIdentifier: opts.app.id,
    CFBundleDisplayName: opts.app.name,
    CFBundleVersion: String(opts.versionCode),
    CFBundleShortVersionString: opts.versionName,
    DTSDKName: 'iphoneos26.0',
    CAPACITOR_DEBUG: 'false',
    NSAppTransportSecurity: {
      NSAllowsArbitraryLoads: false,
      NSAllowsArbitraryLoadsInWebContent: false,
      NSAllowsArbitraryLoadsForMedia: false,
      NSAllowsLocalNetworking: false,
    },
    ...Object.fromEntries(Object.entries(usageDescriptions()).map(([key, [en]]) => [key, en])),
  };
  checkSignedInfo(data, opts);
  for (const patch of [
    { CFBundleVersion: '1' },
    { CFBundleDisplayName: 'BAmrak Pro' },
    { DTSDKName: 'iphoneos18.5' },
    { CAPACITOR_DEBUG: 'true' },
    { NSCameraUsageDescription: '' },
    { NSAppTransportSecurity: { ...data.NSAppTransportSecurity, NSExceptionDomains: {} } },
  ])
    assert.throws(() => checkSignedInfo({ ...data, ...patch }, opts));
});
