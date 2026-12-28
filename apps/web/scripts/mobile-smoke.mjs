// Disposable build on an unprivileged runner. No distribution mode, publishing
// or artifact upload. Only the real release entry point can export an archive.
import { execFileSync } from 'node:child_process';
import { X509Certificate, randomBytes } from 'node:crypto';
import { mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { prepareProject } from './prepare-mobile.mjs';
import { buildAndroid } from './android-release.mjs';
import { checkNativePayload } from './ios/project.mjs';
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

function simulator({ iosDir, app, env }, dir) {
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
      'CODE_SIGN_IDENTITY=-',
      'CODE_SIGNING_ALLOWED=YES',
      '-quiet',
      'build',
    ],
    { env, stdio: 'inherit' },
  );
  const bundle = join(dir, 'Build/Products/Release-iphonesimulator/App.app');
  execFileSync('codesign', ['--verify', '--deep', '--strict', bundle], { env, stdio: 'inherit' });
  checkNativePayload(bundle, app);
  console.log('Verified simulator-only Release build', app.id);
}

async function smoke(surface, platform) {
  const app = apps.find((candidate) => candidate.surface === surface);
  if (!app || !['android', 'ios'].includes(platform) || process.argv.length !== 4)
    throw new Error('Expected <seeker|provider> <android|ios>');
  const temp = externalPath({ temp: realpathSync(tmpdir()) }, 'temp', true);
  const dir = mkdtempSync(join(temp, 'mobile-smoke-'));
  let project;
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
      'JAVA_HOME',
      'GRADLE_USER_HOME',
      'ANDROID_HOME',
      'ANDROID_SDK_ROOT',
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
    if (platform === 'android') Object.assign(env, androidInputs(dir, app, env));
    project = await prepareProject([surface, platform], env);
    if (platform === 'ios') return simulator(project, dir);
    const artifact = buildAndroid({ ...project, release: true, outputDir: dir });
    console.log('Verified disposable signed AAB', app.id, statSync(artifact).size, 'bytes');
  } finally {
    rmSync(dir, { recursive: true, force: true });
    if (project) rmSync(project.target, { recursive: true, force: true });
  }
}
await smoke(...process.argv.slice(2));
