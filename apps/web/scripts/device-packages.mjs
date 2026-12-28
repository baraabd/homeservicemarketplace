import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkBundletool, externalPath } from './mobile-policy.mjs';

const verifier = fileURLToPath(new URL('./android/VerifyDevicePackages.java', import.meta.url));
const abis = new Set(['arm64-v8a', 'armeabi-v7a', 'armeabi', 'x86_64', 'x86', 'riscv64']);

export function normalizeDeviceSpec(raw) {
  const { supportedAbis, supportedLocales, screenDensity, sdkVersion } = raw ?? {};
  if (
    !Array.isArray(supportedAbis) ||
    !supportedAbis.length ||
    !supportedAbis.every((abi) => abis.has(abi)) ||
    !Array.isArray(supportedLocales) ||
    !supportedLocales.length ||
    !supportedLocales.every((locale) => typeof locale === 'string') ||
    !Number.isSafeInteger(screenDensity) ||
    screenDensity <= 0 ||
    !Number.isSafeInteger(sdkVersion) ||
    sdkVersion < 24
  )
    throw new Error('Expected Android ABIs, locales, density and API level 24 or higher');
  return {
    supportedAbis: [...new Set(supportedAbis)],
    supportedLocales: Intl.getCanonicalLocales(supportedLocales),
    screenDensity,
    sdkVersion,
  };
}

function androidTools(env, dir) {
  const sdk = env.ANDROID_HOME ?? env.ANDROID_SDK_ROOT;
  const buildTools = join(sdk, 'build-tools', '36.0.0');
  const signer = join(buildTools, 'lib', 'apksigner.jar');
  const java = join(env.JAVA_HOME, 'bin', 'java');
  function run(stage, tool, args) {
    const result = spawnSync(tool, args, {
      cwd: dir,
      timeout: 120_000,
      killSignal: 'SIGKILL',
      encoding: 'utf8',
      env: { PATH: env.PATH, HOME: env.HOME, LANG: env.LANG, SystemRoot: env.SystemRoot },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    if (result.status !== 0) throw new Error('Android ' + stage + ' failed or timed out');
    return result.stdout.trim();
  }
  return {
    tool: (action, ...args) => run(action, java, ['-jar', env.BUNDLETOOL_JAR, action, ...args]),
    verify: (action, ...args) =>
      run(action + ' integrity verification', java, ['-cp', signer, verifier, action, ...args]),
    manifest: (apk) =>
      run('universal manifest', join(buildTools, 'aapt2'), [
        'dump',
        'xmltree',
        apk,
        '--file',
        'AndroidManifest.xml',
      ]),
  };
}

// The cloud runner receives an authenticated manifest and APK, never the
// keystore. It must not accept a correctly signed split presented as universal.
export function verifyUniversalApk({ env, apk, app, versionCode, sdkVersion, certificateChain }) {
  if (
    !Array.isArray(certificateChain) ||
    certificateChain.length === 0 ||
    !certificateChain.every((hash) => typeof hash === 'string' && /^[a-f0-9]{64}$/u.test(hash))
  )
    throw new Error('Expected the verified certificate chain');
  apk = resolve(apk);
  const { verify, manifest } = androidTools(env, dirname(apk));
  verify('apks', certificateChain.join(','), app.id, String(versionCode), String(sdkVersion), apk);
  const xml = manifest(apk);
  if (
    !xml.includes('E: manifest') ||
    /A: split=|:requiredSplitTypes\(|:isSplitRequired\(|com\.android\.vending\.splits\.required/u.test(
      xml,
    )
  )
    throw new Error('Expected a standalone universal APK');
}

function signingArgs(env, dir) {
  function secret(key) {
    if (!env[key] || /[\r\n]/u.test(env[key]))
      throw new Error('Expected a single-line password for ' + key);
    const path = join(dir, key);
    writeFileSync(path, env[key], { flag: 'wx', mode: 0o600 });
    return 'file:' + path;
  }
  if (!env.ANDROID_KEY_ALIAS) throw new Error('Expected an Android signing alias');
  return [
    '--ks=' + externalPath(env, 'ANDROID_KEYSTORE_PATH'),
    '--ks-key-alias=' + env.ANDROID_KEY_ALIAS,
    '--ks-pass=' + secret('ANDROID_STORE_PASSWORD'),
    '--key-pass=' + secret('ANDROID_KEY_PASSWORD'),
  ];
}

// The pinned bundletool performs SDK, density, language and ABI matching.
// Keep its complete selection, including any fallback resources it matched.
function extract(dir, tool, signing, universal) {
  const name = universal ? 'universal' : 'matched';
  const spec = '--device-spec=device.json';
  tool(
    'build-apks',
    '--bundle=source.aab',
    '--output=' + name + '.apks',
    universal ? '--mode=universal' : spec,
    ...signing,
  );
  tool('extract-apks', '--apks=' + name + '.apks', '--output-dir=' + name, spec);
  const entries = readdirSync(join(dir, name), { withFileTypes: true });
  if (
    entries.some((entry) => !entry.isFile() || !entry.name.endsWith('.apk')) ||
    !entries.some((entry) => entry.name === (universal ? 'universal.apk' : 'base-master.apk')) ||
    (universal && entries.length !== 1)
  )
    throw new Error('Unexpected Android APK selection');
  const files = entries.map((entry) => entry.name).sort();
  if (!universal) files.unshift(...files.splice(files.indexOf('base-master.apk'), 1));
  return files.map((file) => join(dir, name, file));
}

export function createDevicePackages({
  project,
  artifact,
  workDir,
  spec: input,
  universal = false,
}) {
  const spec = normalizeDeviceSpec(input);
  const { env, app, versionCode } = project;
  const pin = env.ANDROID_UPLOAD_SHA256?.replaceAll(':', '').toLowerCase();
  if (!pin || !/^[a-f0-9]{64}$/u.test(pin))
    throw new Error('Expected Android certificate SHA-256 pin');
  checkBundletool(env);
  const root = externalPath({ workDir }, 'workDir', true);
  const dir = mkdtempSync(join(root, 'device-packages-'));
  const privateDir = mkdtempSync(join(dir, 'signing-'));
  try {
    const { tool, verify } = androidTools(env, dir);
    writeFileSync(join(dir, 'device.json'), JSON.stringify(spec));
    copyFileSync(artifact, join(dir, 'source.aab'));
    const chain = verify('bundle', 'source.aab', pin);
    const signing = signingArgs(env, privateDir);
    const apks = extract(dir, tool, signing, false);
    const universalApk = universal ? extract(dir, tool, signing, true)[0] : null;
    const certificateChain = chain.split(',');
    if (universalApk)
      verifyUniversalApk({
        env,
        apk: universalApk,
        app,
        versionCode,
        sdkVersion: spec.sdkVersion,
        certificateChain,
      });
    verify('apks', chain, app.id, String(versionCode), String(spec.sdkVersion), ...apks);
    return { apks, universalApk, certificateChain, spec };
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  } finally {
    rmSync(privateDir, { recursive: true, force: true });
  }
}
