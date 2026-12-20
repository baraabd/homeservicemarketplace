import axios from 'axios';
import type {
  TechnicalIncidentReportRequest,
  TechnicalIncidentReportResponse,
} from '@homeservicemarketplace/contracts';
import { AUTH_CONFIG_PATH } from './auth-policy-query';
import type { AxiosError, InternalAxiosRequestConfig } from 'axios';
import { authRequestScope, isLocallySignedOut } from './auth-session-boundary';
import { withAuthCookieLock } from './auth-cookie-lock';
import { csrfCookieName, readCsrfCookie } from './auth-cookie-names';
import {
  captureTechnicalTransportFailure,
  currentTechnicalApplication,
  technicalRoute,
  TECHNICAL_APPLICATION_HEADER,
  TECHNICAL_PAGE_HEADER,
} from './technical/technical-events';
import { createDocumentReadGate } from './document-read-gate';

const CSRF_COOKIE_NAME = csrfCookieName(import.meta.env.VITE_AUTH_COOKIE_PREFIX);

interface RetryableConfig extends InternalAxiosRequestConfig {
  _retry?: boolean;
  _passiveIncident?: boolean;
  _authScope?: string;
  _refreshGeneration?: number;
  _csrfAtDispatch?: string;
  _technicalPage?: string | null;
  _technicalOperation?: 'avatar_upload';
  _startedAt?: number;
}
function requireCurrentScope(config?: RetryableConfig): void {
  // This exact GET returns public delivery policy, never an account identity.
  if (config?.url === AUTH_CONFIG_PATH && (config.method ?? 'get').toLowerCase() === 'get') return;
  if (config?._authScope !== undefined && config._authScope !== authRequestScope()) {
    throw new axios.CanceledError('Authentication changed while the request was in flight');
  }
}

// Resolve the API base URL at bundle-init time. Production bundles MUST have
// VITE_API_URL baked in (vite.config.ts enforces this at build time). Dev
// bundles fall back to localhost:4000 for developer ergonomics. Prod ships
// with the fallback unreachable — a missing production env surfaces as a
// build failure, never a silent "talks to localhost" runtime bug.
function resolveApiBaseUrl(): string {
  const fromEnv = import.meta.env.VITE_API_URL?.trim();
  if (fromEnv) return fromEnv;
  if (import.meta.env.DEV) return 'http://localhost:4000';
  // Belt-and-braces: vite.config throws before we get here in production
  // builds. This runtime throw is defense-in-depth for any non-standard
  // environment where the build validator is bypassed.
  throw new Error('VITE_API_URL is required in production builds but was not set at build time.');
}

// Exported so non-axios consumers (e.g. the media-URL resolver, which
// PUTs/GETs raw binary via native fetch and renders <img src>) can
// prefix relative API paths with the same origin.
export const API_BASE_URL = resolveApiBaseUrl();

// ─── Axios instance ──────────────────────────────────────────────────────────
export const api = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
  headers: {
    'X-Client-Kind': 'web',
  },
});

// Background reports cannot start a login refresh or end a session.
// An explicit recovery command, however, requires an authenticated receipt.
export function postTechnicalReport(
  report: TechnicalIncidentReportRequest,
  delivery: 'background' | 'recovery',
  signal?: AbortSignal,
) {
  const config = {
    timeout: 5000,
    signal,
    _passiveIncident: delivery === 'background',
  };
  return api.post<TechnicalIncidentReportResponse>(
    '/v1/technical/incidents/report',
    report,
    config,
  );
}

// ─── CSRF: echo the configured environment cookie on mutations ─────────────
// Exported so the realtime socket-client can mirror it into the
// handshake `auth.token` field. Cookie auth carries the session over
// `withCredentials: true`; the CSRF token is the only piece the
// gateway needs in the handshake to bind the connection to the
// authenticated session in the same way mutations bind it.
export function getCsrfToken(): string | undefined {
  return readCsrfCookie(document.cookie, CSRF_COOKIE_NAME);
}

let refreshGeneration = 0;
// Memory only. The server reports remaining lifetime, never a readable JWT.
// Match the CSRF rotation so a new login cannot inherit an old deadline.
let accessDeadline: { csrf: string; refreshAt: number } | undefined;
const sessionResponses = new Set(['/v1/auth/session', '/v1/auth/verify-otp', '/v1/auth/refresh']);
const documentReads = createDocumentReadGate();
if (import.meta.hot) import.meta.hot.dispose(() => documentReads.dispose());

api.interceptors.request.use(async (config: RetryableConfig) => {
  config._authScope ??= authRequestScope();
  requireCurrentScope(config);
  // Preserve the originating surface across navigation and an auth retry.
  if (!config.headers.has(TECHNICAL_APPLICATION_HEADER))
    config.headers.set(TECHNICAL_APPLICATION_HEADER, currentTechnicalApplication());
  if (config._technicalPage === undefined)
    config._technicalPage = technicalRoute(window.location.pathname);
  // Capture the fixed purpose before Axios serializes the shared reservation.
  // Never decode or copy a request body to diagnose an error.
  if (config.url === '/v1/media/presigned-url' && config.data?.purpose === 'avatar')
    config._technicalOperation = 'avatar_upload';
  if (config.baseURL === API_BASE_URL && config.url?.startsWith('/v1/'))
    config.headers.set(TECHNICAL_PAGE_HEADER, config._technicalPage);
  const method = (config.method ?? 'get').toUpperCase();
  if (method === 'GET') {
    let ready = documentReads.wait(config.signal);
    while (ready) {
      await ready;
      // Recheck both boundaries: a pageshow handler may start another
      // departure or account change before this continuation runs.
      requireCurrentScope(config);
      ready = documentReads.wait(config.signal);
    }
  }
  config._refreshGeneration = refreshGeneration;
  config._csrfAtDispatch = getCsrfToken();
  // Long forms can sit idle past the access cookie's lifetime. Refresh on the
  // next protected action, without a timer keeping idle sessions alive.
  if (
    !config._retry &&
    config.baseURL === API_BASE_URL &&
    (config.url?.startsWith('/v1/me/') || config.url === '/v1/media/presigned-url') &&
    accessDeadline &&
    config._csrfAtDispatch === accessDeadline.csrf &&
    Date.now() >= accessDeadline.refreshAt &&
    !isLocallySignedOut()
  ) {
    if (!(await restoreSession(config))) {
      window.dispatchEvent(new Event('auth:session-expired'));
      throw new axios.CanceledError('Session ended before the request was sent');
    }
    requireCurrentScope(config);
    config._refreshGeneration = refreshGeneration;
    config._csrfAtDispatch = getCsrfToken();
  }
  if (
    isLocallySignedOut() &&
    ['/v1/auth/me', '/v1/auth/session', '/v1/auth/refresh'].includes(config.url ?? '')
  ) {
    throw new axios.CanceledError('Local logout requires an explicit sign-in');
  }
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
    const csrf = getCsrfToken();
    if (csrf) {
      config.headers.set('X-CSRF-Token', csrf);
    }
  }
  // Measure this transport attempt after any document gate or session retry.
  config._startedAt = performance.now();
  return config;
});

// ─── 401 refresh interceptor ─────────────────────────────────────────────────
// Auth endpoints where a 401 is a legitimate final answer — retrying after
// refresh is logically wrong (login with wrong password should not trigger a
// refresh attempt).
const NO_RETRY_PATHS = new Set([
  '/v1/technical/auth/login',
  '/v1/auth/config',
  '/v1/auth/forgot-password-otp',
  '/v1/auth/reset-password-otp',
  '/v1/auth/email/challenge',
  '/v1/auth/email/verify',
  '/v1/auth/phone/challenge',
  '/v1/auth/phone/verify',
  '/v1/auth/login',
  '/v1/auth/register',
  '/v1/auth/verify-otp',
  '/v1/auth/resend-otp',
  '/v1/auth/refresh',
  '/v1/auth/logout',
  '/v1/auth/logout-all',
  '/v1/auth/forgot-password',
  '/v1/auth/reset-password',
  '/v1/auth/verify-email',
  '/v1/auth/resend-verification',
]);

let refreshFlight: { scope: string; promise: Promise<boolean> } | null = null;

async function restoreSession(config: RetryableConfig, optional = false): Promise<boolean> {
  const scope = authRequestScope();
  if (!refreshFlight || refreshFlight.scope !== scope) {
    const promise = withAuthCookieLock(scope, async () => {
      // Another tab may have rotated cookies while we waited for the lock.
      // Replaying is still server-verified; this marker grants no identity.
      if (config._csrfAtDispatch !== getCsrfToken()) return true;
      const body = optional ? { intent: 'restore-session' } : undefined;
      const { status } = await api.post('/v1/auth/refresh', body, { timeout: 15_000 });
      if (status === 204) return false;
      refreshGeneration += 1;
      return true;
    });
    refreshFlight = { scope, promise };
  }
  const flight = refreshFlight;
  try {
    const restored = await flight.promise;
    requireCurrentScope(config);
    return restored;
  } catch (error) {
    requireCurrentScope(config);
    const status = (error as AxiosError).response?.status;
    if (status === 401 || status === 403 || status === 400) {
      window.dispatchEvent(new Event('auth:session-expired'));
    }
    // Network/5xx/429 is not evidence that an established session was revoked.
    throw error;
  } finally {
    if (refreshFlight === flight) refreshFlight = null;
  }
}

/** A gateway can fail before the API receives a request. The API sets a request
 * ID and uses a JSON error envelope; leave those failures to its own observer. */
function gatewayStatus(response: AxiosError['response']): number | undefined {
  if (!response || response.status < 500 || response.status > 599) return;
  if (response.headers?.['x-request-id']) return;
  const body = response.data;
  if (body && typeof body === 'object' && 'error' in body) return;
  return response.status;
}

api.interceptors.response.use(
  async (response) => {
    const config = response.config as RetryableConfig;
    requireCurrentScope(config);
    if (
      config.baseURL === API_BASE_URL &&
      sessionResponses.has(config.url ?? '') &&
      response.data
    ) {
      const ttl = Number(response.headers['x-access-ttl-seconds']);
      const csrf = getCsrfToken();
      // Discard a delayed bootstrap response after another tab rotated cookies.
      if (config.url !== '/v1/auth/session' || config._csrfAtDispatch === csrf) {
        accessDeadline =
          csrf && Number.isSafeInteger(ttl) && ttl >= 0
            ? {
                csrf,
                refreshAt: Date.now() + Math.max(0, ttl - Math.min(15, Math.ceil(ttl / 10))) * 1000,
              }
            : undefined;
      }
    }
    if (config.url === '/v1/auth/session' && response.data === null) {
      // Cookie expiry removes the access cookie before the server sees it.
      // A surviving CSRF token is only a reason to try the refresh endpoint,
      // never proof of identity. Fresh guests resolve null without any 401.
      if (config._retry) {
        window.dispatchEvent(new Event('auth:session-expired'));
        return response;
      }
      if (!getCsrfToken()) return response;
      if ((config._refreshGeneration ?? refreshGeneration) === refreshGeneration) {
        // A stale CSRF marker may outlive the actual refresh cookie.
        if (!(await restoreSession(config, true))) return response;
      }
      config._retry = true;
      return api(config);
    }
    return response;
  },
  async (error: AxiosError) => {
    const config = error.config as RetryableConfig | undefined;
    requireCurrentScope(config);
    const url = config?.url ?? '';

    // The portfolio uploader owns transport reporting for its three stages,
    // including the signed PUT outside Axios. Do not also enqueue a generic
    // request-photo incident for that same interrupted POST.
    const portfolioPost =
      config?.method === 'post' &&
      config.headers.get('X-Onboarding-Step') === 'PORTFOLIO' &&
      (url === '/v1/media/presigned-url' || url === '/v1/me/provider/portfolio') &&
      (error.response || ['ERR_NETWORK', 'ECONNABORTED', 'ETIMEDOUT'].includes(error.code ?? ''));
    if (!portfolioPost && config?.baseURL === API_BASE_URL)
      captureTechnicalTransportFailure({
        url,
        code: error.code,
        gatewayStatus: gatewayStatus(error.response),
        operation: config._technicalOperation,
        method: config?.method,
        application: config?.headers.get(TECHNICAL_APPLICATION_HEADER),
        page: config?._technicalPage,
        startedAt: config?._startedAt,
        hasResponse: !!error.response,
        cancelled: axios.isCancel(error),
      });

    if (
      error.response?.status !== 401 ||
      !config ||
      config._passiveIncident ||
      NO_RETRY_PATHS.has(url)
    ) {
      return Promise.reject(error);
    }

    // A refresh response alone does not prove that the browser now has usable
    // session cookies. A protected request still refused after that one retry
    // must clear the cached identity. requireCurrentScope above prevents a late
    // refusal from an earlier account from ending a newer account's session.
    if (config._retry) {
      window.dispatchEvent(new Event('auth:session-expired'));
      return Promise.reject(error);
    }

    // Skip refresh when the user has no CSRF cookie. Two stale-state cases
    // benefit from this:
    //   1. First page visit with no prior session — there's no point
    //      hitting /refresh; it would just respond 401 and add noise.
    //   2. A leftover hsm_rt cookie from a long-dead session paired with
    //      an expired hsm_csrf — /refresh would respond 400
    //      AUTH_CSRF_FAILED. We cannot satisfy that in the next call, so
    //      attempting it is wasted work.
    // In both cases the right outcome is the same: drop auth state and
    // route the user to /login. The session-expired event triggers that
    // chain in the auth provider.
    if (!getCsrfToken()) {
      window.dispatchEvent(new Event('auth:session-expired'));
      return Promise.reject(error);
    }

    // A response can arrive after another request has already refreshed the
    // same session. Replay with the current cookies once; rotating again can
    // invalidate access cookies already being used by the first replay.
    if ((config._refreshGeneration ?? refreshGeneration) < refreshGeneration) {
      config._retry = true;
      return api(config);
    }

    // Coalesce only within this identity scope. Old refresh results must not
    // retry a previous account's mutation with a new account's cookies.
    // A concurrent optional bootstrap may have resolved as a guest.
    if (!(await restoreSession(config))) {
      window.dispatchEvent(new Event('auth:session-expired'));
      return Promise.reject(error);
    }

    config._retry = true;
    return api(config);
  },
);

// Exported for tests
export { getCsrfToken as _getCsrfToken, NO_RETRY_PATHS as _NO_RETRY_PATHS };
