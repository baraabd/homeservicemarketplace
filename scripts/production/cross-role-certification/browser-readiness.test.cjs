'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { safeNavigationFailure, safeReadinessDetails } = require('./browser-readiness.cjs');
const { safeBrowserFailure } = require('./run.cjs');

function snapshot() {
  return {
    pages: [
      {
        actor: 'payer',
        route: 'PROVIDER_MY_PLAN',
        capture: 'AVAILABLE',
        requests: [
          { operation: 'AUTH_VERIFY_OTP', phase: 'RESPONDED', status: 200 },
          { operation: 'DOCUMENT', phase: 'STARTED' },
          { operation: 'AUTH_SESSION', phase: 'RESPONDED', status: 200 },
          { operation: 'PROVIDER_MY_PLAN', phase: 'FAILED' },
        ],
        ui: {
          readyState: 'complete',
          myPlanStatus: false,
          reviewWorkspace: false,
          recordedDecision: false,
          approvalDialog: false,
          otpInput: false,
          loginEmail: false,
        },
      },
    ],
  };
}
const annotation = (value) => ({ type: 'r35-readiness', description: JSON.stringify(value) });

function producer() {
  const filename = path.resolve(
    __dirname,
    '../../../apps/web/e2e/post-r18-certification/failure-readiness.ts',
  );
  const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  vm.runInNewContext(code, { exports, URL, setTimeout, clearTimeout }, { filename });
  const callbacks = new Map();
  const frame = {};
  const state = {
    url: 'http://web.invalid/provider/my-plan?subscriptionId=private',
    closed: false,
    fail: false,
  };
  const page = {
    on: (name, callback) => callbacks.set(name, callback),
    mainFrame: () => frame,
    url: () => state.url,
    isClosed: () => state.closed,
    evaluate: async () => {
      if (state.fail) throw new Error('private browser connection failure');
      return snapshot().pages[0].ui;
    },
  };
  const observer = exports.observeFailureReadiness(
    page,
    'payer',
    'http://api.invalid',
    'http://web.invalid',
  );
  const request = (url, method = 'GET', navigation = false) => ({
    url: () => url,
    method: () => method,
    isNavigationRequest: () => navigation,
    frame: () => frame,
  });
  return { observer, state, request, emit: (name, value) => callbacks.get(name)(value) };
}

test('passive producer bounds history and clears case state without changing the browser session', async () => {
  const { observer, state, request, emit } = producer();
  const call = request('http://api.invalid/v1/money/my-plan?subscriptionId=private');
  for (let index = 0; index < 20; index++) emit('request', call);
  emit('response', { request: () => call, status: () => 403 });
  const value = await observer.capture();
  assert.equal(value.requests.length, 12);
  assert.equal(value.requests.at(-1).operation, 'PROVIDER_MY_PLAN');
  assert.equal(value.requests.at(-1).status, 403);
  assert.doesNotMatch(JSON.stringify(value), /private|https?:|subscriptionId/u);
  observer.reset();
  assert.equal((await observer.capture()).requests.length, 0);
  assert.equal(state.closed, false);
  assert.equal(state.url, 'http://web.invalid/provider/my-plan?subscriptionId=private');
});

test('passive producer excludes foreign origins, unrelated endpoints and request bodies', async () => {
  const { observer, request, emit } = producer();
  for (const url of [
    'https://foreign.invalid/v1/auth/session',
    'http://api.invalid/v1/auth/private?token=private',
    'http://api.invalid/v1/private/123456',
  ])
    emit('request', request(url));
  emit('request', request('http://api.invalid/v1/auth/verify-otp', 'POST'));
  const value = await observer.capture();
  assert.equal(value.requests.length, 1);
  assert.equal(value.requests[0].operation, 'AUTH_VERIFY_OTP');
  assert.doesNotMatch(JSON.stringify(value), /foreign|private|https?:|123456/u);
});

test('passive producer reports closed or unavailable state without leaking browser errors', async () => {
  const { observer, state } = producer();
  state.fail = true;
  assert.equal((await observer.capture()).capture, 'UNAVAILABLE');
  state.closed = true;
  const closed = await observer.capture();
  assert.equal(closed.capture, 'CLOSED');
  assert.equal(closed.ui, undefined);
  assert.doesNotMatch(JSON.stringify(closed), /private|failure|connection/u);
});

test('a same-looking path on another origin never claims an application route', async () => {
  const { observer, state } = producer();
  state.url = 'https://foreign.invalid/provider/my-plan?private=123';
  assert.equal((await observer.capture()).route, 'OTHER');
});

test('navigation failures retain only finite operation and failure categories', () => {
  for (const [message, kind] of [
    ['page.reload: net::ERR_ABORTED at https://private.invalid/token', 'ABORTED'],
    ['page.goto: NS_BINDING_ABORTED private@example.invalid', 'ABORTED'],
    ['page.reload: Navigation interrupted by another one', 'ABORTED'],
    ['page.reload: Navigation to private is interrupted by another navigation', 'ABORTED'],
    ['page.reload: Load request cancelled', 'ABORTED'],
    ['page.reload: Timeout 20000ms exceeded. Secret call log', 'TIMEOUT'],
    ['page.reload: Target page, context or browser has been closed', 'CLOSED'],
    ['page.reload: Page closed', 'CLOSED'],
    ['page.reload: unknown private response 123456', 'OTHER'],
  ]) {
    const result = safeNavigationFailure({ message, stack: 'private raw stack' });
    assert.deepEqual(result, {
      operation: message.startsWith('page.goto:') ? 'GOTO' : 'RELOAD',
      kind,
    });
    assert.doesNotMatch(JSON.stringify(result), /private|token|https?:|123456|stack/iu);
  }
  assert.deepEqual(
    safeNavigationFailure({
      name: 'TimeoutError',
      message: '\u001b[31mpage.reload: private\u001b[39m',
    }),
    { operation: 'RELOAD', kind: 'TIMEOUT' },
  );
});

test('navigation diagnostics never infer from unrelated errors, stacks or oversized messages', () => {
  for (const value of [
    undefined,
    { message: 'expect(locator).toBeVisible()\n at page.reload: net::ERR_ABORTED' },
    { message: 'page.reload:'.repeat(7000) },
    { message: { private: true } },
    { message: 'safe primary', stack: 'page.reload: net::ERR_ABORTED' },
  ])
    assert.equal(safeNavigationFailure(value), undefined);
});

test('readiness diagnostics retain bounded semantic HTTP and UI state', () => {
  const value = snapshot();
  assert.deepEqual(safeReadinessDetails([annotation(value)]), value);
  value.pages[0].actor = 'admin';
  value.pages[0].route = 'ADMIN_PROVIDER_REVIEW';
  value.pages[0].requests = [{ operation: 'PROVIDER_APPROVAL', phase: 'RESPONDED', status: 200 }];
  value.pages[0].ui.reviewWorkspace = true;
  value.pages[0].ui.approvalDialog = true;
  assert.deepEqual(safeReadinessDetails([annotation(value)]), value);
});

test('closed or unavailable pages do not fabricate DOM state', () => {
  for (const capture of ['CLOSED', 'UNAVAILABLE']) {
    const value = {
      pages: [{ actor: 'admin', route: 'ADMIN_PROVIDER_REVIEW', capture, requests: [] }],
    };
    assert.deepEqual(safeReadinessDetails([annotation(value)]), value);
  }
});

test('readiness sanitizer reconstructs fields and strips raw URLs, IDs, text, cookies and bodies', () => {
  const value = snapshot();
  const expected = structuredClone(value);
  value.private = 'private@example.invalid';
  Object.assign(value.pages[0], {
    url: 'https://private.invalid/?token=secret',
    userId: 'private-id',
    text: 'private document',
  });
  Object.assign(value.pages[0].ui, {
    html: '<input value="private" />',
    cookies: 'private-session',
  });
  Object.assign(value.pages[0].requests[0], {
    body: 'private amount',
    requestId: 'private-correlation',
  });
  const result = safeReadinessDetails([annotation(value)]);
  assert.deepEqual(result, expected);
  assert.doesNotMatch(
    JSON.stringify(result),
    /private|secret|https?:|cookies|body|html|userId|requestId/iu,
  );
});

test('readiness diagnostics fail closed on invalid identities, counts, states and status types', () => {
  const edits = [
    (value) => {
      value.pages = Array(7).fill(value.pages[0]);
    },
    (value) => {
      value.pages.push(value.pages[0]);
    },
    (value) => {
      value.pages[0].actor = 'private@example.invalid';
    },
    (value) => {
      value.pages[0].route = '/provider/my-plan?private=123';
    },
    (value) => {
      value.pages[0].capture = 'private';
    },
    (value) => {
      value.pages[0].requests = Array(13).fill(value.pages[0].requests[0]);
    },
    (value) => {
      value.pages[0].requests[0].operation = '/v1/private';
    },
    (value) => {
      value.pages[0].requests[0].phase = 'private';
    },
    (value) => {
      value.pages[0].requests[0].status = '200';
    },
    (value) => {
      value.pages[0].requests[0].status = 600;
    },
    (value) => {
      value.pages[0].requests[0].status = 99;
    },
    (value) => {
      value.pages[0].requests[1].status = 200;
    },
    (value) => {
      value.pages[0].ui.readyState = 'private';
    },
    (value) => {
      value.pages[0].ui.myPlanStatus = 'private';
    },
    (value) => {
      delete value.pages[0].ui.approvalDialog;
    },
  ];
  for (const edit of edits) {
    const value = snapshot();
    edit(value);
    assert.equal(safeReadinessDetails([annotation(value)]), undefined);
  }
  assert.equal(safeReadinessDetails(null), undefined);
  assert.equal(safeReadinessDetails([annotation({ pages: [] })]), undefined);
});

test('malformed latest readiness evidence never falls back to stale earlier state', () => {
  for (const description of ['{', 'x'.repeat(12289), null]) {
    assert.equal(
      safeReadinessDetails([annotation(snapshot()), { type: 'r35-readiness', description }]),
      undefined,
    );
  }
});

test('sanitized browser failure combines primary navigation and observed readiness without raw messages', () => {
  const result = safeBrowserFailure({
    status: 'failed',
    error: {
      name: 'Error',
      message: 'page.reload: net::ERR_ABORTED at https://private.invalid/token',
    },
    annotations: [annotation(snapshot())],
  });
  assert.deepEqual(result, {
    status: 'failed',
    location: null,
    assertion: null,
    navigation: { operation: 'RELOAD', kind: 'ABORTED' },
    readiness: snapshot(),
  });
  assert.doesNotMatch(JSON.stringify(result), /private|token|https?:/iu);
});
