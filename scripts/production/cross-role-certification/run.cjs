#!/usr/bin/env node
'use strict';

// R35 source preparation is independent of G3. Actual hosted writes require
// BOTH the canonical G3/R35 gate and an independently trusted, source-bound,
// expiring approval. There is no bypass, reset, retry or production seed mode.
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const { stripVTControlCharacters } = require('node:util');
const { spawn, execFileSync, spawnSync } = require('node:child_process');
const { createHash, createPublicKey, verify } = require('node:crypto');
const { validCiDatabaseTarget } = require('./ci-database.cjs');
const { createOwnedFaultManifest, safeBrowserFaults } = require('./browser-faults.cjs');
const { safeNavigationFailure, safeReadinessDetails } = require('./browser-readiness.cjs');
const {
  BROWSER_CASES,
  API_CASES,
  browserEvidence,
  apiEvidence,
  browserAttemptCounts,
  apiAttemptCounts,
  verifyEvidence,
  sha256,
} = require('./verify-evidence.cjs');
const ROOT = path.resolve(__dirname, '../../..');
const { validateBinding, verifySourceCi } = require('./source-ci.cjs');
const WEB = 'http://127.0.0.1:5324';
const HASH = /^[a-f0-9]{64}$/u;
const insist = (condition, message) => {
  if (!condition) throw new Error('R35: ' + message);
};
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// Failure evidence identifies only fixed source files and finite categories.
// Raw Playwright messages, stacks, locators, snippets and attachments stay private.
const BROWSER_DIAGNOSTIC_FILES = [
  'post-r18-certification/accessibility-locales.real-api.spec.ts',
  'post-r18-certification/admin-finance-journeys.real-api.spec.ts',
  'post-r18-certification/seeker-provider-journeys.real-api.spec.ts',
  'post-r18-certification/subscription-refund-journeys.real-api.spec.ts',
  'post-r18-certification/fixtures.ts',
  'phase3-activation.ts',
  'admin-review-tabs.ts',
  'request-intake-helpers.ts',
  'real-api.ts',
];
const BROWSER_ASSERTIONS = [
  'toBe',
  'toEqual',
  'toBeVisible',
  'toHaveAttribute',
  'toHaveCount',
  'toHaveText',
  'toHaveURL',
  'toHaveLength',
  'toBeDefined',
  'toBeNull',
  'toContain',
  'toContainText',
  'toMatchObject',
];
// Fixed WCAG rule IDs from the locked axe-core 4.13.0 package. No DOM targets,
// text, HTML or arbitrary annotation strings enter the retained evidence.
const BROWSER_A11Y_RULES = new Set([
  'area-alt',
  'aria-allowed-attr',
  'aria-braille-equivalent',
  'aria-command-name',
  'aria-conditional-attr',
  'aria-deprecated-role',
  'aria-hidden-body',
  'aria-hidden-focus',
  'aria-input-field-name',
  'aria-meter-name',
  'aria-progressbar-name',
  'aria-prohibited-attr',
  'aria-required-attr',
  'aria-required-children',
  'aria-required-parent',
  'aria-roledescription',
  'aria-roles',
  'aria-tab-name',
  'aria-toggle-field-name',
  'aria-tooltip-name',
  'aria-valid-attr',
  'aria-valid-attr-value',
  'audio-caption',
  'autocomplete-valid',
  'avoid-inline-spacing',
  'blink',
  'button-name',
  'bypass',
  'color-contrast',
  'css-orientation-lock',
  'definition-list',
  'dlitem',
  'document-title',
  'duplicate-id-aria',
  'form-field-multiple-labels',
  'frame-focusable-content',
  'frame-title',
  'frame-title-unique',
  'html-has-lang',
  'html-lang-valid',
  'html-xml-lang-mismatch',
  'image-alt',
  'input-button-name',
  'input-image-alt',
  'label',
  'label-content-name-mismatch',
  'link-in-text-block',
  'link-name',
  'list',
  'listitem',
  'marquee',
  'meta-refresh',
  'meta-viewport',
  'nested-interactive',
  'no-autoplay-audio',
  'object-alt',
  'p-as-heading',
  'role-img-alt',
  'scrollable-region-focusable',
  'select-name',
  'server-side-image-map',
  'summary-name',
  'svg-img-alt',
  'table-fake-caption',
  'target-size',
  'td-has-header',
  'td-headers-attr',
  'th-has-data-cells',
  'valid-lang',
  'video-caption',
]);
const BROWSER_LAYOUT_LABELS = new Set([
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
]);
function safeFailureDetails(annotations, actor) {
  if (!['admin', 'payer', 'seeker'].includes(actor)) return {};
  const parsed = (type) => {
    const raw = annotations
      .slice(-24)
      .filter((item) => item?.type === type)
      .at(-1)?.description;
    if (typeof raw !== 'string' || raw.length > 16_384) return null;
    try {
      const value = JSON.parse(raw);
      return value?.actor === actor ? value : null;
    } catch {
      return null;
    }
  };
  const bounded = (value, min, max) =>
    typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
  const round = (value) => Math.round(value * 1000) / 1000;
  const details = {};
  const axe = parsed('r35-accessibility-rules');
  if (Array.isArray(axe?.violations) && axe.violations.length <= 70) {
    const seen = new Set();
    const rules = [];
    for (const item of axe.violations) {
      if (
        !BROWSER_A11Y_RULES.has(item?.id) ||
        seen.has(item.id) ||
        ![null, 'minor', 'moderate', 'serious', 'critical'].includes(item.impact) ||
        !Number.isSafeInteger(item.nodes) ||
        !bounded(item.nodes, 1, 100_000)
      )
        continue;
      seen.add(item.id);
      const colors = [];
      if (item.id === 'color-contrast' && Array.isArray(item.colors)) {
        for (const color of item.colors.slice(0, 4)) {
          if (
            typeof color?.foreground !== 'string' ||
            typeof color?.background !== 'string' ||
            !/^#[a-f0-9]{6}$/iu.test(color?.foreground ?? '') ||
            !/^#[a-f0-9]{6}$/iu.test(color?.background ?? '') ||
            !bounded(color?.contrastRatio, 1, 21)
          )
            continue;
          colors.push({
            foreground: color.foreground.toLowerCase(),
            background: color.background.toLowerCase(),
            contrastRatio: round(color.contrastRatio),
          });
        }
      }
      rules.push({
        id: item.id,
        impact: item.impact,
        nodes: item.nodes,
        ...(colors.length ? { colors } : {}),
      });
    }
    if (rules.length) details.accessibility = { rules };
  }
  const layout = parsed('r35-reflow');
  if (
    [100, 200].includes(layout?.scalePercent) &&
    Number.isSafeInteger(layout.viewportWidth) &&
    bounded(layout.viewportWidth, 1, 10_000) &&
    Number.isSafeInteger(layout.scrollWidth) &&
    bounded(layout.scrollWidth, 1, 100_000) &&
    bounded(layout.rootFontSize, 1, 1000) &&
    Array.isArray(layout.elements) &&
    layout.elements.length <= 32
  ) {
    const elements = [];
    const seen = new Set();
    for (const item of layout.elements) {
      if (
        !BROWSER_LAYOUT_LABELS.has(item?.label) ||
        seen.has(item.label) ||
        !Number.isSafeInteger(item.count) ||
        !bounded(item.count, 0, 1000)
      )
        continue;
      seen.add(item.label);
      const geometry = {};
      if (item.count === 1) {
        for (const key of ['left', 'right', 'width', 'clientWidth', 'scrollWidth']) {
          if (bounded(item[key], ['left', 'right'].includes(key) ? -100_000 : 0, 100_000))
            geometry[key] = round(item[key]);
        }
        if (['visible', 'hidden', 'clip', 'scroll', 'auto'].includes(item.overflowX))
          geometry.overflowX = item.overflowX;
      }
      elements.push({ label: item.label, count: item.count, ...geometry });
    }
    details.reflow = {
      scalePercent: layout.scalePercent,
      viewportWidth: layout.viewportWidth,
      scrollWidth: layout.scrollWidth,
      rootFontSize: round(layout.rootFontSize),
      elements,
    };
  }
  return details;
}
function safeBrowserFailure(result, root = ROOT, runtime = null) {
  const normalize = (value) => value.replaceAll('\\', '/');
  const prefix = normalize(root) + '/apps/web/e2e/';
  const errors = Array.isArray(result?.errors) ? result.errors : [];
  const locations = [result?.errorLocation, ...errors.slice(0, 3).map((e) => e?.location)];
  let location = null;
  for (const candidate of locations) {
    if (
      !candidate ||
      typeof candidate.file !== 'string' ||
      !Number.isSafeInteger(candidate.line) ||
      candidate.line < 1 ||
      candidate.line > 100_000 ||
      !Number.isSafeInteger(candidate.column) ||
      candidate.column < 1 ||
      candidate.column > 100_000
    )
      continue;
    const file = normalize(candidate.file);
    const approved = BROWSER_DIAGNOSTIC_FILES.find((name) => file === prefix + name);
    if (approved) {
      location = {
        file: 'apps/web/e2e/' + approved,
        line: candidate.line,
        column: candidate.column,
      };
      break;
    }
  }
  const raw = result?.error?.message;
  const message =
    typeof raw === 'string' && raw.length <= 64 * 1024 ? stripVTControlCharacters(raw) : '';
  const assertion = BROWSER_ASSERTIONS.find((name) => message.includes('.' + name + '(')) ?? null;
  // The assertion formatter may truncate long arrays. Retain only observed
  // finite categories, never infer complete counts or copy raw fault text.
  const worldFault =
    ['failed', 'timedOut', 'interrupted'].includes(result?.status) &&
    location?.file === 'apps/web/e2e/post-r18-certification/fixtures.ts' &&
    assertion === 'toEqual' &&
    message.includes(
      'Unhandled application errors and real API failures are never hidden by a successful click.',
    );
  const observedFaultCategories = worldFault
    ? [
        ...new Set(
          [...message.matchAll(/"(UNHANDLED_BROWSER_ERROR|API_SERVER_ERROR_5[0-9]{2})"/gu)].map(
            (match) => match[1],
          ),
        ),
      ].sort()
    : [];
  const browserFaults = worldFault ? safeBrowserFaults(message, runtime?.source, runtime?.web) : [];
  const annotations = Array.isArray(result?.annotations) ? result.annotations : [];
  const actor = annotations
    .slice(-24)
    .filter((item) => item?.type === 'r35-actor')
    .at(-1)?.description;
  const navigation = safeNavigationFailure(result?.error);
  const readiness = safeReadinessDetails(annotations);
  let http = null;
  const httpAnnotation = annotations
    .slice(-24)
    .filter((item) => item?.type === 'r35-http-status')
    .at(-1)?.description;
  if (typeof httpAnnotation === 'string' && httpAnnotation.length <= 256) {
    try {
      const value = JSON.parse(httpAnnotation);
      if (
        value?.operation === 'REOPEN_BOOKING' &&
        value.expected === 200 &&
        Number.isInteger(value.actual) &&
        value.actual >= 100 &&
        value.actual <= 599
      ) {
        http = {
          operation: 'REOPEN_BOOKING',
          expectedStatus: 200,
          actualStatus: value.actual,
        };
      }
    } catch {
      // A malformed annotation cannot replace the observed test failure.
    }
  }
  return {
    status: ['failed', 'timedOut', 'interrupted'].includes(result?.status)
      ? result.status
      : 'unknown',
    location,
    assertion,
    ...(observedFaultCategories.length ? { observedFaultCategories } : {}),
    ...(browserFaults.length ? { browserFaults } : {}),
    ...(['admin', 'payer', 'seeker'].includes(actor) ? { actor } : {}),
    ...(http ? { http } : {}),
    ...(navigation ? { navigation } : {}),
    ...(readiness ? { readiness } : {}),
    ...safeFailureDetails(annotations, actor),
  };
}
function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value !== null && typeof value === 'object')
    return (
      '{' +
      Object.keys(value)
        .sort()
        .map((key) => JSON.stringify(key) + ':' + canonical(value[key]))
        .join(',') +
      '}'
    );
  return JSON.stringify(value);
}
function readRegular(filename, { privateFile = false, max = 2 * 1024 * 1024 } = {}) {
  insist(path.isAbsolute(filename), 'an absolute regular file path is required');
  insist(Number.isSafeInteger(max) && max > 0 && max <= 64 * 1024 * 1024, 'invalid input bound');
  let fd;
  try {
    fd = fs.openSync(
      filename,
      fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0),
      0o600,
    );
    const before = fs.fstatSync(fd, { bigint: true });
    const entry = fs.lstatSync(filename, { bigint: true });
    insist(
      before.isFile() &&
        entry.isFile() &&
        !entry.isSymbolicLink() &&
        entry.dev === before.dev &&
        entry.ino === before.ino &&
        before.size <= BigInt(max) &&
        (!privateFile || (before.mode & 0o777n) === 0o600n),
      'input must be a bounded regular file with required permissions',
    );
    // Never reopen the checked pathname or let a growing input allocate without
    // a bound. Compare descriptor metadata after reading the same opened inode.
    const bytes = Buffer.alloc(Math.min(Number(before.size) + 1, max + 1));
    let size = 0;
    while (size < bytes.length) {
      const count = fs.readSync(fd, bytes, size, bytes.length - size, size);
      if (count === 0) break;
      size += count;
    }
    const after = fs.fstatSync(fd, { bigint: true });
    insist(
      size <= max &&
        BigInt(size) === before.size &&
        ['dev', 'ino', 'size', 'mode', 'mtimeNs', 'ctimeNs'].every(
          (key) => before[key] === after[key],
        ),
      'input changed while reading',
    );
    return bytes.subarray(0, size);
  } catch (error) {
    if (error.message.startsWith('R35:')) throw error;
    throw new Error('R35: input must be a readable regular file with a stable identity', {
      cause: error,
    });
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}
function git(...args) {
  return execFileSync('git', args, {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 32 * 1024 * 1024,
  }).trim();
}
function sourceIdentity() {
  const tracked = git('ls-files', '-z').split('\0').filter(Boolean).sort();
  const whole = createHash('sha256');
  const migrations = createHash('sha256');
  const contracts = createHash('sha256');
  for (const relative of tracked) {
    const bytes = readRegular(path.join(ROOT, relative), { max: 64 * 1024 * 1024 });
    const descriptor = relative + '\0' + sha256(bytes) + '\0';
    whole.update(descriptor);
    if (relative.startsWith('packages/database/prisma/migrations/')) migrations.update(descriptor);
    if (relative.startsWith('packages/contracts/src/')) contracts.update(descriptor);
  }
  return {
    head: git('rev-parse', 'HEAD'),
    tree: git('rev-parse', 'HEAD^{tree}'),
    dirty: Boolean(git('status', '--porcelain=v1', '--untracked-files=all')),
    workingSourceSha256: whole.digest('hex'),
    migrationsSha256: migrations.digest('hex'),
    contractsSha256: contracts.digest('hex'),
    lockSha256: sha256(readRegular(path.join(ROOT, 'pnpm-lock.yaml'))),
  };
}
function environment(extra = {}) {
  const allowed = [
    'PATH',
    'SystemRoot',
    'WINDIR',
    'LANG',
    'LC_ALL',
    'HOME',
    'USERPROFILE',
    'TMPDIR',
    'CI',
    'PLAYWRIGHT_BROWSERS_PATH',
    'DATABASE_URL',
    'REDIS_HOST',
    'REDIS_PORT',
    'REDIS_PASSWORD',
    'REDIS_URL',
    'CLAMAV_HOST',
    'CLAMAV_PORT',
    'CLAMAV_TIMEOUT_MS',
  ];
  return {
    ...Object.fromEntries(
      allowed.filter((key) => process.env[key] !== undefined).map((key) => [key, process.env[key]]),
    ),
    NODE_ENV: 'test',
    APP_ENV: 'test',
    RUN_DB_INTEGRATION: '1',
    RUN_R35_INTEGRATION: '1',
    TZ: 'UTC',
    ...extra,
  };
}
const validPort = (value) =>
  typeof value === 'string' && /^[1-9][0-9]{0,4}$/u.test(value) && Number(value) <= 65535;
function guardCiEnvironment(env = process.env) {
  insist(
    env.RUN_DB_INTEGRATION === '1' && env.NODE_ENV === 'test' && env.APP_ENV === 'test',
    'CI requires explicit test integration gates',
  );
  insist(
    validCiDatabaseTarget(env.DATABASE_URL),
    'CI must target the explicitly named disposable loopback administration database',
  );
  if (env.REDIS_URL) {
    const redis = new URL(env.REDIS_URL);
    insist(
      redis.protocol === 'redis:' &&
        ['127.0.0.1', 'localhost', '[::1]'].includes(redis.hostname) &&
        validPort(redis.port) &&
        !redis.search &&
        !redis.hash &&
        ['', '/', '/12'].includes(redis.pathname),
      'CI Redis must be explicit and loopback',
    );
  } else
    insist(
      ['127.0.0.1', 'localhost', '::1'].includes(env.REDIS_HOST) && validPort(env.REDIS_PORT),
      'CI requires explicit loopback Redis',
    );
  insist(
    ['127.0.0.1', 'localhost', '::1'].includes(env.CLAMAV_HOST) && validPort(env.CLAMAV_PORT),
    'CI requires an explicit real loopback ClamAV service',
  );
  for (const directory of [
    ROOT,
    path.join(ROOT, 'apps/api'),
    path.join(ROOT, 'apps/web'),
    path.join(ROOT, 'packages/database'),
  ])
    insist(
      !fs
        .readdirSync(directory)
        .some((name) =>
          /^\.env(?:\.(?:local|development|production|test)(?:\.local)?)?$/u.test(name),
        ),
      'CI refuses environment files which could introduce an unrelated target',
    );
}
function parseArgs(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    insist(
      [
        '--ci',
        '--apply',
        '--output',
        '--manifest',
        '--approval',
        '--authority-key',
        '--authority-fingerprint',
        '--private-dir',
        '--api-evidence',
        '--ci-archive',
        '--api-origin',
        '--web-origin',
      ].includes(flag) && !(flag in options),
      'unknown or duplicate argument',
    );
    if (['--ci', '--apply'].includes(flag)) options[flag] = true;
    else {
      insist(argv[index + 1] && !argv[index + 1].startsWith('--'), 'missing argument value');
      options[flag] = argv[++index];
    }
  }
  insist(
    Boolean(options['--ci']) !== Boolean(options['--apply']),
    'choose exactly --ci or --apply',
  );
  insist(
    typeof options['--output'] === 'string' && path.isAbsolute(options['--output']),
    'an absolute new evidence output directory is required',
  );
  if (options['--ci'])
    insist(
      Object.keys(options).every((key) => ['--ci', '--output'].includes(key)),
      'CI cannot consume hosted authority or credentials',
    );
  else
    for (const key of [
      '--manifest',
      '--approval',
      '--authority-key',
      '--authority-fingerprint',
      '--private-dir',
      '--api-evidence',
      '--ci-archive',
      '--api-origin',
      '--web-origin',
    ])
      insist(options[key], 'hosted apply requires ' + key);
  return options;
}
function httpsOrigin(value) {
  const url = new URL(value);
  insist(
    url.protocol === 'https:' &&
      url.origin === value &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      !url.port,
    'hosted targets must be exact HTTPS origins',
  );
  insist(
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname),
    'hosted approval cannot reuse a local fixture',
  );
  return url.origin;
}
function authorizeHosted({
  manifestBytes,
  approvalBytes,
  keyBytes,
  trustedFingerprint,
  source,
  now = Date.now(),
}) {
  insist(
    HASH.test(trustedFingerprint),
    'an independently supplied authority fingerprint is required',
  );
  const key = createPublicKey(keyBytes);
  insist(key.asymmetricKeyType === 'ed25519', 'hosted approval requires an Ed25519 authority');
  const fingerprint = sha256(key.export({ type: 'spki', format: 'der' }));
  insist(
    fingerprint === trustedFingerprint,
    'approval signer differs from the independently trusted key',
  );
  const envelope = JSON.parse(approvalBytes.toString('utf8'));
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  insist(
    envelope &&
      typeof envelope.signature === 'string' &&
      /^[A-Za-z0-9+/]{86}==$/u.test(envelope.signature),
    'invalid approval envelope',
  );
  insist(
    verify(
      null,
      Buffer.from(canonical(envelope.payload)),
      key,
      Buffer.from(envelope.signature, 'base64'),
    ),
    'approval signature is invalid',
  );
  const grant = envelope.payload;
  insist(
    grant?.schemaVersion === 1 &&
      grant.scope === 'R35_HOSTED_ISOLATED_SYNTHETIC_LIFECYCLE' &&
      grant.manifestSha256 === sha256(manifestBytes),
    'approval does not bind this exact bounded target',
  );
  insist(
    typeof grant.nonce === 'string' && /^[a-f0-9]{64}$/u.test(grant.nonce),
    'approval nonce is missing',
  );
  const issued = Date.parse(grant.issuedAt);
  const expires = Date.parse(grant.expiresAt);
  insist(
    Number.isFinite(issued) &&
      Number.isFinite(expires) &&
      issued <= now &&
      expires > now &&
      expires - issued <= 60 * 60 * 1000,
    'approval is expired, future or wider than one hour',
  );
  insist(
    manifest.schemaVersion === 1 &&
      manifest.dataScope === 'DISPOSABLE_OWNED_TEST_ACCOUNTS' &&
      manifest.moneyScope === 'SANDBOX_SYNTHETIC_MANUAL_XTS' &&
      manifest.actualMailDelivery === true,
    'hosted approval must isolate synthetic accounts, sandbox policy and actual mail delivery',
  );
  insist(
    manifest.source && canonical(manifest.source) === canonical(source) && source.dirty === false,
    'hosted target source is not the reviewed working source',
  );
  insist(
    typeof manifest.privateInputDirectory === 'string' &&
      path.isAbsolute(manifest.privateInputDirectory),
    'hosted approval must bind the persistent private input and nonce directory',
  );
  httpsOrigin(manifest.apiOrigin);
  httpsOrigin(manifest.webOrigin);
  insist(
    manifest.apiOrigin !== manifest.webOrigin,
    'separate explicit API and web origins are required',
  );
  insist(HASH.test(manifest.credentialsSha256), 'credentials are not bound to the approved target');
  insist(
    typeof manifest.authCookiePrefix === 'string' &&
      /^[a-z][a-z0-9_]{0,31}$/u.test(manifest.authCookiePrefix),
    'hosted approval must bind the exact cookie prefix',
  );
  validateBinding(manifest.sourceCi);
  insist(
    Array.isArray(manifest.webFiles) &&
      manifest.webFiles.length > 1 &&
      manifest.webFiles.length <= 2048,
    'hosted entry and chunk manifest is missing',
  );
  for (const file of manifest.webFiles)
    insist(
      /^\/[A-Za-z0-9_./-]+$/u.test(file.path) &&
        !file.path.includes('..') &&
        HASH.test(file.sha256) &&
        Number.isSafeInteger(file.bytes) &&
        file.bytes > 0 &&
        file.bytes <= 32 * 1024 * 1024,
      'hosted asset manifest is not bounded',
    );
  insist(
    new Set(manifest.webFiles.map((file) => file.path)).size === manifest.webFiles.length &&
      manifest.webFiles.some((file) => file.path === '/index.html') &&
      manifest.webFiles.some((file) => file.path.endsWith('.js')),
    'hosted manifest omits entry or chunks',
  );
  return {
    manifest,
    nonce: grant.nonce,
    keyFingerprint: fingerprint,
    approvalSha256: sha256(approvalBytes),
    expiresAt: expires,
  };
}
function approvedTargets(authorization, { apiOrigin, webOrigin }) {
  // Destinations are supplied independently by the operator. Signed files are
  // evidence to compare locally; they never choose an outbound request target.
  const api = httpsOrigin(apiOrigin);
  const web = httpsOrigin(webOrigin);
  insist(
    api === authorization.manifest.apiOrigin &&
      web === authorization.manifest.webOrigin &&
      api !== web,
    'operator destinations differ from the independently signed target',
  );
  return { apiOrigin: api, webOrigin: web };
}
async function consumeApprovalNonce(authorization, privateDir) {
  const canonicalDirectory = await fsp.realpath(privateDir);
  insist(
    authorization.manifest.privateInputDirectory === canonicalDirectory,
    'hosted private inputs differ from the signed persistent nonce directory',
  );
  const nonce = await fsp.open(
    path.join(canonicalDirectory, 'consumed-' + authorization.nonce),
    'wx',
    0o600,
  );
  await nonce.close();
}
function requireCanonicalGate(run = spawnSync) {
  const gate = run(
    process.execPath,
    [path.join(ROOT, '.github/scripts/g3-record.mjs'), '--ready', 'R35'],
    { cwd: ROOT, encoding: 'utf8', timeout: 30_000, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  insist(
    gate.status === 0 && !gate.error && !gate.signal,
    'canonical G3/R35 readiness is blocked; hosted execution did not start',
  );
}
async function boundedGet(url, { request = fetch, maximum = 32 * 1024 * 1024 } = {}) {
  const response = await request(url, {
    method: 'GET',
    redirect: 'manual',
    signal: AbortSignal.timeout(20_000),
    headers: { 'cache-control': 'no-cache' },
  });
  insist(
    response.status === 200 && !response.headers.get('location'),
    'served identity or asset request failed or redirected',
  );
  const size = response.headers.get('content-length');
  insist(
    size === null || (/^\d+$/u.test(size) && Number(size) <= maximum),
    'served response exceeds its bound',
  );
  const reader = response.body?.getReader();
  insist(reader, 'served response has no body');
  let length = 0;
  const chunks = [];
  try {
    for (;;) {
      const result = await reader.read();
      if (result.done) break;
      length += result.value.byteLength;
      insist(length <= maximum, 'streamed response exceeds its bound');
      chunks.push(Buffer.from(result.value));
    }
  } finally {
    await reader.cancel();
  }
  return Buffer.concat(chunks);
}
async function verifyRuntime(apiOrigin, webOrigin, files, source, request = fetch) {
  const identity = JSON.parse(
    (await boundedGet(apiOrigin + '/health/live', { request, maximum: 64 * 1024 })).toString(),
  );
  const ready = JSON.parse(
    (await boundedGet(apiOrigin + '/health/ready', { request, maximum: 64 * 1024 })).toString(),
  );
  insist(
    identity.status === 'ok' &&
      identity.sourceSha === source.head &&
      ready.ready === true &&
      ready.dependencies?.some((item) => item.name === 'postgres' && item.status === 'up') &&
      ready.dependencies?.some((item) => item.name === 'redis' && item.status === 'up') &&
      ready.dependencies.every((item) => item.status === 'up'),
    'API source or actual dependency readiness differs',
  );
  const verified = [];
  const expected = new Map(files.map((file) => [file.path, file]));
  insist(
    expected.size === files.length && files.length > 1 && files.length <= 2048,
    'served artifact inventory must be complete and unique',
  );
  const pending = ['/index.html'];
  const observed = new Set(pending);
  let embedsApiOrigin = false;
  for (let index = 0; index < pending.length; index += 1) {
    // Only the fixed entry and references discovered in served public bytes
    // select URLs. Private signed manifests supply comparison data only.
    const resource = pending[index];
    const file = expected.get(resource);
    insist(file, 'served entry references an unverified JavaScript or stylesheet');
    const bytes = await boundedGet(webOrigin + resource, { request });
    const servedSha256 = sha256(bytes);
    insist(
      bytes.length === file.bytes && servedSha256 === file.sha256,
      'served web artifact does not match the reviewed bytes',
    );
    if (resource.endsWith('.js') && bytes.includes(Buffer.from(apiOrigin))) embedsApiOrigin = true;
    verified.push({ ...file, servedSha256 });
    const text = bytes.toString('utf8');
    const references =
      resource === '/index.html'
        ? [...text.matchAll(/(?:src|href)=["']([^"']+\.(?:m?js|css))["']/gu)].map(
            (match) => match[1],
          )
        : [
            ...text.matchAll(/["']((?:\/?assets\/|\.\.?\/)[A-Za-z0-9_./-]+\.(?:js|css))["']/gu),
            // Follow only literal root worker dependencies from the served
            // application and its service worker. Both require approved hashes.
            ...text.matchAll(/["'](\/(?:sw|push-worker)\.js)["']/gu),
            // Vite ?url imports emit module workers under assets/. Relative
            // .mjs strings can instead be dormant defaults for a Node runtime.
            ...text.matchAll(/["'](\/?assets\/[A-Za-z0-9_./-]+\.mjs)["']/gu),
          ].map((match) => match[1]);
    for (const reference of references) {
      const target = new URL(
        reference.startsWith('assets/') ? '/' + reference : reference,
        webOrigin + resource,
      );
      insist(
        target.origin === webOrigin &&
          !target.search &&
          !target.hash &&
          /^\/[A-Za-z0-9_./-]+\.(?:m?js|css)$/u.test(target.pathname),
        'served artifact references an unexpected destination',
      );
      if (!observed.has(target.pathname)) {
        observed.add(target.pathname);
        insist(observed.size <= 2048, 'served artifact inventory exceeds its bound');
        pending.push(target.pathname);
      }
    }
  }
  insist(embedsApiOrigin, 'served JavaScript does not contain the intended API origin');
  insist(
    verified.length === files.length && verified.some((file) => file.path.endsWith('.js')),
    'served entry does not reference the complete approved artifact inventory',
  );
  return {
    api: { origin: apiOrigin, sourceSha: identity.sourceSha, ready: true },
    web: {
      origin: webOrigin,
      sourceSha: source.head,
      intendedApiOrigin: apiOrigin,
      files: verified,
    },
  };
}
function loader() {
  const ts = require(path.join(ROOT, 'node_modules/typescript'));
  const original = require.extensions['.ts'];
  require.extensions['.ts'] = (module, filename) => {
    insist(
      filename.startsWith(path.join(ROOT, 'apps/api') + path.sep),
      'test loader refuses source outside the API boundary',
    );
    const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      fileName: filename,
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        experimentalDecorators: true,
        emitDecoratorMetadata: true,
        esModuleInterop: true,
      },
    });
    module._compile(compiled.outputText, filename);
  };
  require(require.resolve('reflect-metadata', { paths: [path.join(ROOT, 'apps/api')] }));
  return () => {
    if (original) require.extensions['.ts'] = original;
    else delete require.extensions['.ts'];
  };
}
async function artifactFiles(directory) {
  const files = [];
  async function visit(relative = '') {
    for (const entry of await fsp.readdir(path.join(directory, relative), {
      withFileTypes: true,
    })) {
      insist(!entry.isSymbolicLink(), 'web artifacts cannot contain links');
      const next = path.posix.join(relative, entry.name);
      if (entry.isDirectory()) await visit(next);
      else {
        insist(
          entry.isFile() && /^[A-Za-z0-9_./-]+$/u.test(next),
          'web artifacts must have safe regular paths',
        );
        const bytes = readRegular(path.join(directory, next), { max: 32 * 1024 * 1024 });
        if (next === 'index.html' || /\.(m?js|css)$/u.test(next))
          files.push({ path: '/' + next, bytes: bytes.length, sha256: sha256(bytes) });
      }
    }
  }
  await visit();
  return files.sort((a, b) => a.path.localeCompare(b.path));
}
function ownedProcess(label, args, env, privateDir, timeoutMs = 600_000) {
  const fd = fs.openSync(path.join(privateDir, label + '.log'), 'wx', 0o600);
  const child = spawn('pnpm', args, {
    cwd: ROOT,
    env,
    shell: false,
    detached: true,
    stdio: ['ignore', fd, fd],
  });
  fs.closeSync(fd);
  let killed = false;
  const signal = (value) => {
    if (!Number.isInteger(child.pid)) return;
    try {
      process.kill(-child.pid, value);
    } catch (error) {
      if (error.code !== 'ESRCH') throw error;
    }
  };
  const timer = setTimeout(() => {
    killed = true;
    signal('SIGKILL');
  }, timeoutMs);
  const done = new Promise((resolve) => {
    child.once('error', () => resolve({ code: null, timedOut: false, spawnFailed: true }));
    child.once('close', (code) => resolve({ code, timedOut: killed, spawnFailed: false }));
  }).finally(() => clearTimeout(timer));
  let stop;
  return {
    child,
    done,
    stop: () =>
      (stop ??= (async () => {
        signal('SIGTERM');
        const result = await Promise.race([done, pause(5_000).then(() => null)]);
        if (!result) {
          signal('SIGKILL');
          await done;
        }
      })()),
  };
}
async function newOutput(directory) {
  insist(
    path.isAbsolute(directory) &&
      directory !== path.parse(directory).root &&
      !path.resolve(directory).startsWith(ROOT + path.sep),
    'public evidence must be outside the source checkout',
  );
  await fsp.mkdir(directory, { mode: 0o700 });
}
async function main(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  if (options['--apply']) requireCanonicalGate(); // before reading any hosted credentials
  insist(
    process.platform !== 'win32' && process.versions.node === '24.21.0',
    'runtime execution requires POSIX owned processes and pinned Node 24.21.0',
  );
  insist(
    execFileSync('pnpm', ['--version'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim() === '10.32.1',
    'runtime execution requires pinned pnpm 10.32.1',
  );
  const source = sourceIdentity();
  insist(!source.dirty, 'runtime evidence requires a clean committed source');
  if (options['--ci']) guardCiEnvironment();
  const destination = path.resolve(options['--output']);
  await newOutput(destination);
  let privateDir;
  let fixture;
  let restoreLoader;
  let browserFaultManifest;
  let stage = 'initialization';
  let failure;
  let approvalDeadline = Infinity;
  let approvalTimer;
  const processes = [];
  const report = {
    schemaVersion: 1,
    lane: 'R35',
    status: 'FAILED',
    scope: options['--ci']
      ? 'SYNTHETIC_ISOLATED_REAL_INFRASTRUCTURE'
      : 'AUTHORIZED_HOSTED_SYNTHETIC_LIFECYCLE',
    startedAt: new Date().toISOString(),
    source,
    sourceStable: false,
    commands: [],
    tests: { api: apiAttemptCounts(null), browser: browserAttemptCounts(null) },
    transport: 'REAL_UI_AND_HTTP_NO_ROUTE_INTERCEPTION',
    automaticMutationRetries: 0,
    productionAcceptance: 'NOT_GRANTED_BY_THIS_HARNESS',
    externalAcceptance: options['--ci']
      ? 'BLOCKED_REQUIRES_G3_AND_HOSTED_PROOF'
      : 'G3_SEPARATELY_VERIFIED_NOT_RECREATED',
  };
  const interruption = new AbortController();
  const interrupt = () => {
    interruption.abort();
    for (const process of processes) void process.stop();
  };
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', interrupt);
  const run = async (label, args, extra = {}, timeout = 600_000) => {
    insist(!interruption.signal.aborted, 'execution was interrupted');
    stage = label;
    process.stdout.write('[r35] ' + label + '\n');
    const started = Date.now();
    const remaining = Math.min(timeout, approvalDeadline - Date.now());
    insist(remaining > 0, 'hosted approval expired before execution');
    const child = ownedProcess(label, args, environment(extra), privateDir, remaining);
    processes.push(child);
    const result = await child.done;
    report.commands.push({
      label,
      status: result.code === 0 && !result.timedOut && !result.spawnFailed ? 'PASSED' : 'FAILED',
      attempts: 1,
      durationMs: Date.now() - started,
    });
    insist(
      result.code === 0 && !result.timedOut && !result.spawnFailed && !interruption.signal.aborted,
      label + ' failed; no retry was performed',
    );
  };
  try {
    let apiOrigin;
    let webOrigin;
    let files;
    let credentialsFile;
    let authCookiePrefix = 'hsm';
    if (options['--ci']) {
      privateDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'hsm-r35-private-'));
      await fsp.chmod(privateDir, 0o700);
      const server = net.createServer();
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(5324, '127.0.0.1', resolve);
      });
      await new Promise((resolve) => server.close(resolve));
      await run('generate', ['--filter', '@homeservicemarketplace/database', 'generate']);
      await run('database-build', ['--filter', '@homeservicemarketplace/database', 'build']);
      await run('api-typecheck', [
        '--filter',
        '@homeservicemarketplace/api',
        'exec',
        'tsc',
        '--noEmit',
      ]);
      await run('web-typecheck', ['--filter', '@homeservicemarketplace/web', 'exec', 'tsc', '-b']);
      await run('browser-typecheck', ['--filter', '@homeservicemarketplace/web', 'typecheck:e2e']);
      await run('api-integration', [
        '--filter',
        '@homeservicemarketplace/api',
        'exec',
        'jest',
        '--runInBand',
        '--runTestsByPath',
        'test/integration/post-r18-certification/money-lifecycle.integration.spec.ts',
        'test/integration/post-r18-certification/private-evidence.integration.spec.ts',
        '--json',
        '--outputFile=' + path.join(privateDir, 'jest-report.json'),
      ]);
      report.tests.api = apiEvidence(
        JSON.parse(
          readRegular(path.join(privateDir, 'jest-report.json'), { max: 8 * 1024 * 1024 }),
        ),
      );
      stage = 'real-fixture';
      const safe = environment({ HSM_SOURCE_SHA: source.head });
      for (const key of Object.keys(process.env)) if (!(key in safe)) delete process.env[key];
      Object.assign(process.env, safe);
      restoreLoader = loader();
      const originalCwd = process.cwd();
      process.chdir(path.join(ROOT, 'apps/api'));
      try {
        fixture = await require(
          path.join(ROOT, 'apps/api/test/integration/post-r18-certification/fixture.ts'),
        ).createR35Fixture({ privateDir, browsers: true });
      } finally {
        process.chdir(originalCwd);
      }
      apiOrigin = fixture.h.url;
      webOrigin = WEB;
      credentialsFile = fixture.credentialsFile;
      const bundle = path.join(privateDir, 'web-dist');
      await run(
        'web-build',
        [
          '--filter',
          '@homeservicemarketplace/web',
          'exec',
          'vite',
          'build',
          '--outDir',
          bundle,
          '--emptyOutDir',
        ],
        {
          NODE_ENV: 'production',
          VITE_API_URL: apiOrigin,
          VITE_AUTH_COOKIE_PREFIX: authCookiePrefix,
        },
      );
      files = await artifactFiles(bundle);
      const preview = ownedProcess(
        'web-preview',
        [
          '--filter',
          '@homeservicemarketplace/web',
          'exec',
          'vite',
          'preview',
          '--host',
          '127.0.0.1',
          '--port',
          '5324',
          '--strictPort',
          '--outDir',
          bundle,
        ],
        environment({ VITE_API_URL: apiOrigin }),
        privateDir,
        1_800_000,
      );
      processes.push(preview);
      const deadline = Date.now() + 30_000;
      let ready = false;
      while (Date.now() < deadline && !interruption.signal.aborted) {
        try {
          await boundedGet(webOrigin + '/index.html');
          ready = true;
          break;
        } catch {
          if (preview.child.exitCode !== null) break;
          await pause(250);
        }
      }
      insist(ready, 'owned preview did not start');
    } else {
      privateDir = path.resolve(options['--private-dir']);
      const stat = await fsp.lstat(privateDir);
      insist(
        stat.isDirectory() && !stat.isSymbolicLink() && (stat.mode & 0o777) === 0o700,
        'hosted private inputs must be in an actual mode-0700 directory',
      );
      const authorization = authorizeHosted({
        manifestBytes: readRegular(path.resolve(options['--manifest'])),
        approvalBytes: readRegular(path.resolve(options['--approval'])),
        keyBytes: readRegular(path.resolve(options['--authority-key']), { max: 8192 }),
        trustedFingerprint: options['--authority-fingerprint'],
        source,
      });
      ({ apiOrigin, webOrigin } = approvedTargets(authorization, {
        apiOrigin: options['--api-origin'],
        webOrigin: options['--web-origin'],
      }));
      approvalDeadline = authorization.expiresAt;
      approvalTimer = setTimeout(interrupt, Math.max(1, approvalDeadline - Date.now()));
      stage = 'source-ci-authentication';
      const authenticated = await verifySourceCi({
        binding: authorization.manifest.sourceCi,
        source,
        summaryBytes: readRegular(path.resolve(options['--api-evidence'])),
        archiveBytes: readRegular(path.resolve(options['--ci-archive']), { max: 32 * 1024 * 1024 }),
        token: process.env.R35_GITHUB_READ_TOKEN,
      });
      report.tests.api = authenticated.evidence.tests.api;
      authCookiePrefix = authorization.manifest.authCookiePrefix;
      credentialsFile = path.join(privateDir, 'credentials.json');
      const credentialsBytes = readRegular(credentialsFile, { privateFile: true });
      insist(
        sha256(credentialsBytes) === authorization.manifest.credentialsSha256 &&
          JSON.parse(credentialsBytes).authCookiePrefix === authCookiePrefix,
        'hosted credentials differ from approved bytes or cookie prefix',
      );
      insist(
        path.relative(privateDir, destination).startsWith('..') &&
          path.relative(destination, privateDir).startsWith('..'),
        'private inputs and public evidence must be disjoint',
      );
      insist(
        !interruption.signal.aborted && authorization.expiresAt > Date.now(),
        'approval expired during source CI authentication',
      );
      await consumeApprovalNonce(authorization, privateDir);
      report.authority = {
        canonicalG3: 'READY_R35',
        approvalSha256: authorization.approvalSha256,
        keyFingerprint: authorization.keyFingerprint,
        targetSourceBound: true,
        nonceConsumed: true,
        sourceCi: authenticated.provenance,
      };
      files = authorization.manifest.webFiles;
      insist(authorization.expiresAt > Date.now(), 'approval expired before hosted execution');
    }
    stage = 'served-identity';
    Object.assign(report, await verifyRuntime(apiOrigin, webOrigin, files, source));
    browserFaultManifest = createOwnedFaultManifest(source, report.web);
    await run(
      'browser-journeys',
      [
        '--filter',
        '@homeservicemarketplace/web',
        'exec',
        'playwright',
        'test',
        '--config',
        'playwright.r35.config.ts',
      ],
      {
        E2E_REAL_API: apiOrigin,
        E2E_AUTH_COOKIE_PREFIX: authCookiePrefix,
        R35_BROWSER_BASE_URL: webOrigin,
        R35_EXECUTION_SCOPE: options['--ci'] ? 'ISOLATED_CI' : 'AUTHORIZED_HOSTED',
        R35_BROWSER_PRIVATE_DIR: privateDir,
        R35_BROWSER_CREDENTIALS_FILE: credentialsFile,
        R35_BROWSER_REPORT_DIR: destination,
        R35_BROWSER_FAULT_MANIFEST: browserFaultManifest.filename,
        R35_BROWSER_FAULT_MANIFEST_SHA256: browserFaultManifest.sha256,
      },
      1_800_000,
    );
    report.tests.browser = browserEvidence(
      JSON.parse(
        readRegular(path.join(privateDir, 'playwright-report.json'), { max: 32 * 1024 * 1024 }),
      ),
    );
    if (fixture) report.fixture = await fixture.evidence();
    stage = 'post-run-identity';
    Object.assign(report, await verifyRuntime(apiOrigin, webOrigin, files, source));
    report.finishedSource = sourceIdentity();
    report.sourceStable = canonical(source) === canonical(report.finishedSource);
    insist(
      report.sourceStable && !interruption.signal.aborted,
      'source changed or execution was interrupted',
    );
    report.status = options['--ci'] ? 'SOURCE_CI_PASSED' : 'HOSTED_LIFECYCLE_PASSED';
  } catch (error) {
    failure = error;
    report.failureStage = stage;
    report.status = 'FAILED';
    report.failure = {
      kind: ['Error', 'AssertionError', 'TypeError', 'TimeoutError'].includes(error.name)
        ? error.name
        : 'Error',
      expectedStatus:
        Number.isInteger(error.expected) && error.expected >= 100 && error.expected <= 599
          ? error.expected
          : null,
      actualStatus:
        Number.isInteger(error.actual) && error.actual >= 100 && error.actual <= 599
          ? error.actual
          : null,
    };
    report.failedCases = [];
    for (const [name, filename, summarize] of [
      ['api', 'jest-report.json', apiAttemptCounts],
      ['browser', 'playwright-report.json', browserAttemptCounts],
    ]) {
      try {
        if (privateDir) {
          const raw = JSON.parse(
            readRegular(path.join(privateDir, filename), { max: 32 * 1024 * 1024 }),
          );
          report.tests[name] = summarize(raw);
          if (name === 'api') {
            for (const suite of raw.testResults ?? [])
              for (const item of suite.assertionResults ?? [])
                if (item.status !== 'passed' && API_CASES.includes(item.title))
                  report.failedCases.push({ kind: 'api', title: item.title });
          } else {
            if (Array.isArray(raw.errors) && raw.errors.length)
              report.runnerFailures = raw.errors
                .slice(0, 8)
                .map((error) =>
                  safeBrowserFailure(
                    { status: 'failed', errorLocation: error?.location, error },
                    ROOT,
                    { source, web: report.web },
                  ),
                );
            const visit = (suite) => {
              for (const spec of suite.specs ?? [])
                for (const item of spec.tests ?? [])
                  if (item.status !== 'expected' && BROWSER_CASES.includes(spec.title))
                    report.failedCases.push({
                      kind: 'browser',
                      title: spec.title,
                      engine: ['chromium', 'firefox', 'webkit'].includes(item.projectName)
                        ? item.projectName
                        : 'unknown',
                      diagnostic: safeBrowserFailure(item.results?.at(-1), ROOT, {
                        source,
                        web: report.web,
                      }),
                    });
              for (const child of suite.suites ?? []) visit(child);
            };
            for (const suite of raw.suites ?? []) visit(suite);
          }
        }
      } catch {
        /* Missing report remains explicitly NOT_RUN. */
      }
    }
    try {
      if (fixture) report.fixture = await fixture.evidence();
    } catch {
      report.workerStatus = 'FAILED';
    }
  } finally {
    if (approvalTimer) clearTimeout(approvalTimer);
    const cleanup = await Promise.allSettled(processes.map((process) => process.stop()));
    if (failure?.code === 'R35_BROWSER_FAULT_MANIFEST_CLEANUP_FAILED')
      cleanup.push({ status: 'rejected' });
    try {
      browserFaultManifest?.dispose();
    } catch {
      cleanup.push({ status: 'rejected' });
    }
    try {
      if (fixture) await fixture.dispose();
    } catch {
      cleanup.push({ status: 'rejected' });
    }
    restoreLoader?.();
    if (options['--ci'] && privateDir)
      try {
        await fsp.rm(privateDir, { recursive: true, force: true });
      } catch {
        cleanup.push({ status: 'rejected' });
      }
    report.cleanup = cleanup.every((result) => result.status === 'fulfilled')
      ? options['--ci']
        ? 'OWNED_PROCESSES_DATABASE_AND_PRIVATE_FILES_REMOVED'
        : 'BROWSER_CONTEXTS_CLOSED_PRIVATE_INPUTS_RETAINED'
      : 'FAILED';
    if (report.cleanup === 'FAILED' || interruption.signal.aborted) {
      report.status = 'FAILED';
      failure ??= new Error('owned resource cleanup failed or execution was interrupted');
    }
    report.finishedAt = new Date().toISOString();
    if (!report.finishedSource) {
      try {
        report.finishedSource = sourceIdentity();
        report.sourceStable = canonical(source) === canonical(report.finishedSource);
      } catch {
        report.sourceStable = false;
      }
    }
    if (!failure)
      try {
        verifyEvidence(report);
      } catch (error) {
        failure = error;
        report.status = 'FAILED';
        report.failureStage = 'evidence-verification';
      }
    await fsp.writeFile(
      path.join(destination, 'summary.json'),
      JSON.stringify(report, null, 2) + '\n',
      { flag: 'wx', mode: 0o600 },
    );
    process.removeListener('SIGINT', interrupt);
    process.removeListener('SIGTERM', interrupt);
  }
  insist(
    !failure,
    `${report.failureStage ?? 'cleanup'} failed; sanitized summary written; no acceptance granted`,
  );
  process.stdout.write(
    '[r35] ' +
      report.status +
      ': 6 API cases and 36 browser cases; production approval is separate.\n',
  );
  return report;
}
if (require.main === module)
  main().catch((error) => {
    process.stderr.write(error.message + '\n');
    process.exitCode = 1;
  });
module.exports = {
  main,
  safeBrowserFailure,
  parseArgs,
  sourceIdentity,
  guardCiEnvironment,
  canonical,
  readRegular,
  authorizeHosted,
  requireCanonicalGate,
  consumeApprovalNonce,
  approvedTargets,
  boundedGet,
  verifyRuntime,
  artifactFiles,
};
