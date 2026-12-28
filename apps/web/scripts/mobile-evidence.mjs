import { createHash, randomUUID } from 'node:crypto';
import { appendFileSync, constants, copyFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import apps from '../mobile-apps.json' with { type: 'json' };
import { externalPath, readAsset } from './mobile-policy.mjs';

export function ciIdentity(env, surface) {
  const app = apps.find((a) => a.surface === surface);
  const { GITHUB_RUN_ID: runId, GITHUB_RUN_ATTEMPT: attempt, GITHUB_SHA: sha } = env;
  if (
    !app ||
    ![runId, attempt].every((n) => /^[1-9]\d{0,19}$/u.test(n)) ||
    !/^[0-9a-f]{40}$/u.test(sha ?? '')
  )
    throw new Error('Invalid CI run or app');
  return {
    appId: app.id,
    surface,
    runId,
    attempt,
    sha,
    prefix: 'bamrak/' + runId + '/' + attempt + '/' + surface + '/',
  };
}

export function fingerprintFile(path) {
  const bytes = readAsset(path);
  return { bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
}

// Only allow deliberately selected outputs across the private workspace boundary.
const exportsAllowed = new Set(['mapping.txt', 'symbols.zip', 'universal.apk', 'screen.png']);

export function evidence(env, app, platform, fallback) {
  const dir = env.MOBILE_EVIDENCE_DIR
    ? externalPath(env, 'MOBILE_EVIDENCE_DIR', true)
    : mkdtempSync(join(fallback, 'evidence-'));
  const identity =
    env.GITHUB_ACTIONS || env.GITHUB_RUN_ID
      ? ciIdentity(env, app.surface)
      : { appId: app.id, surface: app.surface, runId: 'local-' + randomUUID() };
  const path = join(dir, 'manifest.json');
  const report = {
    schema: 1,
    ...identity,
    platform,
    sourceSha: env.MOBILE_SOURCE_SHA ?? identity.sha,
    status: 'running',
    stage: 'prepare',
    files: {},
  };
  const save = (flag = 'w') =>
    writeFileSync(path, JSON.stringify(report, null, 2) + '\n', { flag, mode: 0o600 });
  save('wx');
  function log(message) {
    appendFileSync(join(dir, 'verification.log'), new Date().toISOString() + ' ' + message + '\n', {
      mode: 0o600,
    });
    console.log(message);
  }
  function stage(name, details = {}) {
    report.stage = name;
    report[name] = details;
    save();
    log('Stage ' + name);
  }
  function keep(file, name) {
    if (!exportsAllowed.has(name)) throw new Error('Unexpected artifact');
    const output = join(dir, name);
    copyFileSync(file, output, constants.COPYFILE_EXCL);
    report.files[name] = fingerprintFile(output);
    save();
  }
  return {
    stage,
    log,
    keep,
    finish(success) {
      report.status = success ? 'passed' : 'failed';
      save();
      const installation = report.installation?.status ?? 'not completed';
      log(
        platform +
          ' ' +
          app.id +
          ' verification ' +
          report.status +
          ' · device test ' +
          installation,
      );
      if (env.GITHUB_STEP_SUMMARY) {
        const packageCount = report.integrity?.splits.length;
        const packageLabel = packageCount
          ? packageCount + ' signed APKs'
          : report.ios
            ? 'Signed simulator build'
            : 'Not verified';
        const symbols = report.files['mapping.txt']
          ? 'R8 mapping'
          : report.files['symbols.zip']
            ? 'dSYM archive'
            : 'Not available';
        appendFileSync(
          env.GITHUB_STEP_SUMMARY,
          [
            '### ' + app.name + ' · ' + platform,
            '| Package | Symbols | Installation and launch | Last stage |',
            '|---|---|---|---|',
            '| ' +
              packageLabel +
              ' | ' +
              symbols +
              ' | ' +
              installation +
              ' | ' +
              report.stage +
              ' |',
            '',
            'Run ' + identity.runId + ' · attempt ' + identity.attempt + ' · ' + report.status,
            report.installation?.reason ?? '',
            '',
          ].join('\n'),
        );
      }
    },
  };
}
