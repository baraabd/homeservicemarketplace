import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { runFarm } from './device-farm.mjs';
import { firebase } from './device-farm-firebase.mjs';

const env = {
  GITHUB_RUN_ID: '108',
  GITHUB_RUN_ATTEMPT: '2',
  GITHUB_SHA: 'a'.repeat(40),
  DEVICE_FARM_PROVIDER: 'firebase',
  FTL_PROJECT_ID: 'bamrak-qa',
  FTL_STAGING_BUCKET: 'qa-staging',
  FTL_RESULTS_BUCKET: 'qa-results',
  FTL_MODEL_ID: 'model-a',
  FTL_VERSION_ID: '35',
  FTL_SUBMIT_TOKEN: 'submitter-identity',
  FTL_RESULTS_TOKEN: 'read-only-identity',
};
const prefix = 'bamrak/108/2/unified/';
const apk = prefix + 'app.apk';
const staged = { bucket: env.FTL_STAGING_BUCKET, name: apk, size: '3' };
const id = 'matrix-123';
const finished = {
  testMatrixId: id,
  state: 'FINISHED',
  outcomeSummary: 'SUCCESS',
  testExecutions: [{ state: 'FINISHED' }],
  testSpecification: {
    androidRoboTest: {
      appApk: { gcsPath: 'gs://qa-staging/' + apk },
      appPackageId: 'com.bamrak.client',
      roboMode: 'ROBO_VERSION_1',
    },
  },
};
const log = { name: prefix + 'device/logcat.txt', size: '4', generation: '12345' };
const files = { items: [log] };

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'farm-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const outputDir = join(dir, 'results');
  const apkPath = join(dir, 'app.apk');
  writeFileSync(apkPath, 'apk');
  const calls = [];
  const responses = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({ url: new URL(url), ...options });
    const reply = responses.shift();
    if (reply instanceof Error) throw reply;
    if (reply === undefined) throw new Error('Unexpected request');
    return reply instanceof Response ? reply : Response.json(reply);
  });
  const input = { apkPath, outputDir, env, surface: 'unified' };
  const run = (pause = async () => {}) =>
    runFarm(input, (context, vars) => firebase(context, vars, pause));
  const file = (name) => readFileSync(join(outputDir, name), 'utf8');
  return { input, calls, responses, run, file, report: () => JSON.parse(file('farm.json')) };
}

test('uploads once, polls only the created matrix, and downloads paginated results as the reader', async (t) => {
  const { calls, responses, run, file } = fixture(t);
  responses.push(
    staged,
    { testMatrixId: id, state: 'PENDING' },
    finished,
    {},
    { ...files, nextPageToken: 'a+b' },
    new Response('logs'),
    { items: [{ ...log, name: prefix + 'second/device/logcat.txt' }] },
    new Response('more'),
  );
  const summary = await run();
  assert.equal(summary.status, 'passed');
  assert.equal(summary.runId, env.GITHUB_RUN_ID);
  assert.equal(summary.attempt, env.GITHUB_RUN_ATTEMPT);
  assert.equal(summary.sha, env.GITHUB_SHA);
  assert.match(summary.apkSha256, /^[a-f0-9]{64}$/u);
  assert.equal(summary.test.matrixId, id);
  assert.equal(file('001-logcat.txt'), 'logs');
  assert.equal(file('002-logcat.txt'), 'more');
  for (const [i, call] of calls.entries()) {
    const reading = i >= 3;
    assert.equal(
      call.headers.Authorization,
      'Bearer ' + (reading ? env.FTL_RESULTS_TOKEN : env.FTL_SUBMIT_TOKEN),
    );
    assert.equal(call.method, i < 2 ? 'POST' : 'GET');
    assert.equal(
      call.url.origin,
      i === 1 || i === 2 ? 'https://testing.googleapis.com' : 'https://storage.googleapis.com',
    );
    assert.equal(call.redirect, 'error');
    assert.equal(call.credentials, 'omit');
    assert.ok(call.signal instanceof AbortSignal);
    if (reading) assert.match(call.url.pathname, /^\/storage\/v1\/b\/qa-results\/o/u);
  }
  assert.equal(calls[0].url.searchParams.get('ifGenerationMatch'), '0');
  assert.equal(calls[0].url.searchParams.get('name'), apk);
  assert.equal(calls[0].body.toString(), 'apk');
  const submitted = JSON.parse(calls[1].body);
  assert.deepEqual(
    submitted.testSpecification.androidRoboTest,
    finished.testSpecification.androidRoboTest,
  );
  assert.equal(submitted.testSpecification.testSetup.dontAutograntPermissions, true);
  assert.equal(submitted.resultStorage.googleCloudStorage.gcsPath, 'gs://qa-results/' + prefix);
  assert.equal(calls[2].url.pathname, '/v1/projects/bamrak-qa/testMatrices/' + id);
  assert.equal(calls[4].url.searchParams.get('prefix'), prefix);
  assert.equal(calls[5].url.searchParams.get('generation'), log.generation);
  assert.equal(calls[6].url.searchParams.get('pageToken'), 'a+b');
  assert.doesNotMatch(file('farm.json'), /submitter-identity|read-only-identity/u);
});

for (const [condition, patch] of [
  ['a failed Robo outcome', { outcomeSummary: 'FAILURE' }],
  ['an infrastructure error', { testExecutions: [{ state: 'ERROR' }] }],
  ['an invalid matrix', { state: 'INVALID' }],
  [
    'a different app',
    {
      testSpecification: {
        androidRoboTest: {
          ...finished.testSpecification.androidRoboTest,
          appPackageId: 'different.app',
        },
      },
    },
  ],
  [
    'a provider mode that could re-sign the APK',
    {
      testSpecification: {
        androidRoboTest: {
          ...finished.testSpecification.androidRoboTest,
          roboMode: 'ROBO_VERSION_2',
        },
      },
    },
  ],
  ['a matrix with no executions', { testExecutions: [] }],
])
  test('preserves logs without turning ' + condition + ' green', async (t) => {
    const { run, responses, report, file } = fixture(t);
    responses.push(staged, { ...finished, ...patch }, files, new Response('logs'));
    await assert.rejects(run(), /failed at test/u);
    assert.equal(report().status, 'failed');
    assert.equal(report().collected, true);
    assert.equal(file('001-logcat.txt'), 'logs');
  });

test('a polling timeout cancels the submitted matrix and uses an independent log collection deadline', async (t) => {
  const { run, responses, report, file, calls } = fixture(t);
  responses.push(staged, { state: 'PENDING', testMatrixId: id }, {}, files, new Response('logs'));
  await assert.rejects(
    run(async () => {
      throw new Error(env.FTL_RESULTS_TOKEN);
    }),
    /failed at test/u,
  );
  assert.ok(calls[2].url.pathname.endsWith(id + ':cancel'));
  assert.equal(calls[2].method, 'POST');
  assert.equal(report().test.state, 'INTERRUPTED');
  assert.equal(file('001-logcat.txt'), 'logs');
  assert.doesNotMatch(file('farm.json'), /read-only-identity/u);
});

test('a partial or failed download still saves later objects and fails a passing test', async (t) => {
  const { run, responses, report, file } = fixture(t);
  responses.push(
    staged,
    finished,
    {
      items: [
        log,
        { ...log, name: prefix + '../video.mp4' },
        { ...log, name: prefix + 'other/logcat.txt' },
      ],
    },
    new Response('bad'),
    new Response(env.FTL_SUBMIT_TOKEN, { status: 403 }),
    new Response('logs'),
  );
  await assert.rejects(run(), /failed at download/u);
  assert.equal(report().test.passed, true);
  assert.equal(report().outputs[1].httpStatus, 403);
  assert.deepEqual(
    report().outputs.map((r) => r.downloaded),
    [false, false, true],
  );
  assert.equal(file('003-logcat.txt'), 'logs');
  assert.doesNotMatch(file('farm.json'), /submitter-identity/u);
});

test('does not follow a failed submission redirect and still lists available logs', async (t) => {
  const { run, responses, file, calls } = fixture(t);
  responses.push(
    staged,
    Response.redirect('https://outside.example.test/'),
    files,
    new Response('logs'),
  );
  await assert.rejects(run(), /failed at test/u);
  assert.equal(file('001-logcat.txt'), 'logs');
  assert.ok(calls.every((call) => call.redirect === 'error' && !call.url.href.includes('outside')));
});

test('never downloads evidence outside the selected attempt', async (t) => {
  const { run, responses, calls, input } = fixture(t);
  responses.push(staged, finished, {
    items: [{ ...log, name: 'bamrak/108/1/unified/logcat.txt' }],
  });
  await assert.rejects(run(), /failed at download/u);
  assert.equal(calls.length, 3);
  assert.deepEqual(readdirSync(input.outputDir), ['farm.json']);
});

test('refuses missing results after a bounded wait', async (t) => {
  const { run, responses, calls } = fixture(t);
  responses.push(staged, finished, {}, {}, {});
  await assert.rejects(run(), /failed at download/u);
  assert.equal(calls.length, 5);
});

test('requires separate credentials and buckets and rejects unsound run identities before network access', async (t) => {
  const { input, calls } = fixture(t);
  for (const [i, overrides] of [
    { FTL_RESULTS_TOKEN: '' },
    { FTL_RESULTS_TOKEN: env.FTL_SUBMIT_TOKEN },
    { FTL_STAGING_BUCKET: env.FTL_RESULTS_BUCKET },
    { FTL_RESULTS_BUCKET: '../../test' },
    { GITHUB_RUN_ID: '0' },
    { DEVICE_FARM_PROVIDER: 'unknown' },
  ].entries()) {
    await assert.rejects(
      runFarm({ ...input, outputDir: input.outputDir + i, env: { ...env, ...overrides } }),
    );
  }
  assert.equal(calls.length, 0);
});

test('a transient log read retries once with the same generation and read-only identity', async (t) => {
  const { calls, run, responses, file } = fixture(t);
  responses.push(
    staged,
    finished,
    files,
    new Response('busy', { status: 503 }),
    new Response('logs'),
  );
  await run();
  assert.equal(calls.length, 5);
  assert.equal(calls[3].url.href, calls[4].url.href);
  assert.equal(calls[4].headers.Authorization, 'Bearer ' + env.FTL_RESULTS_TOKEN);
  assert.equal(file('001-logcat.txt'), 'logs');
});
