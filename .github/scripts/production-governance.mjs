import { link, open, readFile, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { REPOSITORY } from './pr-acceptance.mjs';

// Match the owner's saved develop policy, also required for main. Names alone
// allow an unrelated integration to satisfy a check; bind each publisher.
export const REQUIRED_CHECK_PUBLISHERS = Object.freeze({
  'Analyze JavaScript/TypeScript': 15368,
  'CI gate': 15368,
  'Dev browser startup (ubuntu-latest)': 15368,
  'Dev browser startup (windows-latest)': 15368,
  'Production governance': 15368,
  'R04 real browser, SMTP and Postgres': 15368,
  'R26 cookies, authorization and enforced CSP': 15368,
  'Real Seeker Provider Admin startup': 15368,
  'Staging boundary gate': 15368,
  'Staging image boundaries': 15368,
  'Staging release controls (ubuntu-latest)': 15368,
  'Staging release controls (windows-latest)': 15368,
  CodeQL: 57789,
});

export const REQUIRED_CHECKS = Object.freeze(Object.keys(REQUIRED_CHECK_PUBLISHERS));

export const PR_FIELDS = [
  'Sprint',
  'Base SHA',
  'Final SHA',
  'Owned paths',
  'Shared files modified',
  'Schema change',
  'Migration',
  'Contract change',
  'Feature flag',
  'Security impact',
  'Tests',
  'Browser evidence',
  'Known limitations',
  'Rollback',
];

/** Validate captured GitHub branch-protection evidence; never mutate GitHub. */
export function protectionProblems(evidence) {
  if (!evidence || typeof evidence !== 'object' || Array.isArray(evidence)) {
    return ['Missing branch-protection object'];
  }
  if (evidence.message || evidence.status) {
    return ['Protection was not readable; access errors are not protection evidence'];
  }
  const errors = [];
  const checks = evidence.required_status_checks;
  const bindings = Array.isArray(checks?.checks) ? checks.checks : [];
  for (const name of REQUIRED_CHECKS) {
    const matches = bindings.filter((check) => check?.context === name);
    if (!matches.length) errors.push(`Required check missing: ${name}`);
    else if (matches.length !== 1 || matches[0].app_id !== REQUIRED_CHECK_PUBLISHERS[name]) {
      errors.push(`Required check has an invalid publisher or duplicate binding: ${name}`);
    }
  }
  if (checks?.contexts !== undefined) {
    const contexts = checks.contexts;
    if (
      !Array.isArray(contexts) ||
      contexts.some((name) => typeof name !== 'string') ||
      new Set(contexts).size !== contexts.length ||
      contexts.length !== bindings.length ||
      bindings.some((check) => !contexts.includes(check?.context))
    ) {
      errors.push('Legacy contexts disagree with app-bound required checks');
    }
  }
  if (checks?.strict !== true) errors.push('Require an up-to-date branch');
  if (evidence.enforce_admins?.enabled !== true) errors.push('Enforce rules for administrators');
  const reviews = evidence.required_pull_request_reviews;
  if (!reviews || typeof reviews !== 'object') errors.push('Require a pull request');
  if (
    !Number.isInteger(reviews?.required_approving_review_count) ||
    reviews.required_approving_review_count < 0 ||
    reviews.required_approving_review_count > 6
  ) {
    errors.push('Require an explicit approval count');
  }
  if (reviews?.dismiss_stale_reviews !== true) errors.push('Dismiss stale approvals');
  const bypass = reviews?.bypass_pull_request_allowances;
  if (bypass && ['users', 'teams', 'apps'].some((key) => bypass[key]?.length > 0)) {
    errors.push('Remove pull-request bypass allowances');
  }
  if (
    bypass &&
    ['users', 'teams', 'apps'].some(
      (key) => bypass[key] !== undefined && !Array.isArray(bypass[key]),
    )
  ) {
    errors.push('Malformed pull-request bypass allowances');
  }
  if (evidence.required_conversation_resolution?.enabled !== true) {
    errors.push('Require conversation resolution');
  }
  // Missing booleans are unknown, not a safe default.
  if (evidence.allow_force_pushes?.enabled !== false) errors.push('Explicitly block force pushes');
  if (evidence.allow_deletions?.enabled !== false) errors.push('Explicitly block branch deletion');
  return errors;
}

const SHA = /^[a-f0-9]{40}$/u;
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const stable = (value) =>
  JSON.stringify(value, function (_key, item) {
    if (!object(item)) return item;
    return Object.fromEntries(
      Object.keys(item)
        .sort()
        .map((key) => [key, item[key]]),
    );
  });

/** Captured JSON is only historical evidence, never authority to mutate GitHub. */
export function protectionSnapshotProblems(snapshot, expected) {
  if (
    !object(expected) ||
    expected.repository !== REPOSITORY ||
    !['main', 'develop'].includes(expected.branch) ||
    !SHA.test(expected.headSha ?? '') ||
    !Number.isFinite(expected.now)
  )
    return ['Invalid independently supplied protection target'];
  if (!object(snapshot) || snapshot.schemaVersion !== 1) return ['Missing protection snapshot'];
  const errors = [];
  if (snapshot.repository !== expected.repository || snapshot.branch !== expected.branch) {
    errors.push('Protection target mismatch');
  }
  const started = Date.parse(snapshot.startedAt);
  const captured = Date.parse(snapshot.capturedAt);
  if (
    !(captured >= started) ||
    !(expected.now - started <= 5 * 60_000) ||
    !(captured <= expected.now + 10_000)
  )
    errors.push('Stale or invalid protection capture');
  for (const branch of [snapshot.before, snapshot.after]) {
    if (branch?.name !== expected.branch || branch?.commit?.sha !== expected.headSha) {
      errors.push('Branch identity changed or mismatched');
    }
    if (
      branch?.protected !== true ||
      branch?.protection?.enabled !== true ||
      branch?.protection?.required_status_checks?.enforcement_level !== 'everyone'
    ) {
      errors.push('Branch API does not confirm protection for everyone');
    }
    const bindings = branch?.protection?.required_status_checks?.checks;
    for (const [name, appId] of Object.entries(REQUIRED_CHECK_PUBLISHERS)) {
      const matches = Array.isArray(bindings)
        ? bindings.filter((item) => item?.context === name)
        : [];
      if (matches.length !== 1 || matches[0].app_id !== appId) {
        errors.push(`Branch API publisher binding missing or ambiguous: ${name}`);
      }
    }
  }
  errors.push(
    ...protectionProblems(snapshot.protection),
    ...protectionProblems(snapshot.protectionAfter),
  );
  if (
    stable(snapshot.before) !== stable(snapshot.after) ||
    stable(snapshot.protection) !== stable(snapshot.protectionAfter)
  ) {
    errors.push('Protection changed during evidence collection');
  }
  return [...new Set(errors)];
}

async function boundedJson(response) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Missing GitHub response');
  const chunks = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > 1024 * 1024) throw new Error('GitHub response exceeds the evidence limit');
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

/** GET only, fixed repository, no redirects and no administrative writes. */
export async function collectProtection(branch, token, fetchImpl = fetch, now = Date.now) {
  if (!['main', 'develop'].includes(branch) || typeof token !== 'string' || !token.trim()) {
    throw new Error('A supported branch and read-only GitHub credential are required');
  }
  const startedAt = new Date(now()).toISOString();
  const request = async (suffix) => {
    const response = await fetchImpl(
      `https://api.github.com/repos/${REPOSITORY}/branches/${branch}${suffix}`,
      {
        method: 'GET',
        redirect: 'error',
        signal: AbortSignal.timeout(20_000),
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${token}`,
          'X-GitHub-Api-Version': '2022-11-28',
        },
      },
    );
    if (!response.ok) throw new Error(`GitHub protection read failed (HTTP ${response.status})`);
    return boundedJson(response);
  };
  const branchView = (value) => ({
    name: value.name,
    commit: { sha: value.commit?.sha },
    protected: value.protected,
    protection: value.protection,
  });
  const policyView = (value) =>
    Object.fromEntries(
      [
        'required_status_checks',
        'enforce_admins',
        'required_pull_request_reviews',
        'required_conversation_resolution',
        'allow_force_pushes',
        'allow_deletions',
      ]
        .filter((key) => Object.hasOwn(value, key))
        .map((key) => [key, value[key]]),
    );
  const before = branchView(await request(''));
  const protection = policyView(await request('/protection'));
  const protectionAfter = policyView(await request('/protection'));
  const after = branchView(await request(''));
  return {
    schemaVersion: 1,
    repository: REPOSITORY,
    branch,
    startedAt,
    capturedAt: new Date(now()).toISOString(),
    before,
    protection,
    protectionAfter,
    after,
  };
}

/** Publish a complete receipt without overwriting another invocation's evidence. */
export async function writeProtectionReceipt(file, value) {
  const output = path.resolve(file);
  const temporary = `${output}.${randomUUID()}.tmp`;
  const handle = await open(temporary, 'wx', 0o600);
  try {
    await handle.writeFile(`${JSON.stringify(value, null, 2)}\n`);
    await handle.sync();
    await handle.close();
    await link(temporary, output);
  } finally {
    await handle.close();
    await unlink(temporary);
  }
}

export function templateProblems(template) {
  return PR_FIELDS.filter((field) => !template.includes(`- ${field}:`)).map(
    (field) => `Missing PR field: ${field}`,
  );
}

export function ownershipProblems(codeowners) {
  const rules = codeowners
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));
  const required = [
    '*',
    '/packages/database/',
    '/packages/contracts/',
    '/apps/api/src/app.module.ts',
    '/apps/api/src/config/env.schema.ts',
    '/apps/web/src/app/routes.ts',
    '/.github/workflows/',
    '/pnpm-lock.yaml',
  ];
  return required
    .filter(
      (entry) => !rules.some((line) => line.split(/\s+/u)[0] === entry && / @baraabd$/u.test(line)),
    )
    .map((entry) => `Missing accountable owner for ${entry}`);
}

async function main() {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const [command, evidencePath, expectedHead, output, ...extra] = process.argv.slice(2);
  let errors;
  if (
    command === 'protection-live' &&
    ['main', 'develop'].includes(evidencePath) &&
    SHA.test(expectedHead ?? '') &&
    output &&
    !extra.length
  ) {
    const snapshot = await collectProtection(evidencePath, process.env.GITHUB_TOKEN);
    errors = protectionSnapshotProblems(snapshot, {
      repository: REPOSITORY,
      branch: evidencePath,
      headSha: expectedHead,
      now: Date.now(),
    });
    await writeProtectionReceipt(output, {
      decision: errors.length ? 'BLOCKED' : 'EFFECTIVE_PROTECTION_VERIFIED',
      errors,
      snapshot,
    });
  } else if (
    command === 'protection' &&
    evidencePath &&
    !expectedHead &&
    !output &&
    !extra.length
  ) {
    errors = protectionProblems(JSON.parse(await readFile(evidencePath, 'utf8')));
  } else if (command) {
    throw new Error(
      'Usage: production-governance.mjs [protection <json-file> | protection-live <main|develop> <expected-SHA> <new-receipt.json>]',
    );
  } else {
    errors = [
      ...templateProblems(await readFile(path.join(root, 'pull_request_template.md'), 'utf8')),
      ...ownershipProblems(await readFile(path.join(root, 'CODEOWNERS'), 'utf8')),
    ];
  }
  if (errors.length) {
    for (const error of errors) console.error(`FAIL ${error}`);
    process.exitCode = 1;
  } else {
    console.log(
      command === 'protection-live'
        ? 'PASS live branch-protection readback at the recorded time'
        : command
          ? 'PASS captured branch-protection structure; freshness and live application NOT verified'
          : 'PASS repository governance files',
    );
    if (!command) console.log('GitHub protection is NOT verified by this local check.');
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch(() => {
    console.error('FAIL governance input could not be read or parsed');
    process.exitCode = 1;
  });
}
