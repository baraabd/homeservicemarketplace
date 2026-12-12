import type { ConsoleMessage, Page, Request, Response, TestInfo } from '@playwright/test';

const MAX_ERRORS = 32;
const MAX_STATIC_EVENTS = 64;
const MAX_TEXT_LENGTH = 1024;
const STATIC_RESOURCE_TYPES = new Set(['document', 'script', 'stylesheet']);

// These isolated startup fixtures contain no real account data. Still retain
// only bounded text and remove URL credentials, query strings and fragments.
function safeText(value: string): string {
  return value
    .replace(/https?:\/\/[^\s"'<>`]+/giu, (candidate) => {
      try {
        const url = new URL(candidate);
        return `${url.origin}${url.pathname}`;
      } catch {
        return '[invalid URL]';
      }
    })
    .slice(0, MAX_TEXT_LENGTH);
}

export function captureStartupFailureDiagnostics(page: Page, baseURL: string) {
  const origin = new URL(baseURL).origin;
  const errors: { kind: 'console' | 'page'; text: string }[] = [];
  const staticEvents: {
    kind: 'response' | 'request-failed';
    path: string;
    resourceType: string;
    status?: number;
    failure?: string;
  }[] = [];
  let droppedErrors = 0;
  let droppedStaticEvents = 0;

  function sameOriginPath(value: string): string | undefined {
    try {
      const url = new URL(value);
      return url.origin === origin ? url.pathname.slice(0, MAX_TEXT_LENGTH) : undefined;
    } catch {
      return undefined;
    }
  }

  function recordError(kind: 'console' | 'page', text: string) {
    if (errors.length === MAX_ERRORS) {
      droppedErrors += 1;
      return;
    }
    errors.push({ kind, text: safeText(text) });
  }

  function recordStatic(kind: 'response' | 'request-failed', request: Request, status?: number) {
    const resourceType = request.resourceType();
    const path = sameOriginPath(request.url());
    if (path === undefined || !STATIC_RESOURCE_TYPES.has(resourceType)) return;
    if (staticEvents.length === MAX_STATIC_EVENTS) {
      droppedStaticEvents += 1;
      return;
    }
    staticEvents.push({
      kind,
      path,
      resourceType,
      ...(status === undefined
        ? { failure: safeText(request.failure()?.errorText ?? 'unavailable') }
        : { status }),
    });
  }

  const onConsole = (message: ConsoleMessage) => {
    if (message.type() === 'error') recordError('console', message.text());
  };
  const onPageError = (error: Error) => recordError('page', error.message);
  const onResponse = (response: Response) =>
    recordStatic('response', response.request(), response.status());
  const onRequestFailed = (request: Request) => recordStatic('request-failed', request);
  page.on('console', onConsole);
  page.on('pageerror', onPageError);
  page.on('response', onResponse);
  page.on('requestfailed', onRequestFailed);

  return {
    async attach(info: TestInfo, mode: string) {
      page.off('console', onConsole);
      page.off('pageerror', onPageError);
      page.off('response', onResponse);
      page.off('requestfailed', onRequestFailed);
      const [loadingVisible, errorVisible, retryVisible] = await Promise.all(
        ['#startup-loading', '#startup-error', '#startup-retry'].map((selector) =>
          page
            .locator(selector)
            .isVisible()
            .catch(() => null),
        ),
      );
      await info.attach(`r02-${mode}-startup-diagnostics`, {
        body: JSON.stringify(
          {
            schemaVersion: 1,
            mode,
            pagePath: sameOriginPath(page.url()) ?? '[unavailable or different origin]',
            startup: { loadingVisible, errorVisible, retryVisible },
            errors,
            staticEvents,
            droppedErrors,
            droppedStaticEvents,
          },
          null,
          2,
        ),
        contentType: 'application/json',
      });
    },
  };
}
