import { stripVTControlCharacters } from 'node:util';

const inputLimit = 2 * 1024 * 1024;
const summaryLimit = 16 * 1024;
const timestamp =
  /^\s*(?:(?:(?:\d{4}-)?\d\d-\d\d[T ]|[A-Z][a-z]{2} +\d{1,2} )?\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:?\d\d)?|\d{10}\.\d+) /u;

// Consume exactly one separator after the tag. Any remaining tabs or spaces
// belong to the stack frame and must survive the round trip through Retrace.
function record(raw, platform) {
  const line = stripVTControlCharacters(raw).trimEnd().replace(timestamp, '');
  if (platform === 'android') {
    const thread = /^\s*(?:\w+\s+)?(\d+)\s+\d+\s+([VDIWEAF])\s+([^:\s]+) *: ?(.*)$/u.exec(line);
    if (thread)
      return { pid: thread[1], level: thread[2], tag: thread[3].trim(), message: thread[4] };
    const brief = /^([VDIWEAF])\/([^()]+)\( *(\d+)\): ?(.*)$/u.exec(line);
    if (brief) return { pid: brief[3], level: brief[1], tag: brief[2].trim(), message: brief[4] };
  }
  if (platform === 'ios') {
    const compact =
      /^\s*(?:[\w.-]+ +)?([\w.-]+)\[(\d+)(?::[\dxA-Fa-f]+)?\](?: <(\w+)>)?:? ?(.*)$/u.exec(line);
    if (compact)
      return { pid: compact[2], tag: compact[1], level: compact[3], message: compact[4] };
    const unified = /^\s*0x[\da-f]+\s+(\w+)\s+0x[\da-f]+\s+(\d+)\s+\d+\s+([\w.-]+): ?(.*)$/iu.exec(
      line,
    );
    if (unified)
      return { pid: unified[2], tag: unified[3], level: unified[1], message: unified[4] };
  }
  return { message: line };
}

const webKitFrame = /^\s*[\w$.]*@(?:https?|capacitor):\/\/\S+:\d+:\d+$/u;
const javaFrame = /^\s*(?:at\s+\S|Caused by:|Suppressed:|\.\.\. \d+ more)/u;
const nativeFrame = /^\s*(?:\d+\s+\S+\s+0x[\da-f]+|#\d+\s+pc\s+[\da-f]+)/iu;
const failure =
  /\b(?:[\w$]*(?:error|exception)|fatal|crash(?:ed)?|anr|uncaught|unhandled(?:rejection)?|sig(?:segv|abrt|bus|ill|trap)|exc_\w+|termination reason|last exception backtrace)\b/iu;
const bridge = /^(?:Capacitor(?:\b|\/)|chromium\b|WebView\b|WebKit\b|JS\b|Console\b)/iu;

// These Apple framework messages share the app PID. Match the precise
// events observed on the simulator so real navigation and plugin errors stay.
function isSimulatorNoise(message) {
  return (
    (message.startsWith('(WebKit) [com.apple.WebKit:ResourceLoadStatistics] Failed to request ') &&
      message.includes('WebPrivacyErrorDomain Code=1001 "List data not found"')) ||
    message.startsWith(
      '(TextInputUI) [com.apple.TextInputUI:CandidateGeneration] Attempted to update accumulator from source type:',
    )
  );
}

// Keep only the file coordinates needed for source maps. Never pass a URL,
// query, fragment, credentials or arbitrary path to the resolver.
const localAsset =
  /^(?:https?|capacitor):\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?\/(assets\/[\w-]+(?:\.[\w-]+)*\.js:\d{1,8}:\d{1,8})$/u;

function redact(line) {
  return line
    .replace(/[\p{Cc}\p{Cf}]/gu, (c) => (c === '\t' ? c : ''))
    .replace(
      /(?:https?|capacitor|file|wss?):\/\/[^\s"')]+/giu,
      (url) => localAsset.exec(url)?.[1] ?? '[url]',
    )
    .replace(/\b(?:bearer|basic)\s+\S+/giu, '[credential]')
    .replace(
      /\b(?:authorization|cookie|(?:access|refresh|id)?[_-]?token|password|secret|session(?:id)?|api[_-]?key|lat(?:itude)?|lon(?:gitude)?|lng)["']?\s*[:=].*/iu,
      '[redacted]',
    )
    .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]+/gu, '[credential]')
    .replace(/(?<![\w.+%-])[\w.+%-]+@[\w.-]+\.[a-z]{2,}/giu, '[email]')
    .replace(/(?<![\w.])\+?\d(?:[ -]?\d){8,14}\b/gu, '[phone]');
}

function androidOwner({ tag, message, pid }) {
  const start =
    (!tag || tag === 'ActivityManager') && /^Start proc (\d+):([\w.:-]+)/u.exec(message);
  if (start) return { id: start[1], emitter: start[1], name: start[2] };

  const crash =
    (!tag || tag === 'AndroidRuntime') && /^Process: ([\w.:-]+), PID: (\d+)\b/u.exec(message);
  if (crash && (!pid || pid === crash[2]))
    return { id: crash[2], emitter: crash[2], name: crash[1], crash: true };

  // Native tombstones are emitted by a separate crash-dump process.
  const native = tag === 'DEBUG' && /^pid: (\d+), .*>>> ([\w.:-]+) <<</u.exec(message);
  if (native) return { id: native[1], emitter: pid, name: native[2] };
}

function recentRecords(text) {
  // Keep the most recent records. Avoid allocating an array per input line
  // or doing pattern matching on large payloads such as WebView data URLs.
  const bytesIn = Buffer.from(text.slice(-inputLimit));
  const recent = bytesIn.subarray(-inputLimit).toString('utf8');
  // Drop a partial first record, which may have lost its process ID or a redaction key.
  const tail = recent.length < text.length ? recent.replace(/^[^\r\n]+/u, '') : recent;
  return tail.matchAll(/[^\r\n]+/gu);
}

/**
 * Return scoped, deduplicated diagnostics from one bounded Android, iOS or web log.
 * pid is the observed app process, never an arbitrary device identifier. Set
 * trustedApp only on an already isolated source (e.g. a bundle-checked crash).
 */
export function diagnosticLines(text, { appId, pid, platform, trustedApp = false }) {
  if (
    typeof appId !== 'string' ||
    !appId ||
    typeof text !== 'string' ||
    !text ||
    (pid != null && !/^[1-9]\d{0,9}$/u.test(String(pid)))
  )
    return '';
  const selected = pid == null ? undefined : String(pid);
  const owners = new Set(selected ? [selected] : []);
  const pendingFatal = new Map();
  const lines = new Set();
  let bytes = 0;
  let continuation = false;
  const belongs = (name) => name === appId || name.startsWith(appId + ':');

  function add(raw) {
    const line = redact(raw);
    if (!line || lines.has(line)) return;
    const size = Buffer.byteLength(line) + 1;
    if (bytes + size <= summaryLimit && lines.size < 160) {
      lines.add(line);
      bytes += size;
    }
  }

  for (const [raw] of recentRecords(text)) {
    if (lines.size === 160 || bytes >= summaryLimit) break;
    if (raw.length > 2048) {
      continuation = false;
      continue;
    }
    const row = record(raw, platform);
    const { message, tag, level } = row;
    const owner = platform === 'android' && androidOwner(row);
    if (owner) {
      const match = belongs(owner.name) && (!selected || selected === owner.id);
      if (match) owners.add(owner.emitter);
      else owners.delete(owner.emitter);
      continuation = match && owner.crash;
      // AndroidRuntime emits FATAL EXCEPTION before identifying its process.
      const key = row.pid ? owner.emitter : 'raw';
      if (continuation && pendingFatal.has(key)) add(pendingFatal.get(key));
      pendingFatal.delete(key);
      continue;
    }
    if ((!tag || tag === 'AndroidRuntime') && /^FATAL EXCEPTION:/u.test(message)) {
      if (pendingFatal.size < 32) pendingFatal.set(row.pid ?? 'raw', message);
    }
    const frame = javaFrame.test(message) || nativeFrame.test(message) || webKitFrame.test(message);
    const anr = /^ANR in ([\w.:-]+)/u.exec(message);
    const matchesPid = !selected || !row.pid || selected === row.pid;
    const scoped =
      (row.pid && owners.has(row.pid)) ||
      (matchesPid && (trustedApp === true || tag === appId || message.startsWith(appId + ':'))) ||
      (anr && belongs(anr[1]) && (!tag || tag === 'ActivityManager'));
    const attach =
      !row.pid &&
      continuation &&
      (frame || /^(?:[\w$]+\.)+[\w$]*(?:Exception|Error)\b/u.test(message));
    continuation = false;
    if (!scoped && !attach) continue;
    if (platform === 'ios' && isSimulatorNoise(message)) continue;
    const hybrid = bridge.test(tag ?? '') || bridge.test(message);
    if (
      platform === 'android' &&
      tag &&
      !hybrid &&
      tag !== appId &&
      !/^(?:AndroidRuntime|System\.err|DEBUG|libc|ActivityManager)$/u.test(tag)
    )
      continue;
    if (
      frame ||
      failure.test(message) ||
      (tag === 'AndroidRuntime' && level === 'E') ||
      (hybrid &&
        (/^(?:E|F|Error|Fault)$/iu.test(level ?? '') || /\b(?:failed|rejected)\b/iu.test(message)))
    ) {
      add(message);
      continuation = true;
    }
  }
  return [...lines].join('\n');
}
