import { X509Certificate } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { usageDescriptions } from '../mobile-permissions.mjs';

// Tool output can contain local paths, certificate names and provisioning
// data. Forward only a fixed stage label and the exit status to CI.
export function run(stage, tool, args, input, cwd) {
  const { status, stdout } = spawnSync('/usr/bin/' + tool, args, {
    input,
    cwd,
    maxBuffer: 16 * 1024 * 1024,
    env: {
      HOME: process.env.HOME,
      USER: process.env.USER,
      PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
      LANG: 'en_US.UTF-8',
      TMPDIR: process.env.TMPDIR,
      DEVELOPER_DIR: process.env.DEVELOPER_DIR,
    },
  });
  if (status !== 0) throw new Error('iOS ' + stage + ' failed (exit ' + status + ')');
  return stdout;
}

// macOS plutil JSON conversion cannot represent dates or certificate blobs.
// plistlib reads both binary and XML plists without third-party dependencies.
export function plist(bytes) {
  const program = `import sys,json,plistlib,base64
def encode(value):
    if isinstance(value, bytes):
        return base64.b64encode(value).decode("ascii")
    return value.isoformat() + "Z"
json.dump(plistlib.loads(sys.stdin.buffer.read()),sys.stdout,default=encode)`;
  return JSON.parse(run('property list decoding', 'python3', ['-I', '-c', program], bytes));
}

export function checkCredentials(env) {
  const team = env.APPLE_TEAM_ID;
  const identity = env.IOS_SIGNING_IDENTITY?.toUpperCase();
  if (!/^[A-Z0-9]{10}$/u.test(team ?? '') || !/^[0-9A-F]{40}$/u.test(identity ?? ''))
    throw new Error('Set APPLE_TEAM_ID and the SHA-1 fingerprint IOS_SIGNING_IDENTITY');
  if (!env.IOS_PROVISIONING_PROFILE?.endsWith('.mobileprovision'))
    throw new Error('Missing external IOS_PROVISIONING_PROFILE');
  return { team, identity };
}

// Xcode's CODE_SIGN_IDENTITY uses the certificate common name. Resolve it
// from the pinned fingerprint, then re-check the leaf of each signed product.
export function distributionName(identities, expected) {
  for (const line of identities.split('\n')) {
    const match = line.match(/^\s*\d+\)\s+([A-F0-9]{40})\s+"(Apple Distribution: [^"$]+)"\s*$/u);
    if (match?.[1] === expected.identity && match[2].endsWith('(' + expected.team + ')'))
      return match[2];
  }
  throw new Error(
    'Install a valid Apple Distribution certificate and private key in the runner Keychain',
  );
}

export function checkSymbolIdentifiers(executable, symbols) {
  const ids = (text) =>
    Array.from(text.matchAll(/^UUID: ([0-9A-F-]{36}) \(([^)]+)\)/gimu), (match) =>
      match[0].toLowerCase(),
    )
      .sort()
      .join('\n');
  const binary = ids(executable);
  if (!binary || binary !== ids(symbols))
    throw new Error('The archived dSYM does not match the exported executable');
}

export function checkEntitlements(entitlements, { team, app, domain }, profile = false) {
  const appId = team + '.' + app.id;
  const domains = entitlements?.['com.apple.developer.associated-domains'];
  const wildcard =
    profile && (domains === '*' || (Array.isArray(domains) && domains.includes('*')));
  const groups = entitlements?.['keychain-access-groups'];
  if (
    entitlements?.['application-identifier'] !== appId ||
    entitlements['com.apple.developer.team-identifier'] !== team ||
    entitlements['aps-environment'] !== 'production' ||
    (entitlements['get-task-allow'] ?? false) !== false ||
    (entitlements['com.apple.security.get-task-allow'] ?? false) !== false ||
    (!wildcard &&
      (!Array.isArray(domains) || domains.length !== 1 || domains[0] !== 'applinks:' + domain)) ||
    (!profile &&
      groups !== undefined &&
      (!Array.isArray(groups) || groups.some((group) => group !== appId)))
  )
    throw new Error('Invalid iOS team, bundle, push, domain, Keychain or debugging entitlements');
}

export function fingerprint(cert) {
  return new X509Certificate(cert).fingerprint.replaceAll(':', '');
}

export function checkProfile(profile, expected, now = Date.now()) {
  if (
    !/^[A-F0-9]{8}(?:-[A-F0-9]{4}){3}-[A-F0-9]{12}$/iu.test(profile.UUID ?? '') ||
    !profile.TeamIdentifier?.includes(expected.team) ||
    !profile.Platform?.includes('iOS') ||
    !(Date.parse(profile.CreationDate) <= now && Date.parse(profile.ExpirationDate) > now) ||
    profile.ProvisionedDevices !== undefined ||
    profile.ProvisionsAllDevices ||
    profile.Entitlements?.['beta-reports-active'] !== true
  )
    throw new Error('A current App Store distribution profile for this team is required');
  checkEntitlements(profile.Entitlements, expected, true);
  if (
    !profile.DeveloperCertificates?.some(
      (cert) => fingerprint(Buffer.from(cert, 'base64')) === expected.identity,
    )
  )
    throw new Error('The distribution identity is missing from this provisioning profile');
  return profile.UUID;
}

export function profileId(file, expected) {
  const profile = plist(run('profile validation', 'security', ['cms', '-D', '-i', file]));
  return checkProfile(profile, expected);
}

export function checkSignedInfo(info, { app, versionCode, versionName }) {
  const ats = info.NSAppTransportSecurity;
  if (
    info.CFBundleExecutable !== 'App' ||
    info.CFBundleIdentifier !== app.id ||
    info.CFBundleDisplayName !== app.name ||
    info.CFBundleVersion !== String(versionCode) ||
    info.CFBundleShortVersionString !== versionName ||
    !['false', 'NO', false].includes(info.CAPACITOR_DEBUG) ||
    info.UIBackgroundModes ||
    !/^iphoneos\d+/u.test(info.DTSDKName) ||
    parseInt(info.DTSDKName.slice(8), 10) < 26 ||
    !ats ||
    Object.keys(ats).length !== 4 ||
    ![
      'NSAllowsArbitraryLoads',
      'NSAllowsArbitraryLoadsInWebContent',
      'NSAllowsArbitraryLoadsForMedia',
      'NSAllowsLocalNetworking',
    ].every((key) => ats[key] === false)
  )
    throw new Error('Unsafe or unexpected iOS release metadata');
  for (const [key, [text]] of Object.entries(usageDescriptions()))
    if (info[key] !== text) throw new Error('Missing archived permission ' + key);
}
