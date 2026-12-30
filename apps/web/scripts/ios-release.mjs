import {
  constants,
  copyFileSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { externalPath } from './mobile-policy.mjs';
import { usageDescriptions } from './mobile-permissions.mjs';
import { verifyIOS, checkNativePayload, verifyEffectiveSettings } from './ios/project.mjs';
import {
  checkCredentials,
  checkEntitlements,
  checkSignedInfo,
  checkSymbolIdentifiers,
  distributionName,
  fingerprint,
  plist,
  profileId,
  run,
} from './ios/signing.mjs';
export { configureIOS, verifyIOS } from './ios/project.mjs';

function environment(opts) {
  const env = opts.env ?? process.env;
  const credentials = checkCredentials(env);
  if (process.platform !== 'darwin') throw new Error('iOS distribution requires macOS and Xcode');
  const expected = { ...credentials, app: opts.app, domain: opts.host.hostname };
  const profile = externalPath(env, 'IOS_PROVISIONING_PROFILE');
  const uuid = profileId(profile, expected);
  return { ...expected, uuid };
}

function scratch(operation) {
  const tmp = externalPath({ TMPDIR: realpathSync(tmpdir()) }, 'TMPDIR', true);
  const dir = mkdtempSync(join(tmp, 'bamrak-ios-'));
  try {
    return operation(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function single(dir, suffix) {
  const files = readdirSync(dir).filter((name) => name.endsWith(suffix));
  if (files.length !== 1) throw new Error('Expected one iOS ' + suffix + ' artifact');
  return join(dir, files[0]);
}

function verifyBundle(bundle, expected, opts, dir) {
  run('code signature verification', 'codesign', ['--verify', '--deep', '--strict', bundle]);
  run('signer extraction', 'codesign', ['-d', '--extract-certificates', bundle], undefined, dir);
  if (fingerprint(readFileSync(join(dir, 'codesign0'))) !== expected.identity)
    throw new Error('Unexpected iOS distribution signer');
  const rights = run('entitlement extraction', 'codesign', [
    '-d',
    '--entitlements',
    '-',
    '--xml',
    bundle,
  ]);
  checkEntitlements(plist(rights), expected);
  if (profileId(join(bundle, 'embedded.mobileprovision'), expected) !== expected.uuid)
    throw new Error('Unexpected embedded provisioning profile');
  checkSignedInfo(plist(readFileSync(join(bundle, 'Info.plist'))), opts);
  for (const [index, lang] of ['en', 'ar'].entries()) {
    const strings = join(bundle, lang + '.lproj', 'InfoPlist.strings');
    const values = JSON.parse(
      run('localized permissions', 'plutil', ['-convert', 'json', '-o', '-', strings]),
    );
    for (const [key, descriptions] of Object.entries(usageDescriptions(opts.app.surface))) {
      if (values[key] !== descriptions[index])
        throw new Error('Invalid localized permission ' + lang + ' ' + key);
    }
  }
  checkNativePayload(bundle, opts.app);
}

export function verifyIOSArtifact(opts) {
  const expected = environment(opts);
  return scratch((dir) => {
    run('IPA extraction', 'ditto', ['-x', '-k', opts.ipaPath, dir]);
    const app = single(join(dir, 'Payload'), '.app');
    verifyBundle(app, expected, opts, dir);
    if (opts.symbols) {
      const uuids = (path) =>
        run('symbol verification', 'xcrun', ['dwarfdump', '--uuid', path]).toString();
      const executable = uuids(join(app, 'App'));
      checkSymbolIdentifiers(executable, uuids(join(opts.symbols, 'App.app.dSYM')));
      return executable
        .trim()
        .split('\n')
        .map((line) => line.split(' ')[1]);
    }
  });
}

function exportOptions({ app, team, identity, uuid }) {
  // The only dynamic fields are a validated bundle ID, team and public
  // certificate/profile identifiers. No signing keys are imported or exported.
  return `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>export</string>
  <key>teamID</key><string>${team}</string>
  <key>signingStyle</key><string>manual</string>
  <key>signingCertificate</key><string>${identity}</string>
  <key>provisioningProfiles</key><dict><key>${app.id}</key><string>${uuid}</string></dict>
  <key>manageAppVersionAndBuildNumber</key><false/>
  <key>stripSwiftSymbols</key><true/>
</dict></plist>`;
}

function buildArguments(opts, expected, dir) {
  const version = run('toolchain version', 'xcodebuild', ['-version']).toString();
  const sdk = run('SDK version', 'xcrun', ['--sdk', 'iphoneos', '--show-sdk-version']).toString();
  if (!(Number(version.match(/^Xcode (\d+)/u)?.[1]) >= 26 && parseInt(sdk, 10) >= 26))
    throw new Error('Use Xcode 26 or newer with iOS SDK 26 or newer');
  const identities = run('Keychain validation', 'security', [
    'find-identity',
    '-v',
    '-p',
    'codesigning',
  ]);
  const identity = distributionName(identities.toString(), expected);
  // Resolve only the app target's signing settings. Global signing overrides
  // can cause Xcode to attempt provisioning every Swift package dependency.
  const args = [
    '-project',
    join(opts.iosDir, 'App/App.xcodeproj'),
    '-scheme',
    'App',
    '-configuration',
    'Release',
    '-destination',
    'generic/platform=iOS',
    '-derivedDataPath',
    join(dir, 'DerivedData'),
    'HSM_PROFILE_UUID=' + expected.uuid,
    'HSM_TEAM_ID=' + expected.team,
    'HSM_DISTRIBUTION_IDENTITY=' + identity,
  ];
  const targets = JSON.parse(
    run('effective settings', 'xcodebuild', [...args, '-showBuildSettings', '-json']),
  );
  const active = targets.find((target) => target.target === 'App')?.buildSettings;
  verifyEffectiveSettings(active, expected, identity);
  return args;
}

export function buildIOS(opts) {
  return exportIOS(opts).artifact;
}

export function exportIOS(opts) {
  if (opts.release === false) throw new Error('Cannot sign an unsigned preview project');
  verifyIOS({ ...opts, release: true });
  const expected = environment(opts);
  const output = externalPath({ MOBILE_OUTPUT_DIR: opts.outputDir }, 'MOBILE_OUTPUT_DIR', true);
  return scratch((dir) => {
    const args = buildArguments(opts, expected, dir);
    const archive = join(dir, 'App.xcarchive');
    const folder = join(dir, 'Export');
    const settings = join(dir, 'ExportOptions.plist');
    run('Release archive', 'xcodebuild', [...args, '-archivePath', archive, '-quiet', 'archive']);
    verifyBundle(single(join(archive, 'Products/Applications'), '.app'), expected, opts, dir);
    writeFileSync(settings, exportOptions(expected), { mode: 0o600 });
    run('App Store export', 'xcodebuild', [
      '-exportArchive',
      '-archivePath',
      archive,
      '-exportPath',
      folder,
      '-exportOptionsPlist',
      settings,
    ]);
    const ipaPath = single(folder, '.ipa');
    const symbols = join(archive, 'dSYMs');
    const uuids = verifyIOSArtifact({ ...opts, ipaPath, symbols });
    const zip = join(dir, 'dSYMs.zip');
    run('symbol packaging', 'ditto', ['-c', '-k', '--keepParent', symbols, zip]);
    const base = join(output, [opts.app.id, opts.versionName, opts.versionCode].join('-'));
    copyFileSync(zip, base + '.dSYMs.zip', constants.COPYFILE_EXCL);
    try {
      copyFileSync(ipaPath, base + '.ipa', constants.COPYFILE_EXCL);
    } catch (error) {
      rmSync(base + '.dSYMs.zip');
      throw error;
    }
    return { artifact: base + '.ipa', uuids };
  });
}
