import type { TechnicalIncidentDiagnostics } from '@homeservicemarketplace/contracts';
import { isAxiosError } from 'axios';
import { technicalRoute, type TechnicalFailureEvent } from './technical-events';

// Type-only imports keep the browser independent of the CommonJS contracts
// barrel. Exhaustive allowlists require a review whenever the schema changes.
type Method = NonNullable<TechnicalIncidentDiagnostics['method']>;
type ErrorType = NonNullable<TechnicalIncidentDiagnostics['errorType']>;
type Script = NonNullable<TechnicalIncidentDiagnostics['script']>;
const METHODS = {
  GET: true,
  POST: true,
  PUT: true,
  PATCH: true,
  DELETE: true,
  HEAD: true,
  OPTIONS: true,
} satisfies Record<Method, true>;
const ERROR_TYPES = {
  TypeError: true,
  RangeError: true,
  ReferenceError: true,
  SyntaxError: true,
  URIError: true,
  Error: true,
  ChunkLoadError: true,
  AbortError: true,
} satisfies Record<ErrorType, true>;
const SCRIPTS = {
  'AuthPages.tsx': true,
  'TechnicalMonitor.tsx': true,
  'HomeScreen.tsx': true,
  'App.tsx': true,
  'main.tsx': true,
  'bootstrap.tsx': true,
  'AdminPage.js': true,
  'AuthPages.js': true,
  'HomePage.js': true,
  'ProviderPage.js': true,
  'JobWizardModal.js': true,
  'TechnicalMonitor.js': true,
  'TechnicalAccounts.js': true,
  'TechnicalPortal.js': true,
  'bootstrap.js': true,
  'index.js': true,
  'vendor.js': true,
  'bundle.js': true,
} satisfies Record<Script, true>;

function allowed<T extends string>(choices: Record<T, true>, value: unknown): T | undefined {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(choices, value)
    ? (value as T)
    : undefined;
}

function position(value: number | undefined): number | undefined {
  return value && Number.isInteger(value) && value > 0 && value <= 10_000_000 ? value : undefined;
}

/** Window events can be dispatched by any script. Rebuild, never forward, their payload. */
export function transportDiagnostics(event: TechnicalFailureEvent): TechnicalIncidentDiagnostics {
  const { method = event.method, page, durationMs } = event.diagnostics ?? {};
  return {
    method: allowed(METHODS, typeof method === 'string' ? method.toUpperCase() : undefined),
    page: typeof page === 'string' ? (technicalRoute(page) ?? undefined) : undefined,
    durationMs:
      typeof durationMs === 'number' &&
      Number.isInteger(durationMs) &&
      durationMs >= 0 &&
      durationMs <= 600_000
        ? durationMs
        : undefined,
    online: navigator.onLine,
  };
}

/** Browser extensions and third-party scripts are not application incidents. */
export function isApplicationScript(source: string): boolean {
  try {
    const url = new URL(source, window.location.origin);
    return (
      url.origin === window.location.origin &&
      /^\/(?:assets|src)\//u.test(url.pathname) &&
      !/(?:^|\/)(?:classifier|content)\.js$/iu.test(url.pathname)
    );
  } catch {
    return false;
  }
}

function scriptName(url: string): Script {
  const file = new URL(url, window.location.origin).pathname.split('/').pop() ?? '';
  // Normalize hashed Vite entry points. Never retain arbitrary paths, hosts,
  // query strings, build hashes, extension names or source code.
  const name = file.replace(/^([a-zA-Z]+)-[\w-]+\.js$/u, '$1.js');
  return allowed(SCRIPTS, name) ?? 'bundle.js';
}

function firstApplicationFrame(error: Error) {
  const stack = typeof error.stack === 'string' ? error.stack.slice(0, 8192) : '';
  if (/(?:chrome|moz|safari)-extension:|SyncroRedux|\b(?:classifier|content)\.js/iu.test(stack))
    return;
  // Match stack frames only, never URLs embedded in the exception message.
  for (const frame of stack.split('\n')) {
    const match = /(?:^\s*at\s+(?:.*?\()?|@)(https?:\/\/[^\s)]+):(\d+):(\d+)\)?$/u.exec(frame);
    if (match && isApplicationScript(match[1]))
      return { file: match[1], line: Number(match[2]), column: Number(match[3]) };
  }
}

/** Console-visible failures. Return only a fixed classification and a vetted location. */
export function runtimeDiagnostics(
  error: unknown,
  source: 'boundary' | 'rejection' | ErrorEvent,
): TechnicalIncidentDiagnostics | undefined {
  try {
    // Transport failures and HTTP responses already have their own observer.
    if (isAxiosError(error)) return;
    const exception = error instanceof Error ? error : undefined;
    const frame =
      typeof source === 'string'
        ? exception && firstApplicationFrame(exception)
        : isApplicationScript(source.filename)
          ? { file: source.filename, line: source.lineno, column: source.colno }
          : undefined;
    // A React boundary itself proves an application render failed even when
    // the browser did not expose a frame. Other events require provenance.
    if (!frame && source !== 'boundary') return;
    return {
      page: technicalRoute(window.location.pathname) ?? undefined,
      errorType: exception ? (allowed(ERROR_TYPES, exception.name) ?? 'Error') : undefined,
      script: frame && scriptName(frame.file),
      line: position(frame?.line),
      column: position(frame?.column),
      online: navigator.onLine,
    };
  } catch {
    // A thrown object may implement its own getters. Do not mask the error.
    return undefined;
  }
}
