// Device providers own authentication and transport. The runner owns pass/fail,
// budgets, artifact naming and the run-linked receipt, including failed runs.
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { ciIdentity } from './mobile-evidence.mjs';
import { readAsset } from './mobile-policy.mjs';
import { firebase } from './device-farm-firebase.mjs';

const providers = new Map([['firebase', firebase]]);
const digest = (data) => createHash('sha256').update(data).digest('hex');
const megabyte = 1024 * 1024;
const httpStatus = (error) => (Number.isInteger(error?.status) ? error.status : undefined);

// Remote object names are never used as paths. Index numbers keep identical
// basenames from different devices or retries from overwriting one another.
async function collect(provider, dir, report) {
  const signal = AbortSignal.timeout(180_000);
  let remaining = 256 * megabyte;
  let index = 0;
  for await (const file of provider.results(signal)) {
    if (++index > 256) throw new Error('Result count exceeded');
    const label = basename(file.name)
      .replaceAll(/[^a-zA-Z0-9_.-]/gu, '_')
      .slice(-96);
    const path = String(index).padStart(3, '0') + '-' + label;
    const record = { path, downloaded: false };
    report.outputs.push(record);
    try {
      if (
        !Number.isSafeInteger(file.size) ||
        file.size < 0 ||
        file.size > Math.min(64 * megabyte, remaining)
      )
        throw new Error('Result size exceeded');
      remaining -= file.size;
      const bytes = await file.read();
      if (bytes.length !== file.size) throw new Error('Partial result');
      writeFileSync(join(dir, path), bytes, { flag: 'wx', mode: 0o600 });
      Object.assign(record, { downloaded: true, size: bytes.length, sha256: digest(bytes) });
    } catch (error) {
      record.httpStatus = httpStatus(error);
      // Continue with the remaining logs even if a single object is unavailable.
      signal.throwIfAborted();
    }
  }
  return report.outputs.some((r) => r.size > 0) && report.outputs.every((r) => r.downloaded);
}

export async function runFarm(
  { apkPath, outputDir, surface, env = process.env },
  factory = providers.get(env.DEVICE_FARM_PROVIDER),
) {
  const run = ciIdentity(env, surface);
  mkdirSync(outputDir, { recursive: true, mode: 0o700 });
  const report = { ...run, status: 'failed', stage: 'configuration', outputs: [] };
  const path = join(outputDir, 'farm.json');
  const save = (flag = 'w') =>
    writeFileSync(path, JSON.stringify(report, null, 2) + '\n', { flag, mode: 0o600 });
  save('wx');
  try {
    const apk = readAsset(apkPath, 128 * megabyte);
    if (!apk.length || !factory) throw new Error('Missing application or provider');
    report.apkSha256 = digest(apk);
    const provider = factory(run, env);
    report.provider = provider.name;
    report.stage = 'test';
    save();
    try {
      // Only provider-sanitized fields enter the report. Never print a raw
      // exception or API body from a credential-bearing process.
      report.test = await provider.test(apk, AbortSignal.timeout(600_000));
    } catch (error) {
      report.test = { passed: false, httpStatus: httpStatus(error) };
    }
    report.stage = 'download';
    save();
    report.collected = await collect(provider, outputDir, report);
    if (report.test.passed !== true) report.stage = 'test';
    else if (report.collected) {
      report.status = 'passed';
      report.stage = 'complete';
    }
  } catch (error) {
    report.httpStatus = httpStatus(error);
  } finally {
    save();
  }
  if (report.status !== 'passed')
    throw new Error(
      'Device farm failed at ' + report.stage + '. Inspect farm.json and downloaded logs',
    );
  return report;
}

if (import.meta.main) {
  const [apkPath, outputDir, surface] = process.argv.slice(2);
  try {
    await runFarm({ apkPath, outputDir, surface });
  } catch {
    console.error('Device farm verification failed. Inspect farm.json and the archived evidence.');
    process.exitCode = 1;
  }
}
