import { execFile, spawn } from 'node:child_process';
import {
  closeSync,
  constants,
  fstatSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  statfsSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import apps from '../mobile-apps.json' with { type: 'json' };
import { normalizeDeviceSpec } from './device-packages.mjs';
import { checkBundletool } from './mobile-policy.mjs';

// Never forward signing inputs, device identifiers, raw vendor output, or
// application logs to the smoke report.
function toolEnvironment(source) {
  const keys = [
    'PATH',
    'Path',
    'HOME',
    'USER',
    'LOGNAME',
    'USERPROFILE',
    'SystemRoot',
    'TEMP',
    'TMP',
    'TMPDIR',
    'JAVA_HOME',
    'ANDROID_HOME',
    'ANDROID_SDK_ROOT',
    'ANDROID_USER_HOME',
    'ANDROID_AVD_HOME',
    'ANDROID_EMULATOR_HOME',
    'ADB_VENDOR_KEYS',
    'LD_LIBRARY_PATH',
    'LANG',
  ];
  return Object.fromEntries(keys.filter((key) => source[key]).map((key) => [key, source[key]]));
}

function sdkTool(env, directory, tool) {
  const sdk = env.ANDROID_HOME || env.ANDROID_SDK_ROOT;
  if (!sdk) throw new Error('Android SDK path required for device testing');
  return join(sdk, directory, process.platform === 'win32' ? tool + '.exe' : tool);
}

function checkKvm() {
  const fd = openSync('/dev/kvm', constants.O_RDWR | constants.O_NOFOLLOW);
  try {
    return fstatSync(fd).isCharacterDevice();
  } finally {
    closeSync(fd);
  }
}

async function deviceSpec(env, serial) {
  checkBundletool(env);
  const dir = mkdtempSync(join(tmpdir(), 'bamrak-spec-'));
  try {
    const path = join(dir, 'device.json');
    await command(
      env,
      'Device specification',
      join(env.JAVA_HOME, 'bin', 'java'),
      [
        '-jar',
        env.BUNDLETOOL_JAR,
        'get-device-spec',
        '--adb=' + sdkTool(env, 'platform-tools', 'adb'),
        '--device-id=' + serial,
        '--output=' + path,
      ],
      45000,
    );
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    throw new Error('Could not read the connected Android device specification');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function command(env, label, tool, args, timeout, binary = false) {
  const options = {
    env: toolEnvironment(env),
    timeout,
    killSignal: 'SIGKILL',
    maxBuffer: (binary ? 12 : 2) * 1024 * 1024,
    encoding: binary ? null : 'utf8',
  };
  return new Promise((resolve, reject) => {
    execFile(tool, args, options, (error, stdout, stderr) => {
      if (!error) {
        resolve(
          binary ? stdout : (args[0] === '-accel-check' ? stdout + '\n' + stderr : stdout).trim(),
        );
        return;
      }
      // Error objects include the entire argv and can contain private paths.
      const reason =
        !binary && [stdout, stderr].join(' ').match(/\bINSTALL_FAILED_[A-Z_]{1,60}\b/u)?.[0];
      reject(
        new Error(
          label + (error.killed ? ' timed out' : ' failed') + (reason ? ' (' + reason + ')' : ''),
        ),
      );
    });
  });
}

function launchEmulator(env, args, log) {
  if (env.MOBILE_HOSTED_AVD === 'true') {
    const disk = statfsSync(env.ANDROID_AVD_HOME);
    log('Free space before first boot (MiB) ' + Math.floor((disk.bavail * disk.bsize) / 1048576));
  }
  const child = spawn(sdkTool(env, 'emulator', 'emulator'), args, {
    env: toolEnvironment(env),
    stdio: env.MOBILE_HOSTED_AVD === 'true' ? ['ignore', 'pipe', 'pipe'] : 'ignore',
    detached: process.platform !== 'win32',
  });
  // Capture bounded startup diagnostics on the hosted, fresh AVD only.
  // Local user emulator output can include private paths and device details.
  let tail = '';
  for (const stream of [child.stdout, child.stderr]) {
    stream?.on('data', (chunk) => {
      tail = (tail + chunk.toString()).slice(-4096);
    });
  }
  let stopped = false;
  child.once('error', (error) => {
    if (!stopped) log('Emulator could not start: ' + error.code);
    stopped = true;
  });
  child.once('exit', (code, signal) => {
    if (!stopped) {
      log('Emulator exited: ' + (signal ?? code));
      for (const line of tail
        .split(/[\r\n]+/u)
        .filter(Boolean)
        .slice(-12))
        log('SDK | ' + line.replaceAll('::', ': :').slice(0, 320));
    }
    stopped = true;
  });
  child.unref();
  return {
    stopped: () => stopped,
    close() {
      if (stopped || !child.pid) return;
      stopped = true;
      try {
        if (process.platform === 'win32') child.kill('SIGKILL');
        else process.kill(-child.pid, 'SIGKILL');
      } catch (error) {
        if (error.code !== 'ESRCH')
          throw new Error('Could not stop the temporary emulator', { cause: error });
      }
    },
  };
}

const host = { platform: process.platform, checkKvm, command, launchEmulator, deviceSpec, sleep };

export async function canEmulate(env, system = host) {
  try {
    if (system.platform === 'linux' && !system.checkKvm()) return false;
    const report = await system.command(
      env,
      'Acceleration check',
      sdkTool(env, 'emulator', 'emulator'),
      ['-accel-check'],
      10000,
    );
    // The SDK reports a numeric status after "accel:". A successful process
    // alone does not establish that a hypervisor is usable.
    return /(?:^|\n)accel:\s*0\s+(?:KVM|WHPX|Hypervisor\.Framework|HVF)\b/iu.test(report);
  } catch {
    return false;
  }
}

function adbFor(system, env, serial) {
  const adb = sdkTool(env, 'platform-tools', 'adb');
  return (label, args, timeout = 10000, binary = false) =>
    system.command(env, label, adb, ['-s', serial, ...args], timeout, binary);
}

// Only an owned, ephemeral AVD receives this callback. Never take screenshots
// on an attached phone, even if it is explicitly selected for installation.
async function captureScreen(adb, keep) {
  const png = await adb('Capture emulator screen', ['exec-out', 'screencap', '-p'], 10000, true);
  if (png.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a')
    throw new Error('Invalid screenshot');
  const dir = mkdtempSync(join(tmpdir(), 'bamrak-screen-'));
  try {
    const path = join(dir, 'screen.png');
    writeFileSync(path, png, { mode: 0o600 });
    await keep(path, 'screen.png');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function boot(env, system, log) {
  const name = env.MOBILE_AVD_NAME;
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,80}$/u.test(name)) throw new Error('Invalid AVD name');
  const list = await system.command(
    env,
    'Discover emulator ports',
    sdkTool(env, 'platform-tools', 'adb'),
    ['devices'],
    10000,
  );
  const occupied = new Set(list.split('\n').map((line) => line.split(/\s/u)[0]));
  const port = Array.from({ length: 16 }, (_, i) => 5554 + i * 2).find(
    (n) => !occupied.has('emulator-' + n),
  );
  if (!port) throw new Error('No unused emulator console port');
  const serial = 'emulator-' + port;
  const adb = adbFor(system, env, serial);
  const hosted = env.MOBILE_HOSTED_AVD === 'true';
  log('Starting Android emulator with CPU acceleration required');
  const emulator = system.launchEmulator(
    env,
    [
      '-avd',
      name,
      '-port',
      String(port),
      '-accel',
      'on',
      ...(hosted ? ['-memory', '2048', '-cores', '2', '-feature', '-Vulkan'] : ['-read-only']),
      '-no-snapshot',
      '-no-window',
      '-no-audio',
      '-no-boot-anim',
      '-no-metrics',
      '-gpu',
      // Headless rendering only. CPU virtualization stays mandatory.
      hosted ? 'swiftshader' : 'auto',
    ],
    log,
  );
  try {
    // Poll a bounded number of times, including the time spent by adb.
    const deadline = Date.now() + 180000;
    for (let i = 0; i < 60 && Date.now() < deadline; i++) {
      if (emulator.stopped()) throw new Error('Emulator exited before Android was ready');
      const ready = await adb(
        'Android startup',
        ['shell', 'getprop', 'sys.boot_completed'],
        4000,
      ).catch(() => null);
      if (ready === '1') {
        const avd = await adb('Confirm emulator identity', ['emu', 'avd', 'name']);
        if (avd.split(/\r?\n/u)[0] !== name || emulator.stopped())
          throw new Error('Unexpected emulator identity');
        return {
          serial,
          close: emulator.close,
          async capture(keep) {
            if (!emulator.stopped()) await captureScreen(adb, keep);
          },
        };
      }
      await system.sleep(3000);
    }
    throw new Error('Emulator boot timed out');
  } catch (error) {
    emulator.close();
    throw error;
  }
}

export async function getAndroidDevice({ env, log }, system = host) {
  let target;
  if (env.ANDROID_SERIAL) {
    if (!/^[\w.:[\]-]{1,160}$/u.test(env.ANDROID_SERIAL))
      throw new Error('Invalid Android device serial');
    target = { serial: env.ANDROID_SERIAL, close() {} };
  } else if (env.MOBILE_AVD_NAME && (await canEmulate(env, system))) {
    target = await boot(env, system, log);
  } else {
    log(
      'Skipped device execution: no explicit Android device or hardware-accelerated AVD available',
    );
    return null;
  }
  try {
    const spec = normalizeDeviceSpec(await system.deviceSpec(env, target.serial));
    log('Android device ready with SDK ' + spec.sdkVersion);
    return { ...target, spec };
  } catch (error) {
    target.close();
    throw error;
  }
}

async function verifyLaunch(adb, system, id, log, observed) {
  const start = Number(await adb('Read device clock', ['shell', 'date', '+%s']));
  if (!Number.isSafeInteger(start) || start <= 0) throw new Error('Invalid Android device clock');
  const result = await adb(
    'Launch activity',
    ['shell', 'am', 'start', '-W', '-n', id + '/.MainActivity'],
    40000,
  );
  if (!/^Status: ok\s*$/mu.test(result) || /^Error/mu.test(result))
    throw new Error('Launcher did not report success');
  const pid = () => adb('Read application PID', ['shell', 'pidof', '-s', id]);
  const initial = await pid();
  if (!/^[1-9]\d*$/u.test(initial)) throw new Error('No running application process after launch');
  observed.pid = initial;
  log('Activity launched. Checking for process exit, restart, crashes and ANRs');
  for (let i = 0; i < 4; i++) {
    await system.sleep(3000);
    if ((await pid()) !== initial)
      throw new Error('Application exited or restarted during smoke test');
  }
  const events = await adb('Read crash events', [
    'logcat',
    '-b',
    'events',
    '-v',
    'epoch',
    '-d',
    '-t',
    '1000',
    'am_crash:I',
    'am_anr:I',
    'am_proc_died:I',
    '*:S',
  ]);
  for (const event of events.split('\n')) {
    if (
      parseFloat(event) >= start &&
      event.includes(',' + id + ',') &&
      /am_(?:crash|anr|proc_died)/u.test(event)
    )
      throw new Error('Android reported a crash, ANR or process death during smoke test');
  }
  log('Android process remained stable for 12 seconds');
}

export async function installAndSmoke(
  { env, log, device, apks, app, keep, captureLog },
  system = host,
) {
  if (
    !apps.some((item) => item.id === app.id) ||
    !apks.length ||
    new Set(apks).size !== apks.length ||
    !apks.every((path) => isAbsolute(path) && path.endsWith('.apk'))
  )
    throw new Error('Invalid Android smoke package set');
  const adb = adbFor(system, env, device.serial);
  log('Installing ' + apks.length + ' verified APKs in one transaction');
  // -R refuses to replace an existing package, even for an explicitly
  // selected device. Only remove the installation made by this smoke test.
  const result = await adb('Install APK set', ['install-multiple', '-R', ...apks], 90000);
  if (!/^Success\s*$/mu.test(result))
    throw new Error('Package manager rejected the Android installation');
  const observed = {};
  const failure = await verifyLaunch(adb, system, app.id, log, observed).then(
    () => null,
    (error) => error,
  );
  // Only collect from our disposable emulator. On early process death,
  // AndroidRuntime's Process header is the remaining proof of ownership.
  if (captureLog && device.capture) {
    try {
      const logcat = await adb('Collect app diagnostics', [
        'logcat',
        '-b',
        'main',
        '-b',
        'crash',
        '-b',
        'system',
        '-d',
        '-v',
        'threadtime',
        '-t',
        '1500',
        'AndroidRuntime:E',
        'ActivityManager:I',
        'Capacitor:W',
        'Capacitor/Console:W',
        'chromium:W',
        'WebView:W',
        'System.err:W',
        'libc:F',
        '*:S',
      ]);
      captureLog(logcat, observed.pid);
    } catch {
      log('Android log window unavailable');
    }
  }
  if (keep && device.capture) {
    try {
      await device.capture(keep);
    } catch {
      log('No emulator screenshot available');
    }
  }
  try {
    const removal = await adb('Remove smoke installation', ['uninstall', app.id], 30000);
    if (!/^Success\s*$/mu.test(removal)) throw new Error('Could not remove smoke installation');
  } catch (error) {
    if (!failure) throw error;
    log('Removing the smoke installation also failed');
  }
  if (failure) throw failure;
}

if (import.meta.main) {
  if (process.argv.length !== 3 || process.argv[2] !== '--check-acceleration')
    throw new Error('Expected --check-acceleration');
  console.log(await canEmulate(process.env));
}
