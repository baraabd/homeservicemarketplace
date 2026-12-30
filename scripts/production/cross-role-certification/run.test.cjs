'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { generateKeyPairSync, sign, createHash } = require('node:crypto');
const { validCiDatabaseTarget } = require('./ci-database.cjs');
const {
  manifestFromRuntime,
  createOwnedFaultManifest,
  readFaultManifest,
  captureBrowserFault,
  faultMarker,
  safeBrowserFaults,
} = require('./browser-faults.cjs');
const {
  parseArgs,
  canonical,
  guardCiEnvironment,
  readRegular,
  authorizeHosted,
  requireCanonicalGate,
  consumeApprovalNonce,
  approvedTargets,
  boundedGet,
  verifyRuntime,
  artifactFiles,
  safeBrowserFailure,
} = require('./run.cjs');
function faultRuntime() {
  const source = {
    head: 'a'.repeat(40),
    tree: 'b'.repeat(40),
    workingSourceSha256: 'c'.repeat(64),
    dirty: false,
  };
  const web = {
    sourceSha: source.head,
    origin: 'http://127.0.0.1:5324',
    files: [
      {
        path: '/assets/main-A1.js',
        bytes: 4096,
        sha256: '1'.repeat(64),
        servedSha256: '1'.repeat(64),
      },
      {
        path: '/assets/worker-B2.mjs',
        bytes: 2048,
        sha256: '2'.repeat(64),
        servedSha256: '2'.repeat(64),
      },
    ],
  };
  return { source, web, manifest: manifestFromRuntime(source, web) };
}
function webkitConsoleError(text, frames = '') {
  // The installed Playwright 1.62.1 splitErrorMessage uses the first colon,
  // including a URL's colon, rather than reading an exception constructor.
  const separator = text.indexOf(':');
  return {
    name: separator !== -1 ? text.slice(0, separator) : '',
    message: separator !== -1 && separator + 2 <= text.length ? text.slice(separator + 2) : text,
    stack: text + '\n' + frames,
  };
}
test('browser fault frames retain only verified public assets and finite context', () => {
  const { source, web, manifest } = faultRuntime();
  const fault = captureBrowserFault(
    {
      name: 'TypeError',
      message: 'private@example.invalid 123456',
      stack:
        'TypeError: private@example.invalid 123456\n' +
        '    at privateFunction (http://127.0.0.1:5324/assets/main-A1.js:10:20)\n' +
        'privateCaller@http://127.0.0.1:5324/assets/worker-B2.mjs:1:9\n' +
        '    at privateFunction (https://foreign.invalid/private.js:1:2)',
    },
    'seeker',
    'webkit',
    manifest,
  );
  assert.deepEqual(fault, {
    category: 'UNHANDLED_BROWSER_ERROR',
    actor: 'seeker',
    engine: 'webkit',
    errorName: 'TypeError',
    assets: [
      { path: '/assets/main-A1.js', sha256: '1'.repeat(64), line: 10, column: 20 },
      { path: '/assets/worker-B2.mjs', sha256: '2'.repeat(64), line: 1, column: 9 },
    ],
  });
  const result = safeBrowserFaults(faultMarker([fault], manifest), source, web);
  assert.deepEqual(result, [fault]);
  assert.doesNotMatch(JSON.stringify(result), /private|123456|https?:|foreign|Function|Caller/u);
});
test('browser fault frames reject foreign, ambiguous, query-bearing and unverified locations', () => {
  const { manifest } = faultRuntime();
  const paths = [
    'https://foreign.invalid/assets/main-A1.js:1:2',
    'http://private@127.0.0.1:5324/assets/main-A1.js:1:2',
    'http://127.0.0.1:5324/assets/main-A1.js?private=123456:1:2',
    'http://127.0.0.1:5324/assets/main-A1.js#private:1:2',
    'http://127.0.0.1:5324/assets/../assets/main-A1.js:1:2',
    'http://127.0.0.1:5324/assets/%6dain-A1.js:1:2',
    'http://127.0.0.1:5324/assets/unverified.mjs:1:2',
    'http://127.0.0.1:5324/private-account.js:1:2',
    'http://127.0.0.1:5324/assets/main-A1.js.map:1:2',
    'http://127.0.0.1:5324/assets/main-A1.js:0:2',
    'http://127.0.0.1:5324/assets/main-A1.js:1:4097',
    'http://127.0.0.1:5324/assets/main-A1.js:1:9999999999',
    'file:///private/credentials.json:1:2',
    'blob:http://127.0.0.1:5324/private:1:2',
  ];
  for (const candidate of paths) {
    const fault = captureBrowserFault(
      {
        name: 'Error',
        message: 'private',
        stack: 'Error: private\n    at caller (' + candidate + ')',
      },
      'admin',
      'chromium',
      manifest,
    );
    assert.equal(fault.assets, undefined, candidate);
    assert.doesNotMatch(JSON.stringify(fault), /private|123456|https?:|file:|blob:/u);
  }
});
test('browser fault parser bounds stacks, strips multiline messages and caps verified frames', () => {
  const { manifest } = faultRuntime();
  const message = 'private\n    at forged (http://127.0.0.1:5324/assets/main-A1.js:900:901)';
  const fault = captureBrowserFault(
    {
      name: 'Error',
      message,
      stack:
        'Error: ' +
        message +
        '\n' +
        Array.from(
          { length: 10 },
          (_, index) =>
            '    at caller (http://127.0.0.1:5324/assets/main-A1.js:1:' + (index + 1) + ')',
        ).join('\n'),
    },
    'payer',
    'firefox',
    manifest,
  );
  assert.equal(fault.assets.length, 4);
  assert.deepEqual(
    fault.assets.map((item) => item.column),
    [1, 2, 3, 4],
  );
  for (const error of [
    { name: 'Error', message: 'private', stack: 'x'.repeat(65537) },
    {
      name: 'Error',
      message: 'x'.repeat(65537),
      stack: '    at caller (http://127.0.0.1:5324/assets/main-A1.js:1:2)',
    },
    {
      name: 'Error',
      message: 'private',
      stack:
        Array.from({ length: 32 }, () => 'ignored').join('\n') +
        '\n    at caller (http://127.0.0.1:5324/assets/main-A1.js:1:2)',
    },
  ])
    assert.equal(captureBrowserFault(error, 'payer', 'firefox', manifest).assets, undefined);
});
test('browser fault diagnostics retain standard native names and only exact ResizeObserver codes', () => {
  const { manifest } = faultRuntime();
  for (const name of [
    'AbortError',
    'InvalidStateError',
    'NetworkError',
    'NotAllowedError',
    'SecurityError',
    'QuotaExceededError',
    'TimeoutError',
    'OptOutError',
  ]) {
    assert.equal(
      captureBrowserFault(new DOMException('private-value', name), 'admin', 'webkit', manifest)
        .errorName,
      name,
    );
  }
  assert.equal(
    captureBrowserFault(
      new DOMException('private-value', 'private@example.invalid'),
      'admin',
      'webkit',
      manifest,
    ).errorName,
    'UNKNOWN',
  );
  for (const [message, code] of [
    [
      'ResizeObserver loop completed with undelivered notifications.',
      'RESIZE_OBSERVER_UNDELIVERED_NOTIFICATIONS',
    ],
    ['ResizeObserver loop limit exceeded', 'RESIZE_OBSERVER_LOOP_LIMIT_EXCEEDED'],
  ]) {
    assert.equal(
      captureBrowserFault({ name: 'Error', message }, 'admin', 'webkit', manifest).nativeCode,
      code,
    );
    assert.equal(
      captureBrowserFault(
        { name: 'Error', message: message + ' private' },
        'admin',
        'webkit',
        manifest,
      ).nativeCode,
      undefined,
    );
  }
});
test('browser fault diagnostics retain only the fixed Axios error names', () => {
  const { manifest } = faultRuntime();
  for (const name of ['AxiosError', 'CanceledError']) {
    const fault = captureBrowserFault(
      { name, message: 'private@example.invalid 123456' },
      'provider',
      'webkit',
      manifest,
    );
    assert.equal(fault.errorName, name);
    assert.doesNotMatch(JSON.stringify(fault), /private|123456/u);
  }
  for (const name of ['AxiosError private@example.invalid', 'axiosError', 'CanceledError:123456'])
    assert.equal(
      captureBrowserFault({ name, message: 'private' }, 'provider', 'webkit', manifest).errorName,
      'UNKNOWN',
    );
});
test('WebKit native XHR diagnostics reconstruct the actual first-colon split without retaining URLs', () => {
  const { source, web, manifest } = faultRuntime();
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = () => {
    calls++;
    throw new Error('unexpected network request');
  };
  try {
    for (const protocol of ['http', 'https']) {
      for (const accessControl of [false, true]) {
        const text =
          'XMLHttpRequest cannot load ' +
          protocol +
          '://private.example.invalid/v1/auth/session?email=private%40example.invalid&otp=123456#private-id' +
          (accessControl ? ' due to access control checks.' : '.');
        const error = webkitConsoleError(
          text,
          '    at privateCaller (http://127.0.0.1:5324/assets/main-A1.js:1:20)',
        );
        assert.equal(error.name, 'XMLHttpRequest cannot load ' + protocol);
        assert.ok(error.message.startsWith('/private.example.invalid/'));
        const fault = captureBrowserFault(error, 'admin', 'webkit', manifest, 'ACTIVE');
        assert.equal(fault.errorName, 'UNKNOWN');
        assert.equal(
          fault.nativeCode,
          accessControl ? 'WEBKIT_XHR_ACCESS_CONTROL_FAILURE' : 'WEBKIT_XHR_LOAD_FAILURE',
        );
        assert.equal(fault.reportedRequestKind, 'AUTH_SESSION');
        assert.equal(fault.lifecyclePhase, 'ACTIVE');
        assert.equal(fault.assets.length, 1);
        assert.deepEqual(safeBrowserFaults(faultMarker([fault], manifest), source, web), [fault]);
        assert.doesNotMatch(
          JSON.stringify(fault),
          /private|123456|https?:|email|otp|fragment|Caller/u,
        );
        const unsplit = captureBrowserFault(
          { name: '', message: text },
          'admin',
          'webkit',
          manifest,
        );
        assert.equal(unsplit.nativeCode, fault.nativeCode);
        assert.equal(unsplit.reportedRequestKind, 'AUTH_SESSION');
      }
    }
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
test('WebKit reported request kinds use only the nine closed public route classes', () => {
  const { manifest } = faultRuntime();
  for (const [pathname, expected] of [
    ['/v1/auth/session', 'AUTH_SESSION'],
    ['/v1/auth/me', 'AUTH_ME'],
    ['/v1/auth/config', 'AUTH_CONFIG'],
    ['/v1/auth/refresh', 'AUTH_REFRESH'],
    ['/v1/technical/incidents/report', 'TECHNICAL_REPORT'],
    ['/v1/me/notifications', 'NOTIFICATIONS'],
    ['/v1/me/notifications/unread-count', 'NOTIFICATIONS'],
    ['/v1/admin/notifications/private-id/read', 'NOTIFICATIONS'],
    ['/v1/money/operations', 'FINANCIAL_OPERATIONS'],
    ['/v1/money/operations/records/PAYMENT/private-id', 'FINANCIAL_OPERATIONS'],
    ['/v1/money/history/records', 'HISTORY'],
    ['/v1/auth/session/private-id', 'OTHER'],
    ['/v1/auth/me-private', 'OTHER'],
    ['/v1/technical/incidents/report/private-id', 'OTHER'],
    ['/v1/technical/incidents/report-private', 'OTHER'],
    ['/v1/me/notifications-private', 'OTHER'],
    ['/v1/money/operations-private', 'OTHER'],
    ['/v1/money/history-private', 'OTHER'],
    ['/v1/auth/%6de', 'OTHER'],
    ['/private-id', 'OTHER'],
  ]) {
    const error = webkitConsoleError(
      'XMLHttpRequest cannot load https://foreign.example.invalid' + pathname + '?private=123456.',
    );
    const fault = captureBrowserFault(error, 'payer', 'webkit', manifest);
    assert.equal(fault.reportedRequestKind, expected, pathname);
    assert.doesNotMatch(JSON.stringify(fault), /private|123456|foreign|https?:/u);
  }
});
test('WebKit XHR diagnostics reject malformed, near-match and oversized native text', () => {
  const { manifest } = faultRuntime();
  const valid = 'XMLHttpRequest cannot load https://private.example.invalid/v1/auth/me.';
  for (const text of [
    'prefix ' + valid,
    valid.replace('XMLHttpRequest', 'XmlHttpRequest'),
    valid.slice(0, -1),
    valid + ' private',
    valid.replace('https://', 'ftp://'),
    valid.replace('https://', 'https://private:secret@'),
    valid.replace('https://', 'https:\\'),
    valid.replace('https://private.example.invalid', '/private'),
    valid.replace('private.example.invalid', 'private.example.invalid:999999'),
    valid.replace('/v1/auth/me', '/v1/../v1/auth/me'),
    valid.replace('/v1/auth/me', '/v1/auth/me\nprivate'),
    valid.replace('/v1/auth/me', '/v1/auth/me\tprivate'),
    valid.replace('/v1/auth/me', '/v1/auth/me\u0000private'),
    valid.replace('/v1/auth/me', '/v1/auth/me\u007fprivate'),
    valid.replace('/v1/auth/me', '/' + 'x'.repeat(4097)),
    valid + 'x'.repeat(65537),
    valid.slice(0, -1) + ' due to access control checks!',
    valid.slice(0, -1) + ' due to access control checks. private.',
  ]) {
    const fault = captureBrowserFault(webkitConsoleError(text), 'admin', 'webkit', manifest);
    assert.equal(fault.nativeCode, undefined);
    assert.equal(fault.reportedRequestKind, undefined);
    assert.doesNotMatch(JSON.stringify(fault), /private|secret|https?:/u);
  }
  for (const engine of ['chromium', 'firefox']) {
    const fault = captureBrowserFault(webkitConsoleError(valid), 'admin', engine, manifest);
    assert.equal(fault.nativeCode, undefined);
    assert.equal(fault.reportedRequestKind, undefined);
  }
});
test('WebKit native message stripping cannot promote private multiline text into asset frames', () => {
  const { manifest } = faultRuntime();
  const text =
    'XMLHttpRequest cannot load https://private.example.invalid/\n' +
    '    at forged (http://127.0.0.1:5324/assets/main-A1.js:900:901).';
  const fault = captureBrowserFault(
    webkitConsoleError(text, '    at actual (http://127.0.0.1:5324/assets/main-A1.js:1:20)'),
    'admin',
    'webkit',
    manifest,
  );
  assert.equal(fault.nativeCode, undefined);
  assert.deepEqual(fault.assets, [
    { path: '/assets/main-A1.js', sha256: '1'.repeat(64), line: 1, column: 20 },
  ]);
});
test('WebKit unhandled rejection diagnostics preserve only the exact finite classification', () => {
  const { manifest } = faultRuntime();
  const text = 'Unhandled Promise Rejection: AxiosError: private@example.invalid 123456';
  for (const error of [webkitConsoleError(text), { name: '', message: text }]) {
    const fault = captureBrowserFault(error, 'seeker', 'webkit', manifest, 'ACTIVE');
    assert.equal(fault.nativeCode, 'WEBKIT_UNHANDLED_PROMISE_REJECTION');
    assert.equal(fault.errorName, 'UNKNOWN');
    assert.equal(fault.reportedRequestKind, undefined);
    assert.doesNotMatch(JSON.stringify(fault), /private|123456|AxiosError/u);
  }
  for (const error of [
    webkitConsoleError('prefix ' + text),
    webkitConsoleError(text.replace('Rejection:', 'Rejections:')),
    { name: '', message: text.replace('Rejection: ', 'Rejection:') },
    { name: 'Error', message: text },
    { name: 'Unhandled Promise Rejection ', message: 'private' },
    { name: 'Unhandled Promise Rejection', message: 'x'.repeat(65537) },
  ])
    assert.equal(captureBrowserFault(error, 'seeker', 'webkit', manifest).nativeCode, undefined);
  assert.equal(
    captureBrowserFault(webkitConsoleError(text), 'seeker', 'firefox', manifest).nativeCode,
    undefined,
  );
});
test('browser fault phases are captured per event and finite extended fields remain source-bound', () => {
  const { source, web, manifest } = faultRuntime();
  const error = webkitConsoleError(
    'XMLHttpRequest cannot load http://private.example.invalid/v1/me/notifications/unread-count due to access control checks.',
  );
  let phase = 'ACTIVE';
  const active = captureBrowserFault(error, 'admin', 'webkit', manifest, phase);
  phase = 'CLOSING_CONTEXT';
  const closing = captureBrowserFault(error, 'admin', 'webkit', manifest, phase);
  assert.equal(active.lifecyclePhase, 'ACTIVE');
  assert.equal(closing.lifecyclePhase, 'CLOSING_CONTEXT');
  const marker = faultMarker([active, closing, active], manifest);
  assert.deepEqual(safeBrowserFaults(marker, source, web), [active, closing]);
  for (const invalid of [null, '', 'CLOSED', 'private@example.invalid', { phase: 'ACTIVE' }])
    assert.equal(captureBrowserFault(error, 'admin', 'webkit', manifest, invalid), null);
  for (const fields of [
    { lifecyclePhase: 'CLOSED' },
    { lifecyclePhase: 'private@example.invalid' },
    { reportedRequestKind: '/v1/private' },
    { reportedRequestKind: 'AUTH_SESSION_PRIVATE' },
    { engine: 'chromium' },
    { nativeCode: 'WEBKIT_UNHANDLED_PROMISE_REJECTION' },
    { nativeCode: 'private-code' },
  ]) {
    const forged = JSON.parse(marker.slice(marker.indexOf(':') + 1));
    forged.faults = [{ ...active, ...fields, rawUrl: 'https://private.example.invalid/123456' }];
    assert.deepEqual(
      safeBrowserFaults('\nR35_BROWSER_FAULTS_V1:' + JSON.stringify(forged), source, web),
      [],
    );
  }
  const staleSource = { ...source, head: 'd'.repeat(40) };
  assert.deepEqual(
    safeBrowserFaults(marker, staleSource, { ...web, sourceSha: staleSource.head }),
    [],
  );
  assert.doesNotMatch(marker, /private|123456|rawUrl/u);
});
test('browser fault records are deduplicated, capped and rebound to current source and served bytes', () => {
  const { source, web, manifest } = faultRuntime();
  const fault = captureBrowserFault(
    {
      name: 'TypeError',
      message: 'private',
      stack: '    at caller (http://127.0.0.1:5324/assets/main-A1.js:1:2)',
    },
    'provider',
    'chromium',
    manifest,
  );
  const marker = faultMarker([fault, fault], manifest);
  assert.deepEqual(safeBrowserFaults(marker, source, web), [fault]);
  assert.throws(() => faultMarker(Array(9).fill(fault), manifest), /evidence is invalid/u);
  for (const changed of [
    { ...source, head: 'd'.repeat(40) },
    { ...source, tree: 'd'.repeat(40) },
    { ...source, workingSourceSha256: 'd'.repeat(64) },
    { ...source, dirty: true },
  ])
    assert.deepEqual(safeBrowserFaults(marker, changed, { ...web, sourceSha: changed.head }), []);
  for (const changed of [
    { ...web, origin: 'https://other.invalid' },
    { ...web, sourceSha: 'd'.repeat(40) },
    { ...web, files: web.files.map((item) => ({ ...item, servedSha256: '9'.repeat(64) })) },
  ])
    assert.deepEqual(safeBrowserFaults(marker, source, changed), []);
  assert.deepEqual(safeBrowserFaults(marker + marker, source, web), []);
  assert.deepEqual(safeBrowserFaults('x'.repeat(65537) + marker, source, web), []);
  const forged = JSON.parse(marker.slice(marker.indexOf(':') + 1));
  forged.faults[0].assets[0].sha256 = '9'.repeat(64);
  forged.faults[0].rawMessage = 'private@example.invalid';
  const clean = safeBrowserFaults('\nR35_BROWSER_FAULTS_V1:' + JSON.stringify(forged), source, web);
  assert.equal(clean[0].assets, undefined);
  assert.equal(clean[0].rawMessage, undefined);
  forged.faults[0].actor = 'private@example.invalid';
  assert.deepEqual(
    safeBrowserFaults('\nR35_BROWSER_FAULTS_V1:' + JSON.stringify(forged), source, web),
    [],
  );
});
test('browser failure sanitizer binds structured fault diagnostics to the zero-fault assertion', () => {
  const { source, web, manifest } = faultRuntime();
  const fault = captureBrowserFault(
    { name: 'Error', message: 'ResizeObserver loop limit exceeded' },
    'admin',
    'webkit',
    manifest,
  );
  const message =
    'Unhandled application errors and real API failures are never hidden by a successful click.' +
    faultMarker([fault], manifest) +
    '\nexpect(received).toEqual(expected)\n["UNHANDLED_BROWSER_ERROR"]';
  const result = {
    status: 'failed',
    errorLocation: {
      file: '/checked/source/apps/web/e2e/post-r18-certification/fixtures.ts',
      line: 300,
      column: 7,
    },
    error: { message },
  };
  assert.deepEqual(safeBrowserFailure(result, '/checked/source', { source, web }).browserFaults, [
    fault,
  ]);
  assert.equal(safeBrowserFailure(result, '/checked/source').browserFaults, undefined);
  assert.equal(
    safeBrowserFailure({ ...result, errorLocation: undefined }, '/checked/source', { source, web })
      .browserFaults,
    undefined,
  );
});
test('browser fault manifests reject unverified inputs without making network requests', () => {
  const { source, web } = faultRuntime();
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = () => {
    calls++;
    throw new Error('unexpected network call');
  };
  try {
    for (const changed of [
      { ...web, sourceSha: 'd'.repeat(40) },
      { ...web, origin: 'https://private@example.invalid' },
      { ...web, files: [...web.files, web.files[0]] },
      { ...web, files: web.files.map((file) => ({ ...file, servedSha256: '9'.repeat(64) })) },
      { ...web, files: [{ ...web.files[0], path: '/assets/../private.js' }] },
      { ...web, files: [{ ...web.files[0], bytes: 32 * 1024 * 1024 + 1 }] },
    ])
      assert.throws(() => manifestFromRuntime(source, changed));
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
for (const origin of ['http://127.0.0.1:5324', 'https://approved.invalid']) {
  test(
    'owned browser fault manifest binds and cleans an ' +
      new URL(origin).protocol +
      ' origin input',
    () => {
      const { source, web } = faultRuntime();
      web.origin = origin;
      const manifest = manifestFromRuntime(source, web);
      if (process.platform === 'win32') {
        assert.throws(() => createOwnedFaultManifest(source, web), /evidence is invalid/u);
        return;
      }
      const owned = createOwnedFaultManifest(source, web);
      const directory = path.dirname(owned.filename);
      try {
        assert.equal(fs.statSync(directory).mode & 0o777, 0o700);
        assert.equal(fs.statSync(owned.filename).mode & 0o777, 0o600);
        assert.deepEqual(readFaultManifest(owned.filename, owned.sha256, web.origin), manifest);
        assert.throws(
          () => readFaultManifest(owned.filename, '9'.repeat(64), web.origin),
          /not trusted/u,
        );
        assert.throws(
          () => readFaultManifest(owned.filename, owned.sha256, 'https://other.invalid'),
          /not trusted/u,
        );
      } finally {
        owned.dispose();
      }
      assert.equal(fs.existsSync(directory), false);
      owned.dispose();
    },
  );
}
test('owned browser fault manifest reads reject links, weak permissions, growth and tampered bytes', () => {
  const { source, web } = faultRuntime();
  if (process.platform === 'win32') {
    assert.throws(() => createOwnedFaultManifest(source, web));
    return;
  }
  const owned = createOwnedFaultManifest(source, web);
  const originalRead = fs.readSync;
  try {
    fs.chmodSync(owned.filename, 0o644);
    assert.throws(
      () => readFaultManifest(owned.filename, owned.sha256, web.origin),
      /not trusted/u,
    );
    fs.chmodSync(owned.filename, 0o600);
    fs.renameSync(owned.filename, owned.filename + '.original');
    fs.symlinkSync(owned.filename + '.original', owned.filename);
    assert.throws(
      () => readFaultManifest(owned.filename, owned.sha256, web.origin),
      /not trusted/u,
    );
    fs.unlinkSync(owned.filename);
    fs.renameSync(owned.filename + '.original', owned.filename);
    let changed = false;
    fs.readSync = (...args) => {
      if (!changed) {
        changed = true;
        fs.appendFileSync(owned.filename, ' ');
      }
      return originalRead(...args);
    };
    assert.throws(
      () => readFaultManifest(owned.filename, owned.sha256, web.origin),
      /not trusted/u,
    );
    fs.readSync = originalRead;
    fs.writeFileSync(owned.filename, '{"private":"private@example.invalid"}');
    assert.throws(
      () => readFaultManifest(owned.filename, owned.sha256, web.origin),
      (error) => error.message === 'R35 browser fault manifest is not trusted.',
    );
  } finally {
    fs.readSync = originalRead;
    owned.dispose();
  }
});
test('owned browser fault cleanup refuses foreign entries and directory replacement', () => {
  const { source, web } = faultRuntime();
  if (process.platform === 'win32') {
    assert.throws(() => createOwnedFaultManifest(source, web));
    return;
  }
  const owned = createOwnedFaultManifest(source, web);
  const directory = path.dirname(owned.filename);
  const foreign = path.join(directory, 'foreign-entry');
  try {
    fs.writeFileSync(foreign, 'synthetic foreign entry');
    assert.throws(() => owned.dispose(), /evidence is invalid/u);
    assert.equal(fs.existsSync(owned.filename), true);
    assert.equal(fs.readFileSync(foreign, 'utf8'), 'synthetic foreign entry');
    fs.unlinkSync(foreign);
    fs.renameSync(directory, directory + '-original');
    fs.mkdirSync(directory, { mode: 0o700 });
    fs.writeFileSync(foreign, 'replacement directory entry');
    assert.throws(() => owned.dispose(), /evidence is invalid/u);
    assert.equal(fs.readFileSync(foreign, 'utf8'), 'replacement directory entry');
    fs.unlinkSync(foreign);
    fs.rmdirSync(directory);
    fs.renameSync(directory + '-original', directory);
  } finally {
    owned.dispose();
  }
});
test('browser fault manifest setup failure removes only owned files and preserves foreign entries', () => {
  const { source, web } = faultRuntime();
  if (process.platform === 'win32') {
    assert.throws(() => createOwnedFaultManifest(source, web));
    return;
  }
  const originalMkdtemp = fs.mkdtempSync;
  const originalWrite = fs.writeFileSync;
  let directory;
  try {
    fs.mkdtempSync = (...args) => {
      directory = originalMkdtemp(...args);
      return directory;
    };
    fs.writeFileSync = () => {
      throw new Error('synthetic write failure');
    };
    assert.throws(() => createOwnedFaultManifest(source, web), /setup failed/u);
    assert.equal(fs.existsSync(directory), false);
    fs.writeFileSync = () => {
      originalWrite(path.join(directory, 'foreign-entry'), 'synthetic foreign entry');
      throw new Error('synthetic write failure');
    };
    assert.throws(
      () => createOwnedFaultManifest(source, web),
      (error) =>
        error.code === 'R35_BROWSER_FAULT_MANIFEST_CLEANUP_FAILED' &&
        error.message === 'R35 browser fault manifest setup and cleanup failed.',
    );
    assert.equal(
      fs.readFileSync(path.join(directory, 'foreign-entry'), 'utf8'),
      'synthetic foreign entry',
    );
    assert.equal(fs.existsSync(path.join(directory, 'verified-browser-assets.json')), true);
  } finally {
    fs.mkdtempSync = originalMkdtemp;
    fs.writeFileSync = originalWrite;
    if (directory && fs.existsSync(directory)) {
      for (const filename of ['foreign-entry', 'verified-browser-assets.json'])
        fs.unlinkSync(path.join(directory, filename));
      fs.rmdirSync(directory);
    }
  }
});

test('browser failure diagnostics retain only approved structured failure locations and finite assertions', () => {
  const root = '/checked/source';
  const result = safeBrowserFailure(
    {
      status: 'failed',
      errorLocation: {
        file: root + '/apps/web/e2e/post-r18-certification/accessibility-locales.real-api.spec.ts',
        line: 51,
        column: 11,
      },
      error: {
        message: 'expect(private-value).toEqual(expected) private@example.invalid 123456',
        stack: 'private stack and authentication material',
        snippet: 'private document contents',
      },
      attachments: [{ body: 'private attachment' }],
    },
    root,
  );
  assert.deepEqual(result, {
    status: 'failed',
    location: {
      file: 'apps/web/e2e/post-r18-certification/accessibility-locales.real-api.spec.ts',
      line: 51,
      column: 11,
    },
    assertion: 'toEqual',
  });
  assert.doesNotMatch(JSON.stringify(result), /private|123456|checked/iu);
});
test('browser failure diagnostics reject outside paths, traversal, missing and unbounded positions', () => {
  for (const location of [
    { file: '/private/credentials.json', line: 1, column: 1 },
    { file: '/checked/source/apps/web/e2e/../secrets.ts', line: 1, column: 1 },
    { file: '/checked/source/apps/web/e2e/post-r18-certification/fixtures.ts', line: 0, column: 1 },
    {
      file: '/checked/source/apps/web/e2e/post-r18-certification/fixtures.ts',
      line: 1,
      column: 100001,
    },
    {
      file: '/checked/source/apps/web/e2e/post-r18-certification/fixtures.ts',
      line: '12',
      column: 1,
    },
    { file: '/checked/source/apps/web/e2e/post-r18-certification/fixtures.ts', line: 1 },
    undefined,
  ]) {
    assert.equal(safeBrowserFailure({ errorLocation: location }, '/checked/source').location, null);
  }
});
test('browser failure diagnostics never infer a failure location from raw stacks or declaration locations', () => {
  const file = '/checked/source/apps/web/e2e/post-r18-certification/fixtures.ts';
  assert.deepEqual(
    safeBrowserFailure(
      {
        status: 'passed',
        location: { file, line: 20, column: 1 },
        error: { stack: `Error: private\n at ${file}:51:11`, message: 'private matcher data' },
      },
      '/checked/source',
    ),
    { status: 'unknown', location: null, assertion: null },
  );
});
test('browser failure diagnostics accept Windows source paths and bounded serialized error locations', () => {
  const root = 'C:\\checked\\source';
  assert.deepEqual(
    safeBrowserFailure(
      {
        status: 'timedOut',
        errors: [
          {
            location: {
              file: root + '\\apps\\web\\e2e\\request-intake-helpers.ts',
              line: 20,
              column: 4,
            },
          },
        ],
        error: { message: 'expect(locator).\u001b[31mtoBeVisible\u001b[39m()' },
      },
      root,
    ),
    {
      status: 'timedOut',
      location: { file: 'apps/web/e2e/request-intake-helpers.ts', line: 20, column: 4 },
      assertion: 'toBeVisible',
    },
  );
  assert.equal(
    safeBrowserFailure({ error: { message: 'x'.repeat(65537) + '.toBe(200)' } }).assertion,
    null,
  );
});
test('browser failure diagnostics retain only the last finite actor annotation and handle malformed collections', () => {
  const diagnostic = safeBrowserFailure({
    status: 'failed',
    errors: { private: 'not an error list' },
    annotations: [
      { type: 'r35-actor', description: 'admin' },
      { type: 'r35-actor', description: 'payer' },
      { type: 'private-data', description: 'private@example.invalid' },
    ],
  });
  assert.deepEqual(diagnostic, {
    status: 'failed',
    location: null,
    assertion: null,
    actor: 'payer',
  });
  assert.equal(
    safeBrowserFailure({
      annotations: [
        { type: 'r35-actor', description: 'admin' },
        { type: 'r35-actor', description: 'private@example.invalid' },
      ],
    }).actor,
    undefined,
  );
  assert.equal(safeBrowserFailure({ annotations: 'private-value' }).actor, undefined);
});
test('browser teardown diagnostics retain only deduplicated observed fault categories', () => {
  const diagnostic = safeBrowserFailure(
    {
      status: 'failed',
      errorLocation: {
        file: '/checked/source/apps/web/e2e/post-r18-certification/fixtures.ts',
        line: 246,
        column: 7,
      },
      error: {
        message:
          'Unhandled application errors and real API failures are never hidden by a successful click.\n' +
          'expect(received).toEqual(expected)\n' +
          '\u001b[31m+ "UNHANDLED_BROWSER_ERROR",\n+ "API_SERVER_ERROR_503",\n' +
          '+ "UNHANDLED_BROWSER_ERROR"\u001b[39m\nprivate@example.invalid 123456 secret-response',
        stack: 'private stack with "API_SERVER_ERROR_599"',
      },
    },
    '/checked/source',
  );
  assert.deepEqual(diagnostic.observedFaultCategories, [
    'API_SERVER_ERROR_503',
    'UNHANDLED_BROWSER_ERROR',
  ]);
  assert.doesNotMatch(JSON.stringify(diagnostic), /private|123456|secret|599|checked/iu);
});
test('browser teardown diagnostics allow only the exact finite 5xx and browser-error categories', () => {
  const valid = Array.from({ length: 100 }, (_, index) => 'API_SERVER_ERROR_' + (500 + index));
  const invalid = [
    'API_SERVER_ERROR_499',
    'API_SERVER_ERROR_600',
    'API_SERVER_ERROR_5000',
    'API_SERVER_ERROR_500_private',
    'UNHANDLED_BROWSER_ERROR_private',
    ' UNHANDLED_BROWSER_ERROR',
    'unhandled_browser_error',
    'private@example.invalid',
  ];
  const diagnostic = safeBrowserFailure(
    {
      status: 'failed',
      errorLocation: {
        file: '/checked/source/apps/web/e2e/post-r18-certification/fixtures.ts',
        line: 246,
        column: 7,
      },
      error: {
        message:
          'Unhandled application errors and real API failures are never hidden by a successful click.\n' +
          'expect(received).toEqual(expected)\n' +
          JSON.stringify([...valid, ...invalid, ...valid, 'UNHANDLED_BROWSER_ERROR']),
      },
    },
    '/checked/source',
  );
  assert.deepEqual(diagnostic.observedFaultCategories, [...valid, 'UNHANDLED_BROWSER_ERROR']);
  assert.doesNotMatch(JSON.stringify(diagnostic), /private|499|600|5000|unhandled_browser_error/u);
});
test('browser teardown diagnostics require the source-bound assertion and bounded primary message', () => {
  const location = {
    file: '/checked/source/apps/web/e2e/post-r18-certification/fixtures.ts',
    line: 246,
    column: 7,
  };
  const message =
    'Unhandled application errors and real API failures are never hidden by a successful click.\n' +
    'expect(received).toEqual(expected)\n["UNHANDLED_BROWSER_ERROR"]';
  for (const result of [
    { status: 'passed', errorLocation: location, error: { message } },
    { status: 'failed', error: { message } },
    { status: 'failed', location, error: { message } },
    {
      status: 'failed',
      errorLocation: { ...location, file: '/private/fixtures.ts' },
      error: { message },
    },
    {
      status: 'failed',
      errorLocation: {
        ...location,
        file: '/checked/source/apps/web/e2e/post-r18-certification/accessibility-locales.real-api.spec.ts',
      },
      error: { message },
    },
    {
      status: 'failed',
      errorLocation: location,
      error: { message: message.replace('.toEqual(', '.toBe(') },
    },
    {
      status: 'failed',
      errorLocation: location,
      error: { message: 'expect(received).toEqual(expected) ["UNHANDLED_BROWSER_ERROR"]' },
    },
    { status: 'failed', errorLocation: location, error: { stack: message } },
    { status: 'failed', errorLocation: location, error: { message: { private: message } } },
    { status: 'failed', errorLocation: location, error: { message: 'x'.repeat(65537) + message } },
  ]) {
    assert.equal(safeBrowserFailure(result, '/checked/source').observedFaultCategories, undefined);
  }
});
test('browser accessibility diagnostics retain fixed rules and color metrics without DOM or private fields', () => {
  const result = safeBrowserFailure({
    status: 'failed',
    annotations: [
      { type: 'r35-actor', description: 'seeker' },
      {
        type: 'r35-accessibility-rules',
        description: JSON.stringify({
          actor: 'seeker',
          private: 'private@example.invalid',
          violations: [
            {
              id: 'color-contrast',
              impact: 'serious',
              nodes: 2,
              html: '<div>private@example.invalid</div>',
              target: '#private-target',
              colors: [
                {
                  foreground: '#ABCDEF',
                  background: '#FFFFFF',
                  contrastRatio: 1.234567,
                  private: 'private-color',
                },
                { foreground: ['#abcdef'], background: '#ffffff', contrastRatio: 2 },
                { foreground: '#abc', background: '#ffffff', contrastRatio: 2 },
                { foreground: '#abcdef', background: '#ffffff', contrastRatio: 99 },
              ],
            },
            { id: 'button-name', impact: 'critical', nodes: 1, target: '#private-button' },
            { id: 'button-name', impact: 'critical', nodes: 7 },
            { id: 'private-rule', impact: 'serious', nodes: 1 },
            { id: 'label', impact: 'private-impact', nodes: 1 },
            { id: 'link-name', impact: 'serious', nodes: '1' },
          ],
        }),
      },
    ],
  });
  assert.deepEqual(result.accessibility, {
    rules: [
      {
        id: 'color-contrast',
        impact: 'serious',
        nodes: 2,
        colors: [{ foreground: '#abcdef', background: '#ffffff', contrastRatio: 1.235 }],
      },
      { id: 'button-name', impact: 'critical', nodes: 1 },
    ],
  });
  assert.doesNotMatch(JSON.stringify(result), /private|target|html/iu);
});
test('browser reflow diagnostics retain bounded fixed-label geometry and never choose ambiguous elements', () => {
  const result = safeBrowserFailure({
    annotations: [
      { type: 'r35-actor', description: 'admin' },
      {
        type: 'r35-reflow',
        description: JSON.stringify({
          actor: 'admin',
          scalePercent: 200,
          viewportWidth: 320,
          scrollWidth: 412,
          rootFontSize: 32,
          html: 'private-root',
          elements: [
            {
              label: 'ADMIN_HEADER_BACK',
              count: 1,
              left: -12.34567,
              right: 354.12345,
              width: 366.46912,
              clientWidth: 366,
              scrollWidth: 366,
              overflowX: 'hidden',
              text: 'private-name',
              selector: '#private-selector',
              href: 'https://private.invalid',
            },
            {
              label: 'ADMIN_REFRESH',
              count: 2,
              left: 100,
              width: 200,
              text: 'private-match',
              overflowX: 'auto',
            },
            { label: 'ADMIN_CURRENCY_FILTER', count: 0, right: 400, overflowX: 'clip' },
            {
              label: 'ADMIN_TYPE_FILTER',
              count: 1,
              left: -100001,
              right: '400',
              width: -1,
              clientWidth: null,
              scrollWidth: 100001,
              overflowX: 'private-css-value',
            },
            { label: 'private-label', count: 1, width: 100 },
            { label: 'ADMIN_HEADER_BACK', count: 1, width: 999 },
          ],
        }),
      },
    ],
  });
  assert.deepEqual(result.reflow, {
    scalePercent: 200,
    viewportWidth: 320,
    scrollWidth: 412,
    rootFontSize: 32,
    elements: [
      {
        label: 'ADMIN_HEADER_BACK',
        count: 1,
        left: -12.346,
        right: 354.123,
        width: 366.469,
        clientWidth: 366,
        scrollWidth: 366,
        overflowX: 'hidden',
      },
      { label: 'ADMIN_REFRESH', count: 2 },
      { label: 'ADMIN_CURRENCY_FILTER', count: 0 },
      { label: 'ADMIN_TYPE_FILTER', count: 1 },
    ],
  });
  assert.doesNotMatch(JSON.stringify(result), /private|selector|href|html|text/iu);
});
test('browser reflow diagnostics cover the32 approved regions and only closed overflow values', () => {
  const labels = [
    'ADMIN_WORKSPACE_NAV',
    'ADMIN_HEADER_BACK',
    'ADMIN_HEADER_ACTIONS',
    'ADMIN_REFRESH',
    'ADMIN_TYPE_FILTER',
    'ADMIN_CURRENCY_FILTER',
    'ADMIN_INTEGRATION_LINKS',
    'ADMIN_EXCEPTION_PAGINATION',
    'ADMIN_MAIN',
    'ADMIN_LEDGER',
    'ADMIN_PENDING_TOTALS',
    'ADMIN_RECORDS_CARDS',
    'ADMIN_RECORDS_TABLE',
    'ADMIN_RECONCILIATION',
    'ADMIN_HEADER',
    'ADMIN_INTRO',
    'ADMIN_INTRO_SCOPE',
    'ADMIN_INTRO_TITLE',
    'ADMIN_INTRO_SCOPE_NOTE',
    'ADMIN_INTRO_ACCESS_NOTE',
    'ADMIN_REFRESH_ROW',
    'ADMIN_READ_TIME',
    'ADMIN_SUMMARY',
    'ADMIN_SCALE_NOTICE',
    'ADMIN_RECORDS',
    'ADMIN_FILTER_ROW',
    'ADMIN_TYPE_LABEL',
    'ADMIN_CURRENCY_LABEL',
    'ADMIN_EXPORT',
    'ADMIN_RECORDS_PAGINATION',
    'ADMIN_RECORDS_READ_TIME',
    'ADMIN_PRIVATE_NOTES',
  ];
  const values = ['visible', 'hidden', 'clip', 'scroll', 'auto'];
  const elements = labels.map((label, index) => ({
    label,
    count: 1,
    overflowX: values[index % values.length],
  }));
  const result = safeBrowserFailure({
    annotations: [
      { type: 'r35-actor', description: 'admin' },
      {
        type: 'r35-reflow',
        description: JSON.stringify({
          actor: 'admin',
          scalePercent: 200,
          viewportWidth: 320,
          scrollWidth: 584,
          rootFontSize: 32,
          elements,
        }),
      },
    ],
  });
  assert.equal(result.reflow.elements.length, 32);
  assert.deepEqual(result.reflow.elements, elements);
});
test('browser detail diagnostics reject stale actors, oversized data, malformed JSON and invalid counts', () => {
  for (const description of [
    'private-invalid-json',
    'x'.repeat(16385),
    'null',
    '[]',
    JSON.stringify({ actor: 'payer', violations: [{ id: 'label', impact: 'serious', nodes: 1 }] }),
    JSON.stringify({
      actor: 'admin',
      violations: Array(71).fill({ id: 'label', impact: 'serious', nodes: 1 }),
    }),
    ...[0, -1, 100001, 1.5, '2', null].map((nodes) =>
      JSON.stringify({
        actor: 'admin',
        violations: [{ id: 'label', impact: 'serious', nodes }],
      }),
    ),
  ]) {
    assert.equal(
      safeBrowserFailure({
        annotations: [
          { type: 'r35-actor', description: 'admin' },
          { type: 'r35-accessibility-rules', description },
        ],
      }).accessibility,
      undefined,
    );
  }
  const valid = {
    actor: 'admin',
    scalePercent: 200,
    viewportWidth: 320,
    scrollWidth: 400,
    rootFontSize: 32,
    elements: [],
  };
  for (const invalid of [
    { actor: 'seeker' },
    { scalePercent: 201 },
    { viewportWidth: 0 },
    { viewportWidth: 320.5 },
    { scrollWidth: 100001 },
    { rootFontSize: null },
    { rootFontSize: '32' },
    { rootFontSize: 1001 },
    { elements: Array(33).fill({ label: 'ADMIN_REFRESH', count: 1 }) },
  ]) {
    assert.equal(
      safeBrowserFailure({
        annotations: [
          { type: 'r35-actor', description: 'admin' },
          { type: 'r35-reflow', description: JSON.stringify({ ...valid, ...invalid }) },
        ],
      }).reflow,
      undefined,
    );
  }
});
test('browser detail diagnostics never fall back to earlier annotations after a malformed final value', () => {
  const details = { actor: 'admin', violations: [{ id: 'label', impact: null, nodes: 1 }] };
  const result = safeBrowserFailure({
    annotations: [
      { type: 'r35-actor', description: 'admin' },
      { type: 'r35-accessibility-rules', description: JSON.stringify(details) },
      { type: 'r35-accessibility-rules', description: 'invalid' },
    ],
  });
  assert.equal(result.accessibility, undefined);
  assert.equal(
    safeBrowserFailure({
      annotations: [
        { type: 'r35-actor', description: 'private-actor' },
        { type: 'r35-accessibility-rules', description: JSON.stringify(details) },
      ],
    }).accessibility,
    undefined,
  );
});
test('browser HTTP observations retain only the fixed operation and finite status values', () => {
  const diagnostic = safeBrowserFailure({
    annotations: [
      {
        type: 'r35-http-status',
        description: JSON.stringify({
          operation: 'REOPEN_BOOKING',
          expected: 200,
          actual: 304,
          url: '/v1/me/bookings/private-record',
          body: 'private-response',
        }),
      },
    ],
  });
  assert.deepEqual(diagnostic.http, {
    operation: 'REOPEN_BOOKING',
    expectedStatus: 200,
    actualStatus: 304,
  });
  assert.doesNotMatch(JSON.stringify(diagnostic), /private|url|body/iu);
});
test('browser HTTP observations reject arbitrary operations, invalid statuses and stale fallback', () => {
  const valid = { operation: 'REOPEN_BOOKING', expected: 200, actual: 401 };
  for (const description of [
    'null',
    'invalid',
    'x'.repeat(257),
    ...[
      { operation: 'private-route' },
      { expected: 201 },
      { actual: '304' },
      { actual: null },
      { actual: 99 },
      { actual: 600 },
      { actual: 200.5 },
    ].map((invalid) => JSON.stringify({ ...valid, ...invalid })),
  ]) {
    assert.equal(
      safeBrowserFailure({
        annotations: [
          { type: 'r35-http-status', description: JSON.stringify(valid) },
          { type: 'r35-http-status', description },
        ],
      }).http,
      undefined,
    );
  }
});
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const source = {
  head: 'a'.repeat(40),
  tree: 'b'.repeat(40),
  dirty: false,
  workingSourceSha256: 'c'.repeat(64),
  migrationsSha256: 'd'.repeat(64),
  contractsSha256: 'e'.repeat(64),
  lockSha256: 'f'.repeat(64),
};
function authority() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const now = Date.parse('2026-12-11T12:00:00Z');
  const manifest = {
    schemaVersion: 1,
    dataScope: 'DISPOSABLE_OWNED_TEST_ACCOUNTS',
    moneyScope: 'SANDBOX_SYNTHETIC_MANUAL_XTS',
    actualMailDelivery: true,
    privateInputDirectory: path.join(os.tmpdir(), 'r35-approved-inputs'),
    source,
    apiOrigin: 'https://api-r35.example.invalid',
    webOrigin: 'https://web-r35.example.invalid',
    credentialsSha256: '1'.repeat(64),
    authCookiePrefix: 'hsm_staging',
    sourceCi: {
      mode: 'PROTECTED_MERGE_PUSH',
      branch: 'develop',
      pullRequestNumber: 290,
      runId: 100,
      runAttempt: 1,
      artifactId: 200,
      summarySha256: '4'.repeat(64),
      archiveSha256: '5'.repeat(64),
    },
    webFiles: ['/index.html', '/assets/app.js'].map((path) => ({
      path,
      bytes: 10,
      sha256: '2'.repeat(64),
    })),
  };
  const payload = {
    schemaVersion: 1,
    scope: 'R35_HOSTED_ISOLATED_SYNTHETIC_LIFECYCLE',
    manifestSha256: sha(Buffer.from(JSON.stringify(manifest))),
    nonce: '3'.repeat(64),
    issuedAt: '2026-12-11T11:59:00Z',
    expiresAt: '2026-12-11T12:29:00Z',
  };
  const input = () => ({
    manifestBytes: Buffer.from(JSON.stringify(manifest)),
    approvalBytes: Buffer.from(
      JSON.stringify({
        payload,
        signature: sign(null, Buffer.from(canonical(payload)), privateKey).toString('base64'),
      }),
    ),
    keyBytes: publicKey.export({ type: 'spki', format: 'pem' }),
    trustedFingerprint: sha(publicKey.export({ type: 'spki', format: 'der' })),
    source,
    now,
  });
  const rebind = () => {
    payload.manifestSha256 = sha(Buffer.from(JSON.stringify(manifest)));
  };
  return { manifest, payload, input, rebind, now };
}
test('CLI has separate CI and explicitly authorized hosted modes', () => {
  assert.equal(parseArgs(['--ci', '--output', path.join(os.tmpdir(), 'evidence')])['--ci'], true);
});
for (const flags of [
  [],
  ['--ci', '--apply'],
  ['--ci', '--ci'],
  ['--ci', '--bypass'],
  ['--apply', '--output', path.join(os.tmpdir(), 'r35')],
  ['--ci', '--output', 'relative'],
  ['--ci', '--output', path.join(os.tmpdir(), 'r35'), '--manifest', 'ignored'],
])
  test('rejects incomplete or ambiguous CLI ' + flags.join(' '), () =>
    assert.throws(() => parseArgs(flags), /R35/u),
  );
test('canonical G3 gate runs before hosted authority and has no override', () => {
  let calls = 0;
  assert.throws(
    () =>
      requireCanonicalGate((_binary, args) => {
        calls += 1;
        assert.deepEqual(args.slice(-2), ['--ready', 'R35']);
        return { status: 1 };
      }),
    /canonical G3\/R35 readiness is blocked/u,
  );
  assert.equal(calls, 1);
  assert.throws(() => requireCanonicalGate(() => ({ status: 0, signal: 'SIGTERM' })), /blocked/u);
});
test('disposable CI requires explicit loopback database, Redis and ClamAV', () => {
  const env = {
    RUN_DB_INTEGRATION: '1',
    NODE_ENV: 'test',
    APP_ENV: 'test',
    DATABASE_URL: 'postgresql://test:test@127.0.0.1:5432/r35_ci_admin',
    REDIS_HOST: '127.0.0.1',
    REDIS_PORT: '6379',
    CLAMAV_HOST: '127.0.0.1',
    CLAMAV_PORT: '3310',
  };
  assert.doesNotThrow(() => guardCiEnvironment(env));
  for (const change of [
    { APP_ENV: 'production' },
    { DATABASE_URL: 'postgresql://test:test@remote.invalid:5432/r35_ci_admin' },
    { DATABASE_URL: 'postgresql://test:test@127.0.0.1:5432/retained_owner_data' },
    { REDIS_HOST: 'remote.invalid' },
    { CLAMAV_HOST: 'remote.invalid' },
  ])
    assert.throws(() => guardCiEnvironment({ ...env, ...change }), /R35/u);
});
test('R35 fixture accepts only the bounded pool parameters produced by the actual Jest setup', () => {
  const env = { DATABASE_URL: 'postgresql://test:test@127.0.0.1:5432/r35_ci_admin' };
  const setup = path.resolve(__dirname, '../../../apps/api/test/support/bound-db-pool.cjs');
  vm.runInNewContext(fs.readFileSync(setup, 'utf8'), { process: { env }, URL });
  assert.equal(new URL(env.DATABASE_URL).search, '?connection_limit=5&pool_timeout=20');
  assert.equal(validCiDatabaseTarget(env.DATABASE_URL, { allowBoundedPool: true }), true);
  assert.equal(validCiDatabaseTarget(env.DATABASE_URL), false);
});
test('Jest pool bounds never authorize another database, host, port or fragment', () => {
  for (const value of [
    'postgresql://test:test@remote.invalid:5432/r35_ci_admin',
    'postgresql://test:test@127.0.0.1:5432/retained_owner_data',
    'postgresql://test:test@127.0.0.1/r35_ci_admin',
    'postgresql://test:test@127.0.0.1:0/r35_ci_admin',
    'postgresql://127.0.0.1:5432/r35_ci_admin',
  ])
    assert.equal(
      validCiDatabaseTarget(value + '?connection_limit=5&pool_timeout=20', {
        allowBoundedPool: true,
      }),
      false,
    );
  assert.equal(
    validCiDatabaseTarget(
      'postgresql://test:test@127.0.0.1:5432/r35_ci_admin?connection_limit=5&pool_timeout=20#override',
      { allowBoundedPool: true },
    ),
    false,
  );
});
for (const query of [
  '?host=remote.invalid',
  '?hostaddr=192.0.2.1',
  '?schema=private',
  '?options=-csearch_path%3Dprivate',
  '?connection_limit=50&pool_timeout=20',
  '?connection_limit=5&pool_timeout=0',
  '?connection_limit=5',
  '?pool_timeout=20',
  '?connection_limit=5&pool_timeout=20&host=remote.invalid',
  '?connection_limit=5&connection_limit=5&pool_timeout=20',
  '?connection_limit=5&pool_timeout=20&pool_timeout=20',
])
  test(
    'bounded R35 pool support still rejects target or ambiguous parameter override ' + query,
    () => {
      assert.equal(
        validCiDatabaseTarget('postgresql://test:test@127.0.0.1:5432/r35_ci_admin' + query, {
          allowBoundedPool: true,
        }),
        false,
      );
    },
  );
test('valid independently signed unit approval binds exact source and target bytes', () => {
  const a = authority();
  const result = authorizeHosted(a.input());
  assert.equal(result.manifest.apiOrigin, a.manifest.apiOrigin);
  assert.equal(result.nonce, a.payload.nonce);
});
test('hosted authority binds module-worker assets alongside the entry and JavaScript chunks', () => {
  const a = authority();
  const worker = {
    path: '/assets/pdf.worker.min-fixture.mjs',
    bytes: 42,
    sha256: '6'.repeat(64),
  };
  a.manifest.webFiles.push(worker);
  a.rebind();
  assert.deepEqual(authorizeHosted(a.input()).manifest.webFiles.at(-1), worker);
});
test('hosted authority rejects an approval which does not bind authentic source CI evidence', () => {
  const a = authority();
  delete a.manifest.sourceCi;
  a.rebind();
  assert.throws(() => authorizeHosted(a.input()), /source CI/u);
});
for (const prefix of [undefined, '', ' hsm_staging', 'HSM', 'hsm.staging', 'hsm;other'])
  test('hosted authority rejects an absent or ambiguous cookie prefix: ' + prefix, () => {
    const a = authority();
    a.manifest.authCookiePrefix = prefix;
    a.rebind();
    assert.throws(() => authorizeHosted(a.input()), /cookie prefix/u);
  });
for (const [label, mutate] of [
  [
    'expired approval',
    (a) => {
      a.payload.expiresAt = '2026-12-11T11:59:30Z';
    },
  ],
  [
    'future approval',
    (a) => {
      a.payload.issuedAt = '2026-12-11T12:01:00Z';
    },
  ],
  [
    'unbounded authority window',
    (a) => {
      a.payload.expiresAt = '2026-12-12T12:00:00Z';
    },
  ],
  [
    'missing nonce',
    (a) => {
      delete a.payload.nonce;
    },
  ],
  [
    'wrong operational scope',
    (a) => {
      a.payload.scope = 'PRODUCTION_ADMIN';
    },
  ],
  [
    'production data scope',
    (a) => {
      a.manifest.dataScope = 'RETAINED_DATA';
      a.rebind();
    },
  ],
  [
    'live money scope',
    (a) => {
      a.manifest.moneyScope = 'LIVE';
      a.rebind();
    },
  ],
  [
    'invented OTP source',
    (a) => {
      a.manifest.actualMailDelivery = false;
      a.rebind();
    },
  ],
  [
    'HTTP hosted origin',
    (a) => {
      a.manifest.apiOrigin = 'http://api.example.invalid';
      a.rebind();
    },
  ],
  [
    'credentials in URL',
    (a) => {
      a.manifest.apiOrigin = 'https://secret@api.example.invalid';
      a.rebind();
    },
  ],
  [
    'path traversal in asset',
    (a) => {
      a.manifest.webFiles[1].path = '/../private.js';
      a.rebind();
    },
  ],
  [
    'missing scripts',
    (a) => {
      a.manifest.webFiles.pop();
      a.rebind();
    },
  ],
  [
    'tampered source',
    (a) => {
      a.manifest.source = { ...source, head: '0'.repeat(40) };
      a.rebind();
    },
  ],
  [
    'unbound target bytes',
    (a) => {
      a.manifest.apiOrigin = 'https://changed.example.invalid';
    },
  ],
])
  test('hosted authority rejects ' + label, () => {
    const a = authority();
    mutate(a);
    assert.throws(() => authorizeHosted(a.input()), /R35/u);
  });
test('approval cannot supply its own trusted key or unsigned payload', () => {
  const a = authority();
  const input = a.input();
  input.trustedFingerprint = '0'.repeat(64);
  assert.throws(() => authorizeHosted(input), /trusted key/u);
  const tampered = a.input();
  const envelope = JSON.parse(tampered.approvalBytes);
  envelope.payload.nonce = 'f'.repeat(64);
  tampered.approvalBytes = Buffer.from(JSON.stringify(envelope));
  assert.throws(() => authorizeHosted(tampered), /signature/u);
});
test('regular inputs reject directories, oversize files and symlinks', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'r35-control-'));
  try {
    const file = path.join(directory, 'file.json');
    fs.writeFileSync(file, '{}');
    assert.equal(readRegular(file).toString(), '{}');
    assert.throws(() => readRegular(directory), /regular/u);
    assert.throws(() => readRegular(file, { max: 1 }), /regular/u);
    const link = path.join(directory, 'link.json');
    fs.symlinkSync(file, link);
    assert.throws(() => readRegular(link));
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
test('bounded HTTP refuses redirects, declared oversize and streamed oversize', async () => {
  await assert.rejects(
    boundedGet('https://unit.invalid', {
      request: async () =>
        new Response('', { status: 302, headers: { location: 'https://elsewhere.invalid' } }),
    }),
    /redirected/u,
  );
  await assert.rejects(
    boundedGet('https://unit.invalid', { maximum: 3, request: async () => new Response('1234') }),
    /exceeds/u,
  );
  await assert.rejects(
    boundedGet('https://unit.invalid', {
      maximum: 3,
      request: async () => new Response('1', { headers: { 'content-length': '4' } }),
    }),
    /exceeds/u,
  );
});
test('runtime identity compares actual API dependencies and served entry/chunk bytes', async () => {
  const api = 'https://api.example.invalid';
  const web = 'https://web.example.invalid';
  const entry = Buffer.from('<script type="module" src="/assets/app.js"></script>');
  const script = Buffer.from('const api = "' + api + '";');
  const files = [
    ['/index.html', entry],
    ['/assets/app.js', script],
  ].map(([path, bytes]) => ({ path, bytes: bytes.length, sha256: sha(bytes) }));
  const responses = new Map([
    [api + '/health/live', JSON.stringify({ status: 'ok', sourceSha: source.head })],
    [
      api + '/health/ready',
      JSON.stringify({
        ready: true,
        dependencies: [
          { name: 'postgres', status: 'up' },
          { name: 'redis', status: 'up' },
        ],
      }),
    ],
    [web + '/index.html', entry],
    [web + '/assets/app.js', script],
  ]);
  const request = async (url) => new Response(responses.get(url));
  assert.equal((await verifyRuntime(api, web, files, source, request)).api.sourceSha, source.head);
  responses.set(web + '/assets/app.js', Buffer.from('changed'));
  await assert.rejects(verifyRuntime(api, web, files, source, request), /artifact/u);
  responses.set(web + '/assets/app.js', script);
  responses.set(api + '/health/live', JSON.stringify({ status: 'ok', sourceSha: '0'.repeat(40) }));
  await assert.rejects(verifyRuntime(api, web, files, source, request), /source/u);
});
test('artifact enumeration hashes actual entry, JavaScript and CSS, without uploading screenshots', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'r35-artifacts-'));
  try {
    fs.mkdirSync(path.join(directory, 'assets'));
    fs.writeFileSync(path.join(directory, 'index.html'), 'entry');
    fs.writeFileSync(path.join(directory, 'assets', 'app.js'), 'script');
    fs.writeFileSync(path.join(directory, 'assets', 'pdf.worker.min-fixture.mjs'), 'module worker');
    fs.writeFileSync(path.join(directory, 'assets', 'app.css'), 'css');
    fs.writeFileSync(path.join(directory, 'sensitive.png'), 'not uploaded');
    const files = await artifactFiles(directory);
    assert.equal(files.length, 4);
    assert.deepEqual(
      files.find((file) => file.path.endsWith('.mjs')),
      {
        path: '/assets/pdf.worker.min-fixture.mjs',
        bytes: Buffer.byteLength('module worker'),
        sha256: sha(Buffer.from('module worker')),
      },
    );
    assert(files.every((file) => !file.path.endsWith('.png')));
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

async function moduleWorkerRuntime(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'r35-module-worker-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const api = 'https://api.example.invalid';
  const web = 'https://web.example.invalid';
  const workerPath = '/assets/pdf.worker.min-fixture.mjs';
  const assets = new Map([
    ['/index.html', Buffer.from('<script type="module" src="/assets/app.js"></script>')],
    ['/assets/app.js', Buffer.from('const api="' + api + '";import("./identity-pdf.js");')],
    [
      '/assets/identity-pdf.js',
      // Vite emits pdfjs's ?url import as an absolute module-worker asset constant.
      Buffer.from('const workerUrl="' + workerPath + '";import("./pdf.js");export { workerUrl };'),
    ],
    [
      '/assets/pdf.js',
      // The same real pdfjs bundle retains a default used only in its Node branch.
      Buffer.from(
        'const isNodeJS=typeof process==="object"&&process.versions?.node;' +
          'if(isNodeJS)globalThis.workerSrc||="./pdf.worker.mjs";',
      ),
    ],
    [workerPath, Buffer.from('export const WorkerMessageHandler = {};')],
  ]);
  fs.mkdirSync(path.join(directory, 'assets'));
  for (const [resource, bytes] of assets)
    fs.writeFileSync(path.join(directory, resource.slice(1)), bytes);
  const files = await artifactFiles(directory);
  const responses = new Map([
    [api + '/health/live', JSON.stringify({ status: 'ok', sourceSha: source.head })],
    [
      api + '/health/ready',
      JSON.stringify({
        ready: true,
        dependencies: [
          { name: 'postgres', status: 'up' },
          { name: 'redis', status: 'up' },
        ],
      }),
    ],
    ...[...assets].map(([resource, bytes]) => [web + resource, bytes]),
  ]);
  const requests = [];
  const request = async (url) => {
    requests.push(url);
    return responses.has(url)
      ? new Response(responses.get(url))
      : new Response('', { status: 404 });
  };
  return { directory, api, web, workerPath, assets, files, responses, requests, request };
}
test('runtime verifies Vite URL-imported PDF module worker bytes', async (t) => {
  const fixture = await moduleWorkerRuntime(t);
  const { api, web, workerPath, assets, files, request, requests } = fixture;
  const verified = await verifyRuntime(api, web, files, source, request);
  assert.equal(verified.web.files.length, assets.size);
  const worker = verified.web.files.find((file) => file.path === workerPath);
  assert.equal(worker.servedSha256, sha(assets.get(workerPath)));
  assert(requests.includes(web + workerPath));
  assert(!requests.includes(web + '/assets/pdf.worker.mjs'));
});
test('runtime refuses a served module worker omitted from the approved inventory', async (t) => {
  const { api, web, workerPath, files, request, requests } = await moduleWorkerRuntime(t);
  await assert.rejects(
    verifyRuntime(
      api,
      web,
      files.filter((file) => file.path !== workerPath),
      source,
      request,
    ),
    /unverified JavaScript/u,
  );
  assert(!requests.includes(web + workerPath));
});
test('runtime refuses a missing module worker response', async (t) => {
  const { api, web, workerPath, files, responses, request, requests } =
    await moduleWorkerRuntime(t);
  responses.delete(web + workerPath);
  await assert.rejects(verifyRuntime(api, web, files, source, request), /request failed/u);
  assert(requests.includes(web + workerPath));
});
test('runtime refuses tampered module worker bytes', async (t) => {
  const { api, web, workerPath, files, responses, request } = await moduleWorkerRuntime(t);
  responses.set(web + workerPath, Buffer.from('export const WorkerMessageHandler = null;'));
  await assert.rejects(verifyRuntime(api, web, files, source, request), /reviewed bytes/u);
});
test('runtime refuses an emitted module worker absent from the served reference graph', async (t) => {
  const { directory, api, web, responses, request, requests } = await moduleWorkerRuntime(t);
  const resource = '/assets/unreferenced-worker.mjs';
  const bytes = Buffer.from('export const unexpected = true;');
  fs.writeFileSync(path.join(directory, resource.slice(1)), bytes);
  responses.set(web + resource, bytes);
  const files = await artifactFiles(directory);
  assert(files.some((file) => file.path === resource));
  await assert.rejects(verifyRuntime(api, web, files, source, request), /complete approved/u);
  assert(!requests.includes(web + resource));
});

test('approved nonce consumption is single use within its signed persistent directory', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'r35-nonce-'));
  try {
    const authorization = {
      manifest: { privateInputDirectory: await fs.promises.realpath(directory) },
      nonce: 'a'.repeat(64),
    };
    await consumeApprovalNonce(authorization, directory);
    await assert.rejects(consumeApprovalNonce(authorization, directory), { code: 'EEXIST' });
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
test('concurrent attempts cannot consume the same signed persistent nonce twice', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'r35-nonce-race-'));
  try {
    const authorization = {
      manifest: { privateInputDirectory: await fs.promises.realpath(directory) },
      nonce: 'b'.repeat(64),
    };
    const attempts = await Promise.allSettled([
      consumeApprovalNonce(authorization, directory),
      consumeApprovalNonce(authorization, directory),
    ]);
    assert.equal(attempts.filter((attempt) => attempt.status === 'fulfilled').length, 1);
    const failure = attempts.find((attempt) => attempt.status === 'rejected');
    assert.equal(failure.reason.code, 'EEXIST');
    assert.deepEqual(fs.readdirSync(directory), ['consumed-' + authorization.nonce]);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
test('copying credentials into a fresh directory cannot replay an approved nonce', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'r35-nonce-copy-'));
  try {
    await assert.rejects(
      consumeApprovalNonce(
        {
          manifest: { privateInputDirectory: path.join(directory, 'elsewhere') },
          nonce: 'a'.repeat(64),
        },
        directory,
      ),
      /signed persistent nonce directory/u,
    );
    assert.deepEqual(fs.readdirSync(directory), []);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

for (const [label, change] of [
  [
    'PostgreSQL host query override',
    { DATABASE_URL: 'postgresql://test:test@127.0.0.1:5432/r35_ci_admin?host=remote.invalid' },
  ],
  [
    'PostgreSQL fragment',
    { DATABASE_URL: 'postgresql://test:test@127.0.0.1:5432/r35_ci_admin#remote' },
  ],
  ['PostgreSQL missing credentials', { DATABASE_URL: 'postgresql://127.0.0.1:5432/r35_ci_admin' }],
  [
    'PostgreSQL missing explicit port',
    { DATABASE_URL: 'postgresql://test:test@127.0.0.1/r35_ci_admin' },
  ],
  ['PostgreSQL zero port', { DATABASE_URL: 'postgresql://test:test@127.0.0.1:0/r35_ci_admin' }],
  ['Redis host query override', { REDIS_URL: 'redis://127.0.0.1:6379/12?host=remote.invalid' }],
  ['Redis fragment', { REDIS_URL: 'redis://127.0.0.1:6379/12#remote' }],
  ['Redis zero port', { REDIS_URL: 'redis://127.0.0.1:0/12' }],
  ['Redis missing explicit port', { REDIS_URL: 'redis://127.0.0.1/12' }],
  ['Redis host-port overflow', { REDIS_PORT: '65536' }],
  ['ClamAV port zero', { CLAMAV_PORT: '0' }],
])
  test('isolated CI rejects ' + label, () => {
    const env = {
      RUN_DB_INTEGRATION: '1',
      NODE_ENV: 'test',
      APP_ENV: 'test',
      DATABASE_URL: 'postgresql://test:test@127.0.0.1:5432/r35_ci_admin',
      REDIS_HOST: '127.0.0.1',
      REDIS_PORT: '6379',
      CLAMAV_HOST: '127.0.0.1',
      CLAMAV_PORT: '3310',
    };
    assert.throws(() => guardCiEnvironment({ ...env, ...change }), /R35/u);
  });

for (const linkFallback of [false, true]) {
  test(
    'opened input identity rejects replacement before reading: fallback=' + linkFallback,
    (t) => {
      const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'r35-read-race-'));
      t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
      const file = path.join(directory, 'input');
      const other = path.join(directory, 'other');
      fs.writeFileSync(file, 'original');
      fs.writeFileSync(other, 'replacement');
      const input = linkFallback ? path.join(directory, 'link') : file;
      if (linkFallback) fs.symlinkSync(file, input);
      const open = fs.openSync;
      const read = fs.readSync;
      let inputFd;
      let reads = 0;
      t.mock.method(fs, 'openSync', (name, flags, ...rest) => {
        if (name !== input) return open(name, flags, ...rest);
        if (linkFallback) flags &= ~(fs.constants.O_NOFOLLOW || 0);
        inputFd = open(linkFallback ? input : other, flags, ...rest);
        return inputFd;
      });
      t.mock.method(fs, 'readSync', (fd, ...args) => {
        if (fd === inputFd) reads += 1;
        return read(fd, ...args);
      });
      assert.throws(() => readRegular(input), /regular/u);
      assert.equal(reads, 0);
      assert.throws(() => fs.fstatSync(inputFd), { code: 'EBADF' });
    },
  );
}
test('growing input is bounded and refused on the opened descriptor', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'r35-read-growth-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'input');
  fs.writeFileSync(file, 'original');
  const read = fs.readSync;
  let mutated = false;
  let requested = 0;
  t.mock.method(fs, 'readSync', (fd, buffer, offset, length, position) => {
    if (!mutated) {
      mutated = true;
      fs.appendFileSync(file, 'x'.repeat(4096));
    }
    requested += length;
    return read(fd, buffer, offset, length, position);
  });
  assert.throws(() => readRegular(file, { max: 32 }), /changed/u);
  assert(requested <= 33);
});
test('independent operator destinations must match the signed authority', () => {
  const a = authority();
  const authorization = authorizeHosted(a.input());
  const targets = { apiOrigin: a.manifest.apiOrigin, webOrigin: a.manifest.webOrigin };
  assert.deepEqual(approvedTargets(authorization, targets), targets);
  assert.throws(
    () => approvedTargets(authorization, { ...targets, webOrigin: 'https://other.invalid' }),
    /destinations/u,
  );
  assert.throws(
    () => approvedTargets(authorization, { ...targets, apiOrigin: 'http://127.0.0.1' }),
    /HTTPS/u,
  );
});
test('runtime requests follow served assets and never transmit an unreferenced private manifest path', async () => {
  const api = 'https://api.example.invalid';
  const web = 'https://web.example.invalid';
  const entry = Buffer.from('<script src="/assets/app.js"></script>');
  const script = Buffer.from(
    'const api="' + api + '"; const dependencies=["assets/chunk.js"]; navigator.serviceWorker.register("/sw.js");',
  );
  const worker = Buffer.from('importScripts("/push-worker.js");');
  const pushWorker = Buffer.from('self.addEventListener("push", () => {});');
  const chunk = Buffer.from('export const loaded=true;');
  const data = new Map([
    [api + '/health/live', JSON.stringify({ status: 'ok', sourceSha: source.head })],
    [
      api + '/health/ready',
      JSON.stringify({
        ready: true,
        dependencies: [
          { name: 'postgres', status: 'up' },
          { name: 'redis', status: 'up' },
        ],
      }),
    ],
    [web + '/index.html', entry],
    [web + '/assets/app.js', script],
    [web + '/assets/chunk.js', chunk],
    [web + '/sw.js', worker],
    [web + '/push-worker.js', pushWorker],
  ]);
  const files = [
    ['/index.html', entry],
    ['/assets/app.js', script],
    ['/assets/chunk.js', chunk],
    ['/sw.js', worker],
    ['/push-worker.js', pushWorker],
  ].map(([path, bytes]) => ({ path, bytes: bytes.length, sha256: sha(bytes) }));
  const requests = [];
  const request = async (url) => {
    requests.push(url);
    assert(data.has(url));
    return new Response(data.get(url));
  };
  assert.equal((await verifyRuntime(api, web, files, source, request)).web.files.length, 5);
  data.set(web + '/push-worker.js', Buffer.from('unexpected worker'));
  await assert.rejects(verifyRuntime(api, web, files, source, request), /reviewed bytes/u);
  data.set(web + '/push-worker.js', pushWorker);
  requests.length = 0;
  for (const extension of ['js', 'mjs'])
    await assert.rejects(
      verifyRuntime(
        api,
        web,
        [
          ...files,
          { path: '/private-unreferenced.' + extension, bytes: 1, sha256: '0'.repeat(64) },
        ],
        source,
        request,
      ),
      /complete approved/u,
    );
  assert(!requests.some((url) => url.includes('private-unreferenced')));
  for (const extension of ['js', 'mjs']) {
    const hostileEntry = Buffer.from(
      '<script src="https://foreign.invalid/app.' + extension + '"></script>',
    );
    data.set(web + '/index.html', hostileEntry);
    const hostileFiles = [
      { path: '/index.html', bytes: hostileEntry.length, sha256: sha(hostileEntry) },
      files[1],
    ];
    await assert.rejects(
      verifyRuntime(api, web, hostileFiles, source, request),
      /unexpected destination/u,
    );
  }
  assert(!requests.some((url) => url.includes('foreign.invalid')));
});

test('platform directory-open errors reject without disclosing the private filename', (t) => {
  const input = path.join(os.tmpdir(), 'private-operator-input');
  t.mock.method(fs, 'openSync', () => {
    throw Object.assign(new Error('EISDIR: open ' + input), { code: 'EISDIR' });
  });
  assert.throws(
    () => readRegular(input),
    (error) => {
      assert.match(error.message, /regular file/u);
      assert(!error.message.includes(input));
      return true;
    },
  );
});

test('evidence reads never create missing files or change existing contents and permissions', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'r35-read-only-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const missing = path.join(directory, 'missing-input.json');
  assert.throws(() => readRegular(missing), /regular file/u);
  assert.equal(fs.existsSync(missing), false);
  const input = path.join(directory, 'existing-input.json');
  fs.writeFileSync(input, '{"evidence":"unchanged"}', { mode: 0o600 });
  const descriptor = fs.openSync(
    input,
    fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0),
    0o600,
  );
  try {
    const before = fs.fstatSync(descriptor);
    assert.equal(readRegular(input).toString(), '{"evidence":"unchanged"}');
    const after = fs.fstatSync(descriptor);
    assert.equal(after.mode, before.mode);
    assert.equal(after.size, before.size);
    assert.equal(after.mtimeMs, before.mtimeMs);
    assert.equal(fs.readFileSync(descriptor, 'utf8'), '{"evidence":"unchanged"}');
  } finally {
    fs.closeSync(descriptor);
  }
});
