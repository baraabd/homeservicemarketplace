import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { ciIdentity } from './mobile-evidence.mjs';
import { readAsset } from './mobile-policy.mjs';

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const symbolLimit = 128 * 1024 * 1024;
const traceLimit = 1024 * 1024;

// An installation failure is exactly when symbols are needed. Match the build
// independently of its final status, including a PR's separate merge and source SHAs.
export function diagnosticManifest({ evidenceDir, env = process.env, surface, platform }) {
  const identity = ciIdentity(env, surface);
  const bytes = readAsset(join(evidenceDir, 'manifest.json'), 128 * 1024);
  const expected = env.MOBILE_MANIFEST_SHA256;
  if (expected !== undefined && expected !== sha256(bytes))
    throw new Error('Untrusted diagnostic manifest');
  const manifest = JSON.parse(bytes);
  if (
    manifest.schema !== 1 ||
    !['android', 'ios', 'web'].includes(platform) ||
    manifest.platform !== platform ||
    !/^[a-f0-9]{40}$/u.test(manifest.sourceSha ?? '') ||
    manifest.sourceSha !== (env.MOBILE_SOURCE_SHA ?? identity.sha) ||
    Object.entries(identity).some(([field, value]) => manifest[field] !== value)
  )
    throw new Error('Diagnostic build identity mismatch');
  return manifest;
}

function verifiedSymbols(evidenceDir, manifest) {
  const name =
    manifest.platform === 'android'
      ? 'mapping.txt'
      : manifest.files?.['dSYMs.zip']
        ? 'dSYMs.zip'
        : 'symbols.zip';
  const file = readAsset(join(evidenceDir, name), symbolLimit);
  const record = manifest.files?.[name];
  if (!file.length || file.length !== record?.bytes || sha256(file) !== record.sha256)
    throw new Error('Diagnostic symbol digest mismatch');
  return { name, file };
}

// Never include a trace in command arguments or forward signing/cloud credentials.
function runner(env, cwd) {
  const { PATH, HOME, SystemRoot, DEVELOPER_DIR } = env;
  return (tool, args, input, binary = false) => {
    const result = spawnSync(tool, args, {
      cwd,
      env: { PATH, HOME, SystemRoot, DEVELOPER_DIR },
      input,
      encoding: binary ? null : 'utf8',
      maxBuffer: binary ? symbolLimit : traceLimit * 2,
      timeout: 60000,
      killSignal: 'SIGKILL',
    });
    if (result.status !== 0 || result.error || !result.stdout?.length)
      throw new Error('Diagnostic symbol tool failed or timed out');
    return result.stdout;
  };
}

function retrace(trace, mapping, env, run) {
  const sdk = env.ANDROID_HOME || env.ANDROID_SDK_ROOT;
  if (!sdk || !isAbsolute(sdk) || !env.JAVA_HOME || !isAbsolute(env.JAVA_HOME))
    throw new Error('Android SDK and JDK required for retrace');
  const jar = join(sdk, 'build-tools/36.0.0/lib/d8.jar');
  const java = join(env.JAVA_HOME, 'bin', process.platform === 'win32' ? 'java.exe' : 'java');
  const args = ['-Xmx512m', '-cp', jar, 'com.android.tools.r8.retrace.Retrace', '--quiet', mapping];
  return run(java, args, trace).replace(/\r?\n$/u, '');
}

const uuid = (value) => String(value).replaceAll('-', '').toLowerCase();
const address = /^0x[0-9a-f]{1,16}$/iu;
const appleFrame =
  /^([ \t]*\d+[ \t]+App[ \t]+)(0x[\da-fA-F]{1,16})(?:[ \t]+(0x[\da-fA-F]{1,16})[ \t]+\+[ \t]+(\d{1,20}))?[ \t]*$/gmu;

function symbolicate(trace, archive, manifest, image, run) {
  const frames = Array.from(trace.matchAll(appleFrame));
  if (!frames.length) return trace;
  const { arch, loadAddress } = image;
  const id = uuid(image.uuid);
  if (
    !/^[0-9a-f]{32}$/u.test(id) ||
    !manifest.ios?.uuids?.some((value) => uuid(value) === id) ||
    !['arm64', 'arm64e', 'x86_64'].includes(arch) ||
    typeof loadAddress !== 'string' ||
    !address.test(loadAddress) ||
    frames.length > 256
  )
    throw new Error('Invalid iOS crash image or frame count');
  const addresses = frames.map(([, , pc, base, offset]) => {
    if (
      BigInt(pc) < BigInt(loadAddress) ||
      (base &&
        (BigInt(base) !== BigInt(loadAddress) || BigInt(base) + BigInt(offset) !== BigInt(pc)))
    )
      throw new Error('Wrong iOS crash image address');
    return pc;
  });
  // Stream only the fixed DWARF member. Never let archived paths reach disk.
  const member =
    (manifest.files['dSYMs.zip'] ? 'dSYMs/' : '') + 'App.app.dSYM/Contents/Resources/DWARF/App';
  const binary = join(dirname(archive), 'App');
  writeFileSync(binary, run('/usr/bin/unzip', ['-p', archive, member], undefined, true), {
    flag: 'wx',
    mode: 0o600,
  });
  const ids = run('/usr/bin/xcrun', ['dwarfdump', '--uuid', binary]);
  const entries = ids.matchAll(/^UUID: ([\da-f-]{36}) \((\w+)\)/gimu);
  if (!Array.from(entries).some(([, key, cpu]) => uuid(key) === id && cpu === arch))
    throw new Error('iOS dSYM UUID or architecture mismatch');
  const lines = run('/usr/bin/xcrun', [
    'atos',
    '-arch',
    arch,
    '-o',
    binary,
    '-l',
    loadAddress,
    ...addresses,
  ])
    .trimEnd()
    .split(/\r?\n/u);
  if (lines.length !== frames.length) throw new Error('Unexpected symbol count');
  let i = 0;
  return trace.replace(appleFrame, (original, prefix, pc) => {
    const symbol = lines[i++];
    return address.test(symbol) ? original : prefix + pc + ' ' + symbol;
  });
}

export async function deobfuscate(
  trace,
  { evidenceDir, env = process.env, surface, platform, image },
  execute,
) {
  if (typeof trace !== 'string' || Buffer.byteLength(trace) > traceLimit)
    throw new Error('Invalid diagnostic trace size');
  if (platform !== 'ios' && platform !== 'android') throw new Error('Expected native platform');
  const manifest = diagnosticManifest({ evidenceDir, env, surface, platform });
  const { name, file } = verifiedSymbols(evidenceDir, manifest);
  // Newer R8 stacks can carry the map ID in the source filename. Refuse
  // stale or mixed frames even if the build receipt itself is genuine.
  if (platform === 'android') {
    const mapId = /^# pg_map_id: ([\w-]+)$/mu.exec(file.toString('utf8', 0, 4096))?.[1];
    for (const [, id] of trace.matchAll(/\(r8-map-id-([\w-]+)[:)]/gu))
      if (id !== mapId) throw new Error('R8 trace belongs to another mapping');
  }
  if (!trace || (platform === 'ios' && !image)) return trace;
  const dir = mkdtempSync(join(tmpdir(), 'bamrak-symbols-'));
  try {
    // Pin exactly the bytes already verified, even if the original is replaced.
    const path = join(dir, name);
    writeFileSync(path, file, { flag: 'wx', mode: 0o600 });
    const run = execute ?? runner(env, dir);
    return platform === 'android'
      ? retrace(trace, path, env, run)
      : symbolicate(trace, path, manifest, image, run);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
