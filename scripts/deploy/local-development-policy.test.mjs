import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const require = createRequire(import.meta.url);
const { extractWorkflow } = require('../ci/environment-inventory.cjs');
const workflow = readFileSync(
  new URL('../../.github/workflows/cd-vercel.yml', import.meta.url),
  'utf8',
);
const selector = workflow.match(/ {10}node <<'NODE'\n([\s\S]*?)\n {10}NODE/)?.[1];
const sha = 'a'.repeat(40);

function selectRelease({ eventName = 'workflow_dispatch', ref = 'develop', inputs = {} } = {}) {
  assert.ok(selector, 'The release must validate its dispatch before selecting a source');
  const directory = mkdtempSync(join(tmpdir(), 'hsm-manual-release-'));
  const eventPath = join(directory, 'event.json');
  const outputPath = join(directory, 'output');
  try {
    writeFileSync(eventPath, JSON.stringify({ inputs }));
    const result = spawnSync(process.execPath, ['--input-type=commonjs', '-e', selector], {
      encoding: 'utf8',
      env: {
        ...process.env,
        EVENT_NAME: eventName,
        GITHUB_EVENT_PATH: eventPath,
        GITHUB_OUTPUT: outputPath,
        GITHUB_REF: `refs/heads/${ref}`,
        GITHUB_SHA: sha,
      },
    });
    return {
      status: result.status,
      output: existsSync(outputPath) ? readFileSync(outputPath, 'utf8') : '',
    };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test('pushes and merges keep verification enabled without scheduling a hosted deployment', () => {
  assert.deepEqual(Object.keys(extractWorkflow('cd-vercel.yml').triggers), ['workflow_dispatch']);
  const ci = extractWorkflow('ci.yml');
  for (const event of ['push', 'pull_request']) {
    assert.deepEqual(ci.triggers[event].branches, ['main', 'develop']);
    assert.equal(ci.triggers[event].filtered, false);
  }
  const vercel = JSON.parse(
    readFileSync(new URL('../../apps/web/vercel.json', import.meta.url), 'utf8'),
  );
  assert.equal(vercel.git.deploymentEnabled, false);
  assert.match(workflow, /confirm_deployment:\n(?:.*\n){0,3}\s+default: false/);
  assert.match(workflow, /inputs\.confirm_deployment == true/);
  assert.match(workflow, /vars\.HSM_STAGING_CD_ENABLED == 'true'/);
  assert.match(workflow, /vars\.HSM_PRODUCTION_CD_ENABLED == 'true'/);
});

test('a push or an unconfirmed dispatch cannot select any release source', () => {
  for (const eventName of ['push', 'pull_request', 'workflow_dispatch']) {
    for (const confirmation of [
      undefined,
      'false',
      ...(eventName === 'workflow_dispatch' ? [] : ['true']),
    ]) {
      const result = selectRelease({
        eventName,
        inputs: { confirm_deployment: confirmation, target: 'staging', source_sha: sha },
      });
      assert.notEqual(result.status, 0);
      assert.equal(result.output, '');
    }
  }
});

test('confirmed releases preserve branch and complete source identity checks', () => {
  for (const [target, branch] of [
    ['staging', 'develop'],
    ['production', 'main'],
  ]) {
    const inputs = { confirm_deployment: 'true', target, source_sha: sha };
    const accepted = selectRelease({ ref: branch, inputs });
    assert.equal(accepted.status, 0);
    assert.equal(accepted.output, `sha=${sha}\nbranch=${branch}\ntarget=${target}\n`);
    for (const invalid of [
      { ref: 'feature/unreviewed', inputs },
      { ref: branch, inputs: { ...inputs, source_sha: 'short-sha' } },
      { ref: branch, inputs: { ...inputs, target: 'unknown' } },
    ]) {
      const result = selectRelease(invalid);
      assert.notEqual(result.status, 0);
      assert.equal(result.output, '');
    }
  }
});
