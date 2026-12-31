import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { buildWebCsp } from '../../../scripts/production/security-app/web-csp.cjs';
import apps from '../mobile-apps.json' with { type: 'json' };
import {
  assertCleanIndex,
  checkBundletool,
  checkWebPayload,
  externalPath,
  firebaseClient,
  packagingOptions,
  web,
  webEnvironment,
} from './mobile-policy.mjs';
import { bridgeConfiguration } from './prepare-mobile.mjs';

const env = {
  HSM_WEB_ORIGIN: 'https://app.example.test',
  VITE_API_URL: 'https://api.example.test',
};
const args = ['unified', 'android'];
const fixture = (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'bamrak-mobile-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test('the unified shell refuses remote pages, cleartext, debug inspection and bridge logs', () => {
  assert.equal(apps.length, 1);
  for (const app of apps) {
    const config = bridgeConfiguration(app);
    assert.deepEqual(config.server, {
      hostname: 'localhost',
      androidScheme: 'https',
      iosScheme: 'capacitor',
      cleartext: false,
    });
    assert.equal(config.appId, 'com.bamrak.client');
    assert.equal(config.appName, 'بأمرك BAmrak');
    assert.equal(config.loggingBehavior, 'none');
    assert.equal(config.android.allowMixedContent, false);
    for (const os of ['android', 'ios'])
      assert.equal(config[os].webContentsDebuggingEnabled, false);
  }
});

test('release mode never falls through to preview or accepts insecure origins', () => {
  for (const options of [
    ['admin', 'ios'],
    ['provider', 'ios'],
    ['seeker', 'android'],
    [...args, '--debug'],
    [...args, '--release', '--skip'],
    ['unified', 'other'],
  ])
    assert.throws(() => packagingOptions(options, env));
  for (const [field, bad] of Object.entries({
    VITE_API_URL: 'http://api.example.test',
    HSM_WEB_ORIGIN: 'https://app.example.test/a',
    VERCEL_ENV: 'preview',
    MOBILE_VERSION_NAME: '1.0;echo',
    MOBILE_VERSION_CODE: '2100000001',
  }))
    assert.throws(() => packagingOptions(args, { ...env, [field]: bad }));
  for (const platform of ['android', 'ios']) {
    const release = ['unified', platform, '--release'];
    assert.throws(() => packagingOptions(release, env), /MOBILE_VERSION/);
    const versioned = { ...env, MOBILE_VERSION_CODE: '9', MOBILE_VERSION_NAME: '1.2.3' };
    assert.throws(() => packagingOptions(release, versioned), /Production origins|dotenv/);
    assert.throws(
      () =>
        packagingOptions(release, {
          ...versioned,
          HSM_WEB_ORIGIN: 'https://app.bamrak.tld',
          VITE_API_URL: 'https://api.bamrak.tld',
        }),
      platform === 'ios' ? /APPLE_TEAM_ID|dotenv/ : /CLIENT_ANDROID_SHA256|dotenv/,
    );
  }
});

test('web tooling sees only explicitly public inputs, without inherited signing values', () => {
  const options = packagingOptions(args, env);
  const child = webEnvironment(options, {
    ...env,
    ANDROID_STORE_PASSWORD: 'excluded',
    IOS_PROVISIONING_PROFILE: 'excluded',
    VITE_UNREVIEWED: 'excluded',
    NODE_OPTIONS: 'excluded',
  });
  assert.equal(child.VITE_APP_SURFACE, 'unified');
  assert.equal(child.VITE_PROVIDER_ONBOARDING_V2, 'true');
  assert.equal(
    webEnvironment(options, { ...env, VITE_PROVIDER_ONBOARDING_V2: 'false' })
      .VITE_PROVIDER_ONBOARDING_V2,
    'false',
  );
  assert.equal(child.VITE_NATIVE_FCM, 'false');
  assert.ok(!Object.values(child).includes('excluded'));
});

test('mobile builds preserve the web policy for direct uploads and private media', () => {
  const configured = {
    ...env,
    VITE_CSP_UPLOAD_ORIGINS: 'https://upload.example.test',
    VITE_CSP_MEDIA_ORIGINS: 'https://cdn.example.test,https://media.example.test',
  };
  const expected = buildWebCsp(configured);
  for (const { surface } of apps) {
    for (const platform of ['android', 'ios']) {
      const options = packagingOptions([surface, platform], configured);
      const child = webEnvironment(options, configured);
      assert.equal(buildWebCsp(child), expected);
      assert.throws(() =>
        buildWebCsp(webEnvironment(options, { ...configured, VITE_CSP_UPLOAD_ORIGINS: '*' })),
      );
    }
  }
});

test('signing inputs must be external paths with no symlinks, and the verifier must be pinned', (t) => {
  const dir = fixture(t);
  const key = join(dir, 'key');
  writeFileSync(key, 'fixture');
  const link = join(dir, 'link');
  symlinkSync(key, link);
  for (const value of [link, dir, 'relative', join(web, 'package.json')])
    assert.throws(() => externalPath({ value }, 'value'));
  assert.throws(() => checkBundletool({ BUNDLETOOL_JAR: key }), /verified bundletool/);
});

test('Firebase passes only the selected app public fields, rejects duplicates and service accounts', (t) => {
  const path = join(fixture(t), 'client.json');
  const id = apps[0].id;
  const number = '123456789012';
  const client = {
    client_info: {
      android_client_info: { package_name: id },
      mobilesdk_app_id: '1:' + number + ':android:123456789abcde',
    },
    api_key: [{ current_key: 'AIza' + 'X'.repeat(35) }],
    oauth_client: ['excluded'],
  };
  const config = {
    project_info: { project_number: number, project_id: 'bamrak-fixture' },
    client: [client],
    other: 'excluded',
  };
  writeFileSync(path, JSON.stringify(config));
  assert.ok(!JSON.stringify(firebaseClient(path, id)).includes('excluded'));
  assert.throws(() => firebaseClient(path, 'com.bamrak.professional'), /Expected Firebase/);
  for (const bad of [
    { type: 'service_account' },
    { client: [client, client] },
    { project_info: { ...config.project_info, project_number: '00000000' } },
  ]) {
    writeFileSync(path, JSON.stringify({ ...config, ...bad }));
    assert.throws(() => firebaseClient(path, id));
  }
});

test('ignore rules and the tracked-file gate cover generated credentials and outputs', () => {
  assertCleanIndex();
  for (const name of [
    'key.properties',
    'upload.jks',
    'release.keystore',
    'private.p8',
    'team.p12',
    'cert.mobileprovision',
    'google-services.json',
    'GoogleService-Info.plist',
    'release.aab',
    'app.ipa',
    'app.mapping.txt',
    'app.dSYMs.zip',
    '.native/app/build.gradle',
  ]) {
    execFileSync('git', ['check-ignore', '--no-index', '--quiet', 'nested/' + name], { cwd: web });
  }
});

test('reject secrets, source maps and symlinks even when renamed into the public bundle', (t) => {
  const dir = fixture(t);
  const entry = join(dir, 'index.html');
  writeFileSync(entry, '<html></html>');
  checkWebPayload(dir);
  for (const name of ['key.properties', 'key.pem', '.env.local', 'file.map', 'image.svg']) {
    const file = join(dir, name);
    writeFileSync(
      file,
      name === 'image.svg' ? ['-----BEGIN', 'PRIVATE KEY-----'].join(' ') : 'fixture',
    );
    assert.throws(() => checkWebPayload(dir));
    rmSync(file);
  }
  symlinkSync(entry, join(dir, 'link'));
  assert.throws(() => checkWebPayload(dir));
});
