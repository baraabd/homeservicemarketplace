import { spawnSync } from 'node:child_process';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { readAsset } from './mobile-policy.mjs';

const MiB = 1024 * 1024;
const logName = /(?:logcat(?:[-.][\w-]+)?|[^/]+\.(?:txt|log|crash|ips|out))(?:\.gz)?$|\.zip$/iu;
const failure = () => new Error('Rejected invalid or oversized diagnostic archive');

function unzip(args, limit) {
  // Read only into bounded pipes. No vendor-controlled path is ever extracted.
  const result = spawnSync('unzip', args, {
    env: { PATH: process.env.PATH },
    timeout: 5000,
    killSignal: 'SIGKILL',
    maxBuffer: limit,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  if (result.status !== 0 || !result.stdout || result.stdout.length > limit) throw failure();
  return result.stdout;
}

function* parts(name, bytes) {
  if (bytes.readUInt16BE(0) !== 0x504b) {
    yield [name, bytes];
    return;
  }
  // Pin the verified bytes across list and read operations.
  const dir = mkdtempSync(join(tmpdir(), 'bamrak-log-'));
  const path = join(dir, 'input.zip');
  try {
    writeFileSync(path, bytes, { flag: 'wx', mode: 0o600 });
    const names = unzip(['-Z1', path], 32 * 1024)
      .toString()
      .trim()
      .split(/\r?\n/u);
    if (names.length > 64 || new Set(names).size !== names.length) throw failure();
    for (const name of names) {
      if (!/^[\w][\w /.-]{0,255}$/u.test(name) || name.includes('..')) throw failure();
      if (logName.test(name) && !name.endsWith('.zip'))
        yield [name, unzip(['-p', path, name], 8 * MiB)];
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// The farm writes generated basenames, exact byte counts and hashes before
// exiting, even when the vendor verdict is failure. Ignore videos and binaries.
export function farmLogs(dir, manifest) {
  const farm = JSON.parse(readAsset(join(dir, 'farm.json'), 256 * 1024));
  if (
    ['appId', 'surface', 'runId', 'attempt', 'sha', 'prefix'].some(
      (key) => farm[key] !== manifest[key],
    ) ||
    !farm.apkSha256 ||
    farm.apkSha256 !== manifest.files['universal.apk']?.sha256 ||
    !Array.isArray(farm.outputs) ||
    farm.outputs.length > 256
  )
    throw new Error('Farm logs are from another build');
  return farm.outputs
    .filter((e) => e.downloaded && logName.test(e.path))
    .map((e) => {
      if (
        !/^\d{3}-[\w.-]+$/u.test(e.path) ||
        !/^[a-f0-9]{64}$/u.test(e.sha256) ||
        !Number.isSafeInteger(e.size)
      )
        throw failure();
      return { path: join(dir, e.path), bytes: e.size, sha256: e.sha256 };
    });
}

export function* readLogs(files) {
  let remaining = 32 * MiB;
  let count = 0;
  if (files.length > 32) throw failure();
  for (const { path, bytes, sha256 } of files) {
    const data = readAsset(path, 8 * MiB);
    if (sha256 !== undefined || bytes !== undefined) {
      if (bytes !== data.length || sha256 !== createHash('sha256').update(data).digest('hex'))
        throw new Error('Diagnostic log checksum mismatch');
    }
    if (data.length < 2) continue;
    for (const [name, part] of parts(path, data)) {
      if (++count > 32 || remaining <= 0) throw failure();
      const inflated =
        part[0] === 31 && part[1] === 139
          ? gunzipSync(part, { maxOutputLength: Math.min(remaining, 16 * MiB) })
          : part;
      remaining -= inflated.length;
      if (remaining < 0 || inflated.includes(0)) throw failure();
      if (inflated.length)
        yield { text: inflated.toString('utf8'), ips: /\.ips(?:\.gz)?$/iu.test(name) };
    }
  }
}

const hex = (n) => '0x' + n.toString(16);

// Apple JSON incident files may start with a separate metadata line. Only
// use the crashing thread and the main executable, never another image's PC.
export function appleIncident(text, appId) {
  let crash;
  try {
    crash = JSON.parse(text);
  } catch {
    const end = text.indexOf('\n');
    if (end < 0) throw failure();
    const meta = JSON.parse(text.slice(0, end));
    if (meta.bundleID && meta.bundleID !== appId) return null;
    crash = JSON.parse(text.slice(end + 1));
  }
  if (crash.bundleInfo?.CFBundleIdentifier !== appId) return null;
  const thread = crash.threads?.[crash.faultingThread] ?? crash.threads?.find((t) => t.triggered);
  const index = crash.usedImages?.findIndex(
    (i) => i.name === 'App' && /\/App\.app\/App$/u.test(i.path),
  );
  const image = crash.usedImages?.[index];
  if (
    !image ||
    !Number.isSafeInteger(image.base) ||
    image.base < 1 ||
    !Number.isSafeInteger(image.size) ||
    !Array.isArray(thread?.frames)
  )
    throw failure();
  const lines = [
    'Crash ' +
      String(crash.exception?.type ?? 'unknown')
        .replace(/[^A-Z_]/gu, '')
        .slice(0, 40),
  ];
  for (const [i, frame] of thread.frames.slice(0, 128).entries()) {
    if (frame.imageIndex !== index) continue;
    const offset = frame.imageOffset;
    if (
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      offset >= image.size ||
      !Number.isSafeInteger(image.base + offset)
    )
      throw failure();
    lines.push(i + ' App ' + hex(image.base + offset) + ' ' + hex(image.base) + ' + ' + offset);
  }
  return {
    text: lines.join('\n'),
    trustedApp: true,
    image: { uuid: image.uuid, arch: image.arch, loadAddress: hex(image.base) },
  };
}

export function legacyIncident(text, appId) {
  const id = /^Identifier:\s*([\w.-]+)\s*$/mu.exec(text)?.[1];
  if (!id) return { text };
  if (id !== appId) return null;
  const image =
    /^\s*(0x[\da-f]+) - 0x[\da-f]+\s+\+?App\s+(arm64e?|x86_64)\s+<([\da-f-]+)>[^\n]*\/App\.app\/App\s*$/imu.exec(
      text,
    );
  const thread = /^Thread \d+ Crashed[^\n]*\n([\s\S]*?)(?:\r?\n\r?\n|(?![\s\S]))/mu.exec(text)?.[1];
  if (!image || !thread) throw failure();
  return {
    text: 'Crash\n' + thread,
    trustedApp: true,
    image: { loadAddress: image[1], arch: image[2], uuid: image[3] },
  };
}
