'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');

const HASH = /^[a-f0-9]{64}$/u;
const HEAD = /^[a-f0-9]{40}$/u;
const LIMIT = 2 * 1024 * 1024;
const MARKER = 'R35_BROWSER_FAULTS_V1:';
const ACTORS = new Set(['provider', 'seeker', 'outsider', 'payer', 'admin', 'recorder']);
const ENGINES = new Set(['chromium', 'firefox', 'webkit']);
const ERROR_NAMES = new Set([
  'Error',
  'TypeError',
  'ReferenceError',
  'SyntaxError',
  'RangeError',
  'URIError',
  'EvalError',
  'AggregateError',
  'DOMException',
  'UNKNOWN',
  // Fixed names from https://webidl.spec.whatwg.org/#idl-DOMException-error-names
  'IndexSizeError',
  'HierarchyRequestError',
  'WrongDocumentError',
  'InvalidCharacterError',
  'NoModificationAllowedError',
  'NotFoundError',
  'NotSupportedError',
  'InUseAttributeError',
  'InvalidStateError',
  'InvalidModificationError',
  'NamespaceError',
  'InvalidAccessError',
  'TypeMismatchError',
  'SecurityError',
  'NetworkError',
  'AbortError',
  'URLMismatchError',
  'QuotaExceededError',
  'TimeoutError',
  'InvalidNodeTypeError',
  'DataCloneError',
  'EncodingError',
  'NotReadableError',
  'UnknownError',
  'ConstraintError',
  'DataError',
  'TransactionInactiveError',
  'ReadOnlyError',
  'VersionError',
  'OperationError',
  'NotAllowedError',
  'OptOutError',
]);
const NATIVE_CODES = new Map([
  [
    'ResizeObserver loop completed with undelivered notifications.',
    'RESIZE_OBSERVER_UNDELIVERED_NOTIFICATIONS',
  ],
  ['ResizeObserver loop limit exceeded', 'RESIZE_OBSERVER_LOOP_LIMIT_EXCEEDED'],
]);
const NATIVE_VALUES = new Set(NATIVE_CODES.values());
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const insist = (value) => {
  if (!value) throw new Error('R35 browser fault evidence is invalid.');
};
const position = (value, bytes) => Number.isSafeInteger(value) && value >= 1 && value <= bytes;

function sourceBinding(source) {
  insist(
    HEAD.test(source?.head ?? '') &&
      HEAD.test(source?.tree ?? '') &&
      HASH.test(source?.workingSourceSha256 ?? ''),
  );
  return { head: source.head, tree: source.tree, workingSourceSha256: source.workingSourceSha256 };
}
function canonicalOrigin(origin) {
  insist(typeof origin === 'string' && origin.length <= 2048);
  const url = new URL(origin);
  insist(
    ['http:', 'https:'].includes(url.protocol) &&
      url.origin === origin &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      url.pathname === '/',
  );
  return origin;
}
function validateManifest(value) {
  insist(value?.schemaVersion === 1);
  const source = sourceBinding(value.source);
  const webOrigin = canonicalOrigin(value.webOrigin);
  insist(Array.isArray(value.files) && value.files.length > 0 && value.files.length <= 2048);
  const seen = new Set();
  const files = value.files.map((file) => {
    insist(
      typeof file?.path === 'string' &&
        file.path.length <= 512 &&
        /^\/[A-Za-z0-9_./-]+\.(?:js|mjs)$/u.test(file.path),
    );
    const url = new URL(file.path, webOrigin);
    insist(
      url.origin === webOrigin &&
        url.pathname === file.path &&
        !url.search &&
        !url.hash &&
        !seen.has(file.path),
    );
    insist(
      HASH.test(file.sha256 ?? '') &&
        Number.isSafeInteger(file.bytes) &&
        file.bytes > 0 &&
        file.bytes <= 32 * 1024 * 1024,
    );
    seen.add(file.path);
    return { path: file.path, sha256: file.sha256, bytes: file.bytes };
  });
  return { schemaVersion: 1, source, webOrigin, files };
}
function manifestFromRuntime(source, web) {
  insist(
    source?.dirty === false &&
      web?.sourceSha === source.head &&
      Array.isArray(web.files) &&
      web.files.length <= 2048,
  );
  const files = web.files
    .filter((file) => typeof file?.path === 'string' && /\.(?:js|mjs)$/u.test(file.path))
    .map((file) => {
      insist(file.sha256 === file.servedSha256);
      return { path: file.path, sha256: file.sha256, bytes: file.bytes };
    });
  return validateManifest({ schemaVersion: 1, source, webOrigin: web.origin, files });
}

/** Created only from already verified public bytes. This lookup never selects requests. */
function createOwnedFaultManifest(source, web) {
  insist(process.platform !== 'win32');
  const manifest = manifestFromRuntime(source, web);
  const bytes = Buffer.from(JSON.stringify(manifest));
  insist(bytes.length <= LIMIT);
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hsm-r35-faults-'));
  let identity;
  let fileIdentity;
  let disposed = false;
  const filename = path.join(directory, 'verified-browser-assets.json');
  const dispose = () => {
    if (disposed) return;
    const current = fs.lstatSync(directory, { bigint: true });
    insist(
      identity &&
        current.isDirectory() &&
        !current.isSymbolicLink() &&
        current.dev === identity.dev &&
        current.ino === identity.ino,
    );
    const entries = fs.readdirSync(directory);
    insist(
      fileIdentity
        ? entries.length === 1 && entries[0] === path.basename(filename)
        : entries.length === 0,
    );
    if (fileIdentity) {
      const file = fs.lstatSync(filename, { bigint: true });
      insist(
        file.isFile() &&
          !file.isSymbolicLink() &&
          file.dev === fileIdentity.dev &&
          file.ino === fileIdentity.ino &&
          file.nlink === 1n,
      );
      fs.unlinkSync(filename);
      fileIdentity = undefined;
    }
    fs.rmdirSync(directory);
    disposed = true;
  };
  try {
    identity = fs.lstatSync(directory, { bigint: true });
    fs.chmodSync(directory, 0o700);
    const fd = fs.openSync(filename, 'wx', 0o600);
    try {
      fileIdentity = fs.fstatSync(fd, { bigint: true });
      fs.writeFileSync(fd, bytes);
    } finally {
      fs.closeSync(fd);
    }
    return {
      filename,
      sha256: digest(bytes),
      dispose,
    };
  } catch {
    try {
      dispose();
    } catch {
      const error = new Error('R35 browser fault manifest setup and cleanup failed.');
      error.code = 'R35_BROWSER_FAULT_MANIFEST_CLEANUP_FAILED';
      throw error;
    }
    throw new Error('R35 browser fault manifest setup failed.');
  }
}

function readFaultManifest(filename, expectedSha256, webOrigin) {
  let fd;
  try {
    insist(
      typeof filename === 'string' &&
        path.isAbsolute(filename) &&
        path.basename(filename) === 'verified-browser-assets.json' &&
        HASH.test(expectedSha256 ?? ''),
    );
    const parent = fs.lstatSync(path.dirname(filename), { bigint: true });
    insist(parent.isDirectory() && !parent.isSymbolicLink() && (parent.mode & 0o777n) === 0o700n);
    fd = fs.openSync(
      filename,
      fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0),
    );
    const before = fs.fstatSync(fd, { bigint: true });
    const entry = fs.lstatSync(filename, { bigint: true });
    insist(
      before.isFile() &&
        entry.isFile() &&
        !entry.isSymbolicLink() &&
        before.dev === entry.dev &&
        before.ino === entry.ino &&
        before.nlink === 1n &&
        (before.mode & 0o777n) === 0o600n &&
        before.size > 0n &&
        before.size <= BigInt(LIMIT),
    );
    const bytes = Buffer.alloc(Number(before.size) + 1);
    let size = 0;
    while (size < bytes.length) {
      const count = fs.readSync(fd, bytes, size, bytes.length - size, size);
      if (!count) break;
      size += count;
    }
    const after = fs.fstatSync(fd, { bigint: true });
    const finishedEntry = fs.lstatSync(filename, { bigint: true });
    insist(
      size === Number(before.size) &&
        ['dev', 'ino', 'mode', 'size', 'mtimeNs', 'ctimeNs', 'nlink'].every(
          (key) => before[key] === after[key],
        ) &&
        finishedEntry.isFile() &&
        !finishedEntry.isSymbolicLink() &&
        finishedEntry.dev === after.dev &&
        finishedEntry.ino === after.ino,
    );
    const data = bytes.subarray(0, size);
    insist(digest(data) === expectedSha256);
    const manifest = validateManifest(JSON.parse(data.toString('utf8')));
    insist(manifest.webOrigin === canonicalOrigin(webOrigin));
    return manifest;
  } catch {
    throw new Error('R35 browser fault manifest is not trusted.');
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function cleanObservation(value, manifest) {
  if (
    value?.category !== 'UNHANDLED_BROWSER_ERROR' ||
    !ACTORS.has(value.actor) ||
    !ENGINES.has(value.engine) ||
    !ERROR_NAMES.has(value.errorName)
  )
    return null;
  const result = {
    category: 'UNHANDLED_BROWSER_ERROR',
    actor: value.actor,
    engine: value.engine,
    errorName: value.errorName,
  };
  if (NATIVE_VALUES.has(value.nativeCode)) result.nativeCode = value.nativeCode;
  const assets = [];
  const seen = new Set();
  if (Array.isArray(value.assets) && value.assets.length <= 4) {
    for (const item of value.assets) {
      const file = manifest.files.find((candidate) => candidate.path === item?.path);
      if (
        !file ||
        file.sha256 !== item.sha256 ||
        !position(item.line, file.bytes) ||
        !position(item.column, file.bytes)
      )
        continue;
      const asset = { path: file.path, sha256: file.sha256, line: item.line, column: item.column };
      const key = JSON.stringify(asset);
      if (!seen.has(key)) {
        seen.add(key);
        assets.push(asset);
      }
    }
  }
  if (assets.length) result.assets = assets;
  return result;
}

/** Read bounded stack data internally; emit only finite values and verified public asset positions. */
function captureBrowserFault(error, actor, engine, manifest) {
  const rawName = typeof error?.name === 'string' ? error.name : '';
  const errorName = ERROR_NAMES.has(rawName) ? rawName : 'UNKNOWN';
  const value = { category: 'UNHANDLED_BROWSER_ERROR', actor, engine, errorName };
  const message =
    typeof error?.message === 'string' && error.message.length <= 64 * 1024 ? error.message : null;
  if (message !== null && NATIVE_CODES.has(message)) value.nativeCode = NATIVE_CODES.get(message);
  if (
    message !== null &&
    rawName.length <= 256 &&
    typeof error?.stack === 'string' &&
    error.stack.length <= 64 * 1024
  ) {
    let stack = error.stack;
    // Remove the actual message, including embedded newlines, before reading frames.
    const heading = rawName + (message ? ': ' + message : '');
    if (stack.startsWith(heading + '\n')) stack = stack.slice(heading.length + 1);
    else if (message && stack.startsWith(message + '\n')) stack = stack.slice(message.length + 1);
    const assets = [];
    const seen = new Set();
    for (const frame of stack.split(/\r?\n/u).slice(0, 32)) {
      if (!/^\s*at\s/u.test(frame) && !/^[^@\s]*@/u.test(frame)) continue;
      const match = /(https?:\/\/[^\s()]+):([1-9][0-9]{0,7}):([1-9][0-9]{0,7})\)?$/u.exec(frame);
      if (!match) continue;
      let url;
      try {
        url = new URL(match[1]);
      } catch {
        continue;
      }
      if (
        url.origin !== manifest.webOrigin ||
        url.username ||
        url.password ||
        url.search ||
        url.hash ||
        match[1] !== manifest.webOrigin + url.pathname
      )
        continue;
      const file = manifest.files.find((item) => item.path === url.pathname);
      const line = Number(match[2]);
      const column = Number(match[3]);
      if (!file || !position(line, file.bytes) || !position(column, file.bytes)) continue;
      const asset = { path: file.path, sha256: file.sha256, line, column };
      const key = JSON.stringify(asset);
      if (!seen.has(key)) {
        seen.add(key);
        assets.push(asset);
      }
      if (assets.length === 4) break;
    }
    value.assets = assets;
  }
  return cleanObservation(value, manifest);
}
function faultMarker(observations, manifest) {
  insist(Array.isArray(observations) && observations.length <= 8);
  const faults = [];
  const seen = new Set();
  for (const item of observations) {
    const clean = cleanObservation(item, manifest);
    if (!clean) continue;
    const key = JSON.stringify(clean);
    if (!seen.has(key)) {
      seen.add(key);
      faults.push(clean);
    }
  }
  if (!faults.length) return '';
  const value =
    MARKER +
    JSON.stringify({
      source: sourceBinding(manifest.source),
      webOrigin: manifest.webOrigin,
      faults,
    });
  insist(value.length <= 32 * 1024);
  return '\n' + value;
}
function safeBrowserFaults(message, source, web) {
  try {
    insist(typeof message === 'string' && message.length <= 64 * 1024);
    const manifest = manifestFromRuntime(source, web);
    const lines = message.split(/\r?\n/u).filter((line) => line.startsWith(MARKER));
    insist(lines.length === 1 && lines[0].length <= 32 * 1024);
    const value = JSON.parse(lines[0].slice(MARKER.length));
    const binding = sourceBinding(value?.source);
    insist(Object.keys(binding).every((key) => binding[key] === manifest.source[key]));
    insist(value.webOrigin === manifest.webOrigin);
    insist(Array.isArray(value.faults) && value.faults.length <= 8);
    const faults = [];
    const seen = new Set();
    for (const item of value.faults) {
      const clean = cleanObservation(item, manifest);
      if (!clean) continue;
      const key = JSON.stringify(clean);
      if (!seen.has(key)) {
        seen.add(key);
        faults.push(clean);
      }
    }
    return faults;
  } catch {
    return [];
  }
}

module.exports = {
  manifestFromRuntime,
  createOwnedFaultManifest,
  readFaultManifest,
  captureBrowserFault,
  faultMarker,
  safeBrowserFaults,
};
