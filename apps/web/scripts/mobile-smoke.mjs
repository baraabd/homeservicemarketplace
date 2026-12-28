// Test-only signing material and raw builds never leave the scratch directory.
// Export only verified evidence and, on trusted farm runs, a disposable APK.
import { execFileSync } from 'node:child_process';
import { X509Certificate, randomBytes } from 'node:crypto';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { tmpdir } from 'node:os';
import { prepareProject } from './prepare-mobile.mjs';
import { buildAndroid } from './android-release.mjs';
import { verifySimulator } from './device-ios.mjs';
import { getAndroidDevice, installAndSmoke } from './device-android.mjs';
import { createDevicePackages } from './device-packages.mjs';
import { evidence, fingerprintFile } from './mobile-evidence.mjs';
import { publishDiagnostics } from './mobile-diagnostics.mjs';
import { checkBundletool, externalPath } from './mobile-policy.mjs';
import apps from '../mobile-apps.json' with { type: 'json' };

function androidInputs(dir, app, env) {
  checkBundletool(env);
  const store = join(dir, 'temporary.p12');
  const alias = 'disposable';
  const password = randomBytes(32).toString('hex');
  const common = ['-alias', alias, '-keystore', store, '-storepass:env', 'QA_PASSWORD'];
  function keytool(...args) {
    return execFileSync(join(env.JAVA_HOME, 'bin', 'keytool'), [...args, ...common], {
      env: { ...env, QA_PASSWORD: password },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  }
  keytool(
    '-genkeypair',
    '-storetype',
    'PKCS12',
    '-keyalg',
    'RSA',
    '-keysize',
    '3072',
    '-validity',
    '10000',
    '-dname',
    'CN=BAmrak Isolated QA',
  );
  const certificate = new X509Certificate(keytool('-exportcert'));
  const client = join(dir, 'google-services.json');
  const number = '123456789012';
  writeFileSync(
    client,
    JSON.stringify({
      project_info: { project_number: number, project_id: 'bamrak-fixture' },
      client: [
        {
          client_info: {
            mobilesdk_app_id: '1:' + number + ':android:0123456789abcdef012345',
            android_client_info: { package_name: app.id },
          },
          api_key: [{ current_key: 'AIza' + 'X'.repeat(35) }],
        },
      ],
    }),
    { mode: 0o600 },
  );
  return {
    GOOGLE_SERVICES_JSON: client,
    ANDROID_KEYSTORE_PATH: store,
    ANDROID_KEY_ALIAS: alias,
    ANDROID_STORE_PASSWORD: password,
    ANDROID_KEY_PASSWORD: password,
    ANDROID_UPLOAD_SHA256: certificate.fingerprint256,
  };
}

function simulator(project, dir, report) {
  const { iosDir, env } = project;
  report.stage('xcodebuild');
  const xcode = execFileSync('xcodebuild', ['-version'], { env, encoding: 'utf8' });
  const sdk = execFileSync('xcrun', ['--sdk', 'iphoneos', '--show-sdk-version'], {
    env,
    encoding: 'utf8',
  });
  if (!(Number(xcode.match(/^Xcode (\d+)/u)?.[1]) >= 26 && parseInt(sdk, 10) >= 26))
    throw new Error('Expected Xcode and iOS SDK 26 or newer');
  execFileSync(
    'xcodebuild',
    [
      '-project',
      join(iosDir, 'App/App.xcodeproj'),
      '-scheme',
      'App',
      '-configuration',
      'Release',
      '-destination',
      'generic/platform=iOS Simulator',
      '-derivedDataPath',
      dir,
      // A QA simulator runs locally on the builder's native architecture.
      'ARCHS=' + (process.arch === 'arm64' ? 'arm64' : 'x86_64'),
      'CODE_SIGN_IDENTITY=-',
      'CODE_SIGNING_ALLOWED=YES',
      '-quiet',
      'build',
    ],
    { env, stdio: 'inherit', timeout: 1_800_000, killSignal: 'SIGKILL' },
  );
  return verifySimulator(project, dir, report, process.env.MOBILE_IOS_SIMULATOR === 'true');
}

async function testAndroid(project, dir, report, options) {
  const { app, versionCode, versionName } = project;
  report.stage('bundleRelease');
  const cache = options.env.MOBILE_HOSTED_AVD === 'true' ? mkdtempSync(join(dir, 'gradle-')) : null;
  const env = cache ? { ...project.env, GRADLE_USER_HOME: cache } : project.env;
  const artifact = buildAndroid({ ...project, env, release: true, outputDir: dir });
  if (cache) rmSync(cache, { recursive: true, force: true });
  report.stage('android', { versionCode, versionName, bundle: fingerprintFile(artifact) });
  report.keep(join(dir, app.id + '-' + versionCode + '.mapping.txt'), 'mapping.txt');
  report.log('Verified disposable signed AAB ' + app.id);
  return testSplits(project, artifact, dir, report, options);
}

async function testSplits(project, artifact, dir, report, options) {
  // Never forward the keystore passwords to adb or to the emulator.
  const { app } = project;
  const { env, universal } = options;
  report.stage('deviceDiscovery');
  const device = await getAndroidDevice({ env, log: report.log });
  try {
    // When boot is unavailable, exercise package and signature checks with
    // a deterministic spec. No emulator is started for this fallback.
    const spec = device?.spec ?? {
      supportedAbis: ['arm64-v8a'],
      supportedLocales: ['ar-SY'],
      screenDensity: 420,
      sdkVersion: 35,
    };
    report.stage('extract', { spec, source: device ? 'connected' : 'reference' });
    const result = createDevicePackages({ project, artifact, workDir: dir, spec, universal });
    const splits = result.apks.map((file) => ({ name: basename(file), ...fingerprintFile(file) }));
    report.stage('integrity', { certificateChain: result.certificateChain, splits });
    if (result.universalApk) report.keep(result.universalApk, 'universal.apk');
    if (!device) {
      report.stage('installation', {
        status: 'skipped',
        reason: 'no designated device or accelerated emulator',
      });
      return;
    }
    report.stage('installAndLaunch');
    await installAndSmoke({
      env,
      log: report.log,
      keep: report.keep,
      captureLog: report.captureLog,
      device,
      apks: result.apks,
      app,
    });
    report.stage('installation', { status: 'passed' });
  } finally {
    await device?.close();
  }
}

async function smoke(surface, platform) {
  const app = apps.find((candidate) => candidate.surface === surface);
  if (!app || !['android', 'ios'].includes(platform) || process.argv.length !== 4)
    throw new Error('Expected <seeker|provider> <android|ios>');
  const temp = externalPath({ temp: realpathSync(tmpdir()) }, 'temp', true);
  const dir = mkdtempSync(join(temp, 'mobile-smoke-'));
  let project;
  let passed = false;
  const report = evidence(process.env, app, platform, dir);
  const logs = [];
  if (process.env.GITHUB_RUN_ID)
    report.captureLog = (text, pid, ips = false) => logs.push({ text, pid, ips });
  try {
    const tools = [
      'PATH',
      'HOME',
      'TMPDIR',
      'TMP',
      'TEMP',
      'CI',
      'LANG',
      'USER',
      'LOGNAME',
      'ANDROID_EMULATOR_HOME',
      'MOBILE_HOSTED_AVD',
      'JAVA_HOME',
      'GRADLE_USER_HOME',
      'ANDROID_HOME',
      'ANDROID_SDK_ROOT',
      'ANDROID_USER_HOME',
      'ANDROID_AVD_HOME',
      'ANDROID_SERIAL',
      'MOBILE_AVD_NAME',
      'BUNDLETOOL_JAR',
      'DEVELOPER_DIR',
      'PNPM_HOME',
      'NODE_EXTRA_CA_CERTS',
    ];
    const env = {
      ...Object.fromEntries(tools.filter((k) => process.env[k]).map((k) => [k, process.env[k]])),
      HSM_WEB_ORIGIN: 'https://app.example.test',
      VITE_API_URL: 'https://api.example.test',
      APPLE_TEAM_ID: 'BAMRAK1234',
      APNS_PRODUCTION: 'true',
      CLIENT_ANDROID_SHA256: Array(32).fill('11').join(':'),
      PROFESSIONAL_ANDROID_SHA256: Array(32).fill('22').join(':'),
    };
    const buildEnv = platform === 'android' ? { ...env, ...androidInputs(dir, app, env) } : env;
    project = await prepareProject([surface, platform], buildEnv, report);
    if (platform === 'ios') await simulator(project, dir, report);
    else
      await testAndroid(project, dir, report, {
        env,
        universal: process.env.MOBILE_FARM_APK === 'true',
      });
    passed = true;
  } finally {
    try {
      let diagnosticsFailed = false;
      try {
        if (report.captureLog && (logs.length || passed)) {
          await publishDiagnostics(
            {
              surface,
              platform,
              evidenceDir: report.dir,
              outputDir: report.dir,
              env: process.env,
            },
            logs,
          );
        }
      } catch {
        diagnosticsFailed = true;
        report.log('Could not verify or process diagnostic evidence');
      }
      report.finish(passed && !diagnosticsFailed);
      if (passed && diagnosticsFailed) process.exitCode = 1;
    } finally {
      rmSync(dir, { recursive: true, force: true });
      if (project) rmSync(project.target, { recursive: true, force: true });
    }
  }
}
if (import.meta.main) await smoke(...process.argv.slice(2));
