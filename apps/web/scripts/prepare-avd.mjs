// Only called by the ephemeral hosted Linux runner, never by local builds.
// Changing the device group here avoids world-writable KVM permissions.
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { canEmulate } from './device-android.mjs';

async function prepare(env) {
  if (env.MOBILE_RUNNER_ENVIRONMENT !== 'github-hosted' || process.platform !== 'linux')
    throw new Error('AVD setup is limited to disposable GitHub Linux runners');
  if (!existsSync('/dev/kvm') || process.arch !== 'x64') return false;
  const run = (cmd, args, input) =>
    execFileSync(cmd, args, {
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
  const image = 'system-images;android-35;google_apis;x86_64';
  run(manager('sdkmanager'), [image]);
  run(
    manager('avdmanager'),
    ['create', 'avd', '--name', 'bamrak', '--package', image, '--device', 'pixel_6'],
    'no\n',
  );
  appendFileSync(env.GITHUB_ENV, 'MOBILE_AVD_NAME=bamrak\n');
  return true;
}
if (import.meta.main) {
  if (await prepare(process.env)) console.log('Prepared accelerated API 35 device');
  else console.log('No supported acceleration. Skipping boot and checking reference splits.');
}
