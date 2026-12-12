import type { Page, Request } from '@playwright/test';

type Actor = 'provider' | 'seeker' | 'outsider' | 'payer' | 'admin' | 'recorder';
type Operation =
  | 'DOCUMENT'
  | 'AUTH_SESSION'
  | 'AUTH_ME'
  | 'AUTH_VERIFY_OTP'
  | 'PROVIDER_MY_PLAN'
  | 'PROVIDER_SUBSCRIPTIONS'
  | 'PROVIDER_REVIEW'
  | 'PROVIDER_APPROVAL';
type RequestState = {
  operation: Operation;
  phase: 'STARTED' | 'RESPONDED' | 'FAILED';
  status?: number;
};

/** Fixed labels only: never retain URLs, identifiers, response bodies or page text. */
function pageRoute(url: string, web: string) {
  try {
    const parsed = new URL(url);
    if (parsed.origin !== web) return 'OTHER';
    const pathname = parsed.pathname;
    if (pathname === '/login') return 'LOGIN';
    if (pathname === '/select') return 'SELECT';
    if (pathname === '/provider/my-plan') return 'PROVIDER_MY_PLAN';
    if (pathname === '/provider') return 'PROVIDER_HOME';
    if (pathname === '/home') return 'SEEKER_HOME';
    if (pathname === '/admin') return 'ADMIN_HOME';
    if (/^\/admin\/providers\/[^/]+$/u.test(pathname)) return 'ADMIN_PROVIDER_REVIEW';
    if (/^\/provider\/onboarding(?:\/|$)/u.test(pathname)) return 'PROVIDER_ONBOARDING';
  } catch {
    // A closed/blank page has no classified route.
  }
  return 'OTHER';
}

export function observeFailureReadiness(page: Page, actor: Actor, api: string, web: string) {
  const apiOrigin = new URL(api).origin;
  const webOrigin = new URL(web).origin;
  const requests: RequestState[] = [];
  function operation(request: Request): Operation | undefined {
    const url = new URL(request.url());
    const method = request.method();
    if (
      url.origin === webOrigin &&
      request.isNavigationRequest() &&
      request.frame() === page.mainFrame()
    )
      return 'DOCUMENT';
    if (url.origin !== apiOrigin) return;
    const route = url.pathname;
    if (method === 'GET' && route === '/v1/auth/session') return 'AUTH_SESSION';
    if (method === 'GET' && route === '/v1/auth/me') return 'AUTH_ME';
    if (method === 'POST' && route === '/v1/auth/verify-otp') return 'AUTH_VERIFY_OTP';
    if (method === 'GET' && route === '/v1/money/my-plan') return 'PROVIDER_MY_PLAN';
    if (method === 'GET' && route === '/v1/money/subscriptions') return 'PROVIDER_SUBSCRIPTIONS';
    if (method === 'GET' && /^\/v1\/admin\/providers\/[^/]+\/review$/u.test(route))
      return 'PROVIDER_REVIEW';
    if (method === 'POST' && /^\/v1\/admin\/providers\/[^/]+\/review\/approve$/u.test(route))
      return 'PROVIDER_APPROVAL';
  }
  function record(request: Request, phase: RequestState['phase'], status?: number) {
    try {
      const label = operation(request);
      if (!label) return;
      requests.push({ operation: label, phase, ...(status === undefined ? {} : { status }) });
      if (requests.length > 12) requests.shift();
    } catch {
      // Observation must never affect the original request or test.
    }
  }
  page.on('request', (request) => record(request, 'STARTED'));
  page.on('response', (response) => record(response.request(), 'RESPONDED', response.status()));
  page.on('requestfailed', (request) => record(request, 'FAILED'));

  const capture = async () => {
    const base = { actor, route: pageRoute(page.url(), webOrigin), requests: [...requests] };
    if (page.isClosed()) return { ...base, capture: 'CLOSED' };
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const ui = await Promise.race([
        page.evaluate(() => {
          const visible = (selector: string) => {
            const element = document.querySelector(selector);
            if (!element) return false;
            const box = element.getBoundingClientRect();
            const style = getComputedStyle(element);
            return box.width > 0 && box.height > 0 && style.visibility === 'visible';
          };
          return {
            readyState: document.readyState,
            myPlanStatus: visible('[data-testid="my-plan-status"]'),
            reviewWorkspace: visible('[data-testid="admin-provider-review-workspace"]'),
            recordedDecision: visible('[data-testid="review-recorded-decision"]'),
            approvalDialog: visible('[data-testid="review-confirm"]'),
            otpInput: visible('[data-testid="otp-input"]'),
            loginEmail: visible('input[type="email"]'),
          };
        }),
        new Promise<null>((resolve) => {
          timer = setTimeout(() => resolve(null), 750);
        }),
      ]);
      return ui ? { ...base, capture: 'AVAILABLE', ui } : { ...base, capture: 'UNAVAILABLE' };
    } catch {
      return { ...base, capture: page.isClosed() ? 'CLOSED' : 'UNAVAILABLE' };
    } finally {
      if (timer) clearTimeout(timer);
    }
  };
  return {
    capture,
    reset: () => {
      requests.length = 0;
    },
  };
}
