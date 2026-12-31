import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkBundletool, externalPath } from './mobile-policy.mjs';

const policy = fileURLToPath(new URL('./android/', import.meta.url));
const gradleJar = 'gradle/wrapper/gradle-wrapper.jar';
const wrapperProperties = 'gradle/wrapper/gradle-wrapper.properties';
// https://gradle.org/release-checksums/ — update both pins with the Capacitor template.
const wrapperSha = '7d3a4ac4de1c32b59bc6a4eb8ecb8e612ccd0cf1ae1e99f66902da64df296172';
const wrapper = `distributionBase=GRADLE_USER_HOME
distributionPath=wrapper/dists
distributionUrl=https\\://services.gradle.org/distributions/gradle-8.14.3-bin.zip
distributionSha256Sum=bd71102213493060956ec229d946beee57158dbd89d0e62b91bca0fa2c5f3531
networkTimeout=120000
validateDistributionUrl=true
zipStoreBase=GRADLE_USER_HOME
zipStorePath=wrapper/dists
`;
const rules = 'app/proguard-rules.pro';
const resourceRules = 'app/src/main/res/raw/bamrak_keep.xml';
const probe = 'app/src/main/res/raw/bamrak_unused_probe.txt';
const optimize = 'android.r8.optimizedResourceShrinking=true';
const signingVars = [
  'ANDROID_KEYSTORE_PATH',
  'ANDROID_KEY_ALIAS',
  'ANDROID_STORE_PASSWORD',
  'ANDROID_KEY_PASSWORD',
  'ANDROID_UPLOAD_SHA256',
];
const javaVars = [
  'PATH',
  'Path',
  'USERPROFILE',
  'HOME',
  'JAVA_HOME',
  'ANDROID_HOME',
  'ANDROID_SDK_ROOT',
  'ANDROID_USER_HOME',
  'GRADLE_USER_HOME',
  'LANG',
  'TMPDIR',
  'TMP',
  'TEMP',
  'CI',
  'SYSTEMROOT',
  'SystemRoot',
  'COMSPEC',
  'PATHEXT',
  'LC_ALL',
];
const plugins = {
  '@aparajita/capacitor-secure-storage': 'com.aparajita.capacitor.securestorage.SecureStorage',
  '@capacitor/app': 'com.capacitorjs.plugins.app.AppPlugin',
  '@capacitor/camera': 'com.capacitorjs.plugins.camera.CameraPlugin',
  '@capacitor/geolocation': 'com.capacitorjs.plugins.geolocation.GeolocationPlugin',
  '@capacitor/network': 'com.capacitorjs.plugins.network.NetworkPlugin',
  '@capacitor/push-notifications':
    'com.capacitorjs.plugins.pushnotifications.PushNotificationsPlugin',
  '@revenuecat/purchases-capacitor': 'com.revenuecat.purchases.capacitor.PurchasesPlugin',
};

function read(directory, path) {
  return readFileSync(join(directory, path), 'utf8').replaceAll('\r\n', '\n');
}
function requireCheck(ok, message) {
  if (!ok) throw new Error('Android release rejected. ' + message);
}

function keepRules() {
  // Class.forName loads exactly these classes from capacitor.plugins.json.
  return (
    read(policy, 'bridge.pro') +
    '\n' +
    Object.values(plugins)
      .map((name) => '-keep,allowoptimization public class ' + name + ' { public <init>(); }\n')
      .join('')
  );
}

function sdkLevel(dir) {
  const versions = read(dir, 'variables.gradle');
  function level(name) {
    const hits = [...versions.matchAll(new RegExp('^\\s*' + name + '\\s*=\\s*(\\d+)\\s*$', 'gm'))];
    requireCheck(
      hits.length === 1 && Number(hits[0][1]) >= 36,
      'Expected ' + name + ' of at least 36.',
    );
    return Number(hits[0][1]);
  }
  const target = level('targetSdkVersion');
  requireCheck(level('compileSdkVersion') >= target, 'Compile SDK is below the target.');
  return target;
}

// Patch only the pinned scaffold. Replacing the default signing and R8 block
// entirely avoids an unsigned variant when credentials are absent.
export function configureAndroid({ androidDir: dir, versionCode, versionName }) {
  sdkLevel(dir);
  requireCheck(
    Number.isInteger(versionCode) && versionCode > 0 && versionCode <= 2100000000,
    'Invalid version code.',
  );
  requireCheck(/^\d+\.\d+\.\d+$/.test(versionName), 'Expected a numeric release version.');
  const file = 'app/build.gradle';
  const original = read(dir, file);
  const defaults = `    buildTypes {
        release {
            minifyEnabled false
            proguardFiles getDefaultProguardFile('proguard-android.txt'), 'proguard-rules.pro'
        }
    }
`;
  requireCheck(
    original.includes(defaults) &&
      original.includes('versionCode 1\n') &&
      original.includes('versionName "1.0"') &&
      original.includes('try {\n    def servicesJSON') &&
      read(dir, wrapperProperties).includes('gradle-8.14.3-all.zip'),
    'Unexpected Capacitor template.',
  );
  const script = original
    .replace(defaults, '')
    .replace('versionCode 1', 'versionCode ' + versionCode)
    .replace('versionName "1.0"', 'versionName "' + versionName + '"')
    .replace(
      /try \{\n {4}def servicesJSON[\s\S]*$/,
      `if (file('google-services.json').isFile()) {
    apply plugin: 'com.google.gms.google-services'
}
apply from: 'release.gradle'
`,
    );
  writeFileSync(join(dir, file), script);
  writeFileSync(join(dir, wrapperProperties), wrapper);
  writeFileSync(
    join(dir, 'gradle.properties'),
    read(dir, 'gradle.properties') + '\n' + optimize + '\norg.gradle.configuration-cache=false\n',
  );
  copyFileSync(join(policy, 'release.gradle'), join(dir, 'app/release.gradle'));
  writeFileSync(join(dir, rules), keepRules());
  mkdirSync(join(dir, 'app/src/main/res/raw'), { recursive: true });
  copyFileSync(join(policy, 'resources.xml'), join(dir, resourceRules));
  // An otherwise unused resource must disappear. A check on the final bundle
  // catches resource shrinking disabled after configuration.
  writeFileSync(join(dir, probe), 'Unused Android resource shrinking check\n');
}

function checkCredentials(env) {
  for (const name of signingVars) requireCheck(env[name]?.trim(), 'Missing ' + name + '.');
  const key = externalPath(env, 'ANDROID_KEYSTORE_PATH');
  requireCheck(
    basename(key).toLowerCase() !== 'debug.keystore' &&
      !/^androiddebugkey$/i.test(env.ANDROID_KEY_ALIAS.trim()),
    'Supply a non-debug keystore outside the checkout.',
  );
  requireCheck(
    /^(?:[\da-f]{64}|(?:[\da-f]{2}:){31}[\da-f]{2})$/i.test(env.ANDROID_UPLOAD_SHA256),
    'Expected an upload certificate fingerprint.',
  );
}

function java(env, args, label, { input, signing = false } = {}) {
  const allowed = signing ? javaVars.concat(signingVars) : javaVars;
  const childEnv = Object.fromEntries(
    allowed.filter((key) => env[key] !== undefined).map((key) => [key, env[key]]),
  );
  const bin = env.JAVA_HOME ? join(env.JAVA_HOME, 'bin', 'java') : 'java';
  const result = spawnSync(bin, args, {
    env: childEnv,
    encoding: 'utf8',
    input,
    maxBuffer: 16 * 1024 * 1024,
  });
  // Never replay build output, argv or process environment on a secret-bearing job.
  const reason = signing ? '' : result.stdout?.match(/^REJECT: ([\w .-]+)$/m)?.[1];
  requireCheck(
    result.status === 0,
    reason || label + ' failed. Verify JDK 21, toolchain and release inputs.',
  );
  return result.stdout;
}

function inspect(
  { androidDir: dir, app, host, versionCode, versionName, env = process.env },
  bundle,
  manifest,
) {
  const args = [
    join(policy, 'VerifyRelease.java'),
    dir,
    app.id,
    String(versionCode),
    versionName,
    String(sdkLevel(dir)),
    host.hostname,
    app.paths.map((p) => p.slice(0, -1)).join(','),
    Object.values(plugins).join(','),
  ];
  if (bundle) args.push(bundle, env.ANDROID_UPLOAD_SHA256.replaceAll(':', ''));
  java(env, args, 'Manifest and signer verification', { input: manifest });
}

export function verifyAndroid(options) {
  const {
    androidDir: dir,
    app,
    versionCode,
    versionName,
    release = false,
    env = process.env,
  } = options;
  requireCheck(
    createHash('sha256')
      .update(readFileSync(join(dir, gradleJar)))
      .digest('hex') === wrapperSha && read(dir, wrapperProperties) === wrapper,
    'Unexpected Gradle wrapper or distribution.',
  );
  const gradle = read(dir, 'app/build.gradle');
  const properties = read(dir, 'gradle.properties');
  requireCheck(
    gradle.includes('applicationId "' + app.id + '"') &&
      gradle.includes('compileSdk = rootProject.ext.compileSdkVersion') &&
      gradle.includes('targetSdkVersion rootProject.ext.targetSdkVersion') &&
      gradle.includes('versionCode ' + versionCode + '\n') &&
      gradle.includes('versionName "' + versionName + '"') &&
      gradle.endsWith("apply from: 'release.gradle'\n") &&
      !/\b(?:buildTypes|signingConfig|debuggable|minifyEnabled|shrinkResources)\b/i.test(gradle) &&
      !existsSync(join(dir, 'app/src/release/AndroidManifest.xml')) &&
      read(dir, 'app/release.gradle') === read(policy, 'release.gradle') &&
      properties.includes(optimize + '\n') &&
      !/android\.(?:r8\.optimizedResourceShrinking|enableR8\.fullMode)\s*=\s*false/i.test(
        properties,
      ),
    'Signing or optimization policy changed.',
  );
  requireCheck(
    read(dir, rules) === keepRules() &&
      read(dir, resourceRules) === read(policy, 'resources.xml') &&
      existsSync(join(dir, probe)),
    'Review the code and resource keep rules.',
  );
  const labels = read(dir, 'app/src/main/res/values/strings.xml');
  requireCheck(
    ['app_name', 'title_activity_main'].every((name) =>
      labels.includes('<string name="' + name + '">' + app.name + '</string>'),
    ),
    'Unexpected app display name.',
  );
  const assets = 'app/src/main/assets/';
  const config = JSON.parse(read(dir, assets + 'capacitor.config.json'));
  requireCheck(
    config.appId === app.id &&
      config.appName === app.name &&
      config.server?.androidScheme === 'https' &&
      !config.server.url &&
      config.server.cleartext === false &&
      config.android?.allowMixedContent === false &&
      config.android.webContentsDebuggingEnabled === false &&
      config.loggingBehavior === 'none',
    'Unsafe WebView configuration.',
  );
  const registry = JSON.parse(read(dir, assets + 'capacitor.plugins.json'));
  const expected = Object.entries(plugins);
  requireCheck(
    registry.length === expected.length &&
      expected.every(([pkg, name]) => registry.some((p) => p.pkg === pkg && p.classpath === name)),
    'Unexpected plugin inventory.',
  );
  if (release) {
    checkCredentials(env);
    requireCheck(
      existsSync(join(dir, 'app/google-services.json')),
      'Firebase is required for release push notifications.',
    );
  }
  inspect(options);
}

export function buildAndroid(options) {
  const { androidDir: dir, app, versionCode, outputDir, env = process.env } = options;
  verifyAndroid({ ...options, release: true });
  checkBundletool(env);
  const tool = env.BUNDLETOOL_JAR;
  java(
    env,
    [
      '-classpath',
      join(dir, gradleJar),
      'org.gradle.wrapper.GradleWrapperMain',
      '--project-dir',
      dir,
      '--no-daemon',
      '--no-configuration-cache',
      '--no-build-cache',
      '--max-workers=2',
      ':app:clean',
      ':app:bundleRelease',
    ],
    'Gradle bundleRelease',
    { signing: true },
  );
  const bundle = join(dir, 'app/build/outputs/bundle/release/app-release.aab');
  const bundletool = (command, ...args) =>
    java(env, ['-jar', tool, command, ...args, '--bundle=' + bundle], 'bundletool ' + command);
  bundletool('validate');
  inspect(options, bundle, bundletool('dump', 'manifest', '--module=base'));
  const stem = join(outputDir, app.id + '-' + versionCode);
  const output = stem + '.aab';
  const mapping = stem + '.mapping.txt';
  copyFileSync(
    join(dir, 'app/build/outputs/mapping/release/mapping.txt'),
    mapping,
    constants.COPYFILE_EXCL,
  );
  try {
    copyFileSync(bundle, output, constants.COPYFILE_EXCL);
  } catch (error) {
    unlinkSync(mapping);
    throw error;
  }
  return output;
}
