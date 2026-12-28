import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import apps from '../mobile-apps.json' with { type: 'json' };
import { evidence, fingerprintFile } from './mobile-evidence.mjs';
import { checkWebPayload, externalPath } from './mobile-policy.mjs';
import { collectWebSymbols, webSymbols } from './web-symbols.mjs';

export function stageWeb(output, privateDir) {
  if (privateDir === output || privateDir.startsWith(output + sep))
    throw new Error('Web symbols require storage outside the served tree');
  const file = join(privateDir, webSymbols);
  collectWebSymbols(output, file);
  checkWebPayload(output);
  return file;
}

// Use only on the fresh, private output of a hidden-map build. This command
// removes maps before the deployment payload is checked or published.
export function recordWebBuild(surface, dist, env) {
  const app = apps.find((a) => a.surface === surface);
  if (!app || !env.GITHUB_RUN_ID || !env.MOBILE_EVIDENCE_DIR)
    throw new Error('Expected web app, private evidence directory and CI identity');
  const output = externalPath({ dist }, 'dist', true);
  const privateDir = externalPath(env, 'MOBILE_EVIDENCE_DIR', true);
  if (privateDir === output || privateDir.startsWith(output + sep))
    throw new Error('Evidence cannot be publicly served');
  const scratch = mkdtempSync(join(tmpdir(), 'bamrak-maps-'));
  try {
    const report = evidence(env, app, 'web', scratch);
    const file = stageWeb(output, scratch);
    report.keep(file, webSymbols);
    report.stage('web', fingerprintFile(join(output, 'index.html')));
    report.finish(true);
    return fingerprintFile(join(privateDir, 'manifest.json')).sha256;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
if (import.meta.main) {
  const [surface, dist] = process.argv.slice(2);
  console.log('Private manifest SHA-256', recordWebBuild(surface, dist, process.env));
}
