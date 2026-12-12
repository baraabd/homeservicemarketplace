'use strict';
// R35 prerequisite only. This is not a release, branch-protection, or G3 approval.
const { spawnSync } = require('node:child_process');
const { isDeepStrictEqual } = require('node:util');
const { verifyEvidence, sha256 } = require('./verify-evidence.cjs');

const WORKFLOW = '.github/workflows/joined-lifecycle-certification.yml';
const ARTIFACT = 'r35-joined-lifecycle-summary';
const JOBS = Object.freeze({
  'R35 evidence controls (ubuntu-latest)': ['Verify closed evidence and authority boundaries'],
  'R35 evidence controls (windows-latest)': ['Verify closed evidence and authority boundaries'],
  'R35 real API and Chromium Firefox WebKit': [
    'Run joined lifecycle against real isolated services',
    'Independently verify the fixed evidence inventory',
    'Preserve only sanitized source-bound evidence',
  ],
});
const HASH = /^[a-f0-9]{64}$/u;
const SHA = /^[a-f0-9]{40}$/u;
const positiveId = (value) => Number.isSafeInteger(value) && value > 0;
const time = (value) => (typeof value === 'string' ? Date.parse(value) : NaN);
const insist = (condition, message) => {
  if (!condition) throw new Error('R35 source CI: ' + message);
};

function validateBinding(binding) {
  insist(
    binding &&
      binding.mode === 'PROTECTED_MERGE_PUSH' &&
      ['main', 'develop'].includes(binding.branch) &&
      ['pullRequestNumber', 'runId', 'runAttempt', 'artifactId'].every((key) =>
        positiveId(binding[key]),
      ) &&
      HASH.test(binding.summarySha256) &&
      HASH.test(binding.archiveSha256),
    'signed binding must name the exact protected merge, run attempt, artifact and bytes',
  );
  return binding;
}

// Only the original retained ZIP is accepted. Python's isolated stdlib supports
// the ZIP64 format used by Actions artifacts, validates CRCs, and writes nothing.
// No archive pathname, command, import path or network URL comes from a manifest.
const ZIP_READER = `
import io, stat, sys, zipfile
archive = sys.stdin.buffer.read(32 * 1024 * 1024 + 1)
if len(archive) > 32 * 1024 * 1024:
    raise ValueError('archive too large')
with zipfile.ZipFile(io.BytesIO(archive)) as package:
    members = package.infolist()
    if len(members) != 1:
        raise ValueError('single member required')
    member = members[0]
    mode = member.external_attr >> 16
    if (member.filename != 'summary.json' or member.is_dir()
            or member.flag_bits & 1
            or stat.S_IFMT(mode) not in (0, stat.S_IFREG)
            or member.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED)
            or not 0 < member.file_size <= 2 * 1024 * 1024):
        raise ValueError('unexpected member')
    with package.open(member) as stream:
        result = stream.read(2 * 1024 * 1024 + 1)
    if len(result) != member.file_size:
        raise ValueError('invalid member size')
    sys.stdout.buffer.write(result)
`;
function summaryFromArchive(archiveBytes) {
  insist(
    Buffer.isBuffer(archiveBytes) &&
      archiveBytes.length > 0 &&
      archiveBytes.length <= 32 * 1024 * 1024,
    'original bounded artifact archive required',
  );
  const result = spawnSync(
    process.platform === 'win32' ? 'python' : 'python3',
    ['-I', '-c', ZIP_READER],
    {
      input: archiveBytes,
      maxBuffer: 2 * 1024 * 1024 + 1024,
      timeout: 10_000,
      windowsHide: true,
      env: Object.fromEntries(
        ['PATH', 'SystemRoot', 'WINDIR', 'HOME', 'USERPROFILE', 'TMPDIR', 'TEMP', 'TMP']
          .filter((key) => process.env[key] !== undefined)
          .map((key) => [key, process.env[key]]),
      ),
    },
  );
  insist(
    !result.error && result.status === 0 && !result.signal && result.stdout?.length > 0,
    'artifact must contain only a bounded regular summary.json; Python 3 is required',
  );
  return result.stdout;
}

async function readJson(response) {
  insist(response.ok && response.status === 200, 'authenticated GitHub read failed');
  insist(response.body, 'GitHub response body is missing');
  const chunks = [];
  let length = 0;
  for await (const chunk of response.body) {
    length += chunk.length;
    insist(length <= 8 * 1024 * 1024, 'GitHub response exceeds the bounded metadata limit');
    chunks.push(Buffer.from(chunk));
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new Error('R35 source CI: malformed GitHub metadata');
  }
}

async function verifySourceCi({
  binding,
  source,
  summaryBytes,
  archiveBytes,
  token,
  fetchImpl = fetch,
  now = Date.now(),
}) {
  validateBinding(binding);
  insist(
    source && SHA.test(source.head) && SHA.test(source.tree) && source.dirty === false,
    'clean exact source required',
  );
  insist(
    Buffer.isBuffer(summaryBytes) &&
      summaryBytes.length <= 2 * 1024 * 1024 &&
      sha256(summaryBytes) === binding.summarySha256,
    'summary bytes differ from the signed source CI digest',
  );
  insist(
    Buffer.isBuffer(archiveBytes) && sha256(archiveBytes) === binding.archiveSha256,
    'archive bytes differ from the signed source CI digest',
  );
  insist(
    summaryFromArchive(archiveBytes).equals(summaryBytes),
    'artifact summary member differs from the consumed evidence bytes',
  );
  const evidence = JSON.parse(summaryBytes.toString('utf8'));
  verifyEvidence(evidence);
  insist(
    evidence.status === 'SOURCE_CI_PASSED' && isDeepStrictEqual(evidence.source, source),
    'summary is not source CI evidence of this exact checkout',
  );
  insist(
    typeof token === 'string' && token.length > 0 && !/[\r\n]/u.test(token),
    'read-only GitHub authentication is required',
  );
  insist(Number.isFinite(now), 'capture clock is invalid');
  const { REPOSITORY, allPages } = await import('../../../.github/scripts/pr-acceptance.mjs');
  const request = async (route) => {
    // Routes contain fixed policy or identifiers discovered from authenticated
    // GitHub responses. File inputs are compared locally, never sent to GitHub.
    const response = await fetchImpl(`https://api.github.com/repos/${REPOSITORY}/${route}`, {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(20_000),
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28',
      },
    }).catch(() => {
      throw new Error('R35 source CI: authenticated GitHub transport failed');
    });
    return readJson(response);
  };
  const branchRoute = binding.branch === 'main' ? 'branches/main' : 'branches/develop';
  const branch = await request(branchRoute);
  insist(
    branch.name === binding.branch &&
      branch.protected === true &&
      typeof branch.commit?.sha === 'string' &&
      SHA.test(branch.commit.sha) &&
      branch.commit.sha === source.head,
    'source must still be the current protected branch head',
  );
  const observedHead = branch.commit.sha;
  const associated = [];
  for (let page = 1; ; page += 1) {
    insist(page <= 100, 'associated pull request pagination limit reached');
    const values = await request(`commits/${observedHead}/pulls?per_page=100&page=${page}`);
    insist(Array.isArray(values) && values.length <= 100, 'invalid associated pull request page');
    associated.push(...values);
    if (values.length < 100) break;
  }
  const matches = associated.filter((value) => value.number === binding.pullRequestNumber);
  insist(
    matches.length === 1 && positiveId(matches[0].number),
    'source must be a real merged PR associated with the current protected branch head',
  );
  const prRoute = `pulls/${matches[0].number}`;
  const runsRoute = `actions/workflows/joined-lifecycle-certification.yml/runs?head_sha=${observedHead}`;
  const [pr, commit, runs] = await Promise.all([
    request(prRoute),
    request(`git/commits/${observedHead}`),
    allPages(request, runsRoute, 'workflow_runs'),
  ]);
  const acceptedSource = (branchValue, prValue) => {
    insist(
      branchValue.name === binding.branch &&
        branchValue.protected === true &&
        branchValue.commit?.sha === source.head,
      'source must still be the current protected branch head',
    );
    insist(
      prValue.number === binding.pullRequestNumber &&
        prValue.state === 'closed' &&
        prValue.merged === true &&
        prValue.draft === false &&
        prValue.merge_commit_sha === source.head &&
        prValue.base?.repo?.full_name === REPOSITORY &&
        prValue.base?.ref === binding.branch &&
        Number.isFinite(time(prValue.merged_at)) &&
        time(prValue.merged_at) <= now,
      'source must be a real merged PR on the bound protected branch',
    );
  };
  acceptedSource(branch, pr);
  insist(
    commit.sha === source.head && commit.tree?.sha === source.tree,
    'GitHub commit tree differs from the exact checkout',
  );
  const newest = (values) => {
    insist(
      Array.isArray(values) &&
        values.length > 0 &&
        values.every(
          (run) =>
            positiveId(run.id) &&
            positiveId(run.run_attempt) &&
            run.path === WORKFLOW &&
            run.head_sha === source.head,
        ),
      'workflow run inventory is missing or has another source',
    );
    return [...values].sort((a, b) => b.id - a.id || b.run_attempt - a.run_attempt)[0];
  };
  const run = newest(runs);
  const validRun = (value) => {
    insist(
      value.id === binding.runId &&
        value.run_attempt === binding.runAttempt &&
        value.path === WORKFLOW &&
        value.head_sha === source.head &&
        value.head_branch === binding.branch &&
        value.event === 'push' &&
        value.repository?.full_name === REPOSITORY &&
        positiveId(value.repository.id) &&
        value.head_repository?.full_name === REPOSITORY &&
        value.head_repository.id === value.repository.id &&
        positiveId(value.workflow_id) &&
        positiveId(value.check_suite_id),
      'latest workflow run identity or protected-push provenance differs',
    );
    insist(
      value.status === 'completed' && value.conclusion === 'success',
      'latest workflow run or attempt did not succeed',
    );
    insist(
      time(value.run_started_at) >= time(pr.merged_at) &&
        time(value.run_started_at) <= time(value.updated_at) &&
        time(value.updated_at) <= now,
      'workflow chronology is invalid',
    );
  };
  validRun(run);
  const runRoute = `actions/runs/${run.id}`;
  const [detail, workflow, jobs, artifacts] = await Promise.all([
    request(runRoute),
    request(`actions/workflows/${run.workflow_id}`),
    allPages(request, `${runRoute}/attempts/${run.run_attempt}/jobs`, 'jobs'),
    allPages(request, `${runRoute}/artifacts`, 'artifacts'),
  ]);
  validRun(detail);
  insist(
    workflow.id === run.workflow_id && workflow.path === WORKFLOW && workflow.state === 'active',
    'R35 workflow policy is not the active workflow',
  );
  insist(
    jobs.length === Object.keys(JOBS).length &&
      new Set(jobs.map((job) => job.name)).size === jobs.length,
    'all exact R35 jobs must be present once',
  );
  const official = (check) =>
    check.app?.id === 15368 &&
    check.app?.slug === 'github-actions' &&
    check.head_sha === source.head &&
    check.status === 'completed' &&
    check.conclusion === 'success';
  for (const job of jobs) {
    insist(
      Object.hasOwn(JOBS, job.name) &&
        positiveId(job.id) &&
        job.run_id === run.id &&
        job.run_attempt === run.run_attempt &&
        job.head_sha === source.head &&
        job.status === 'completed' &&
        job.conclusion === 'success',
      'R35 job is missing, skipped, failed or from another attempt',
    );
    insist(
      time(job.started_at) >= time(run.run_started_at) &&
        time(job.completed_at) >= time(job.started_at) &&
        time(job.completed_at) <= now,
      'job chronology is invalid',
    );
    insist(
      Array.isArray(job.steps) &&
        job.steps.every((step) => step.status === 'completed' && step.conclusion === 'success') &&
        JOBS[job.name].every((name) => job.steps.filter((step) => step.name === name).length === 1),
      'required job steps are missing, skipped or failed',
    );
    const checkId =
      typeof job.check_run_url === 'string' &&
      job.check_run_url.match(
        new RegExp(
          `^https://api\\.github\\.com/repos/${REPOSITORY}/check-runs/([1-9][0-9]*)$`,
          'u',
        ),
      )?.[1];
    insist(
      checkId && positiveId(Number(checkId)),
      'job publisher identity is not a fixed-repository check',
    );
    const check = await request(`check-runs/${checkId}`);
    insist(
      check.id === Number(checkId) &&
        official(check) &&
        check.name === job.name &&
        check.check_suite?.id === run.check_suite_id,
      'job was not successfully published by official GitHub Actions for this run',
    );
  }
  const summaryArtifacts = artifacts.filter((artifact) => artifact.name === ARTIFACT);
  const artifact = summaryArtifacts[0];
  const validArtifact = (value) => {
    insist(
      value?.id === binding.artifactId &&
        value.name === ARTIFACT &&
        value.expired === false &&
        value.size_in_bytes === archiveBytes.length &&
        value.digest === 'sha256:' + binding.archiveSha256 &&
        value.workflow_run?.id === run.id &&
        value.workflow_run.head_sha === source.head &&
        value.workflow_run.head_branch === binding.branch &&
        value.workflow_run.repository_id === run.repository.id &&
        value.workflow_run.head_repository_id === run.repository.id,
      'authentic GitHub artifact does not bind these archive bytes and source',
    );
    insist(
      time(value.created_at) >= time(run.run_started_at) &&
        time(value.created_at) <= now &&
        time(value.expires_at) > now,
      'artifact is expired or predates the selected attempt',
    );
  };
  insist(summaryArtifacts.length === 1, 'exactly one R35 summary artifact must be retained');
  validArtifact(artifact);
  const execution = jobs.find((job) => job.name === 'R35 real API and Chromium Firefox WebKit');
  insist(
    time(evidence.startedAt) >= time(execution.started_at) &&
      time(evidence.finishedAt) >= time(evidence.startedAt) &&
      time(evidence.finishedAt) <= time(artifact.created_at) + 1000 &&
      time(evidence.finishedAt) <= time(execution.completed_at) + 1000,
    'summary times do not belong to this actual execution and artifact',
  );
  const [branchAfter, prAfter, runAfter, artifactsAfter, runsAfter] = await Promise.all([
    request(branchRoute),
    request(prRoute),
    request(runRoute),
    allPages(request, `${runRoute}/artifacts`, 'artifacts'),
    allPages(request, runsRoute, 'workflow_runs'),
  ]);
  acceptedSource(branchAfter, prAfter);
  validRun(runAfter);
  const latestAfter = newest(runsAfter);
  validRun(latestAfter);
  insist(
    [
      'id',
      'run_attempt',
      'status',
      'conclusion',
      'updated_at',
      'workflow_id',
      'check_suite_id',
    ].every((key) => run[key] === runAfter[key] && run[key] === latestAfter[key]),
    'run or attempt changed during authentication',
  );
  const artifactAfter = artifactsAfter.filter((value) => value.name === ARTIFACT);
  insist(artifactAfter.length === 1, 'artifact set changed during authentication');
  validArtifact(artifactAfter[0]);
  insist(
    isDeepStrictEqual(artifact, artifactAfter[0]),
    'artifact metadata changed during authentication',
  );
  return {
    evidence,
    provenance: {
      mode: binding.mode,
      repository: REPOSITORY,
      branch: binding.branch,
      pullRequestNumber: binding.pullRequestNumber,
      runId: run.id,
      runAttempt: run.run_attempt,
      artifactId: artifact.id,
      archiveSha256: binding.archiveSha256,
      summarySha256: binding.summarySha256,
      capturedAt: new Date(now).toISOString(),
      sourceHead: source.head,
      sourceTree: source.tree,
    },
  };
}
module.exports = { WORKFLOW, ARTIFACT, JOBS, validateBinding, summaryFromArchive, verifySourceCi };
