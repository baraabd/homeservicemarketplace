import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { verifyAssociations } from './associations.mjs';
import { collectWebSymbols, webSymbols } from './web-symbols.mjs';
import { evidence, fingerprintFile } from './mobile-evidence.mjs';
import {
  assertCleanIndex,
  checkWebPayload,
  packagingOptions,
  web,
  webEnvironment,
} from './mobile-policy.mjs';

export function configureAndroidManifest({ androidDir, host, app, firebase }) {
  function insert(path, pattern, replacement, expected = 1) {
    const file = join(androidDir, path);
    const old = readFileSync(file, 'utf8');
    if (old.match(pattern)?.length !== expected)
      throw new Error('Unexpected native template in ' + path);
    writeFileSync(file, old.replace(pattern, replacement));
  }

  const manifest = 'app/src/main/AndroidManifest.xml';
  insert(
    manifest,
    /android:allowBackup="true"/g,
    'android:allowBackup="false" android:usesCleartextTraffic="false"',
  );
  const permissions = [
    'CAMERA',
    // Capacitor’s WebChromeClient requires both for a WebRTC audio grant.
    'RECORD_AUDIO',
    'MODIFY_AUDIO_SETTINGS',
    'ACCESS_COARSE_LOCATION',
    'ACCESS_FINE_LOCATION',
    'POST_NOTIFICATIONS',
  ];
  insert(
    manifest,
    /<\/manifest>/g,
    permissions
      .map((p) => `    <uses-permission android:name="android.permission.${p}" />`)
      .join('\n') +
      '\n    <uses-feature android:name="android.hardware.camera" android:required="false" />\n' +
      '    <uses-feature android:name="android.hardware.microphone" android:required="false" />\n</manifest>',
  );
  // A launch link such as /provider must not claim every provider route.
  const linkData = app.paths.map((path) =>
    path.endsWith('/*')
      ? `<data android:pathPrefix="${path.slice(0, -1)}" />`
      : `<data android:path="${path}" />`,
  );
  insert(
    manifest,
    /<\/activity>/g,
    `    <intent-filter android:autoVerify="true">
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="https" android:host="${host.hostname}" />
                ${linkData.join('\n                ')}
            </intent-filter>
        </activity>`,
  );

  if (firebase)
    writeFileSync(join(androidDir, 'app/google-services.json'), JSON.stringify(firebase), {
      mode: 0o600,
    });
}

export function bridgeConfiguration(app) {
  return {
    appId: app.id,
    appName: app.name,
    webDir: 'dist',
    server: {
      hostname: 'localhost',
      androidScheme: 'https',
      iosScheme: 'capacitor',
      cleartext: false,
    },
    loggingBehavior: 'none',
    ios: { webContentsDebuggingEnabled: false },
    android: { allowMixedContent: false, webContentsDebuggingEnabled: false },
    plugins: { PushNotifications: { presentationOptions: ['badge', 'sound', 'alert'] } },
  };
}

function prepareWeb(env, webDir, symbols) {
  const run = (args) => {
    const cli = env.npm_execpath;
    execFileSync(cli ? process.execPath : 'pnpm', [...(cli ? [cli] : []), 'run', ...args], {
      cwd: web,
      env,
      stdio: 'inherit',
    });
  };
  // Keep the native payload isolated from prior website and platform builds.
  run(['build', '--outDir', webDir, ...(symbols ? ['--sourcemap', 'hidden'] : [])]);
  run(['typecheck:e2e']);
  if (symbols) collectWebSymbols(webDir, symbols);
  checkWebPayload(webDir);
}

function generateShell({ app, platform, target }, env) {
  const manifest = JSON.parse(readFileSync(join(web, 'package.json'), 'utf8'));
  writeFileSync(join(target, 'package.json'), JSON.stringify(manifest));
  writeFileSync(join(target, 'capacitor.config.json'), JSON.stringify(bridgeConfiguration(app)));
  execFileSync(
    process.execPath,
    [join(web, 'node_modules/@capacitor/cli/bin/capacitor'), 'add', platform],
    { cwd: target, env, stdio: 'inherit' },
  );
}

export async function prepareProject(args, env = process.env, report) {
  const options = packagingOptions(args, env);
  assertCleanIndex();
  const { app, platform, host, release } = options;
  if (release && env.GITHUB_RUN_ID) {
    const git = (...args) => execFileSync('git', args, { cwd: web, encoding: 'utf8' }).trim();
    if (
      git('rev-parse', 'HEAD') !== env.GITHUB_SHA ||
      (env.MOBILE_SOURCE_SHA && env.MOBILE_SOURCE_SHA !== env.GITHUB_SHA) ||
      git('status', '--porcelain', '--untracked-files=normal')
    )
      throw new Error('Distribution evidence requires a clean checkout of the exact source SHA');
  }
  const parent = join(web, '.native');
  mkdirSync(parent, { recursive: true });
  const target = mkdtempSync(join(parent, app.surface + '-' + platform + '-'));
  const webDir = join(target, 'dist');
  const publicEnv = webEnvironment(options, env);
  const opts = { ...options, env, target, [platform + 'Dir']: join(target, platform) };
  try {
    const symbols = report || (release && env.GITHUB_RUN_ID) ? join(target, webSymbols) : null;
    prepareWeb(publicEnv, webDir, symbols);
    if (report) report.keep(symbols, webSymbols);
    if (options.associations)
      await verifyAssociations({ webDir, host, env: publicEnv, live: release, platform });
    generateShell(opts, publicEnv);
    if (platform === 'android') {
      const { configureAndroid, verifyAndroid } = await import('./android-release.mjs');
      configureAndroidManifest(opts);
      configureAndroid(opts);
      verifyAndroid(opts);
    } else {
      const { configureIOS } = await import('./ios-release.mjs');
      configureIOS(opts);
    }
    return opts;
  } catch (error) {
    rmSync(target, { recursive: true, force: true });
    throw error;
  }
}

async function main() {
  const options = await prepareProject(process.argv.slice(2));
  if (!options.release) {
    console.log('Prepared unsigned project:', join(options.target, options.platform));
    return;
  }
  try {
    const android = options.platform === 'android';
    const result = android
      ? { artifact: (await import('./android-release.mjs')).buildAndroid(options) }
      : (await import('./ios-release.mjs')).exportIOS(options);
    const { artifact } = result;
    if (options.env.GITHUB_RUN_ID) {
      const { env, app, platform, versionCode, versionName } = options;
      const dir = artifact + '.diagnostics';
      mkdirSync(dir, { mode: 0o700 });
      const report = evidence({ ...env, MOBILE_EVIDENCE_DIR: dir }, app, platform, dir);
      report.keep(join(options.target, webSymbols), webSymbols);
      if (android) report.keep(artifact.slice(0, -4) + '.mapping.txt', 'mapping.txt');
      else report.keep(artifact.slice(0, -4) + '.dSYMs.zip', 'dSYMs.zip');
      report.stage(platform, { versionCode, versionName, uuids: result.uuids });
      report.stage('distribution', fingerprintFile(artifact));
      report.finish(true);
    }
    console.log('Verified signed distribution artifact:', artifact);
  } finally {
    rmSync(options.target, { recursive: true, force: true });
  }
}

if (import.meta.main) await main();
