import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { diagnosticLines } from './diagnostic-lines.mjs';
import { appleIncident, farmLogs, legacyIncident, readLogs } from './diagnostic-logs.mjs';
import { deobfuscate, diagnosticManifest } from './diagnostic-symbols.mjs';
import { externalPath } from './mobile-policy.mjs';
import { mapBrowserFrames } from './web-symbols.mjs';

// Indent every untrusted line as code. Log content never enters a shell,
// the Actions command stream, a Markdown link or the title of a summary.
function summary(manifest, traces, sources) {
  const title = '### App diagnostics · ' + manifest.appId + ' · ' + manifest.platform;
  let result =
    title +
    '\n\nRun ' +
    manifest.runId +
    ' · attempt ' +
    manifest.attempt +
    ' · source ' +
    manifest.sourceSha.slice(0, 12) +
    ' · ' +
    sources +
    ' input(s)\n\n';
  if (/^[a-zA-Z]{1,48}$/u.test(manifest.stage ?? ''))
    result += 'Build evidence stage · ' + manifest.stage + '\n\n';
  const lines = new Set();
  for (const trace of traces) {
    for (const raw of trace.split(/\r?\n/u)) {
      const line = stripVTControlCharacters(raw).replace(/[\p{Cc}\p{Cf}]/gu, (c) =>
        c === '\t' ? c : '',
      );
      if (!line || lines.has(line)) continue;
      if (lines.size === 100 || Buffer.byteLength(result) + Buffer.byteLength(line) > 8100)
        return result + '\nReport truncated at the diagnostic budget.\n\n';
      lines.add(line);
      result += '    ' + line + '\n';
    }
  }
  if (!lines.size)
    result += sources
      ? 'No matching error lines in the collected log window.\n'
      : 'No device logs available for this run.\n';
  return result + '\n';
}

export async function publishDiagnostics(options, logs) {
  const { platform, evidenceDir, env, outputDir } = options;
  const manifest = diagnosticManifest(options);
  const traces = [];
  let sources = 0;
  let android = '';
  for (const { text, pid, ips } of logs) {
    if (typeof text !== 'string') continue;
    const scoped =
      platform === 'ios'
        ? (ips ? appleIncident : legacyIncident)(text, manifest.appId)
        : { text, trustedApp: platform === 'web' };
    if (!scoped) continue;
    sources++;
    // On private website replays preserve only coordinates from the
    // operator-selected origin. The normal redactor handles all other URLs.
    let input = scoped.text;
    if (platform === 'web' && env.HSM_WEB_ORIGIN) {
      const host = new URL(env.HSM_WEB_ORIGIN);
      if (host.protocol !== 'https:' || host.origin !== env.HSM_WEB_ORIGIN)
        throw new Error('Expected the trusted website origin');
      input = input.replaceAll(host.origin + '/assets/', 'https://localhost/assets/');
    }
    const trace = diagnosticLines(input, {
      platform,
      appId: manifest.appId,
      pid,
      trustedApp: scoped.trustedApp,
    });
    if (!trace) continue;
    if (platform === 'android') {
      // One bounded JVM invocation for the entire farm result set.
      android += trace + '\n';
    } else {
      const mapped =
        platform === 'ios' ? await deobfuscate(trace, { ...options, image: scoped.image }) : trace;
      traces.push(mapBrowserFrames(mapped, evidenceDir, manifest));
    }
  }
  if (platform === 'android' && (android || manifest.files?.['mapping.txt'])) {
    const mapped = await deobfuscate(android, options);
    traces.push(mapBrowserFrames(mapped, evidenceDir, manifest));
  }
  const report = summary(manifest, traces, sources);
  writeFileSync(join(outputDir, 'diagnostics.md'), report, { flag: 'wx', mode: 0o600 });
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, report);
  return report;
}

// Replays are separate trust boundaries. Require the digest handed off by
// the originating build, independent of the downloaded artifact directory.
export async function replay([platform, surface, input, output, ...files], env = process.env) {
  if (!/^[\da-f]{64}$/u.test(env.MOBILE_MANIFEST_SHA256 ?? '') || !files.length)
    throw new Error('Required build receipt or logs missing');
  const dir = (path) => externalPath({ path }, 'path', true);
  const options = { platform, surface, evidenceDir: dir(input), outputDir: dir(output), env };
  const manifest = diagnosticManifest(options);
  const logs =
    files.length === 2 && files[0] === '--farm' && platform === 'android'
      ? farmLogs(dir(files[1]), manifest)
      : files.map((path) => ({ path: externalPath({ path }, 'path') }));
  return publishDiagnostics(options, readLogs(logs));
}

if (import.meta.main) {
  try {
    await replay(process.argv.slice(2));
  } catch {
    // Invalid JSON, vendor errors and arbitrary paths can contain personal data.
    console.error(
      'Diagnostic processing failed. Verify the build identity, symbol files and log format.',
    );
    process.exitCode = 1;
  }
}
