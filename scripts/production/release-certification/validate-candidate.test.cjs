'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const core = require('./validate-candidate.cjs');

const passCases = (ids) =>
  ids.map((id) => ({ id, assertions: 3, failures: 0, skipped: 0, attempts: 1 }));

/** All evidence here is synthetic. Ephemeral keys never leave this temporary
 * fixture; no fixture is written to the repository or used as release proof. */
async function fixture(t, options = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hsm-r38-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const root = path.join(directory, 'bundle');
  fs.mkdirSync(root);
  const trustPath = path.join(directory, 'operator-trust.json');
  const now = options.now ?? Date.now();
  const iso = (offset = 0) => new Date(now + offset).toISOString();
  const policy = await core.ciPolicy();
  const sourceSha = 'a'.repeat(40);
  const treeSha = 'b'.repeat(40);
  const artifacts = new Map();
  const payloads = new Map();
  const privateKeys = new Map();
  function put(kind, name, value, format = 'json') {
    const filename = `artifacts/${name}`;
    artifacts.set(filename, {
      kind,
      bytes: format === 'json' ? Buffer.from(core.canonical(value)) : Buffer.from(value),
      format,
    });
    return filename;
  }
  const roles = [...new Set(Object.values(core.REQUIRED).flat())];
  const keys = roles.map((role) => {
    const pair = crypto.generateKeyPairSync('ed25519');
    const id = `synthetic-${role}`;
    privateKeys.set(id, pair.privateKey);
    return {
      id,
      publicKeyPem: pair.publicKey.export({ type: 'spki', format: 'pem' }),
      roles: [role],
      notBefore: iso(-3600000),
      notAfter: iso(3600000),
    };
  });
  const images = {};
  const buildImages = {};
  for (const kind of ['api', 'migrator', 'web', 'storage']) {
    const filename = put('build', `${kind}-manifest.json`, {
      schemaVersion: 2,
      mediaType: 'application/vnd.oci.image.manifest.v1+json',
      config: {
        mediaType: 'application/vnd.oci.image.config.v1+json',
        digest: `sha256:${core.hash(`synthetic-${kind}`)}`,
        size: 10,
      },
      layers: [],
      annotations: { synthetic: 'unit-test-only', kind },
    });
    images[kind] =
      `registry.example.test/hsm/${kind}@sha256:${core.hash(artifacts.get(filename).bytes)}`;
    buildImages[kind] = {
      manifest: filename,
      sourceSha,
      treeSha,
      builderId: 'synthetic-protected-builder',
    };
  }
  const inputs = Object.fromEntries(
    ['schema', 'config', 'contract'].map((kind) => [
      kind,
      put('build', `${kind}-input.json`, { synthetic: true, kind }),
    ]),
  );
  const identity = {
    sourceSha,
    treeSha,
    g3SourceSha: 'c'.repeat(40),
    g3TreeSha: 'd'.repeat(40),
    images,
    schemaSha256: core.hash(artifacts.get(inputs.schema).bytes),
    configSha256: core.hash(artifacts.get(inputs.config).bytes),
    contractSha256: core.hash(artifacts.get(inputs.contract).bytes),
    target: {
      projectId: 'synthetic-project',
      environmentId: 'synthetic-environment',
      apiServiceId: 'synthetic-api',
      webProjectId: 'synthetic-web',
      apiOrigin: 'https://api.example.test',
      webOrigin: 'https://web.example.test',
    },
  };
  const browserCases = ['admin', 'provider', 'customer'].flatMap((role) =>
    ['ar', 'en'].map((locale) => ({
      id: `${role}-${locale}`,
      role,
      locale,
      direction: locale === 'ar' ? 'rtl' : 'ltr',
      engine: 'chromium',
      width: 375,
      zoom: 2,
      keyboard: true,
    })),
  );
  const holdDecisions = core.HOLD_IDS.map((id, index) => {
    const filename = put('scope', `scope-${id}.json`, {
      id,
      synthetic: true,
      decision: 'excluded and disabled',
    });
    return {
      id,
      capability:
        index === 0
          ? 'provider-payout'
          : index === 1
            ? 'customer-funds'
            : `held-capability-${index}`,
      disposition: 'EXCLUDED_DISABLED',
      decisionSha256: core.hash(artifacts.get(filename).bytes),
    };
  });
  const rollout = {
    topology: { mode: 'single-replica', apiReplicas: 1, trafficControllerId: null },
    windows: [{ weightPercent: 100, observationSeconds: 300 }],
    abort: { errorRateBps: 50, p95LatencyMs: 2000, failedRoleProbes: 0, observationSeconds: 60 },
    recoveryObjectives: { rpoSeconds: 300, rtoSeconds: 1800 },
    operatorId: 'synthetic-release-owner',
    migrationOperatorId: 'synthetic-migration-owner',
    previous: {
      sourceSha: '9'.repeat(40),
      apiImage: `registry.example.test/hsm/api@sha256:${'8'.repeat(64)}`,
      webImage: `registry.example.test/hsm/web@sha256:${'7'.repeat(64)}`,
      configSha256: core.hash('synthetic-previous-config'),
    },
  };
  const trust = {
    schemaVersion: 1,
    policyId: core.POLICY_ID,
    repository: core.REPOSITORY,
    identity,
    keys,
    maxAgeSeconds: 1800,
    browserCases,
    gateCases: {
      G3: [...policy.g3RequiredEvidence],
      R34: ['reconciliation-current-source'],
      R35: ['joint-current-source'],
      R36: Array.from({ length: 14 }, (_, index) => `REC-${String(index + 1).padStart(2, '0')}`),
      R37: ['hosted-role-lifecycle'],
    },
    scope: { enabledCapabilities: ['sandbox-subscriptions'], holdDecisions },
    rollout,
    requiredBranchChecks: [...policy.requiredBranchChecks],
  };
  const bindings = Object.entries(policy.requiredCheckPublishers).map(([context, app_id]) => ({
    context,
    app_id,
  }));
  const protectedBranch = {
    name: 'main',
    commit: { sha: sourceSha },
    protected: true,
    protection: {
      enabled: true,
      required_status_checks: { enforcement_level: 'everyone', checks: bindings },
    },
  };
  const protection = {
    required_status_checks: {
      strict: true,
      contexts: [...trust.requiredBranchChecks],
      checks: bindings,
    },
    enforce_admins: { enabled: true },
    required_pull_request_reviews: {
      required_approving_review_count: 0,
      dismiss_stale_reviews: true,
      bypass_pull_request_allowances: { users: [], teams: [], apps: [] },
    },
    required_conversation_resolution: { enabled: true },
    allow_force_pushes: { enabled: false },
    allow_deletions: { enabled: false },
  };
  const merge = {
    schemaVersion: 1,
    repository: core.REPOSITORY,
    capturedAt: iso(-2000),
    pullRequest: {
      number: 100,
      state: 'closed',
      merged: true,
      draft: false,
      merge_commit_sha: sourceSha,
      head: { sha: 'e'.repeat(40) },
      base: { ref: 'main', repo: { full_name: core.REPOSITORY } },
    },
    commit: { sha: sourceSha, tree: { sha: treeSha } },
    branch: protectedBranch,
    branchAfter: structuredClone(protectedBranch),
    protectionSnapshot: {
      schemaVersion: 1,
      repository: core.REPOSITORY,
      branch: 'main',
      startedAt: iso(-5000),
      capturedAt: iso(-2000),
      before: protectedBranch,
      after: structuredClone(protectedBranch),
      protection,
      protectionAfter: structuredClone(protection),
    },
    comparison: {
      status: 'ahead',
      behind_by: 0,
      base_commit: { sha: identity.g3SourceSha },
      merge_base_commit: { sha: identity.g3SourceSha },
    },
  };
  const mergePath = put('protected-merge', 'merge.json', merge);
  const snapshot = {
    schemaVersion: 1,
    repository: core.REPOSITORY,
    complete: true,
    capturedAt: iso(-2000),
    runs: [],
    runsAfter: [],
    details: {},
    codeScanning: [],
    codeScanningAfter: [],
  };
  const reports = [];
  const archives = [];
  let jobId = 2000;
  let artifactId = 10000;
  for (const [index, item] of policy.POLICY.entries()) {
    const run = {
      id: 1000 + index,
      path: item.path,
      run_attempt: 1,
      head_sha: sourceSha,
      event: 'push',
      head_branch: 'main',
      repository: { full_name: core.REPOSITORY },
      status: 'completed',
      conclusion: 'success',
      run_started_at: iso(-60000),
    };
    snapshot.runs.push(run);
    snapshot.runsAfter.push(structuredClone(run));
    const detail = {
      attempt: 1,
      complete: true,
      after: structuredClone(run),
      jobs: [],
      artifacts: [],
    };
    for (const name of item.jobs) {
      const job = {
        id: jobId++,
        name,
        run_id: run.id,
        run_attempt: 1,
        status: 'completed',
        conclusion: 'success',
      };
      detail.jobs.push(job);
      reports.push(
        put('ci', `ci-job-${job.id}.json`, {
          schemaVersion: 1,
          sourceSha,
          treeSha,
          runId: run.id,
          jobId: job.id,
          attempt: 1,
          cases: passCases([`synthetic-check-${job.id}`]),
        }),
      );
    }
    for (const name of item.artifacts) {
      const id = artifactId++;
      const archive = put(
        'ci',
        `archive-${id}.bin`,
        Buffer.from(`synthetic archive bytes for ${name}`),
        'binary',
      );
      detail.artifacts.push({
        id,
        name,
        expired: false,
        size_in_bytes: artifacts.get(archive).bytes.length,
        workflow_run: { id: run.id, head_sha: sourceSha },
        created_at: iso(-10000),
        expires_at: iso(86400000),
        digest: `sha256:${core.hash(artifacts.get(archive).bytes)}`,
      });
      archives.push({ artifactId: id, path: archive });
    }
    snapshot.details[run.id] = detail;
  }
  const codeql = {
    id: 4000,
    name: 'CodeQL',
    app: { id: 57789, slug: 'github-advanced-security' },
    head_sha: sourceSha,
    status: 'completed',
    conclusion: 'success',
    output: { annotations_count: 0 },
    completed_at: iso(-10000),
  };
  snapshot.codeScanning.push(codeql);
  snapshot.codeScanningAfter.push(structuredClone(codeql));
  const snapshotPath = put('ci', 'github-push-snapshot.json', snapshot);
  const financePolicy = put('G3', 'financial-policy.json', {
    synthetic: true,
    fullRefundEffect: 'SUSPEND_SUBSCRIPTION',
    currency: 'sek',
  });
  const paymentPath = put('G3', 'stripe-payment.json', {
    object: 'payment_intent',
    id: 'pi_synthetic',
    livemode: false,
    status: 'succeeded',
    amount_received: 1000,
    currency: 'sek',
  });
  const refundPath = put('G3', 'stripe-refund.json', {
    object: 'refund',
    id: 're_synthetic',
    livemode: false,
    status: 'succeeded',
    payment_intent: 'pi_synthetic',
    amount: 1000,
    currency: 'sek',
  });
  const eventPath = put('G3', 'stripe-event.json', {
    object: 'event',
    id: 'evt_synthetic',
    type: 'refund.updated',
    livemode: false,
    data: {
      object: {
        object: 'refund',
        id: 're_synthetic',
        status: 'succeeded',
        payment_intent: 'pi_synthetic',
        amount: 1000,
        currency: 'sek',
      },
    },
  });
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
    'base64',
  );
  const matrix = browserCases.map((item) => ({
    case: item,
    assertions: 4,
    failures: 0,
    skipped: 0,
    attempts: 1,
    screenshot: put('R37', `${item.id}.png`, png, 'binary'),
  }));
  const browserPath = put('R37', 'browser.json', { schemaVersion: 1, sourceSha, treeSha, matrix });
  const measurements = {
    G3: {
      financialPolicySha256: core.hash(artifacts.get(financePolicy).bytes),
      fullRefundEffect: 'SUSPEND_SUBSCRIPTION',
      stripePaymentIntent: paymentPath,
      stripeRefund: refundPath,
      stripeEvent: eventPath,
    },
    R34: {
      currencies: [{ currency: 'SEK', debitMinor: '1000', creditMinor: '1000' }],
      unresolvedCases: 0,
      duplicateMoneyEffects: 0,
    },
    R35: { openCriticalFindings: 0, openHighFindings: 0, unresolvedTechnicalBlockers: 0 },
    R36: {
      sourceResourceIds: ['source-db', 'source-redis', 'source-storage'],
      restoreResourceIds: ['restore-db', 'restore-redis', 'restore-storage'],
      originalContentSha256: core.hash('synthetic-restored-content'),
      restoredContentSha256: core.hash('synthetic-restored-content'),
      rpoSeconds: 100,
      rtoSeconds: 200,
      realProviderEgressCount: 0,
    },
    R37: {
      apiSourceSha: sourceSha,
      webSourceSha: sourceSha,
      configSha256: identity.configSha256,
      target: identity.target,
      browserReport: browserPath,
      disabledCapabilities: [
        ...holdDecisions.map((hold) => hold.capability),
        'live-money',
        'provider-payout',
        'customer-funds',
      ],
    },
  };
  const gateReports = {};
  for (const kind of ['G3', 'R34', 'R35', 'R36', 'R37'])
    gateReports[kind] = put(kind, `${kind}-report.json`, {
      schemaVersion: 1,
      sourceSha,
      treeSha,
      cases: passCases(trust.gateCases[kind]),
      measurements: measurements[kind],
    });
  const rollbackPath = put('rollback', 'rollback.json', {
    schemaVersion: 1,
    sourceSha,
    treeSha,
    forwardSchemaSha256: identity.schemaSha256,
    previous: rollout.previous,
    cases: passCases([
      'customer-session',
      'provider-session',
      'admin-session',
      'private-evidence',
      'idempotent-replay',
      'financial-history',
    ]),
    oldMigratorInvocations: 0,
    lostFinancialRows: 0,
    reopenedPrivateEvidence: 0,
    realProviderEgressCount: 0,
  });
  put('operations', 'operations-approval.json', { synthetic: true, rollout });
  const data = {
    'protected-merge': { report: mergePath },
    ci: { snapshot: snapshotPath, reports, archives, historicalPremerge: null },
    build: { images: buildImages, inputs },
    ...Object.fromEntries(Object.entries(gateReports).map(([kind, report]) => [kind, { report }])),
    scope: { scope: trust.scope },
    rollback: { report: rollbackPath },
    operations: { rollout },
  };
  const candidate = {
    schemaVersion: 1,
    policyId: core.POLICY_ID,
    repository: core.REPOSITORY,
    identity: structuredClone(identity),
    flags: { liveMoney: false, payouts: false, customerFunds: false },
    ciPolicySha256: policy.sha256,
    scopeSha256: '',
    rolloutSha256: '',
    browserMatrixSha256: '',
    gateCasesSha256: '',
    evidence: {},
  };
  function signAll() {
    candidate.scopeSha256 = core.hash(core.canonical(trust.scope));
    candidate.rolloutSha256 = core.hash(core.canonical(trust.rollout));
    candidate.browserMatrixSha256 = core.hash(core.canonical(trust.browserCases));
    candidate.gateCasesSha256 = core.hash(core.canonical(trust.gateCases));
    const { evidence, ...binding } = candidate;
    void evidence;
    const bindingSha256 = core.hash(core.canonical(binding));
    for (const kind of Object.keys(core.REQUIRED)) {
      const previous = payloads.get(kind);
      const payload = {
        schemaVersion: 1,
        kind,
        bindingSha256,
        issuedAt: previous?.issuedAt ?? iso(-5000),
        expiresAt: previous?.expiresAt ?? iso(1790000),
        artifacts: [...artifacts.entries()]
          .filter(([, file]) => file.kind === kind)
          .map(([filename, file]) => ({
            path: filename,
            sha256: core.hash(file.bytes),
            size: file.bytes.length,
            format: file.format,
          })),
        data: previous?.data ?? data[kind],
      };
      payloads.set(kind, payload);
      const body = Buffer.from(core.canonical(payload));
      const envelope = {
        payloadType: core.PAYLOAD_TYPE,
        payload: body.toString('base64'),
        signatures: core.REQUIRED[kind].map((role) => {
          const key = trust.keys.find((item) => item.roles.includes(role));
          return {
            keyid: key.id,
            sig: crypto.sign(null, core.pae(body), privateKeys.get(key.id)).toString('base64'),
          };
        }),
      };
      const bytes = Buffer.from(core.canonical(envelope));
      const name = `evidence/${kind}.json`;
      fs.mkdirSync(path.join(root, 'evidence'), { recursive: true });
      fs.writeFileSync(path.join(root, name), bytes);
      candidate.evidence[kind] = { path: name, sha256: core.hash(bytes) };
    }
    fs.mkdirSync(path.join(root, 'artifacts'), { recursive: true });
    for (const [filename, file] of artifacts)
      fs.writeFileSync(path.join(root, filename), file.bytes);
    writeCandidate();
    writeTrust();
  }
  function writeCandidate() {
    fs.writeFileSync(path.join(root, 'candidate.json'), core.canonical(candidate));
  }
  function writeTrust() {
    fs.writeFileSync(trustPath, core.canonical(trust));
  }
  function editJson(filename, fn) {
    const file = artifacts.get(filename);
    const value = JSON.parse(file.bytes);
    fn(value);
    file.bytes = Buffer.from(core.canonical(value));
    signAll();
  }
  function editEnvelope(kind, fn) {
    const name = candidate.evidence[kind].path;
    const value = JSON.parse(fs.readFileSync(path.join(root, name)));
    fn(value);
    const bytes = Buffer.from(core.canonical(value));
    fs.writeFileSync(path.join(root, name), bytes);
    candidate.evidence[kind].sha256 = core.hash(bytes);
    writeCandidate();
  }
  signAll();
  const acceptedG3 = {
    decision: 'ACCEPTED',
    frozenBaseSha: identity.g3SourceSha,
    frozenTreeSha: identity.g3TreeSha,
    publication: {
      state: 'MERGED',
      verifiedMerge: true,
      acceptanceRecordCommitSha: 'f'.repeat(40),
    },
    mandatoryEvidence: policy.g3RequiredEvidence.map((id) => ({
      id,
      status: 'PASS',
      sourceSha: identity.g3SourceSha,
      treeSha: identity.g3TreeSha,
    })),
  };
  return {
    directory,
    root,
    trustPath,
    now,
    identity,
    candidate,
    trust,
    artifacts,
    payloads,
    privateKeys,
    policy,
    reports,
    archives,
    snapshotPath,
    mergePath,
    gateReports,
    rollbackPath,
    browserPath,
    acceptedG3,
    iso,
    signAll,
    writeCandidate,
    writeTrust,
    editJson,
    editEnvelope,
    validate: () => core.validateCandidate({ root, trustPath, now }),
  };
}

if (require.main === module) {
  test('independent trust cannot weaken the repository-required branch checks', async (t) => {
    const f = await fixture(t);
    f.trust.requiredBranchChecks = ['CI gate', 'CodeQL'];
    f.writeTrust();
    await assert.rejects(() => f.validate(), /BRANCH_POLICY_INVALID/u);
  });
  test('valid independently signed byte bundle remains offline and never authorizes production', async (t) => {
    const f = await fixture(t);
    const context = await f.validate();
    const result = core.summary(context);
    assert.equal(result.status, 'SIGNED_BYTES_VALIDATED_OFFLINE');
    assert.equal(result.productionDecision, 'NO_GO');
    assert.equal(result.deploymentAuthorized, false);
    assert.equal(context.evidence.size, 11);
  });
  test('rejects source and target identity different from independent trust', async (t) => {
    const f = await fixture(t);
    f.candidate.identity.sourceSha = '1'.repeat(40);
    f.writeCandidate();
    await assert.rejects(f.validate, /INDEPENDENT_TARGET_MISMATCH/u);
  });
  test('rejects mutable images even when signer identity agrees', async (t) => {
    const f = await fixture(t);
    f.candidate.identity.images.api = 'registry.example.test/hsm/api:latest';
    f.trust.identity.images.api = f.candidate.identity.images.api;
    f.signAll();
    await assert.rejects(f.validate, /IMMUTABLE_IMAGE_REQUIRED/u);
  });
  test('rejects missing independently mandatory gate', async (t) => {
    const f = await fixture(t);
    delete f.candidate.evidence.R36;
    f.writeCandidate();
    await assert.rejects(f.validate, /REQUIRED_GATE_MISSING/u);
  });
  test('rejects arbitrary status PASS and verified true without signed provenance', async (t) => {
    const f = await fixture(t);
    const name = f.candidate.evidence.G3.path;
    const forged = Buffer.from('{"status":"PASS","verified":true}');
    fs.writeFileSync(path.join(f.root, name), forged);
    f.candidate.evidence.G3.sha256 = core.hash(forged);
    f.writeCandidate();
    await assert.rejects(f.validate, /SHAPE_INVALID/u);
  });
  test('rejects changed signature bytes even with refreshed envelope checksum', async (t) => {
    const f = await fixture(t);
    f.editEnvelope('ci', (envelope) => {
      envelope.signatures[0].sig = Buffer.alloc(64).toString('base64');
    });
    await assert.rejects(f.validate, /SIGNATURE_INVALID/u);
  });
  test('requires two independently trusted signers for financial acceptance', async (t) => {
    const f = await fixture(t);
    f.editEnvelope('G3', (envelope) => envelope.signatures.pop());
    await assert.rejects(f.validate, /INDEPENDENT_APPROVAL_MISSING/u);
  });
  for (const kind of ['G3', 'R35', 'R37']) {
    test(`${kind} matches independent signer roles regardless of signature order`, async (t) => {
      const f = await fixture(t);
      const [firstRole, secondRole] = core.REQUIRED[kind];
      const dualRoleKey = f.trust.keys.find((key) => key.roles.includes(secondRole));
      dualRoleKey.roles.push(firstRole);
      f.writeTrust();
      await f.validate();
      f.editEnvelope(kind, (envelope) => envelope.signatures.reverse());
      const result = core.summary(await f.validate());
      assert.equal(result.productionDecision, 'NO_GO');
      assert.equal(result.deploymentAuthorized, false);
    });
    test(`${kind} never counts one dual-role signer as two independent approvals`, async (t) => {
      const f = await fixture(t);
      const [firstRole, secondRole] = core.REQUIRED[kind];
      const dualRoleKey = f.trust.keys.find((key) => key.roles.includes(secondRole));
      dualRoleKey.roles.push(firstRole);
      f.writeTrust();
      f.editEnvelope(kind, (envelope) => {
        envelope.signatures = envelope.signatures.filter(
          (signature) => signature.keyid === dualRoleKey.id,
        );
      });
      await assert.rejects(f.validate, /INDEPENDENT_APPROVAL_MISSING/u);
    });
  }
  test('does not count the same public key material under two identities', async (t) => {
    const f = await fixture(t);
    f.trust.keys[1].publicKeyPem = f.trust.keys[0].publicKeyPem;
    f.writeTrust();
    await assert.rejects(f.validate, /TRUST_KEY_MATERIAL_DUPLICATED/u);
  });
  test('refuses trust bundled with evidence', async (t) => {
    const f = await fixture(t);
    const embedded = path.join(f.root, 'trust.json');
    fs.copyFileSync(f.trustPath, embedded);
    await assert.rejects(
      () => core.validateCandidate({ root: f.root, trustPath: embedded, now: f.now }),
      /TRUST_MUST_BE_INDEPENDENT/u,
    );
  });
  test('rejects stale signed observations and expired public keys', async (t) => {
    const f = await fixture(t);
    f.payloads.get('R36').issuedAt = f.iso(-1801000);
    f.signAll();
    await assert.rejects(f.validate, /EVIDENCE_STALE/u);
    f.payloads.get('R36').issuedAt = f.iso(-5000);
    f.signAll();
    f.trust.keys[0].notAfter = f.iso(-1);
    f.writeTrust();
    await assert.rejects(f.validate, /TRUST_KEY_EXPIRED/u);
  });
  test('checks actual artifact bytes rather than accepting a declared digest', async (t) => {
    const f = await fixture(t);
    fs.appendFileSync(path.join(f.root, f.reports[0]), ' ');
    await assert.rejects(f.validate, /ARTIFACT_DIGEST_MISMATCH/u);
  });
  test('rejects unknown policy and changed CI policy authority', async (t) => {
    const f = await fixture(t);
    f.candidate.policyId = 'accept-anything';
    f.writeCandidate();
    await assert.rejects(f.validate, /UNKNOWN_POLICY/u);
    f.candidate.policyId = core.POLICY_ID;
    f.candidate.ciPolicySha256 = '1'.repeat(64);
    f.writeCandidate();
    await assert.rejects(f.validate, /UNKNOWN_CI_POLICY/u);
  });
  test('rejects every live-money switch and dropped R16/R18 hold', async (t) => {
    const f = await fixture(t);
    f.candidate.flags.payouts = true;
    f.writeCandidate();
    await assert.rejects(f.validate, /LIVE_FLAGS_FORBIDDEN/u);
    f.candidate.flags.payouts = false;
    f.trust.scope.holdDecisions.pop();
    f.signAll();
    await assert.rejects(f.validate, /R16_R18_HOLD_DROPPED/u);
  });
  test('rejects missing role/language case and invalid target origin', async (t) => {
    const f = await fixture(t);
    f.trust.browserCases[0].role = 'customer';
    f.signAll();
    await assert.rejects(f.validate, /BROWSER_ROLE_LANGUAGE_MISSING/u);
    f.trust.browserCases[0].role = 'admin';
    f.trust.identity.target.apiOrigin = 'http://localhost:3000';
    f.writeTrust();
    await assert.rejects(f.validate, /TARGET_ORIGIN_INVALID/u);
  });
  test('rejects traversal, symlinked artifacts and symlinked parent directories', async (t) => {
    const f = await fixture(t);
    f.candidate.evidence.ci.path = 'evidence/../../secret.json';
    f.writeCandidate();
    await assert.rejects(f.validate, /ARTIFACT_PATH_INVALID/u);
    f.candidate.evidence.ci.path = 'evidence/ci.json';
    f.writeCandidate();
    const file = path.join(f.root, f.reports[0]);
    const outside = path.join(f.directory, 'outside.json');
    fs.renameSync(file, outside);
    fs.symlinkSync(outside, file);
    await assert.rejects(f.validate, /SYMLINK_REFUSED/u);
    fs.unlinkSync(file);
    fs.renameSync(outside, file);
    const artifacts = path.join(f.root, 'artifacts');
    const moved = path.join(f.directory, 'moved');
    fs.renameSync(artifacts, moved);
    fs.symlinkSync(moved, artifacts, 'dir');
    await assert.rejects(f.validate, /SYMLINK_REFUSED/u);
  });
  test('rejects hard-linked files and partial publication markers', async (t) => {
    const f = await fixture(t);
    fs.linkSync(path.join(f.root, f.reports[0]), path.join(f.directory, 'duplicate.json'));
    await assert.rejects(f.validate, /FILE_IDENTITY_INVALID/u);
    fs.unlinkSync(path.join(f.directory, 'duplicate.json'));
    fs.symlinkSync(path.join(f.directory, 'absent'), path.join(f.root, 'INCOMPLETE'));
    await assert.rejects(f.validate, /PUBLICATION_INCOMPLETE/u);
  });
  test('CLI argument failures print only a bounded error code', () => {
    const child = spawnSync(
      process.execPath,
      [path.join(__dirname, 'validate-candidate.cjs'), '--trust', 'do-not-echo-this-value'],
      { encoding: 'utf8' },
    );
    assert.equal(child.status, 1);
    assert.equal(child.stderr.trim(), 'R38_CLI_ARGUMENTS_INVALID');
    assert.equal(child.stdout, '');
  });
}

module.exports = { fixture, passCases };
