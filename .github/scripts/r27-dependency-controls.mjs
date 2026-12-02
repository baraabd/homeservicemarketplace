import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

// The install-relevant files of a repository-owned dependency fork are
// dependency identity too: the lockfile resolves deepmerge and both picomatch
// major versions to repository-owned security forks. A control must contain
// every installed source file. Keep this list sorted; documentation/tests
// do not affect the installed runtime.
export const DEPENDENCY_PATHS = [
  'apps/api/package.json',
  'apps/web/package.json',
  'package.json',
  'pnpm-lock.yaml',
  'vendor/deepmerge/index.cjs',
  'vendor/deepmerge/index.d.ts',
  'vendor/deepmerge/license.txt',
  'vendor/deepmerge/package.json',
  'vendor/picomatch-v2/LICENSE',
  'vendor/picomatch-v2/index.js',
  'vendor/picomatch-v2/lib/constants.js',
  'vendor/picomatch-v2/lib/parse.js',
  'vendor/picomatch-v2/lib/picomatch.js',
  'vendor/picomatch-v2/lib/scan.js',
  'vendor/picomatch-v2/lib/utils.js',
  'vendor/picomatch-v2/package.json',
  'vendor/picomatch-v4/LICENSE',
  'vendor/picomatch-v4/index.js',
  'vendor/picomatch-v4/lib/constants.js',
  'vendor/picomatch-v4/lib/parse.js',
  'vendor/picomatch-v4/lib/picomatch.js',
  'vendor/picomatch-v4/lib/scan.js',
  'vendor/picomatch-v4/lib/utils.js',
  'vendor/picomatch-v4/package.json',
  'vendor/picomatch-v4/posix.js',
];
const RECORD = 'docs/performance/post-r18/r27-dependency-controls.json';
// The performance harness is allowed to measure an independently authenticated
// Dependabot dependency-only PR even though the dependency digest changes.
// This does not bypass measurements or authorize runtime source changes.
const DEPENDENCY_PR_PATHS = new Set([
  ...DEPENDENCY_PATHS,
  '.github/scripts/r27-dependency-controls.mjs',
  '.github/scripts/r27-dependency-controls.test.mjs',
  '.github/scripts/r27-acceptance.mjs',
  '.github/scripts/r27-acceptance.test.mjs',
  'scripts/perf/post-r18/compare-reports.mjs',
  '.github/workflows/r27-performance.yml',
  // Browser installation resilience is CI-only; it changes no application
  // runtime or dependency budget and must remain covered by its unit tests.
  'scripts/ci/install-browser.cjs',
  'scripts/ci/install-browser.test.cjs',
]);
const SHA = /^(?!0{40}$)[a-f0-9]{40}$/u;
const DIGEST = /^[a-f0-9]{64}$/u;
const digest = (value) => createHash('sha256').update(value).digest('hex');

/** Validate actual Git objects, never branch names or an assertion of comparability. */
export function selectDependencyControls({
  root,
  record,
  candidate,
  proposedRepair,
  baseline,
  dependencyUpgrade = false,
}) {
  for (const value of [candidate, proposedRepair, baseline]) assert.match(value ?? '', SHA);
  assert.equal(record?.schemaVersion, 1, 'unsupported dependency-control record');
  for (const value of [record.priorBaseline, record.originalPrBase]) assert.match(value ?? '', SHA);
  const git = (...args) =>
    execFileSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  const bytes = (sha, path) =>
    execFileSync('git', ['show', `${sha}:${path}`], {
      cwd: root,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  const ancestor = (parent, child) => git('merge-base', '--is-ancestor', parent, child);
  assert.equal(git('rev-parse', 'HEAD'), candidate, 'harness checkout is not the candidate');
  assert.notEqual(proposedRepair, candidate, 'candidate cannot be its own repair baseline');
  ancestor(proposedRepair, candidate);
  assert.deepEqual(
    Object.keys(record.dependencySha256 ?? {}).sort(),
    DEPENDENCY_PATHS,
    'exact dependency digest inventory required',
  );
  for (const path of DEPENDENCY_PATHS) {
    assert.match(record.dependencySha256[path] ?? '', DIGEST);
    if (!dependencyUpgrade) {
      assert.equal(
        digest(bytes(candidate, path)),
        record.dependencySha256[path],
        `unregistered candidate dependency change: ${path}`,
      );
    }
  }
  const checkControl = (control, label) => {
    for (const key of ['commit', 'tree', 'parent'])
      assert.match(control?.[key] ?? '', SHA, `${label} ${key} required`);
    assert.notEqual(control.commit, candidate, `${label} must be distinct from candidate`);
    assert.equal(
      git('rev-parse', `${control.commit}^{tree}`),
      control.tree,
      `${label} tree mismatch`,
    );
    assert.equal(
      git('show', '-s', '--format=%P', control.commit),
      control.parent,
      `${label} must have exactly the recorded parent`,
    );
    const changed = git('diff-tree', '--no-commit-id', '--name-only', '-r', control.commit)
      .split('\n')
      .sort();
    // A package update need not modify the root manifest. Every control must
    // contain a real dependency change, and every resulting blob must still
    // have to match the candidate below. Runtime changes remain forbidden.
    assert.ok(
      changed.length > 0 && changed.every((path) => DEPENDENCY_PATHS.includes(path)),
      `${label} must change only registered dependency files (at least one)`,
    );
    for (const path of DEPENDENCY_PATHS) {
      assert.equal(
        digest(bytes(control.commit, path)),
        record.dependencySha256[path],
        `${label} dependency mismatch: ${path}`,
      );
    }
  };
  checkControl(record.baseline, 'baseline');
  checkControl(record.repair, 'repair');
  assert.equal(
    baseline,
    record.baseline.commit,
    'workflow baseline differs from registered control',
  );
  assert.equal(
    record.baseline.parent,
    record.priorBaseline,
    'baseline must preserve the previous runtime',
  );
  assert.notEqual(record.baseline.commit, record.repair.commit, 'controls must be distinct');
  ancestor(record.originalPrBase, record.repair.parent);

  if (dependencyUpgrade) {
    // This lane is explicitly opt-in from the authenticated Dependabot PR
    // event. The actual PR base is the only repair baseline: dependency
    // changes are precisely what we are measuring against it.
    const changed = git('diff', '--name-only', proposedRepair, candidate)
      .split('\n').filter(Boolean);
    assert.ok(
      changed.includes('pnpm-lock.yaml') && changed.includes('apps/web/package.json'),
      'dependency-only PR must change the web manifest and lockfile',
    );
    assert.ok(
      changed.every((path) => DEPENDENCY_PR_PATHS.has(path)),
      'dependency-only PR modifies unauthorized paths',
    );
    for (const path of DEPENDENCY_PATHS) {
      if (!changed.includes(path)) {
        assert.equal(
          digest(bytes(candidate, path)),
          digest(bytes(proposedRepair, path)),
          `unchanged dependency drift: ${path}`,
        );
      }
    }
    return {
      schemaVersion: 1,
      kind: 'r27-dependency-control-selection',
      candidate,
      proposedRepair,
      baseline,
      repairBaseline: proposedRepair,
      selection: 'EXPLICIT_DEPENDENCY_UPDATE',
      dependencySha256: Object.fromEntries(
        DEPENDENCY_PATHS.map((path) => [path, digest(bytes(candidate, path))]),
      ),
      controls: { baseline: record.baseline, repair: record.repair },
    };
  }
  const matches = DEPENDENCY_PATHS.every(
    (path) => digest(bytes(proposedRepair, path)) === record.dependencySha256[path],
  );
  if (!matches) {
    // A release backmerge can have a different commit ID and exactly the same
    // complete source tree (main's merge commit versus its develop parent).
    // Accept only that registered tree; an unrecognized runtime/dependency
    // change still fails, even if some dependency blobs happen to match.
    assert.equal(
      git('rev-parse', `${proposedRepair}^{tree}`),
      git('rev-parse', `${record.originalPrBase}^{tree}`),
      'unknown dependency mismatch; prepare new immutable controls',
    );
  }
  const repairBaseline = matches ? proposedRepair : record.repair.commit;
  ancestor(repairBaseline, candidate);
  assert.notEqual(repairBaseline, candidate, 'repair baseline cannot be candidate');
  return {
    schemaVersion: 1,
    kind: 'r27-dependency-control-selection',
    candidate,
    proposedRepair,
    baseline,
    repairBaseline,
    selection: matches ? 'ACTUAL_BASE_MATCHES' : 'EXPLICIT_DEPENDENCY_CONTROL',
    dependencySha256: record.dependencySha256,
    controls: { baseline: record.baseline, repair: record.repair },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const { values } = parseArgs({
      options: {
        candidate: { type: 'string' },
        'repair-base': { type: 'string' },
        baseline: { type: 'string' },
        'dependency-upgrade': { type: 'boolean' },
        'github-env': { type: 'string' },
        report: { type: 'string' },
      },
    });
    assert.ok(values['github-env'] && values.report, 'explicit output files required');
    const root = resolve(import.meta.dirname, '../..');
    const tracked = execFileSync('git', ['show', `HEAD:${RECORD}`], {
      cwd: root,
      encoding: 'utf8',
    });
    assert.equal(
      readFileSync(resolve(root, RECORD), 'utf8'),
      tracked,
      'control record has uncommitted changes',
    );
    if (values['dependency-upgrade']) {
      const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
      assert.equal(event.pull_request?.user?.login, 'dependabot[bot]', 'dependency update must be a Dependabot PR');
      assert.equal(event.pull_request?.base?.sha, values['repair-base'], 'dependency update base must match GitHub PR event');
      assert.equal(event.pull_request?.head?.sha, values.candidate, 'dependency update head must match GitHub PR event');
    }
    const result = selectDependencyControls({
      root,
      record: JSON.parse(tracked),
      candidate: values.candidate,
      proposedRepair: values['repair-base'],
      baseline: values.baseline,
      dependencyUpgrade: Boolean(values['dependency-upgrade']),
    });
    writeFileSync(values.report, `${JSON.stringify(result, null, 2)}\n`);
    appendFileSync(values['github-env'], `R27_REPAIR_BASELINE_SHA=${result.repairBaseline}\nR27_DEPENDENCY_UPDATE=${result.selection === 'EXPLICIT_DEPENDENCY_UPDATE'}\n`);
    console.log(`PASS immutable dependency controls (${result.selection})`);
  } catch (error) {
    console.error(`[r27-dependency-controls] ${error.message}`);
    process.exitCode = 1;
  }
}
