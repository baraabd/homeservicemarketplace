import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { configureIOSPrompts, usageDescriptions } from '../mobile-permissions.mjs';
import { checkWebPayload } from '../mobile-policy.mjs';

const project = 'App/App.xcodeproj/project.pbxproj';
const info = 'App/App/Info.plist';
const delegate = 'App/App/AppDelegate.swift';
const ats = `<key>NSAppTransportSecurity</key>
    <dict>
        <key>NSAllowsArbitraryLoads</key><false/>
        <key>NSAllowsArbitraryLoadsInWebContent</key><false/>
        <key>NSAllowsArbitraryLoadsForMedia</key><false/>
        <key>NSAllowsLocalNetworking</key><false/>
    </dict>`;

const pushCallbacks = `
    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        NotificationCenter.default.post(name: .capacitorDidRegisterForRemoteNotifications, object: deviceToken)
    }
    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        NotificationCenter.default.post(name: .capacitorDidFailToRegisterForRemoteNotifications, object: error)
    }
`;

// SwiftPM plugins are registered by Objective-C name. Keep their classes
// reachable while stripping unused code and retaining an archive dSYM.
export const releaseSettings = {
  CAPACITOR_DEBUG: 'false',
  ENABLE_TESTABILITY: 'NO',
  ENABLE_NS_ASSERTIONS: 'NO',
  DEAD_CODE_STRIPPING: 'YES',
  DEPLOYMENT_POSTPROCESSING: 'YES',
  STRIP_INSTALLED_PRODUCT: 'YES',
  STRIP_STYLE: 'non-global',
  COPY_PHASE_STRIP: 'YES',
  SWIFT_COMPILATION_MODE: 'wholemodule',
  SWIFT_OPTIMIZATION_LEVEL: '-Osize',
  GCC_OPTIMIZATION_LEVEL: 's',
  DEBUG_INFORMATION_FORMAT: 'dwarf-with-dsym',
  VALIDATE_PRODUCT: 'YES',
  CODE_SIGN_STYLE: 'Manual',
  DEVELOPMENT_TEAM: '$(HSM_TEAM_ID)',
  CODE_SIGN_IDENTITY: '$(HSM_DISTRIBUTION_IDENTITY)',
  PROVISIONING_PROFILE_SPECIFIER: '$(HSM_PROFILE_UUID)',
};

// Project defaults, conditional overrides and build configurations can change
// the settings seen by the compiler. Inspect Xcode's resolved App target too.
export function verifyEffectiveSettings(active, expected, identity) {
  const required = {
    ...releaseSettings,
    DEVELOPMENT_TEAM: expected.team,
    CODE_SIGN_IDENTITY: identity,
    PROVISIONING_PROFILE_SPECIFIER: expected.uuid,
    PRODUCT_BUNDLE_IDENTIFIER: expected.app.id,
  };
  for (const [key, value] of Object.entries(required)) {
    if (active?.[key] !== value) throw new Error('Unexpected effective iOS build setting ' + key);
  }
  if (
    active.CODE_SIGNING_ALLOWED === 'NO' ||
    active.CODE_SIGNING_REQUIRED === 'NO' ||
    !active.OTHER_LDFLAGS?.includes('-ObjC') ||
    /\bDEBUG\b|-DDEBUG/u.test(
      [
        active.SWIFT_ACTIVE_COMPILATION_CONDITIONS,
        active.OTHER_SWIFT_FLAGS,
        active.GCC_PREPROCESSOR_DEFINITIONS,
      ].join(' '),
    )
  )
    throw new Error('Unsafe effective iOS build settings');
}

function entitlements(domain, mode) {
  // Default app-only Keychain access. No shared access groups or iCloud sync.
  return `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>aps-environment</key><string>${mode}</string>
<key>com.apple.developer.associated-domains</key><array><string>applinks:${domain}</string></array>
</dict></plist>
`;
}

function options({ app, host, versionCode, versionName, release, env = process.env }) {
  if (
    !Number.isSafeInteger(versionCode) ||
    versionCode < 1 ||
    !/^\d+\.\d+\.\d+$/u.test(versionName)
  )
    throw new Error('Invalid iOS build or marketing version');
  if (host.protocol !== 'https:' || !/^[a-z0-9.-]+$/u.test(host.hostname) || host.port)
    throw new Error('Invalid iOS associated domain');
  if (release && env.APNS_PRODUCTION !== undefined && env.APNS_PRODUCTION !== 'true')
    throw new Error('Release signing requires production APNs');
  const production = release || env.APNS_PRODUCTION === 'true';
  return {
    domain: host.hostname,
    debug: production ? 'App.development.entitlements' : 'App.entitlements',
    distribution: production ? 'App.entitlements' : 'App.production.entitlements',
    versionCode,
    versionName,
    app,
  };
}

function buildLines(settings) {
  return Object.entries(settings)
    .map(([key, value]) => `${key} = "${value}";`)
    .join('\n\t\t\t\t');
}

function editConfigurations(text, visit) {
  const count = { Debug: 0, Release: 0 };
  const blocks = text.split('\n\t\t};').map((block) => {
    if (
      !block.includes('isa = XCBuildConfiguration;') ||
      !block.includes('INFOPLIST_FILE = App/Info.plist;')
    )
      return block;
    const name = block.includes('name = Release;') ? 'Release' : 'Debug';
    count[name]++;
    return visit(block, name);
  });
  if (count.Debug !== 1 || count.Release !== 1)
    throw new Error('Unexpected iOS configuration layout');
  return blocks.join('\n\t\t};');
}

export function configureIOS(opts) {
  const { iosDir, app } = opts;
  const { domain, debug, distribution, versionCode, versionName } = options(opts);
  function insert(path, pattern, replacement) {
    const file = join(iosDir, path);
    const old = readFileSync(file, 'utf8');
    if (old.match(pattern)?.length !== 1) throw new Error('Unexpected iOS template in ' + path);
    writeFileSync(file, old.replace(pattern, replacement));
  }
  configureIOSPrompts(iosDir, app.surface, insert);
  insert(info, /<\/dict>\s*<\/plist>/g, ats + '\n</dict>\n</plist>');
  insert(delegate, /\n}\s*$/g, pushCallbacks + '}\n');
  writeFileSync(join(iosDir, 'App/App', debug), entitlements(domain, 'development'));
  writeFileSync(join(iosDir, 'App/App', distribution), entitlements(domain, 'production'));
  const file = join(iosDir, project);
  const updated = editConfigurations(readFileSync(file, 'utf8'), (block, name) => {
    const shipping = name === 'Release';
    const settings = shipping
      ? buildLines(releaseSettings) + '\n\t\t\t\tOTHER_LDFLAGS = ("$(inherited)", "-ObjC",);'
      : 'CODE_SIGN_STYLE = Automatic;';
    return block
      .replace('CODE_SIGN_STYLE = Automatic;', () => settings)
      .replace(/CURRENT_PROJECT_VERSION = [^;]+;/u, `CURRENT_PROJECT_VERSION = ${versionCode};`)
      .replace(/MARKETING_VERSION = [^;]+;/u, `MARKETING_VERSION = ${versionName};`)
      .replace(
        'INFOPLIST_FILE =',
        `CODE_SIGN_ENTITLEMENTS = App/${shipping ? distribution : debug};\n\t\t\t\tINFOPLIST_FILE =`,
      );
  });
  writeFileSync(file, updated);
  verifyIOS(opts);
}

export function checkNativePayload(bundle, app) {
  const config = JSON.parse(readFileSync(join(bundle, 'capacitor.config.json'), 'utf8'));
  if (
    config.appId !== app.id ||
    config.ios?.webContentsDebuggingEnabled !== false ||
    (config.ios.loggingBehavior ?? config.loggingBehavior) !== 'none' ||
    config.server?.cleartext !== false ||
    config.server.url ||
    config.server.allowNavigation ||
    (config.server.iosScheme && config.server.iosScheme !== 'capacitor')
  )
    throw new Error('Unsafe iOS web view configuration');
  const classes = new Set(config.packageClassList);
  for (const name of [
    'AppPlugin',
    'SecureStorage',
    'CAPCameraPlugin',
    'GeolocationPlugin',
    'PushNotificationsPlugin',
    'CAPNetworkPlugin',
  ])
    if (!classes.has(name)) throw new Error('Missing iOS plugin ' + name);
  if (classes.has('PurchasesPlugin') !== (app.surface === 'provider'))
    throw new Error('Incorrect iOS subscription plugin assignment');

  // Inspect the assets copied into the app. A successful web build alone
  // doesn't show that the container actually received the layout rules.
  const web = join(bundle, 'public');
  checkWebPayload(web);
  const styles = join(web, 'assets');
  const css = readdirSync(styles)
    .filter((name) => name.endsWith('.css'))
    .map((name) => readFileSync(join(styles, name), 'utf8'))
    .join('\n');
  if (
    !readFileSync(join(web, 'index.html'), 'utf8').includes('viewport-fit=cover') ||
    !['top', 'bottom', 'left', 'right'].every((side) => css.includes('safe-area-inset-' + side)) ||
    !/:dir\(rtl\)|\[dir=["']?rtl["']?\]/u.test(css)
  )
    throw new Error('Missing iOS safe area or RTL layout support');
}

export function verifyIOS(opts) {
  const read = (path) => readFileSync(join(opts.iosDir, path), 'utf8');
  const { domain, app, debug, distribution, versionCode, versionName } = options(opts);
  const plist = read(info);
  if (
    !plist.includes(ats) ||
    plist.match(/NSAppTransportSecurity/g)?.length !== 1 ||
    plist.match(/NSAllows/g)?.length !== 4 ||
    /NSException|UIBackgroundModes/u.test(plist) ||
    !/<key>CAPACITOR_DEBUG<\/key>\s*<string>\$\(CAPACITOR_DEBUG\)<\/string>/u.test(plist) ||
    plist.match(/<key>CAPACITOR_DEBUG<\/key>/g)?.length !== 1
  )
    throw new Error('Unsafe iOS transport, background or debugging configuration');
  for (const [key, [en, ar]] of Object.entries(usageDescriptions(app.surface))) {
    if (
      !plist.includes(`<key>${key}</key><string>${en}</string>`) ||
      !read('App/App/en.lproj/InfoPlist.strings').includes(`"${key}" = "${en}";`) ||
      !read('App/App/ar.lproj/InfoPlist.strings').includes(`"${key}" = "${ar}";`)
    )
      throw new Error('Missing localized permission ' + key);
  }
  if (
    read('App/App/' + debug) !== entitlements(domain, 'development') ||
    read('App/App/' + distribution) !== entitlements(domain, 'production') ||
    !read(delegate).includes(pushCallbacks) ||
    !read('App/App/SceneDelegate.swift').includes(
      'SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)',
    ) ||
    !read('App/App/SceneDelegate.swift').includes(
      'SceneDelegateProxy.shared.scene(scene, continue: userActivity)',
    )
  )
    throw new Error('Invalid iOS push or Universal Link configuration');
  editConfigurations(read(project), (block, name) => {
    if (name !== 'Release') return block;
    if (
      !block.includes(buildLines(releaseSettings)) ||
      !block.includes('OTHER_LDFLAGS = ("$(inherited)", "-ObjC",);') ||
      !block.includes('PRODUCT_BUNDLE_IDENTIFIER = ' + app.id + ';') ||
      !block.includes('CODE_SIGN_ENTITLEMENTS = App/' + distribution + ';') ||
      !block.includes('CURRENT_PROJECT_VERSION = ' + versionCode + ';') ||
      !block.includes('MARKETING_VERSION = ' + versionName + ';') ||
      /-Onone|-DDEBUG|\bDEBUG\b/u.test(block)
    )
      throw new Error('Invalid iOS release settings');
    for (const key of Object.keys(releaseSettings)) {
      if (block.split(key + ' =').length !== 2)
        throw new Error('Ambiguous iOS release setting ' + key);
    }
    return block;
  });
  checkNativePayload(join(opts.iosDir, 'App/App'), app);
  const packages = read('App/CapApp-SPM/Package.swift');
  for (const name of [
    'AparajitaCapacitorSecureStorage',
    'CapacitorCamera',
    'CapacitorApp',
    'CapacitorGeolocation',
    'CapacitorPushNotifications',
    'CapacitorNetwork',
    'RevenuecatPurchasesCapacitor',
  ]) {
    const needed = name !== 'RevenuecatPurchasesCapacitor' || app.surface === 'provider';
    if (packages.includes('.product(name: "' + name + '"') !== needed)
      throw new Error('Invalid iOS package ' + name);
  }
}
