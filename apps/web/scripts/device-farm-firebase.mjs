import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

const storage = 'https://storage.googleapis.com';
const pending = new Set(['VALIDATING', 'PENDING', 'RUNNING']);

function validate(env) {
  const {
    FTL_PROJECT_ID: project,
    FTL_STAGING_BUCKET: staging,
    FTL_RESULTS_BUCKET: results,
    FTL_SUBMIT_TOKEN: submit,
    FTL_RESULTS_TOKEN: reader,
    FTL_MODEL_ID: model,
    FTL_VERSION_ID: version,
  } = env;
  if (
    !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/u.test(project ?? '') ||
    ![staging, results].every(
      (b) => /^[a-z0-9][a-z0-9_.-]{1,61}[a-z0-9]$/u.test(b ?? '') && !b.includes('..'),
    ) ||
    staging === results ||
    !submit ||
    !reader ||
    submit === reader ||
    !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/u.test(model ?? '') ||
    !/^\d{2,3}$/u.test(version ?? '')
  )
    throw new Error(
      'Expected a dedicated Firebase project, separate staging and results buckets, two OAuth identities and a test device',
    );
  return { project, staging, results, submit, reader, model, version };
}

async function request(url, token, signal, { body, type, limit, retry = true } = {}) {
  const response = await fetch(url, {
    method: body ? 'POST' : 'GET',
    body,
    headers: {
      Authorization: 'Bearer ' + token,
      ...(body ? { 'Content-Type': type ?? 'application/json' } : {}),
    },
    redirect: 'error',
    credentials: 'omit',
    signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
  });
  if (!response.ok || response.redirected || !response.body) {
    await response.body?.cancel();
    // A transient read failure must not discard the only copy of a test log.
    // Upload and submission are never replayed, even after an uncertain reply.
    if (!body && retry && (response.status === 429 || response.status >= 500)) {
      await delay(500, undefined, { signal });
      return request(url, token, signal, { limit, retry: false });
    }
    throw Object.assign(new Error('Device farm transport failed'), { status: response.status });
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of response.body) {
    length += chunk.byteLength;
    if (length > (limit ?? 1024 * 1024)) throw new Error('Oversize response');
    chunks.push(chunk);
  }
  const data = Buffer.concat(chunks, length);
  return limit === undefined ? JSON.parse(data) : data;
}

// A FINISHED matrix can still contain an infrastructure error or a crash.
// Require the requested application and one successful, completed execution.
function verdict(matrix, appId, apk, matrixId) {
  const target = matrix.testSpecification?.androidRoboTest;
  const passed =
    matrix.state === 'FINISHED' &&
    matrix.outcomeSummary === 'SUCCESS' &&
    matrix.testExecutions?.length === 1 &&
    matrix.testExecutions[0].state === 'FINISHED' &&
    target?.roboMode === 'ROBO_VERSION_1' &&
    target.appPackageId === appId &&
    target.appApk?.gcsPath === apk;
  const code = (v) => (/^[A-Z_]{1,64}$/u.test(v ?? '') ? v : 'UNKNOWN');
  return { matrixId, passed, state: code(matrix.state), outcome: code(matrix.outcomeSummary) };
}

export function firebase({ prefix, appId }, env, pause = delay) {
  const { project, staging, results, submit, reader, model, version } = validate(env);
  const object = prefix + 'app.apk';
  const apk = 'gs://' + staging + '/' + object;
  const resultsPath = 'gs://' + results + '/' + prefix;
  const matrices = 'https://testing.googleapis.com/v1/projects/' + project + '/testMatrices';
  const objects = storage + '/storage/v1/b/' + results + '/o';

  async function test(bytes, signal) {
    const upload =
      storage +
      '/upload/storage/v1/b/' +
      staging +
      '/o?' +
      new URLSearchParams({ uploadType: 'media', name: object, ifGenerationMatch: '0' });
    const receipt = await request(upload, submit, signal, {
      body: bytes,
      type: 'application/vnd.android.package-archive',
    });
    if (
      receipt.name !== object ||
      receipt.bucket !== staging ||
      Number(receipt.size) !== bytes.length
    )
      throw new Error('Staging upload mismatch');
    const config = {
      projectId: project,
      clientInfo: { name: 'bamrak-mobile-ci' },
      testSpecification: {
        testTimeout: '90s',
        testSetup: { dontAutograntPermissions: true },
        // UIAutomator-only mode preserves the previously verified APK signature.
        androidRoboTest: {
          appApk: { gcsPath: apk },
          appPackageId: appId,
          roboMode: 'ROBO_VERSION_1',
        },
      },
      environmentMatrix: {
        androidDeviceList: {
          androidDevices: [
            {
              androidModelId: model,
              androidVersionId: version,
              locale: 'en',
              orientation: 'portrait',
            },
          ],
        },
      },
      resultStorage: { googleCloudStorage: { gcsPath: resultsPath } },
    };
    let matrix = await request(matrices + '?requestId=' + randomUUID(), submit, signal, {
      body: JSON.stringify(config),
    });
    const id = matrix.testMatrixId;
    if (!/^[-a-zA-Z0-9_]{1,128}$/u.test(id ?? '')) throw new Error('Missing test matrix ID');
    const endpoint = matrices + '/' + id;
    try {
      while (pending.has(matrix.state)) {
        await pause(10_000, undefined, { signal });
        matrix = await request(endpoint, submit, signal);
        if (matrix.testMatrixId !== id) throw new Error('Unexpected matrix response');
      }
      return verdict(matrix, appId, apk, id);
    } catch (error) {
      // Cancel abandoned jobs without using up the independent download budget.
      await request(endpoint + ':cancel', submit, AbortSignal.timeout(10_000), {
        body: '{}',
      }).catch(() => {});
      return {
        matrixId: id,
        passed: false,
        state: 'INTERRUPTED',
        httpStatus: Number.isInteger(error?.status) ? error.status : undefined,
      };
    }
  }

  async function* resultsForRun(signal) {
    // All list and download operations use only the results reader, never
    // the staging or submission identity. Pin each listed generation.
    let pageToken = '';
    for (let page = 0; page < 16; page++) {
      const query = new URLSearchParams({
        prefix,
        fields: 'items(name,size,generation),nextPageToken',
        maxResults: '64',
      });
      if (pageToken) query.set('pageToken', pageToken);
      const endpoint = objects + '?' + query;
      let listing = await request(endpoint, reader, signal);
      // A completed matrix can briefly precede publication of its first log.
      for (
        let retry = 0;
        page === 0 && retry < 2 && !listing.items?.length && !listing.nextPageToken;
        retry++
      ) {
        await pause(3000, undefined, { signal });
        listing = await request(endpoint, reader, signal);
      }
      for (const { name, size, generation } of listing.items ?? []) {
        if (
          typeof name !== 'string' ||
          !name.startsWith(prefix) ||
          !/^\d+$/u.test(generation ?? '') ||
          !/^\d+$/u.test(size ?? '')
        )
          throw new Error('Invalid result metadata');
        if (name.endsWith('/')) continue;
        const url =
          objects + '/' + encodeURIComponent(name) + '?alt=media&generation=' + generation;
        yield {
          name,
          size: Number(size),
          read: () => request(url, reader, signal, { limit: Number(size) }),
        };
      }
      pageToken = listing.nextPageToken;
      if (!pageToken) return;
    }
    throw new Error('Unexpected result pagination');
  }

  return { name: 'firebase', test, results: resultsForRun };
}
