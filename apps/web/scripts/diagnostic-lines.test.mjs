import assert from 'node:assert/strict';
import test from 'node:test';
import { diagnosticLines } from './diagnostic-lines.mjs';

const appId = 'com.bamrak.client';
const android = { appId, platform: 'android' };
const ios = { appId, platform: 'ios' };

test('keeps only the crashing application, its preamble and indented Retrace stack', () => {
  const thread = (id, value) =>
    '2026-12-28 18:02:15.432  ' + id + '  525 E AndroidRuntime: ' + value;
  const lines = [
    thread(98, 'FATAL EXCEPTION: unrelated'),
    thread(51, 'FATAL EXCEPTION: main'),
    thread(98, 'Process: com.bamrak.client.other, PID: 98'),
    thread(51, 'Process: com.bamrak.client, PID: 51'),
    thread(98, 'java.lang.RuntimeException: unrelated'),
    thread(51, 'java.lang.IllegalArgumentException: bad request'),
    thread(51, '\tat a.b.c(SourceFile:48)'),
    thread(51, 'Caused by: java.io.IOException: device busy'),
    thread(51, '    at x.y.a(SourceFile:54)'),
    thread(51, '\t... 4 more'),
    thread(51, '    at x.y.a(SourceFile:54)'),
  ];
  assert.equal(
    diagnosticLines(lines.join('\r\n'), android),
    [
      'FATAL EXCEPTION: main',
      'java.lang.IllegalArgumentException: bad request',
      '\tat a.b.c(SourceFile:48)',
      'Caused by: java.io.IOException: device busy',
      '    at x.y.a(SourceFile:54)',
      '\t... 4 more',
    ].join('\n'),
  );
});

test('scopes hybrid errors by Android process lifetime, not repeated process IDs or package substrings', () => {
  const lines = [
    '12-28 18:02:15.432 I/ActivityManager(  1): Start proc 417:com.bamrak.client:worker/u0a100',
    '1766933000.444  417  123 E Capacitor/Console: Uncaught TypeError: no camera',
    '12-28 18:02:15.432 E/Capacitor/Console( 417): Uncaught TypeError: no camera',
    'E/Capacitor(412): fatal in com.bamrak.client',
    'I/Capacitor(417): bridge initialized',
    'E/OpenGLRenderer(417): runtime error',
    'E/Capacitor(417): Plugin unavailable',
    'I/chromium(417): [INFO:CONSOLE(5)] "Unhandled rejection"',
    'I/ActivityManager(1): Start proc 417:com.bamrak.clientdemo/u0a101',
    'E/chromium(417): TypeError in other application',
    'E/ActivityManager(1): ANR in com.bamrak.clientdemo',
    'E/ActivityManager(1): ANR in com.bamrak.client',
  ];
  assert.equal(
    diagnosticLines(lines.join('\n'), android),
    [
      'Uncaught TypeError: no camera',
      'Plugin unavailable',
      '[INFO:CONSOLE(5)] "Unhandled rejection"',
      'ANR in com.bamrak.client',
    ].join('\n'),
  );
});

test('ignores unattached bridge messages and uses an explicit launch PID when supplied', () => {
  const lines = [
    'E/Capacitor(1): Unknown error',
    'E/AndroidRuntime(2): Process: com.bamrak.client, PID: 2',
    'E/Capacitor(2): Stale error',
    'E/Capacitor(3): Current error',
    'E/Capacitor(30): Foreign error',
  ].join('\n');
  assert.equal(diagnosticLines(lines, { ...android, pid: '3' }), 'Current error');
  assert.equal(diagnosticLines('E/Capacitor(3): Unknown error', android), '');
  assert.equal(diagnosticLines(lines, { ...android, pid: '3.*' }), '');
});

test('retains stack continuations from an unprefixed fatal section with exact identity', () => {
  const crash = [
    'FATAL EXCEPTION: main',
    'Process: com.bamrak.client, PID: 27',
    'java.lang.RuntimeException: failed',
    '\tat a.a.a(SourceFile:15)',
    'System notice',
    '\tat com.other.Main.run(SourceFile:15)',
  ].join('\n');
  assert.equal(
    diagnosticLines(crash, android),
    'FATAL EXCEPTION: main\njava.lang.RuntimeException: failed\n\tat a.a.a(SourceFile:15)',
  );
  assert.equal(diagnosticLines(crash, { ...android, appId: 'com.bamrak.professional' }), '');
});

test('matches iOS syslog, compact and unified logs by PID, dropping other processes and noise', () => {
  const lines = [
    'Dec 28 17:20:30 simulator App[706] <Error>: Capacitor plugin failed',
    '2026-12-28 17:20:30.655+0100 App[706:0612] Uncaught TypeError: unexpected',
    '2026-12-28 17:20:30.655+0100 Df App[704:1706] Uncaught TypeError: unrelated',
    '2026-12-28 17:20:30.655+0100 0x1234 Error 0x0 706 0 App: WebKit navigation failed',
    'App[706:0081] starting application',
  ];
  assert.equal(
    diagnosticLines(lines.join('\n'), { ...ios, pid: 706 }),
    'Capacitor plugin failed\nUncaught TypeError: unexpected\nWebKit navigation failed',
  );
  assert.equal(diagnosticLines(lines.join('\n'), ios), '');
});

test('keeps native frame addresses and spacing intact for a previously isolated iOS crash', () => {
  const trace =
    'Thread 0 Crashed:\n0   App  0x102a67 0x102a00 + 103\n1   App  0x102b32 0x102a00 + 306';
  assert.equal(diagnosticLines(trace, { ...ios, trustedApp: true }), trace);
  assert.equal(diagnosticLines(trace, ios), '');
});

test('web diagnostics strip sensitive values before deduplication and preserve stack indentation', () => {
  const lines = [
    '2026-12-28T17:15:16.033Z Uncaught TypeError: https://example.test/a?token=sample',
    'Uncaught TypeError: https://example.test/b',
    '    at submit (app.js:123:4)',
    'Error: demo@example.test +46700000000 Authorization: Bearer sample',
    'Error: {"access_token":"sample"}',
    'Error: Bearer secret-value',
    'Error: file:///home/alice/private.txt',
  ].join('\n');
  const output = diagnosticLines(lines, { appId, platform: 'web', trustedApp: true });
  assert.ok(output.startsWith('Uncaught TypeError: [url]\n    at submit'));
  assert.doesNotMatch(output, /example|sample|7000|secret-value|alice/u);
  assert.equal(diagnosticLines(lines, { appId, platform: 'web' }), '');
});

test('drops oversized records and caps the UTF-8 output and number of lines', () => {
  const options = { ...ios, trustedApp: true };
  const tiny = Array.from({ length: 500 }, (_, i) => 'Error ' + i);
  const large = tiny.map((message) => message + ' طلب'.repeat(100));
  const tail = 'Error ' + 'x'.repeat(2200000) + '\nError: actionable crash';
  assert.equal(diagnosticLines(tail, options), 'Error: actionable crash');
  assert.equal(diagnosticLines(tiny.join('\n'), options).split('\n').length, 160);
  assert.ok(Buffer.byteLength(diagnosticLines(large.join('\n'), options)) <= 16 * 1024);
});

test('retains only local bundle coordinates for source maps in browser and WebKit frames', () => {
  const trace = [
    'Uncaught TypeError: invalid options',
    '    at book (https://localhost/assets/name-HASH.js:12:34)',
    'start@capacitor://localhost/assets/index.x-9a_12.js:1:400',
    '    at retry (https://localhost:3000/assets/a.js:23:41)',
    '    at external (https://localhost.example.test/assets/a.js:1:4)',
    '    at private (https://localhost/assets/a.js:12:34?secret)',
    '    at fragment (capacitor://localhost/assets/a.js:12:34#hidden)',
    '    at traversal (https://localhost/assets/../a.js:12:34)',
  ];
  assert.equal(
    diagnosticLines(trace.join('\n'), { appId, platform: 'web', trustedApp: true }),
    [
      'Uncaught TypeError: invalid options',
      '    at book (assets/name-HASH.js:12:34)',
      'start@assets/index.x-9a_12.js:1:400',
      '    at retry (assets/a.js:23:41)',
      '    at external ([url])',
      '    at private ([url])',
      '    at fragment ([url])',
      '    at traversal ([url])',
    ].join('\n'),
  );
});

test('attributes native crash dumps by the victim process, not the shared DEBUG label', () => {
  const lines = [
    'F/DEBUG(901): pid: 117, tid: 120, name: worker  >>> com.bamrak.client <<<',
    'F/DEBUG(901): signal 11 (SIGSEGV), code 1',
    'F/DEBUG(901):     #00 pc 000012ab /lib/target.so',
    'F/DEBUG(902):     #00 pc 000012ab /lib/unrelated.so',
    'F/DEBUG(901): pid: 377, tid: 390, name: app  >>> another.app <<<',
    'F/DEBUG(901):     #00 pc 000012ab /lib/other.so',
  ];
  assert.equal(
    diagnosticLines(lines.join('\n'), { ...android, pid: 117 }),
    'signal 11 (SIGSEGV), code 1\n    #00 pc 000012ab /lib/target.so',
  );
});

test('ignores simulator housekeeping inside the app PID without losing WebKit or bridge failures', () => {
  const lines = [
    'App[706:1] (WebKit) [com.apple.WebKit:ResourceLoadStatistics] Failed to request known fingerprinting scripts from WebPrivacy: Error Domain=WebPrivacyErrorDomain Code=1001 "List data not found"',
    'App[706:1] (TextInputUI) [com.apple.TextInputUI:CandidateGeneration] Attempted to update accumulator from source type: 0, after completion has already been called for error',
    'App[706:1] (WebKit) [com.apple.WebKit:Navigation] Error loading index.html',
    'App[706:1] Capacitor camera request failed',
  ];
  assert.equal(
    diagnosticLines(lines.join('\n'), { ...ios, pid: 706 }),
    '(WebKit) [com.apple.WebKit:Navigation] Error loading index.html\nCapacitor camera request failed',
  );
});
