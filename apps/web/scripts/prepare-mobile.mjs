import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, copyFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import apps from '../mobile-apps.json' with { type: 'json' };

const web = fileURLToPath(new URL('../', import.meta.url));
const [surface, platform] = process.argv.slice(2);
const app = apps.find((a) => a.surface === surface);
if (!app || !['android', 'ios'].includes(platform))
  throw new Error('Expected <seeker|provider> <android|ios>');
const host = new URL(process.env.HSM_WEB_ORIGIN);
const api = new URL(process.env.VITE_API_URL);
if (
  host.protocol !== 'https:' ||
  host.origin !== process.env.HSM_WEB_ORIGIN ||
  api.protocol !== 'https:' ||
  api.origin !== process.env.VITE_API_URL
)
  throw new Error('HSM_WEB_ORIGIN and VITE_API_URL must be exact HTTPS origins');

const firebaseConfig =
  platform === 'android' && process.env.GOOGLE_SERVICES_JSON
    ? resolve(process.env.GOOGLE_SERVICES_JSON)
    : null;
if (firebaseConfig) {
  const config = JSON.parse(readFileSync(firebaseConfig, 'utf8'));
  if (
    !config.client?.some(
      (client) => client.client_info?.android_client_info?.package_name === app.id,
    )
  )
    throw new Error('Missing Firebase Android client for ' + app.id);
}
const env = {
  ...process.env,
  VITE_APP_SURFACE: surface,
  VITE_NATIVE_FCM: String(Boolean(firebaseConfig)),
  DEPLOY_TARGET: 'production',
};
function run(cwd, executable, args) {
  execFileSync(process.execPath, [executable, ...args], { cwd, env, stdio: 'inherit' });
}

// The web build runs the isolation gate and tsc before bundling. Do not
// generate, sync or modify native output until every prerequisite succeeds.
run(web, process.env.npm_execpath, ['run', 'build']);
run(web, process.env.npm_execpath, ['run', 'typecheck:e2e']);
const parent = join(web, '.native');
mkdirSync(parent, { recursive: true });
const target = mkdtempSync(join(parent, surface + '-' + platform + '-'));
copyFileSync(join(web, 'package.json'), join(target, 'package.json'));
writeFileSync(
  join(target, 'capacitor.config.json'),
  JSON.stringify({
    appId: app.id,
    appName: app.name,
    webDir: '../../dist',
    server: { hostname: 'localhost', androidScheme: 'https', iosScheme: 'capacitor' },
    android: { allowMixedContent: false },
    plugins: { PushNotifications: { presentationOptions: ['badge', 'sound', 'alert'] } },
  }),
);
run(target, join(web, 'node_modules/@capacitor/cli/bin/capacitor'), ['add', platform]);

function insert(path, pattern, replacement, expected = 1) {
  const file = join(target, platform, path);
  const old = readFileSync(file, 'utf8');
  if (old.match(pattern)?.length !== expected)
    throw new Error('Unexpected native template in ' + path);
  writeFileSync(file, old.replace(pattern, replacement));
}
if (platform === 'android') {
  const manifest = 'app/src/main/AndroidManifest.xml';
  insert(
    manifest,
    /android:allowBackup="true"/g,
    'android:allowBackup="false" android:usesCleartextTraffic="false"',
  );
  const permissions = [
    'CAMERA',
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
      '\n    <uses-feature android:name="android.hardware.camera" android:required="false" />\n</manifest>',
  );
  insert(
    manifest,
    /<\/activity>/g,
    `    <intent-filter android:autoVerify="true">
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="https" android:host="${host.hostname}" />
                ${app.paths.map((path) => `<data android:pathPrefix="${path.slice(0, -1)}" />`).join('\n                ')}
            </intent-filter>
        </activity>`,
  );
  if (firebaseConfig)
    copyFileSync(firebaseConfig, join(target, 'android/app/google-services.json'));
} else {
  const purpose =
    surface === 'provider'
      ? 'Pin your service area or share your trip with a booked customer while this app is open.'
      : 'Pin the address for your service request.';
  insert(
    'App/App/Info.plist',
    /<\/dict>\s*<\/plist>/g,
    `
    <key>NSCameraUsageDescription</key><string>Take a photo to attach to your request, profile or chat.</string>
    <key>NSPhotoLibraryUsageDescription</key><string>Choose a photo to share in the app.</string>
    <key>NSPhotoLibraryAddUsageDescription</key><string>Save a photo if you choose to export it.</string>
    <key>NSLocationWhenInUseUsageDescription</key><string>${purpose}</string>
    <key>NSLocationAlwaysAndWhenInUseUsageDescription</key><string>${purpose}</string>
    <key>NSMicrophoneUsageDescription</key><string>Join a voice call about your booking.</string>
</dict></plist>`,
  );
  writeFileSync(
    join(target, 'ios/App/App/App.entitlements'),
    `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>aps-environment</key><string>${process.env.APNS_PRODUCTION === 'true' ? 'production' : 'development'}</string>
<key>com.apple.developer.associated-domains</key><array><string>applinks:${host.hostname}</string></array>
</dict></plist>`,
  );
  insert(
    'App/App.xcodeproj/project.pbxproj',
    /INFOPLIST_FILE = App\/Info.plist;/g,
    'CODE_SIGN_ENTITLEMENTS = App/App.entitlements;\n\t\t\t\tINFOPLIST_FILE = App/Info.plist;',
    2,
  );
  insert(
    'App/App/AppDelegate.swift',
    /\n}\s*$/g,
    `
    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        NotificationCenter.default.post(name: .capacitorDidRegisterForRemoteNotifications, object: deviceToken)
    }
    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        NotificationCenter.default.post(name: .capacitorDidFailToRegisterForRemoteNotifications, object: error)
    }
}
`,
  );
}
console.log('Prepared unsigned project:', join(target, platform));
