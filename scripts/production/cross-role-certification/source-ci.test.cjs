'use strict';
// Unit protocol fixtures only: no live GitHub request or lifecycle execution.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { generateKeyPairSync, sign } = require('node:crypto');
const os = require('node:os');
const path = require('node:path');
const { sha256, verifyEvidence } = require('./verify-evidence.cjs');
const { evidence } = require('./evidence-fixture.cjs');
const {
  WORKFLOW,
  ARTIFACT,
  JOBS,
  validateBinding,
  summaryFromArchive,
  verifySourceCi,
} = require('./source-ci.cjs');
const { authorizeHosted, canonical } = require('./run.cjs');

function zip(members, { zip64 = false } = {}) {
  const result = spawnSync(
    process.platform === 'win32' ? 'python' : 'python3',
    [
      '-I',
      '-c',
      `
import io, json, sys, zipfile
value = json.load(sys.stdin)
output = io.BytesIO()
with zipfile.ZipFile(output, 'w', zipfile.ZIP_DEFLATED) as archive:
    for member in value['members']:
        info = zipfile.ZipInfo(member['name'])
        info.compress_type = zipfile.ZIP_DEFLATED
        info.external_attr = member.get('mode', 0o100600) << 16
        with archive.open(info, 'w', force_zip64=value['zip64']) as stream:
            stream.write(member['text'].encode())
sys.stdout.buffer.write(output.getvalue())
`,
    ],
    { input: JSON.stringify({ members, zip64 }), maxBuffer: 4 * 1024 * 1024, windowsHide: true },
  );
  assert.equal(result.status, 0, 'test archive writer needs Python 3');
  return result.stdout;
}
const makeArchive = (bytes) => zip([{ name: 'summary.json', text: bytes.toString('utf8') }]);
function inputs() {
  const summaryBytes = Buffer.from(JSON.stringify(evidence()));
  const archiveBytes = makeArchive(summaryBytes);
  const binding = {
    mode: 'PROTECTED_MERGE_PUSH',
    branch: 'develop',
    pullRequestNumber: 290,
    runId: 70,
    runAttempt: 1,
    artifactId: 80,
    archiveSha256: sha256(archiveBytes),
    summarySha256: sha256(summaryBytes),
  };
  const source = evidence().source;
  const run = {
    id: 70,
    run_attempt: 1,
    workflow_id: 10,
    check_suite_id: 40,
    path: WORKFLOW,
    event: 'push',
    head_sha: source.head,
    head_branch: 'develop',
    repository: { id: 12345, full_name: 'baraabd/homeservicemarketplace' },
    head_repository: { id: 12345, full_name: 'baraabd/homeservicemarketplace' },
    status: 'completed',
    conclusion: 'success',
    run_started_at: '2026-12-11T11:01:00Z',
    updated_at: '2026-12-11T11:40:03Z',
  };
  const state = {
    branch: { name: 'develop', protected: true, commit: { sha: source.head } },
    pr: {
      number: 290,
      state: 'closed',
      merged: true,
      draft: false,
      merge_commit_sha: source.head,
      merged_at: '2026-12-11T11:00:00Z',
      base: { ref: 'develop', repo: { full_name: 'baraabd/homeservicemarketplace' } },
    },
    commit: { sha: source.head, tree: { sha: source.tree } },
    workflow: { id: 10, path: WORKFLOW, state: 'active' },
    runs: [run],
    detail: structuredClone(run),
    jobs: Object.entries(JOBS).map(([name, steps], index) => ({
      id: 50 + index,
      run_id: 70,
      run_attempt: 1,
      head_sha: source.head,
      name,
      status: 'completed',
      conclusion: 'success',
      started_at: '2026-12-11T11:01:01Z',
      completed_at: '2026-12-11T11:40:02Z',
      steps: steps.map((name) => ({ name, status: 'completed', conclusion: 'success' })),
      check_run_url: `https://api.github.com/repos/baraabd/homeservicemarketplace/check-runs/${90 + index}`,
    })),
    artifacts: [
      {
        id: 80,
        name: ARTIFACT,
        expired: false,
        size_in_bytes: archiveBytes.length,
        digest: 'sha256:' + binding.archiveSha256,
        workflow_run: {
          id: 70,
          head_sha: source.head,
          head_branch: 'develop',
          repository_id: 12345,
          head_repository_id: 12345,
        },
        created_at: '2026-12-11T11:40:01Z',
        expires_at: '2026-12-25T11:40:01Z',
      },
    ],
  };
  state.checks = state.jobs.map((job, index) => ({
    id: 90 + index,
    name: job.name,
    head_sha: source.head,
    status: 'completed',
    conclusion: 'success',
    app: { id: 15368, slug: 'github-actions' },
    check_suite: { id: 40 },
  }));
  const requests = [];
  const fetchImpl = async (url, options) => {
    requests.push({ url, options });
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Authorization, 'Bearer unit-read-only');
    const parsed = new URL(url);
    assert.equal(parsed.origin, 'https://api.github.com');
    assert(parsed.pathname.startsWith('/repos/baraabd/homeservicemarketplace/'));
    const route = parsed.pathname.slice('/repos/baraabd/homeservicemarketplace/'.length);
    const data =
      route === 'branches/develop'
        ? state.branch
        : route === 'pulls/290'
          ? state.pr
          : route === `commits/${state.branch.commit.sha}/pulls`
            ? [state.pr]
            : route.startsWith('git/commits/')
              ? state.commit
              : route === 'actions/workflows/10'
                ? state.workflow
                : route === 'actions/workflows/joined-lifecycle-certification.yml/runs'
                  ? { total_count: state.runs.length, workflow_runs: state.runs }
                  : route === 'actions/runs/70'
                    ? state.detail
                    : route === 'actions/runs/70/attempts/1/jobs'
                      ? { total_count: state.jobs.length, jobs: state.jobs }
                      : route === 'actions/runs/70/artifacts'
                        ? { total_count: state.artifacts.length, artifacts: state.artifacts }
                        : route.startsWith('check-runs/')
                          ? state.checks.find((value) => value.id === Number(route.slice(11)))
                          : undefined;
    assert(data, 'unexpected test GitHub route');
    return new Response(JSON.stringify(data), { status: 200 });
  };
  return {
    binding,
    source,
    summaryBytes,
    archiveBytes,
    state,
    requests,
    token: 'unit-read-only',
    fetchImpl,
    now: Date.parse('2026-12-11T12:00:00Z'),
  };
}

test('source prerequisite authenticates only the current protected merge and retained exact archive', async () => {
  const input = inputs();
  const result = await verifySourceCi(input);
  assert.equal(result.provenance.runId, 70);
  assert.equal(result.provenance.runAttempt, 1);
  assert.equal(result.provenance.summarySha256, sha256(input.summaryBytes));
  assert.deepEqual(result.evidence.source, input.source);
  assert.equal(
    input.requests.filter(({ url }) => new URL(url).pathname.includes('/check-runs/')).length,
    3,
  );
  assert.equal(
    input.requests.filter(({ url }) => new URL(url).pathname.endsWith('/branches/develop')).length,
    2,
  );
  assert(!JSON.stringify(result.provenance).includes(input.token));
});

test('a file-supplied PR identifier is compared with discovered associations before any detail request', async () => {
  const input = inputs();
  input.binding.pullRequestNumber = 987654321;
  await assert.rejects(() => verifySourceCi(input), /real merged PR associated/u);
  assert(input.requests.length > 0);
  assert(input.requests.every(({ url }) => !url.includes('987654321')));
});

test('a file-supplied source hash never leaves the process when the protected branch differs', async () => {
  const input = inputs();
  const alteredHead = 'c'.repeat(40);
  input.summaryBytes = Buffer.from(
    input.summaryBytes.toString('utf8').replaceAll(input.source.head, alteredHead),
  );
  input.source = JSON.parse(input.summaryBytes.toString('utf8')).source;
  input.archiveBytes = makeArchive(input.summaryBytes);
  input.binding.summarySha256 = sha256(input.summaryBytes);
  input.binding.archiveSha256 = sha256(input.archiveBytes);
  await assert.rejects(() => verifySourceCi(input), /protected branch/u);
  assert.equal(input.requests.length, 1);
  assert(input.requests.every(({ url }) => !url.includes(alteredHead)));
});

test('associated PR discovery exhausts pages before selecting the signed local binding', async () => {
  const input = inputs();
  const original = input.fetchImpl;
  let associationPages = 0;
  input.fetchImpl = async (url, options) => {
    if (new URL(url).pathname.endsWith('/pulls')) {
      associationPages += 1;
      const page = Number(new URL(url).searchParams.get('page'));
      assert.equal(page, associationPages);
      return new Response(
        JSON.stringify(
          page === 1
            ? Array.from({ length: 100 }, (_, index) => ({ number: index + 1000 }))
            : [input.state.pr],
        ),
        { status: 200 },
      );
    }
    return original(url, options);
  };
  await verifySourceCi(input);
  assert.equal(associationPages, 2);
});

test('ambiguous associated PR identities cannot choose a detail request', async () => {
  const input = inputs();
  const original = input.fetchImpl;
  input.fetchImpl = async (url, options) =>
    new URL(url).pathname.endsWith('/pulls')
      ? new Response(JSON.stringify([input.state.pr, input.state.pr]), { status: 200 })
      : original(url, options);
  await assert.rejects(() => verifySourceCi(input), /real merged PR associated/u);
  assert(input.requests.every(({ url }) => !url.endsWith('/pulls/290')));
});

test('a fabricated internally consistent PASS still needs independent GitHub artifact authentication', async () => {
  const input = inputs();
  assert.equal(verifyEvidence(JSON.parse(input.summaryBytes)).valid, true);
  // An actually signed unit approval binds the fake bytes; it cannot change
  // the independently retrieved GitHub artifact metadata.
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const manifestBytes = Buffer.from(
    JSON.stringify({
      schemaVersion: 1,
      dataScope: 'DISPOSABLE_OWNED_TEST_ACCOUNTS',
      moneyScope: 'SANDBOX_SYNTHETIC_MANUAL_XTS',
      actualMailDelivery: true,
      privateInputDirectory: path.join(os.tmpdir(), 'r35-unit-authority'),
      source: input.source,
      sourceCi: input.binding,
      apiOrigin: 'https://api.example.invalid',
      webOrigin: 'https://web.example.invalid',
      credentialsSha256: '1'.repeat(64),
      authCookiePrefix: 'hsm_staging',
      webFiles: ['/index.html', '/assets/app.js'].map((path) => ({
        path,
        bytes: 10,
        sha256: '2'.repeat(64),
      })),
    }),
  );
  const payload = {
    schemaVersion: 1,
    scope: 'R35_HOSTED_ISOLATED_SYNTHETIC_LIFECYCLE',
    manifestSha256: sha256(manifestBytes),
    nonce: '3'.repeat(64),
    issuedAt: '2026-12-11T11:59:00Z',
    expiresAt: '2026-12-11T12:29:00Z',
  };
  const authorization = authorizeHosted({
    manifestBytes,
    approvalBytes: Buffer.from(
      JSON.stringify({
        payload,
        signature: sign(null, Buffer.from(canonical(payload)), privateKey).toString('base64'),
      }),
    ),
    keyBytes: publicKey.export({ type: 'spki', format: 'pem' }),
    trustedFingerprint: sha256(publicKey.export({ type: 'spki', format: 'der' })),
    source: input.source,
    now: input.now,
  });
  input.binding = authorization.manifest.sourceCi;
  input.state.artifacts[0].digest = 'sha256:' + '0'.repeat(64);
  await assert.rejects(() => verifySourceCi(input), /authentic GitHub artifact/u);
});
for (const [label, mutate, pattern] of [
  [
    'missing signed source binding',
    (i) => {
      delete i.binding;
    },
    /signed binding/u,
  ],
  [
    'unsupported source mode',
    (i) => {
      i.binding.mode = 'OPEN_PR';
    },
    /signed binding/u,
  ],
  [
    'wrong signed summary bytes',
    (i) => {
      i.summaryBytes = Buffer.concat([i.summaryBytes, Buffer.from('\n')]);
    },
    /summary bytes/u,
  ],
  [
    'wrong signed archive bytes',
    (i) => {
      i.archiveBytes = Buffer.concat([i.archiveBytes, Buffer.from('\n')]);
    },
    /archive bytes/u,
  ],
  [
    'missing read-only credentials',
    (i) => {
      delete i.token;
    },
    /authentication/u,
  ],
  [
    'unprotected source',
    (i) => {
      i.state.branch.protected = false;
    },
    /protected branch/u,
  ],
  [
    'branch moved',
    (i) => {
      i.state.branch.commit.sha = 'c'.repeat(40);
    },
    /protected branch/u,
  ],
  [
    'wrong commit tree',
    (i) => {
      i.state.commit.tree.sha = 'c'.repeat(40);
    },
    /commit tree/u,
  ],
  [
    'open PR as source acceptance',
    (i) => {
      i.state.pr.state = 'open';
      i.state.pr.merged = false;
    },
    /real merged PR/u,
  ],
  [
    'wrong merge identity',
    (i) => {
      i.state.pr.merge_commit_sha = 'c'.repeat(40);
    },
    /real merged PR/u,
  ],
  [
    'another repository',
    (i) => {
      i.state.runs[0].repository.full_name = 'attacker/other';
    },
    /provenance/u,
  ],
  [
    'wrong head repository',
    (i) => {
      i.state.runs[0].head_repository.id = 98765;
    },
    /provenance/u,
  ],
  [
    'premerge PR run',
    (i) => {
      i.state.runs[0].event = 'pull_request';
    },
    /provenance/u,
  ],
  [
    'manual dispatch instead of accepted push',
    (i) => {
      i.state.runs[0].event = 'workflow_dispatch';
    },
    /provenance/u,
  ],
  [
    'wrong workflow path',
    (i) => {
      i.state.runs[0].path = '.github/workflows/other.yml';
    },
    /inventory/u,
  ],
  [
    'failed run',
    (i) => {
      i.state.runs[0].conclusion = 'failure';
    },
    /did not succeed/u,
  ],
  [
    'newer failure hidden by older pass',
    (i) => {
      i.state.runs.push({ ...i.state.runs[0], id: 71, conclusion: 'failure' });
    },
    /latest workflow/u,
  ],
  [
    'newer run attempt hidden by old pass',
    (i) => {
      i.state.runs[0].run_attempt = 2;
      i.state.runs[0].conclusion = 'failure';
    },
    /latest workflow/u,
  ],
  [
    'latest attempt changed in detail',
    (i) => {
      i.state.detail.run_attempt = 2;
    },
    /latest workflow/u,
  ],
  [
    'disabled workflow',
    (i) => {
      i.state.workflow.state = 'disabled_manually';
    },
    /active workflow/u,
  ],
  [
    'missing job',
    (i) => {
      i.state.jobs.pop();
    },
    /exact R35 jobs/u,
  ],
  [
    'duplicate job',
    (i) => {
      i.state.jobs[1].name = i.state.jobs[0].name;
    },
    /exact R35 jobs/u,
  ],
  [
    'skipped job',
    (i) => {
      i.state.jobs[0].conclusion = 'skipped';
    },
    /job is/u,
  ],
  [
    'job from earlier attempt',
    (i) => {
      i.state.jobs[0].run_attempt = 2;
    },
    /another attempt/u,
  ],
  [
    'skipped execution step',
    (i) => {
      i.state.jobs[2].steps[0].conclusion = 'skipped';
    },
    /steps/u,
  ],
  [
    'omitted evidence validation step',
    (i) => {
      i.state.jobs[2].steps.splice(1, 1);
    },
    /steps/u,
  ],
  [
    'forged Actions publisher',
    (i) => {
      i.state.checks[0].app.id = 123;
    },
    /official GitHub Actions/u,
  ],
  [
    'wrong check suite',
    (i) => {
      i.state.checks[0].check_suite.id = 41;
    },
    /official GitHub Actions/u,
  ],
  [
    'unsafe check URL',
    (i) => {
      i.state.jobs[0].check_run_url = 'https://attacker.invalid/collect';
    },
    /fixed-repository check/u,
  ],
  [
    'expired artifact',
    (i) => {
      i.state.artifacts[0].expired = true;
    },
    /authentic GitHub artifact/u,
  ],
  [
    'missing archive digest',
    (i) => {
      delete i.state.artifacts[0].digest;
    },
    /authentic GitHub artifact/u,
  ],
  [
    'wrong artifact source',
    (i) => {
      i.state.artifacts[0].workflow_run.head_sha = 'c'.repeat(40);
    },
    /authentic GitHub artifact/u,
  ],
  [
    'artifact from prior attempt',
    (i) => {
      i.state.artifacts[0].created_at = '2026-12-11T10:59:00Z';
    },
    /predates/u,
  ],
  [
    'ambiguous duplicate artifact',
    (i) => {
      i.state.artifacts.push(structuredClone(i.state.artifacts[0]));
    },
    /exactly one/u,
  ],
])
  test('source authentication rejects ' + label, async () => {
    const input = inputs();
    mutate(input);
    await assert.rejects(() => verifySourceCi(input), pattern);
  });

test('the exact consumed member must match the signed summary, even when the archive itself is signed', async () => {
  const input = inputs();
  input.archiveBytes = makeArchive(Buffer.from('{}'));
  input.binding.archiveSha256 = sha256(input.archiveBytes);
  await assert.rejects(() => verifySourceCi(input), /summary member differs/u);
});
test('source changes during final independent reads prevent hosted execution', async () => {
  const input = inputs();
  const original = input.fetchImpl;
  let branchReads = 0;
  input.fetchImpl = async (url, options) => {
    if (new URL(url).pathname.endsWith('/branches/develop') && ++branchReads === 2)
      input.state.branch.commit.sha = 'c'.repeat(40);
    return original(url, options);
  };
  await assert.rejects(() => verifySourceCi(input), /protected branch/u);
});
test('a newly started rerun during collection prevents an old pass from authorizing execution', async () => {
  const input = inputs();
  const original = input.fetchImpl;
  let reads = 0;
  input.fetchImpl = async (url, options) => {
    if (new URL(url).pathname.endsWith('/joined-lifecycle-certification.yml/runs') && ++reads === 2)
      input.state.runs[0].run_attempt = 2;
    return original(url, options);
  };
  await assert.rejects(() => verifySourceCi(input), /latest workflow/u);
});
test('pagination must be complete, not a plausible first page', async () => {
  const input = inputs();
  const original = input.fetchImpl;
  input.fetchImpl = async (url, options) => {
    const response = await original(url, options);
    if (new URL(url).pathname.endsWith('/joined-lifecycle-certification.yml/runs')) {
      const body = await response.json();
      body.total_count += 1;
      if (new URL(url).searchParams.get('page') === '2') body.workflow_runs = [];
      return new Response(JSON.stringify(body), { status: 200 });
    }
    return response;
  };
  await assert.rejects(() => verifySourceCi(input), /Incomplete/u);
});
test('HTTP failures never echo response bodies, request headers or credentials', async () => {
  const input = inputs();
  input.fetchImpl = async () => new Response('private response body', { status: 403 });
  await assert.rejects(
    () => verifySourceCi(input),
    (error) =>
      /GitHub read failed/u.test(error.message) && !/private|unit-read-only/u.test(error.message),
  );
});
test('GitHub metadata response size is bounded', async () => {
  const input = inputs();
  input.fetchImpl = async () => new Response('a'.repeat(8 * 1024 * 1024 + 1));
  await assert.rejects(() => verifySourceCi(input), /bounded metadata/u);
});
test('artifact reader supports the real Actions ZIP64 member format without extracting files', () => {
  const bytes = Buffer.from('{"unitOnly":true}');
  assert(
    summaryFromArchive(
      zip([{ name: 'summary.json', text: bytes.toString() }], { zip64: true }),
    ).equals(bytes),
  );
});
for (const [label, members] of [
  ['traversal', [{ name: '../summary.json', text: '{}' }]],
  ['symlink', [{ name: 'summary.json', text: 'secret', mode: 0o120777 }]],
  [
    'duplicate member',
    [
      { name: 'summary.json', text: '{}' },
      { name: 'summary.json', text: '{}' },
    ],
  ],
  [
    'extra file',
    [
      { name: 'summary.json', text: '{}' },
      { name: 'token.txt', text: 'unit-only' },
    ],
  ],
  ['oversized summary', [{ name: 'summary.json', text: 'a'.repeat(2 * 1024 * 1024 + 1) }]],
])
  test('artifact reader rejects ' + label, () =>
    assert.throws(() => summaryFromArchive(zip(members)), /bounded regular summary/u),
  );
test('artifact reader rejects corrupt ZIP bytes and checksum failures', () => {
  assert.throws(() => summaryFromArchive(Buffer.from('not a zip')), /bounded regular summary/u);
  const bytes = zip([{ name: 'summary.json', text: '{"unitOnly":true}' }]);
  const damaged = Buffer.from(bytes);
  damaged[30 + 'summary.json'.length + 2] ^= 0xff;
  assert.throws(() => summaryFromArchive(damaged), /bounded regular summary/u);
});
test('binding has no accepted arbitrary URL or policy mode', () => {
  const input = inputs();
  assert.throws(() => validateBinding({ ...input.binding, branch: '../other' }), /signed binding/u);
  assert.throws(
    () => validateBinding({ ...input.binding, runId: '70?token=unit' }),
    /signed binding/u,
  );
});
