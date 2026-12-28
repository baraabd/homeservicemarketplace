import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
} from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { httpsOrigin } from '../../../scripts/deploy/vercel-release.mjs';
import { productionWebOrigin } from '../../../scripts/deploy/production-web-origin.mjs';
import apps from '../mobile-apps.json' with { type: 'json' };

export const web = fileURLToPath(new URL('../', import.meta.url));
const root = realpathSync(join(web, '../..'));
export const bundletoolSha256 = 'a099cfa1543f55593bc2ed16a70a7c67fe54b1747bb7301f37fdfd6d91028e29';
const associationKeys = ['APPLE_TEAM_ID', ...apps.map((app) => app.sha)];
const protectedName =
  /(?:^|\/)(?:\.native|\.gradle|[^/]*\.xcarchive|[^/]*\.dSYM)(?:\/|$)|(?:^|\/)(?:GoogleService-Info\.plist|google-services\.json|[^/]*\.(?:mapping\.txt|dSYMs\.zip)|(?:keystore|key|signing|release|gradle|local)\.properties|[^/]*\.(?:p12|pfx|p8|jks|keystore|mobileprovision|provisionprofile|cer|key|pem|apk|apks|aab|ipa))$/iu;
const privateKey = /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/u;

export function assertCleanIndex() {
  const paths = execFileSync('git', ['ls-files', '-z'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024,
  }).split('\0');
  if (paths.some((p) => protectedName.test(p)))
    throw new Error(
      'Tracked signing material or generated mobile output. Remove it from the index and rotate any exposed credentials.',
    );
}

// Pin the opened file before validating its type and size. Checking the path
// alone would allow a replacement between validation and reading the bytes.
export function readAsset(path, maxBytes = Infinity) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > maxBytes)
      throw new Error('Invalid asset or association file');
    const data = readFileSync(fd);
    const current = lstatSync(path);
    if (
      !current.isFile() ||
      current.dev !== stat.dev ||
      current.ino !== stat.ino ||
      current.mtimeMs !== stat.mtimeMs ||
      current.size !== stat.size ||
      data.length !== stat.size
    )
      throw new Error('Asset changed during verification');
    return data;
  } finally {
    closeSync(fd);
  }
}

// Vite copies public/ as-is, so inspect the actual files delivered to both shells.
export function checkWebPayload(dir) {
  const root = realpathSync(dir);
  let entryFound = false;
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory()) continue;
    const path = join(entry.parentPath, entry.name);
    const name = relative(root, path);
    if (
      !entry.isFile() ||
      protectedName.test(name.split(sep).join('/')) ||
      /(?:^|[/\\])\.env(?:\.|$)|\.map$/iu.test(name) ||
      privateKey.test(readAsset(path).toString('latin1'))
    )
      throw new Error('Unexpected credential, link or source map in web assets');
    if (name === 'index.html') entryFound = true;
  }
  if (!entryFound) throw new Error('Web entry point missing');
}

export function externalPath(env, key, directory = false) {
  try {
    if (!isAbsolute(env[key]) || lstatSync(env[key]).isSymbolicLink()) throw new Error();
    const path = realpathSync(env[key]);
    const rel = relative(root, path);
    if (!(isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep))) throw new Error();
    const info = lstatSync(path);
    if (directory ? !info.isDirectory() : !info.isFile() || info.size === 0) throw new Error();
    return path;
  } catch {
    throw new Error(
      key + ' must reference an existing external ' + (directory ? 'directory' : 'file'),
    );
  }
}

export function checkBundletool(env) {
  const file = externalPath(env, 'BUNDLETOOL_JAR');
  if (createHash('sha256').update(readFileSync(file)).digest('hex') !== bundletoolSha256)
    throw new Error('Expected the verified bundletool 1.18.3 all-in-one JAR.');
}

// The mobile client needs only its own public Firebase routing fields. Never
// copy arbitrary JSON, other clients, or a server credential into a native app.
export function firebaseClient(path, id) {
  try {
    const raw = readFileSync(path, 'utf8');
    const config = JSON.parse(raw);
    const info = config.project_info;
    const matches = config.client.filter(
      (c) => c.client_info?.android_client_info?.package_name === id,
    );
    const client = matches[0];
    const apiKey = client.api_key[0].current_key;
    const appId = client.client_info.mobilesdk_app_id;
    if (
      privateKey.test(raw) ||
      config.type === 'service_account' ||
      matches.length !== 1 ||
      !/^\d{6,20}$/u.test(info.project_number) ||
      !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/u.test(info.project_id) ||
      !/^1:\d+:android:[0-9a-f]{12,64}$/iu.test(appId) ||
      appId.split(':')[1] !== info.project_number ||
      !/^AIza[\w-]{35}$/u.test(apiKey)
    )
      throw new Error();
    return {
      project_info: { project_number: info.project_number, project_id: info.project_id },
      client: [
        {
          client_info: { mobilesdk_app_id: appId, android_client_info: { package_name: id } },
          api_key: [{ current_key: apiKey }],
        },
      ],
      configuration_version: '1',
    };
  } catch {
    throw new Error('Expected Firebase Android client configuration for ' + id);
  }
}

export function packagingOptions(args, env) {
  const [surface, platform, flag] = args;
  const app = apps.find((a) => a.surface === surface);
  const release = flag === '--release';
  if (
    !app ||
    !['android', 'ios'].includes(platform) ||
    args.length > 3 ||
    (args.length === 3 && !release)
  )
    throw new Error('Expected <seeker|provider> <android|ios> [--release]');
  const origin = productionWebOrigin({ ...env, DEPLOY_TARGET: 'production' }, 'build');
  if (!origin) throw new Error('Mobile builds require a production web origin.');
  const host = new URL(origin);
  const api = httpsOrigin(env.VITE_API_URL, 'VITE_API_URL');
  const versionName = env.MOBILE_VERSION_NAME ?? (release ? '' : '1.0.0');
  const code = env.MOBILE_VERSION_CODE ?? (release ? '' : '1');
  if (
    !/^(?:0|[1-9]\d{0,3})(?:\.(?:0|[1-9]\d{0,2})){2}$/u.test(versionName) ||
    !/^[1-9]\d{0,9}$/u.test(code) ||
    Number(code) > 2100000000
  )
    throw new Error(
      'Expected a numeric three-part MOBILE_VERSION_NAME and a positive MOBILE_VERSION_CODE.',
    );
  if (release) {
    // Vite reads dotenv files directly, independently of the child environment.
    for (const file of ['.env', '.env.local', '.env.production', '.env.production.local']) {
      if (existsSync(join(web, file)))
        throw new Error('Use an isolated release checkout without web dotenv overrides');
    }
    if (
      [host, api].some(
        (u) =>
          u.hostname.endsWith('.') ||
          /(?:^|\.)(?:example\.(?:org|net|com)|test|invalid|example|local)$/iu.test(u.hostname),
      )
    )
      throw new Error('Production origins are required for distribution');
    for (const key of associationKeys)
      if (!env[key]) throw new Error(key + ' is required for distribution');
    if (platform === 'android') {
      externalPath(env, 'ANDROID_KEYSTORE_PATH');
      for (const key of [
        'ANDROID_KEY_ALIAS',
        'ANDROID_STORE_PASSWORD',
        'ANDROID_KEY_PASSWORD',
        'ANDROID_UPLOAD_SHA256',
      ])
        if (!env[key]?.trim()) throw new Error(key + ' is required for distribution');
      checkBundletool(env);
    } else {
      externalPath(env, 'IOS_PROVISIONING_PROFILE');
      if (!/^[A-F0-9]{40}$/iu.test(env.IOS_SIGNING_IDENTITY ?? ''))
        throw new Error('Missing iOS signing identity fingerprint');
      if (process.platform !== 'darwin')
        throw new Error('iOS distribution requires a macOS signing runner');
    }
  }
  const firebase =
    platform === 'android' && (env.GOOGLE_SERVICES_JSON || release)
      ? firebaseClient(externalPath(env, 'GOOGLE_SERVICES_JSON'), app.id)
      : null;
  return {
    app,
    platform,
    host,
    versionCode: Number(code),
    versionName,
    release,
    firebase,
    outputDir: release ? externalPath(env, 'MOBILE_OUTPUT_DIR', true) : undefined,
    associations: release || associationKeys.every((key) => Boolean(env[key])),
  };
}

export function webEnvironment(options, source) {
  // Child processes handling the web bundle or plugin installation have no
  // reason to receive signing passwords, private API settings or store tokens.
  const allowed = [
    'PATH',
    'Path',
    'HOME',
    'USERPROFILE',
    'TMP',
    'TEMP',
    'TMPDIR',
    'SystemRoot',
    'COMSPEC',
    'PATHEXT',
    'LANG',
    'LC_ALL',
    'CI',
    'PNPM_HOME',
    'npm_execpath',
    'NODE_EXTRA_CA_CERTS',
    'VITE_API_URL',
    'HSM_WEB_ORIGIN',
    ...associationKeys,
    'VITE_AUTH_COOKIE_PREFIX',
    'VITE_CSP_MEDIA_ORIGINS',
    'VITE_CSP_UPLOAD_ORIGINS',
    'VITE_DISPUTE_INTAKE_V1',
    'VITE_PROVIDER_ANDROID_URL',
    'VITE_PROVIDER_IOS_URL',
    'VITE_PROVIDER_ONBOARDING_V2',
    'VITE_REALTIME_SOCKET_IO',
    'VITE_REALTIME_TRANSPORTS',
    'VITE_SEEKER_ANDROID_URL',
    'VITE_SEEKER_IOS_URL',
  ];
  return {
    ...Object.fromEntries(
      allowed.filter((key) => source[key] !== undefined).map((key) => [key, source[key]]),
    ),
    VITE_APP_SURFACE: options.app.surface,
    VITE_NATIVE_FCM: String(Boolean(options.firebase)),
    DEPLOY_TARGET: 'production',
  };
}
