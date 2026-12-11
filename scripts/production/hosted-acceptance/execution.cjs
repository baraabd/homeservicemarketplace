'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { setTimeout: delay } = require('node:timers/promises');
const { createPrivateKey, createPublicKey } = require('node:crypto');
const { performance } = require('node:perf_hooks');
const { NODE_VERSION } = require('../../runtime/toolchain.cjs');
const {
  ROOT,
  insist,
  exact,
  canonical,
  digest,
  timestamp,
  validateAuthorization,
  verifyEnvelope,
  verifyDeployment,
  keyFingerprint,
  readFile,
  readJson,
  requireReady,
  gateFingerprint,
} = require('./authorize-target.cjs');
const { CONNECTION_ALLOWANCE, validateSpec, createPinnedTransport } = require('./transport.cjs');
const {
  GAPS,
  summarize,
  statistics,
  appendObservation,
  signEvidence,
  verifyEvidence,
} = require('./verify-evidence.cjs');

function safeCode(error) {
  return /^R37_[A-Z0-9_]{2,100}$/u.test(error?.message) ? error.message : 'R37_PROTOCOL_FAILED';
}
function freeze(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}
function validateCredentials(credentials, authorization) {
  exact(credentials, ['customer', 'provider', 'admin'], 'CREDENTIALS');
  for (const [role, cookie] of Object.entries(credentials)) {
    insist(
      typeof cookie === 'string' &&
        cookie.length > 10 &&
        cookie.length <= 4096 &&
        /^[A-Za-z0-9_]+=[A-Za-z0-9_.~%-]+(?:; [A-Za-z0-9_]+=[A-Za-z0-9_.~%-]+)*$/u.test(cookie) &&
        digest(cookie) === authorization.workload.subjects[role].cookieSha256,
      'SYNTHETIC_SESSION_MISMATCH',
    );
    const names = cookie.split('; ').map((item) => item.split('=')[0]);
    const access = names.find((name) => name.endsWith('_at'));
    insist(
      names.length === 2 &&
        new Set(names).size === 2 &&
        access &&
        names.includes(`${access.slice(0, -3)}_csrf`),
      'ACCESS_AND_CSRF_COOKIE_ONLY',
    );
  }
}
function privateDirectoryPath(directory) {
  const resolved = path.resolve(directory);
  insist(
    resolved === directory && resolved !== ROOT && !resolved.startsWith(`${ROOT}${path.sep}`),
    'PRIVATE_DIRECTORY_OUTSIDE_SOURCE_REQUIRED',
  );
  return resolved;
}
function privateDirectory(directory) {
  const resolved = privateDirectoryPath(directory);
  insist(fs.realpathSync(resolved) === resolved, 'PRIVATE_DIRECTORY_OUTSIDE_SOURCE_REQUIRED');
  const stat = fs.statSync(resolved);
  insist(
    stat.isDirectory() &&
      (stat.mode & 0o077) === 0 &&
      (!process.getuid || stat.uid === process.getuid()),
    'PRIVATE_DIRECTORY_PERMISSIONS',
  );
  return resolved;
}
function writePrivateFile(directory, runId, content, conflictCode) {
  insist(
    typeof runId === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:@-]{2,100}$/u.test(runId),
    'INVALID_RUN_ID',
  );
  const resolved = privateDirectoryPath(directory);
  insist(process.platform === 'linux', 'PRIVATE_DIRECTORY_ANCHOR_UNAVAILABLE');
  insist(
    ['O_DIRECTORY', 'O_NOFOLLOW', 'O_NONBLOCK'].every(
      (name) => Number.isSafeInteger(fs.constants[name]) && fs.constants[name] !== 0,
    ),
    'PRIVATE_DIRECTORY_FLAGS_UNAVAILABLE',
  );
  // Pin the existing directory before creating anything. No-follow, directory
  // and nonblocking flags reject symlink/file/FIFO replacement at open time.
  let directoryFd;
  try {
    directoryFd = fs.openSync(
      resolved,
      fs.constants.O_RDONLY |
        fs.constants.O_DIRECTORY |
        fs.constants.O_NOFOLLOW |
        fs.constants.O_NONBLOCK,
    );
  } catch {
    throw new Error('R37_PRIVATE_DIRECTORY_UNAVAILABLE');
  }
  const sameNode = (left, right) => left.dev === right.dev && left.ino === right.ino;
  const ownedPrivate = (stat) =>
    (stat.mode & 0o077n) === 0n && (!process.getuid || stat.uid === BigInt(process.getuid()));
  let fd;
  try {
    const pinned = fs.fstatSync(directoryFd, { bigint: true });
    const assertDirectory = () => {
      const current = fs.lstatSync(resolved, { bigint: true });
      insist(
        pinned.isDirectory() &&
          current.isDirectory() &&
          ownedPrivate(pinned) &&
          ownedPrivate(current) &&
          sameNode(pinned, current) &&
          fs.realpathSync(resolved) === resolved,
        'PRIVATE_DIRECTORY_CHANGED',
      );
    };
    assertDirectory();
    const file = path.join(resolved, `${runId}.json`);
    // Resolve the child relative to the pinned directory, never the mutable
    // authorized pathname. Linux procfs retains the same directory inode even
    // if an ancestor or the directory is renamed between validation and open.
    const anchoredFile = `/proc/self/fd/${directoryFd}/${runId}.json`;
    try {
      fd = fs.openSync(
        anchoredFile,
        fs.constants.O_WRONLY |
          fs.constants.O_CREAT |
          fs.constants.O_EXCL |
          fs.constants.O_NOFOLLOW |
          fs.constants.O_NONBLOCK,
        0o600,
      );
    } catch {
      throw new Error(`R37_${conflictCode}`);
    }
    const assertFile = (size) => {
      assertDirectory();
      const opened = fs.fstatSync(fd, { bigint: true });
      const current = fs.lstatSync(file, { bigint: true });
      insist(
        opened.isFile() &&
          current.isFile() &&
          opened.nlink === 1n &&
          current.nlink === 1n &&
          ownedPrivate(opened) &&
          ownedPrivate(current) &&
          sameNode(opened, current) &&
          opened.size === BigInt(size),
        'PRIVATE_FILE_CHANGED',
      );
    };
    assertFile(0);
    const bytes = Buffer.from(content, 'utf8');
    fs.writeFileSync(fd, bytes);
    fs.fsyncSync(fd);
    assertFile(bytes.length);
    // The already pinned descriptor makes the directory entry durable too.
    fs.fsyncSync(directoryFd);
    assertFile(bytes.length);
    return file;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
    fs.closeSync(directoryFd);
  }
}
function claimRun(authorization) {
  insist(authorization.runnerId === os.hostname(), 'RUNNER_ID_MISMATCH');
  writePrivateFile(
    authorization.nonceDirectory,
    authorization.runId,
    `${canonical({ runId: authorization.runId, authorizationSha256: digest(authorization), claimedAt: new Date().toISOString() })}\n`,
    'AUTHORIZATION_ALREADY_USED_OR_UNAVAILABLE',
  );
  // Deliberately never remove this receipt, including after abort/crash. A retry
  // needs a newly approved run and its own total budget, not a reset counter.
}

function createExecution(
  authorization,
  { credentials, transport, scope, gate, privateKey, signal, onPhase = () => {} },
) {
  const approved = freeze(structuredClone(validateAuthorization(authorization)));
  validateCredentials(credentials, approved);
  const cookies = { ...credentials },
    controller = new AbortController();
  const startedAt = new Date().toISOString(),
    started = performance.now();
  const events = [],
    budgets = approved.budgets;
  const deadlineMs = Math.min(budgets.maxDurationMs, timestamp(approved.expiresAt) - Date.now());
  let stopReason = null,
    active = 0,
    startedCount = 0,
    reservedBytes = 0,
    consecutiveErrors = 0,
    nextStart = 0;
  let queue = Promise.resolve(),
    failureObservation = null;
  const stop = (code) => {
    if (!stopReason) stopReason = code;
    if (!controller.signal.aborted) controller.abort();
  };
  const timer = setTimeout(() => stop('R37_DURATION_OR_WINDOW_EXHAUSTED'), deadlineMs);
  const externalAbort = () => stop('R37_CANCELLED');
  if (signal?.aborted) externalAbort();
  else signal?.addEventListener('abort', externalAbort, { once: true });
  function checkNow() {
    insist(!controller.signal.aborted, stopReason?.replace(/^R37_/u, '') ?? 'CANCELLED');
    insist(
      Date.now() >= timestamp(approved.startsAt) && Date.now() < timestamp(approved.expiresAt),
      'AUTHORIZATION_WINDOW_CLOSED',
    );
    insist(performance.now() - started < budgets.maxDurationMs, 'DURATION_EXHAUSTED');
    if (gate) insist(gateFingerprint() === gate.fingerprint, 'G3_RECORD_CHANGED');
  }
  const authorityWatch = gate
    ? setInterval(() => {
        try {
          checkNow();
        } catch (error) {
          stop(safeCode(error));
        }
      }, 250)
    : null;
  async function phase(name) {
    checkNow();
    if (gate) insist(canonical(requireReady(approved)) === canonical(gate), 'G3_RECORD_CHANGED');
    onPhase({ phase: name, observedAt: new Date().toISOString(), scope });
  }
  async function reserve() {
    const task = queue.then(async () => {
      checkNow();
      // Timers can wake early. Recheck the monotonic deadline; never spend a
      // future rate slot merely because one setTimeout callback fired.
      while (performance.now() < nextStart)
        await delay(Math.max(1, Math.ceil(nextStart - performance.now())), undefined, {
          signal: controller.signal,
        });
      checkNow();
      insist(active < budgets.maxConnections, 'CONNECTION_BUDGET_EXHAUSTED');
      insist(startedCount < budgets.maxRequests, 'REQUEST_BUDGET_EXHAUSTED');
      const reservation = budgets.maxResponseBytes + CONNECTION_ALLOWANCE;
      insist(reservedBytes + reservation <= budgets.maxTotalBytes, 'BYTE_BUDGET_EXHAUSTED');
      const start = performance.now();
      nextStart = start + 1000 / budgets.requestsPerSecond;
      active++;
      startedCount++;
      reservedBytes += reservation;
      return Math.floor(start - started);
    });
    queue = task.catch(() => {});
    return task;
  }
  async function request({
    id,
    phase: phaseName,
    service = 'api',
    path: requestPath,
    method = 'GET',
    role,
    origin,
    expected = [200],
    check = () => true,
    strict = true,
  }) {
    const headers = {
      'x-client-kind': 'web',
      ...(role ? { cookie: cookies[role] } : {}),
      ...(origin ? { origin } : {}),
    };
    const spec = { service, path: requestPath, method, headers };
    validateSpec(spec, approved);
    let startedMs;
    try {
      startedMs = await reserve();
    } catch (error) {
      stop(safeCode(error));
      throw new Error(stopReason, { cause: error });
    }
    const at = performance.now();
    let result = null,
      passed = false,
      errorCode = null;
    try {
      const remaining = Math.min(
        budgets.requestTimeoutMs,
        deadlineMs - (performance.now() - started),
      );
      insist(remaining > 0, 'DURATION_EXHAUSTED');
      const requestSignal = AbortSignal.any([
        controller.signal,
        AbortSignal.timeout(Math.max(1, Math.floor(remaining))),
      ]);
      result = await transport(spec, requestSignal);
      insist(
        result &&
          Buffer.isBuffer(result.body) &&
          result.body.length <= budgets.maxResponseBytes &&
          result.responseBytes === result.body.length &&
          result.bodySha256 === digest(result.body),
        'TRANSPORT_RESULT_INVALID',
      );
      passed = expected.includes(result.status) && (await check(result)) === true;
      if (!passed) errorCode = 'R37_PROBE_FAILED';
    } catch (error) {
      errorCode = safeCode(error);
    }
    const elapsedMs = Math.ceil(performance.now() - at);
    appendObservation(events, {
      id,
      phase: phaseName,
      service,
      startedMs,
      elapsedMs,
      status: result?.status ?? null,
      passed,
      responseBytes: result?.responseBytes ?? 0,
      bodySha256: result?.bodySha256 ?? null,
      address: scope === 'LOCAL_CONTROL_TEST' ? 'LOCAL' : (result?.address ?? null),
      tls: scope === 'LOCAL_CONTROL_TEST' ? null : (result?.tls ?? null),
      peerKeySha256: scope === 'LOCAL_CONTROL_TEST' ? null : (result?.peerKeySha256 ?? null),
      error: errorCode,
    });
    active--;
    consecutiveErrors = passed ? 0 : consecutiveErrors + 1;
    const errors = events.filter((event) => !event.passed).length;
    const latencies = summarize(events.map((event) => event.elapsedMs));
    if (elapsedMs > budgets.maxLatencyMs) stop('R37_LATENCY_STOP');
    else if (latencies.p95Ms !== null && latencies.p95Ms > budgets.maxP95LatencyMs)
      stop('R37_P95_LATENCY_STOP');
    else if (consecutiveErrors >= budgets.maxConsecutiveErrors) stop('R37_CONSECUTIVE_ERROR_STOP');
    else if (
      events.length >= budgets.errorRateMinSamples &&
      errors / events.length > budgets.maxErrorRate
    )
      stop('R37_ERROR_RATE_STOP');
    else if (errorCode && (!result || strict)) stop(errorCode);
    if (controller.signal.aborted) throw new Error(stopReason);
    return result;
  }
  async function run(protocol) {
    let outcome = 'PASSED';
    try {
      checkNow();
      await protocol(api);
      checkNow();
      if (events.some((event) => !event.passed)) stop('R37_PROTOCOL_FINDINGS');
      if (approved.suite === 'FAILURE_OBSERVATION') outcome = 'INCOMPLETE';
    } catch (error) {
      stop(safeCode(error));
    } finally {
      clearTimeout(timer);
      clearInterval(authorityWatch);
      signal?.removeEventListener('abort', externalAbort);
    }
    if (stopReason) outcome = 'FAILED';
    return signEvidence(
      {
        schema: 'hsm.hosted-evidence/v1',
        scope,
        runId: approved.runId,
        suite: approved.suite,
        authorizationSha256: digest(approved),
        deploymentSha256: approved.deploymentSha256,
        sourceSha: approved.release.sourceSha,
        sourceTreeSha: approved.release.sourceTreeSha,
        runtimeVersion: process.versions.node,
        operatorId: approved.operatorId,
        operatorKeySha256: approved.operatorKeySha256,
        startedAt,
        endedAt: new Date().toISOString(),
        gate,
        status: stopReason ? 'ABORTED' : 'COMPLETED',
        outcome,
        stopReason,
        hostedAcceptance: false,
        missing: GAPS[approved.suite],
        observations: events,
        statistics: statistics(events),
        reservationBytes: reservedBytes,
        failureObservation:
          approved.suite === 'FAILURE_OBSERVATION'
            ? (failureObservation ?? {
                dependency: approved.workload.failure.dependency,
                degradationObserved: false,
                recoveryObserved: false,
                faultControl: 'NOT_IMPLEMENTED',
              })
            : null,
      },
      privateKey,
    );
  }
  const api = Object.freeze({
    authorization: approved,
    request,
    phase,
    run,
    cancel: () => stop('R37_CANCELLED'),
    wait: async (ms) => {
      checkNow();
      await delay(ms, undefined, { signal: controller.signal });
      checkNow();
    },
    observeFailure: (value) => {
      failureObservation = { ...value, faultControl: 'NOT_IMPLEMENTED' };
    },
  });
  return api;
}

// Test entry point always stamps LOCAL_CONTROL_TEST. It has no way to mint a
// hosted scope, gate result or on-wire TLS provenance from a transport double.
function createLocalExecution(authorization, options) {
  return createExecution(authorization, { ...options, scope: 'LOCAL_CONTROL_TEST', gate: null });
}
function loadExecutionInputs(file, approvalPin, deploymentPin, suite) {
  insist(process.versions.node === NODE_VERSION, 'PINNED_RUNTIME_REQUIRED');
  const inputs = readJson(file, { privateFile: true, limit: 32768 });
  exact(
    inputs,
    [
      'authorization',
      'approvalPublicKey',
      'deployment',
      'deploymentPublicKey',
      'operatorPrivateKey',
      'credentials',
      'outputDirectory',
    ],
    'EXECUTION_INPUTS',
  );
  insist(
    Object.values(inputs).every((value) => typeof value === 'string' && path.isAbsolute(value)),
    'ABSOLUTE_INPUT_PATHS_REQUIRED',
  );
  const approvalBytes = readFile(inputs.approvalPublicKey, { limit: 8192 });
  const authorizationEnvelope = readJson(inputs.authorization);
  const authorization = validateAuthorization(
    verifyEnvelope(authorizationEnvelope, approvalBytes, approvalPin),
  );
  insist(
    authorization.suite === suite &&
      approvalPin !== deploymentPin &&
      approvalPin !== authorization.operatorKeySha256,
    'INDEPENDENT_SUITE_AUTHORITY_REQUIRED',
  );
  const deploymentBytes = readFile(inputs.deploymentPublicKey, { limit: 8192 });
  const deployment = {
    envelope: readJson(inputs.deployment),
    publicKey: deploymentBytes,
    pin: deploymentPin,
  };
  verifyDeployment(deployment.envelope, deployment.publicKey, deployment.pin, authorization);
  const gate = requireReady(authorization);
  // Nothing above this line performs DNS, HTTP, reads session secrets or claims
  // the one-use budget. The unchanged canonical G3 command is authoritative.
  const credentials = readJson(inputs.credentials, { privateFile: true, limit: 16384 });
  validateCredentials(credentials, authorization);
  let privateKey;
  try {
    privateKey = createPrivateKey(
      readFile(inputs.operatorPrivateKey, { privateFile: true, limit: 8192 }),
    );
  } catch {
    throw new Error('R37_PRIVATE_OPERATOR_KEY_INVALID');
  }
  insist(
    privateKey.asymmetricKeyType === 'ed25519' &&
      keyFingerprint(createPublicKey(privateKey)) === authorization.operatorKeySha256,
    'OPERATOR_KEY_MISMATCH',
  );
  const outputDirectory = privateDirectory(inputs.outputDirectory);
  insist(
    outputDirectory !== authorization.nonceDirectory,
    'EVIDENCE_AND_NONCE_DIRECTORIES_MUST_DIFFER',
  );
  return {
    authorization,
    authorizationEnvelope,
    approvalBytes,
    approvalPin,
    deployment,
    privateKey,
    credentials,
    gate,
    outputDirectory,
  };
}
async function runHosted(args, suite, protocol) {
  insist(
    args.length === 6 &&
      args[0] === '--inputs' &&
      args[2] === '--approval-key-sha256' &&
      args[4] === '--deployment-key-sha256',
    'USAGE_EXECUTION',
  );
  const inputs = loadExecutionInputs(args[1], args[3], args[5], suite);
  claimRun(inputs.authorization);
  const controller = new AbortController();
  const cancel = () => controller.abort();
  process.once('SIGINT', cancel);
  process.once('SIGTERM', cancel);
  try {
    const execution = createExecution(inputs.authorization, {
      credentials: inputs.credentials,
      privateKey: inputs.privateKey,
      transport: createPinnedTransport(inputs.authorization),
      scope: 'HOSTED_OBSERVATION',
      gate: inputs.gate,
      signal: controller.signal,
      onPhase: (phase) => console.log(JSON.stringify(phase)),
    });
    const evidence = await execution.run(protocol);
    const verified = persistHostedEvidence(inputs, evidence);
    console.log(JSON.stringify({ runId: inputs.authorization.runId, ...verified }));
    process.exitCode =
      verified.outcome === 'PASSED' ? 0 : verified.outcome === 'INCOMPLETE' ? 2 : 1;
    return evidence;
  } finally {
    process.removeListener('SIGINT', cancel);
    process.removeListener('SIGTERM', cancel);
  }
}
function persistHostedEvidence(inputs, evidence) {
  const operatorPublic = createPublicKey(inputs.privateKey).export({
    type: 'spki',
    format: 'pem',
  });
  // Authenticate the generated report before retaining it, then make it
  // durable before checking whether authority is still current. Revocation
  // must reject acceptance without erasing the signed stop reason/evidence.
  const report = verifyEnvelope(evidence, operatorPublic, inputs.authorization.operatorKeySha256);
  insist(
    report.runId === inputs.authorization.runId &&
      report.authorizationSha256 === digest(inputs.authorization),
    'EVIDENCE_AUTHORITY_MISMATCH',
  );
  writePrivateFile(
    inputs.outputDirectory,
    inputs.authorization.runId,
    `${JSON.stringify(evidence, null, 2)}\n`,
    'EVIDENCE_ALREADY_EXISTS_OR_UNAVAILABLE',
  );
  return verifyEvidence(
    evidence,
    inputs.authorizationEnvelope,
    inputs.approvalBytes,
    inputs.approvalPin,
    operatorPublic,
    { requireHosted: true, deployment: inputs.deployment },
  );
}
function reportError(error) {
  console.error(safeCode(error));
  process.exitCode = 1;
}
module.exports = {
  createLocalExecution,
  loadExecutionInputs,
  claimRun,
  validateCredentials,
  runHosted,
  persistHostedEvidence,
  reportError,
};
