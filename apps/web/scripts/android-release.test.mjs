import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import apps from '../mobile-apps.json' with { type: 'json' };
import { configureAndroid, verifyAndroid } from './android-release.mjs';
import { bridgeConfiguration, configureAndroidManifest } from './prepare-mobile.mjs';

const template = fileURLToPath(
  new URL('../node_modules/@capacitor/cli/assets/android-template.tar.gz', import.meta.url),
);
const main = 'app/src/main/';
const manifest = main + 'AndroidManifest.xml';
const labels = main + 'res/values/strings.xml';
const assets = main + 'assets/';
const registry = [
  ['@aparajita/capacitor-secure-storage', 'com.aparajita.capacitor.securestorage.SecureStorage'],
  ['@capacitor/app', 'com.capacitorjs.plugins.app.AppPlugin'],
  ['@capacitor/camera', 'com.capacitorjs.plugins.camera.CameraPlugin'],
  ['@capacitor/geolocation', 'com.capacitorjs.plugins.geolocation.GeolocationPlugin'],
  ['@capacitor/network', 'com.capacitorjs.plugins.network.NetworkPlugin'],
  [
    '@capacitor/push-notifications',
    'com.capacitorjs.plugins.pushnotifications.PushNotificationsPlugin',
  ],
  ['@revenuecat/purchases-capacitor', 'com.revenuecat.purchases.capacitor.PurchasesPlugin'],
];

function scaffold(t, app = apps[0]) {
  const androidDir = mkdtempSync(join(tmpdir(), 'bamrak-android-'));
  t.after(() => rmSync(androidDir, { recursive: true, force: true }));
  const read = (name) => readFileSync(join(androidDir, name), 'utf8');
  const write = (name, content) => writeFileSync(join(androidDir, name), content);
  execFileSync('tar', ['-xzf', template, '-C', androidDir]);
  write('app/build.gradle', read('app/build.gradle').replace('com.getcapacitor.app', app.id));
  write(labels, read(labels).replaceAll('My App', app.name));
  const options = {
    androidDir,
    host: new URL('https://app.example.test'),
    app,
    firebase: null,
    versionCode: 412,
    versionName: '3.4.5',
  };
  configureAndroidManifest(options);
  configureAndroid(options);
  mkdirSync(join(androidDir, assets), { recursive: true });
  write(assets + 'capacitor.config.json', JSON.stringify(bridgeConfiguration(app)));
  write(
    assets + 'capacitor.plugins.json',
    JSON.stringify(registry.map(([pkg, classpath]) => ({ pkg, classpath }))),
  );
  return { options, read, write };
}

for (const app of apps) {
  test(
    app.surface + ' pins the wrapper and scopes the shrinker rules to the installed bridges',
    (t) => {
      const { options, read } = scaffold(t, app);
      verifyAndroid(options);
      const rules = read('app/proguard-rules.pro');
      for (const [, name] of registry) assert.ok(rules.includes(name));
      assert.doesNotMatch(
        rules,
        /-(?:dontwarn|ignorewarnings|dontshrink|dontoptimize)|-keep class [*]/,
      );
      const release = read('app/release.gradle');
      assert.match(release, /minifyEnabled = true/);
      assert.match(release, /shrinkResources = true/);
      assert.match(release, /signingConfig = signingConfigs.upload/);
      assert.doesNotMatch(release, /signingConfigs\.debug/);
    },
  );
}

test('rejects invalid Android versions and refuses to patch an unknown scaffold', (t) => {
  const { options } = scaffold(t);
  for (const versionCode of [0, -1, 0.5, 2100000001]) {
    assert.throws(() => configureAndroid({ ...options, versionCode }), /version code/);
  }
  assert.throws(() => configureAndroid({ ...options, versionName: '1.0.0"\n' }), /version/);
  assert.throws(() => configureAndroid(options), /Unexpected Capacitor template/);
});

test('rejects Gradle, SDK, bridge, resource and WebView regressions', (t) => {
  const { options, read, write } = scaffold(t);
  for (const [path, before, after] of [
    ['gradle/wrapper/gradle-wrapper.properties', 'distributionSha256Sum', 'unverified'],
    ['variables.gradle', 'targetSdkVersion = 36', 'targetSdkVersion = 35'],
    ['app/release.gradle', 'shrinkResources = true', 'shrinkResources = false'],
    ['app/release.gradle', 'signingConfigs.upload', 'signingConfigs.debug'],
    ['app/proguard-rules.pro', '-keepattributes', '-dontwarn **\n-keepattributes'],
    [main + 'res/raw/bamrak_keep.xml', '@xml/config', '@xml/*'],
    [
      assets + 'capacitor.config.json',
      '"webContentsDebuggingEnabled":false',
      '"webContentsDebuggingEnabled":true',
    ],
    [labels, options.app.name, 'BAmrak Pro'],
    [assets + 'capacitor.config.json', options.app.name, 'BAmrak Pro'],
    [assets + 'capacitor.plugins.json', 'CameraPlugin', 'OtherPlugin'],
    [assets + 'capacitor.plugins.json', 'PurchasesPlugin', 'MissingBillingPlugin'],
  ]) {
    const original = read(path);
    assert.ok(original.includes(before), path);
    write(path, original.replaceAll(before, after));
    assert.throws(() => verifyAndroid(options), /Android release rejected/, path);
    write(path, original);
  }
});

test('rejects missing credentials, in-repo files, debug signing and invalid upload fingerprints before Gradle', (t) => {
  const { options } = scaffold(t);
  const verify = (env) => verifyAndroid({ ...options, release: true, env });
  assert.throws(() => verify({}), /Missing ANDROID_KEYSTORE_PATH/);
  const env = {
    ANDROID_KEYSTORE_PATH: join(options.androidDir, 'variables.gradle'),
    ANDROID_KEY_ALIAS: 'trial',
    ANDROID_KEY_PASSWORD: 'fixture',
    ANDROID_STORE_PASSWORD: 'fixture',
    ANDROID_UPLOAD_SHA256: 'ab'.repeat(32),
  };
  assert.throws(() => verify({ ...env, ANDROID_KEYSTORE_PATH: template }), /external/);
  assert.throws(() => verify({ ...env, ANDROID_KEY_ALIAS: 'AndroidDebugKey' }), /non-debug/);
  assert.throws(() => verify({ ...env, ANDROID_UPLOAD_SHA256: 'bad' }), /fingerprint/);
  assert.throws(() => verify(env), /Firebase/);
});

test('validates Android XML by namespace, including links, permission scope and cleartext', (t) => {
  const { options, read, write } = scaffold(t);
  const xml = read(manifest).replaceAll('android:', 'os:').replace('xmlns:android=', 'xmlns:os=');
  for (const [before, after, reason] of [
    ['os:allowBackup="false"', 'os:allowBackup="false" os:debuggable="true"', /Debug/],
    ['os:usesCleartextTraffic="false"', 'os:usesCleartextTraffic="true"', /network/],
    ['app.example.test', '*.example.test', /App Links/],
    ['os:path="/home"', 'os:pathPrefix="/home"', /App Links/],
    ['os:path="/provider"', 'os:pathPrefix="/provider"', /App Links/],
    ['/home/bookings/', '/home/unrelated/', /App Links/],
    ['/provider/bookings/', '/provider/unrelated/', /App Links/],
    ['android.permission.CAMERA', 'android.permission.ACCESS_BACKGROUND_LOCATION', /permission/],
  ]) {
    assert.ok(xml.includes(before));
    write(manifest, xml.replace(before, after));
    assert.throws(() => verifyAndroid(options), reason);
  }
});
