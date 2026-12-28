import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { checkNativePayload } from './ios/project.mjs';
import { checkSymbolIdentifiers } from './ios/signing.mjs';
import { fingerprintFile } from './mobile-evidence.mjs';

export function availablePhone(list) {
  // Pick an installed iOS runtime and device pairing. Create a private clone
  // of the configuration, never boot, erase or capture an existing device.
  for (const runtime of Object.keys(list.devices).sort((a, b) =>
    b.localeCompare(a, 'en', { numeric: true }),
  )) {
    if (!/^com\.apple\.CoreSimulator\.SimRuntime\.iOS-\d+(?:-\d+)*$/u.test(runtime)) continue;
    const phone = list.devices[runtime].find(
      (d) =>
        d.isAvailable &&
        /^com\.apple\.CoreSimulator\.SimDeviceType\.iPhone-[\w-]+$/u.test(d.deviceTypeIdentifier),
    );
    if (phone) return { runtime, model: phone.deviceTypeIdentifier };
  }
  throw new Error('No installed iPhone simulator runtime');
}

export function nativeArchitecture(host, nativeArm, processArch) {
  if (host === 'darwin' && processArch === 'arm64' && nativeArm) return 'arm64';
  if (host === 'darwin' && processArch === 'x64' && !nativeArm) return 'x86_64';
  throw new Error('An untranslated native macOS simulator host is required');
}

function tools(env) {
  const run = (tool, args, timeout = 30000) =>
    execFileSync(tool, args, {
      env,
      encoding: 'utf8',
      timeout,
      maxBuffer: 8 * 1024 * 1024,
      killSignal: 'SIGKILL',
      stdio: ['ignore', 'pipe', 'inherit'],
    }).trim();
  return { run, sim: (args, timeout) => run('xcrun', ['simctl', ...args], timeout) };
}

async function install({ app, env }, bundle, dir, report) {
  const { run, sim } = tools(env);
  // CoreSimulator executes a native Mach-O on the host kernel. No CPU
  // emulation or cross-architecture translation is allowed.
  const arm = run('/usr/sbin/sysctl', ['-in', 'hw.optional.arm64']) === '1';
  const arch = nativeArchitecture(process.platform, arm, process.arch);
  run('xcrun', ['lipo', join(bundle, 'App'), '-verify_arch', arch]);
  const phone = availablePhone(JSON.parse(sim(['list', 'devices', 'available', '--json'])));
  report.stage('simulator', { ...phone, arch });
  await smokeSimulator({ app, phone, bundle, dir, report }, { run, sim, sleep });
}

export async function smokeSimulator({ app, phone, bundle, dir, report }, { run, sim, sleep }) {
  const uuid = sim(['create', 'BAmrak-' + app.surface, phone.model, phone.runtime]);
  if (!/^[a-f0-9-]{36}$/iu.test(uuid)) throw new Error('Unexpected temporary simulator ID');
  let booted = false;
  let cleanupError;
  try {
    report.stage('simulatorBoot');
    sim(['bootstatus', uuid, '-b'], 540000);
    booted = true;
    report.stage('simulatorInstall');
    sim(['install', uuid, bundle], 90000);
    report.stage('launch');
    const result = sim(['launch', uuid, app.id]);
    const pid = result.match(/:\s*([1-9]\d*)\s*$/u)?.[1];
    if (!pid) throw new Error('iOS app did not return a process ID');
    const processInfo = () => run('/bin/ps', ['-ww', '-p', pid, '-o', 'lstart=,comm=']);
    const initial = processInfo();
    if (!/(?:\s|\/App\.app\/)App$/u.test(initial)) throw new Error('Unexpected iOS executable');
    for (let i = 0; i < 6; i++) {
      await sleep(2000);
      if (processInfo() !== initial) throw new Error('iOS app restarted during smoke test');
    }
    report.log('Installed simulator build remained stable for 12 seconds');
  } finally {
    if (booted) {
      try {
        const screenshot = join(dir, 'screen.png');
        sim(['io', uuid, 'screenshot', screenshot]);
        report.keep(screenshot, 'screen.png');
      } catch {
        report.log('No simulator screenshot available');
      }
    }
    try {
      sim(['shutdown', uuid]);
    } catch {
      report.log('Simulator was not running or failed to shut down');
    }
    try {
      sim(['delete', uuid], 60000);
    } catch (error) {
      cleanupError = error;
      report.log('Could not delete the temporary simulator');
    }
  }
  // An earlier boot, installation or launch failure takes precedence.
  if (cleanupError) throw cleanupError;
}

export async function verifySimulator(project, dir, report, launch) {
  const { env, app } = project;
  const { run } = tools(env);
  const products = join(dir, 'Build/Products/Release-iphonesimulator');
  const bundle = join(products, 'App.app');
  const executable = join(bundle, 'App');
  const symbols = join(products, 'App.app.dSYM');
  report.stage('signature');
  run('codesign', ['--verify', '--deep', '--strict', bundle]);
  checkNativePayload(bundle, app);
  const uuid = (path) => run('xcrun', ['dwarfdump', '--uuid', path]);
  const ids = uuid(executable);
  checkSymbolIdentifiers(ids, uuid(symbols));
  report.stage('ios', {
    executable: fingerprintFile(executable),
    uuids: ids.split('\n').map((line) => line.split(' ')[1]),
    signing: 'simulator-only',
  });
  const zip = join(dir, 'symbols.zip');
  run('ditto', ['-c', '-k', '--keepParent', symbols, zip], 90000);
  report.keep(zip, 'symbols.zip');
  report.log('Verified simulator-only Release build ' + app.id);
  if (launch) {
    await install(project, bundle, dir, report);
    report.stage('installation', { status: 'passed' });
  } else report.stage('installation', { status: 'skipped', reason: 'simulator not requested' });
}
