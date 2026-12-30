// Only called by the ephemeral hosted Linux runner, never by local builds.
// Changing the device group here avoids world-writable KVM permissions.
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { canEmulate } from './device-android.mjs';

async function prepare(env) {
  if (env.MOBILE_RUNNER_ENVIRONMENT !== 'github-hosted' || process.platform !== 'linux')
    throw new Error('AVD setup is limited to disposable GitHub Linux runners');
  if (!existsSync('/dev/kvm') || process.arch !== 'x64') return false;
  const run = (cmd, args, input) =>
    execFileSync(cmd, args, {
      env,
      input,
      timeout: 180000,
      killSignal: 'SIGKILL',
      stdio: ['pipe', 'inherit', 'inherit'],
    });
  run('sudo', ['-n', 'chgrp', String(process.getgid()), '/dev/kvm']);
  run('sudo', ['-n', 'chmod', 'g+rw', '/dev/kvm']);
  const manager = (tool) => join(env.ANDROID_HOME, 'cmdline-tools/latest/bin', tool);
  if (!existsSync(join(env.ANDROID_HOME, 'emulator/emulator')))
    run(manager('sdkmanager'), ['emulator']);
  if (!(await canEmulate(env))) return false;
  // The headless emulator can link the audio library even with -no-audio.
  if (!existsSync('/usr/lib/x86_64-linux-gnu/libpulse.so.0')) {
    run('sudo', ['-n', 'apt-get', '-qq', 'update']);
    run('sudo', ['-n', 'apt-get', 'install', '-y', '--no-install-recommends', 'libpulse0']);
  }
  const image = 'system-images;android-35;google_apis;x86_64';
  run(manager('sdkmanager'), [image]);
  // Share an isolated AVD registry between avdmanager and the launch step.
  env.ANDROID_AVD_HOME = mkdtempSync(join(env.RUNNER_TEMP, 'bamrak-avd-'));
  run(
    manager('avdmanager'),
    ['create', 'avd', '--name', 'bamrak', '--package', image, '--device', 'pixel_6'],
    'no\n',
  );
  appendFileSync(
    env.GITHUB_ENV,
    'ANDROID_AVD_HOME=' +
      env.ANDROID_AVD_HOME +
      '\nMOBILE_AVD_NAME=bamrak\nMOBILE_HOSTED_AVD=true\n',
  );
  return true;
}
if (import.meta.main) {
  if (await prepare(process.env)) console.log('Prepared accelerated API 35 device');
  else console.log('No supported acceleration. Skipping boot and checking reference splits.');
}
