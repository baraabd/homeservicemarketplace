import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { AxiosError, AxiosHeaders } from 'axios';
import {
  TECHNICAL_ONBOARDING_STEPS,
  TECHNICAL_APPLICATIONS,
  TECHNICAL_APPLICATION_HEADER as SHARED_APPLICATION_HEADER,
  TECHNICAL_PAGE_HEADER as SHARED_PAGE_HEADER,
  TECHNICAL_OPERATIONS,
} from '@homeservicemarketplace/contracts';
import { useAuthExperience } from '../use-auth-experience';
import { api } from '../api';
import { clearIntendedApp, setIntendedApp } from '../intended-app';
import {
  AUTH_BOUNDARY_KEY,
  recordLocalLogout,
  recordVerifiedLogin,
} from '../auth-session-boundary';
import { isApplicationScript } from './technical-diagnostics';
import { attachTechnicalMonitoring, technicalOperation } from './technical-monitoring';
import {
  captureTechnicalTransportFailure,
  captureTechnicalRenderFailure,
  currentOnboardingStep,
  currentTechnicalApplication,
  emitTechnicalFailure,
  technicalRoute,
  TECHNICAL_FAILURE_EVENT,
  TECHNICAL_APPLICATION_HEADER,
  TECHNICAL_PAGE_HEADER,
  technicalApplication,
} from './technical-events';

// These tests isolate the POST observer's own frame scheduler. The independent
// GET lifecycle has separate factory/API tests and runs alongside it in the
// production-bundle browser controls; this suite never dispatches a GET.
vi.mock('../document-read-gate', () => ({
  createDocumentReadGate: () => ({ wait: () => undefined, dispose: () => undefined }),
}));

let mock: MockAdapter;
let detach: (() => void) | undefined;
beforeEach(() => {
  mock = new MockAdapter(api);
  recordVerifiedLogin();
  window.history.replaceState(null, '', '/home');
});
afterEach(() => {
  detach?.();
  detach = undefined;
  mock.restore();
  clearIntendedApp();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

describe('technical diagnostic metadata boundaries', () => {
  it('redacts dynamic identifiers, query data and fragments before reporting', () => {
    expect(technicalRoute('/v1/me/provider/portfolio/private-owner-id?token=private#phone')).toBe(
      '/v1/me/provider/portfolio/:id',
    );
    expect(technicalRoute('/provider/onboarding/PORTFOLIO?email=private')).toBe(
      '/provider/onboarding/PORTFOLIO',
    );
    expect(currentOnboardingStep('/provider/onboarding/WORKING_HOURS')).toBe('WORKING_HOURS');
    expect(currentOnboardingStep('/home')).toBeUndefined();
    for (const step of ['BASICS_IDENTITY', 'SERVICES_EXPERIENCE']) {
      const path = `/provider/onboarding/${step}`;
      expect(technicalRoute(path)).toBe(path);
      expect(currentOnboardingStep(path)).toBe(step);
    }
    expect(
      technicalRoute('/v1/media/uploads/avatars/account/avatar.png?sig=' + 'x'.repeat(2300)),
    ).toBe('/v1/media/uploads/avatar');
    expect(technicalRoute('/v1/technical/incidents/startup')).toBeNull();
    expect(technicalRoute('/v1/auth/mobile/logout')).toBeNull();
    expect(technicalRoute('/v1/me/push?device=private')).toBe('/v1/me/push');
    expect(technicalRoute('/v1/me/push/unified?device=private')).toBe('/v1/me/push/unified');
    expect(technicalRoute('/v1/me/account')).toBe('/v1/me/account');
    expect(technicalRoute('/v1/admin/activity/access/chats/private-room?q=private')).toBe(
      '/v1/admin/activity/access/chats/:id',
    );
    for (const action of ['notes', 'pins']) {
      expect(technicalRoute(`/v1/admin/activity/access/cases/private-case/${action}#private`)).toBe(
        `/v1/admin/activity/access/cases/:id/${action}`,
      );
    }
    expect(technicalRoute('/v1/provider/bookings/private-trip/location/stop')).toBe(
      '/v1/provider/bookings/:id/location/stop',
    );
    expect(technicalRoute('/v1/me/conversations/private-room/messages/private-media/photo')).toBe(
      '/v1/me/conversations/:id/messages/:id/photo',
    );
    expect(technicalRoute('/v1/me/request-intakes/private-draft-id/assist?key=private')).toBe(
      '/v1/me/request-intakes/:id/assist',
    );
  });
  it.each([
    '/v1/auth/login',
    '/auth/login',
    '/v1/technical/incidents/report',
    '/technical/incidents',
    '/admin/technical-errors',
    '//foreign.invalid/private',
    'https://foreign.invalid/private',
  ])('does not report authentication, monitor or external routes: %s', (route) => {
    expect(technicalRoute(route)).toBeNull();
  });
  it('recognizes only same-origin application script provenance', () => {
    expect(isApplicationScript(`${window.location.origin}/assets/app.js:10:2`)).toBe(true);
    expect(isApplicationScript(`${window.location.origin}/src/app/App.tsx`)).toBe(true);
    expect(isApplicationScript('chrome-extension://extension-id/classifier.js')).toBe(false);
    expect(isApplicationScript(`${window.location.origin}/assets/content.js`)).toBe(false);
    expect(isApplicationScript('https://third-party.invalid/assets/app.js')).toBe(false);
  });
  it('matches every shared application while rejecting inherited keys and arbitrary metadata', () => {
    expect(TECHNICAL_APPLICATION_HEADER).toBe(SHARED_APPLICATION_HEADER);
    expect(TECHNICAL_PAGE_HEADER).toBe(SHARED_PAGE_HEADER);
    for (const application of TECHNICAL_APPLICATIONS)
      expect(technicalApplication(application)).toBe(application);
    for (const candidate of ['constructor', '__proto__', 'toString', 'private-value', null, 1, {}])
      expect(technicalApplication(candidate)).toBeUndefined();
  });
  it('identifies the active application and request operation without copying identifiers', () => {
    expect(currentTechnicalApplication('/home')).toBe('SEEKER');
    expect(currentTechnicalApplication('/provider/onboarding/PORTFOLIO')).toBe('PROVIDER');
    expect(currentTechnicalApplication('/admin/technical-errors')).toBe('ADMIN');
    expect(currentTechnicalApplication('/technical/incidents')).toBe('TECHNICAL');
    expect(currentTechnicalApplication('/private-personal-value')).toBe('UNKNOWN');
    expect(technicalOperation('/v1/me/request-intakes/:id', 'PATCH')).toBe('request_intake_save');
    expect(technicalOperation('/v1/me/request-intakes/:id/assist', 'POST')).toBe(
      'request_intake_assist',
    );
    expect(technicalOperation('/v1/me/request-intakes/:id/review', 'POST')).toBe(
      'request_intake_review',
    );
    expect(technicalOperation('/v1/me/requests', 'POST')).toBe('request_publish');
    expect(technicalOperation('/v1/media/request-attachments/finalize', 'POST')).toBe(
      'request_media_confirm',
    );
  });
  it('uses explicit login context only on auth pages and preserves ambiguous surfaces', () => {
    expect(currentTechnicalApplication('/login')).toBe('UNKNOWN');
    setIntendedApp('admin');
    expect(currentTechnicalApplication('/login')).toBe('ADMIN');
    expect(currentTechnicalApplication('/select')).toBe('UNKNOWN');
    expect(currentTechnicalApplication('/disputes')).toBe('UNKNOWN');
    expect(currentTechnicalApplication('/technical/login')).toBe('TECHNICAL');
    expect(currentTechnicalApplication('/provider')).toBe('PROVIDER');
    setIntendedApp('provider');
    expect(currentTechnicalApplication('/verify-email')).toBe('PROVIDER');
  });
  it('uses the rendered brand for a deep link even when the launcher still remembers a different app', () => {
    setIntendedApp('seeker');
    const { unmount } = renderHook(() =>
      useAuthExperience({ returnTo: '/admin/users?contact=private' }),
    );
    expect(currentTechnicalApplication('/login')).toBe('ADMIN');
    expect(currentTechnicalApplication('/home')).toBe('SEEKER');
    unmount();
    expect(currentTechnicalApplication('/login')).toBe('SEEKER');
  });
  it('does not double-report server responses or canceled requests', () => {
    const observed = vi.fn();
    window.addEventListener(TECHNICAL_FAILURE_EVENT, observed);
    captureTechnicalTransportFailure({
      url: '/v1/media/presigned-url',
      hasResponse: true,
      cancelled: false,
    });
    captureTechnicalTransportFailure({
      url: '/v1/media/presigned-url',
      hasResponse: false,
      cancelled: true,
    });
    expect(observed).not.toHaveBeenCalled();
    window.removeEventListener(TECHNICAL_FAILURE_EVENT, observed);
  });
});

describe('authenticated best-effort reporting', () => {
  it('retains every shared operation and onboarding step through the browser metadata boundary', async () => {
    mock.onPost('/v1/technical/incidents/report').reply(202, { incidentId: 'incident-metadata' });
    detach = attachTechnicalMonitoring();
    const count = Math.max(TECHNICAL_ONBOARDING_STEPS.length, TECHNICAL_OPERATIONS.length);
    for (let index = 0; index < count; index++) {
      const onboardingStep = TECHNICAL_ONBOARDING_STEPS[index % TECHNICAL_ONBOARDING_STEPS.length];
      emitTechnicalFailure({
        source: 'FRONTEND',
        code: 'NETWORK_ERROR',
        route: '/v1/me/provider/portfolio',
        operation: TECHNICAL_OPERATIONS[index % TECHNICAL_OPERATIONS.length],
        onboardingStep,
      });
      // Submit in batches smaller than the bounded offline queue.
      if ((index + 1) % 10 === 0)
        await waitFor(() => expect(mock.history.post).toHaveLength(index + 1));
    }
    await waitFor(() => expect(mock.history.post).toHaveLength(count));
    const reports = mock.history.post.map((request) => JSON.parse(request.data));
    expect(new Set(reports.map((report) => report.onboardingStep))).toEqual(
      new Set(TECHNICAL_ONBOARDING_STEPS),
    );
    expect(new Set(reports.map((report) => report.operation))).toEqual(
      new Set(TECHNICAL_OPERATIONS),
    );
  });

  it('drops inherited object keys supplied as diagnostic metadata', async () => {
    mock.onPost('/v1/technical/incidents/report').reply(202, { incidentId: 'incident-inherited' });
    detach = attachTechnicalMonitoring();
    window.dispatchEvent(
      new CustomEvent(TECHNICAL_FAILURE_EVENT, {
        detail: {
          source: 'FRONTEND',
          code: 'NETWORK_ERROR',
          route: '/v1/me/provider/portfolio',
          operation: '__proto__',
          onboardingStep: 'constructor',
        },
      }),
    );
    await waitFor(() => expect(mock.history.post).toHaveLength(1));
    const report = JSON.parse(mock.history.post[0].data);
    expect(report.operation).toBeUndefined();
    expect(report.onboardingStep).toBeUndefined();
  });

  it('reports safe fixed metadata once per burst without delaying the original failure', async () => {
    mock.onPost('/v1/technical/incidents/report').reply(201, { incidentId: 'incident-1' });
    detach = attachTechnicalMonitoring();
    for (let i = 0; i < 10; i += 1)
      captureTechnicalTransportFailure({
        url: '/v1/media/presigned-url?secret=redacted',
        hasResponse: false,
        cancelled: false,
        code: 'ERR_NETWORK',
      });
    await waitFor(() => expect(mock.history.post).toHaveLength(1));
    const body = JSON.parse(mock.history.post[0].data);
    expect(body).toMatchObject({
      source: 'FRONTEND',
      code: 'NETWORK_ERROR',
      route: '/v1/media/presigned-url',
      operation: 'request_media_upload',
      application: 'SEEKER',
    });
    expect(body.requestId).toMatch(/^[a-f0-9-]{36}$/u);
    expect(JSON.stringify(body)).not.toContain('secret');
  });
  it('retains failures from distinct pages calling the same endpoint within one burst', async () => {
    mock.onPost('/v1/technical/incidents/report').reply(202, {});
    detach = attachTechnicalMonitoring();
    for (const page of ['/home', '/home/profile', '/home/profile']) {
      captureTechnicalTransportFailure({
        url: '/v1/me/settings',
        page,
        cancelled: false,
        hasResponse: false,
      });
    }
    await waitFor(() => expect(mock.history.post).toHaveLength(2));
    expect(mock.history.post.map((request) => JSON.parse(request.data).diagnostics.page)).toEqual([
      '/home',
      '/home/profile',
    ]);
  });
  it('keeps bounded metadata while offline and sends it when connectivity returns', async () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    mock.onPost('/v1/technical/incidents/report').reply(201, { incidentId: 'incident-2' });
    detach = attachTechnicalMonitoring();
    emitTechnicalFailure({
      source: 'FRONTEND',
      code: 'CLIENT_RUNTIME_ERROR',
      route: '/provider/onboarding/WORKING_HOURS',
      operation: 'page_render',
    });
    expect(mock.history.post).toHaveLength(0);
    online.mockReturnValue(true);
    window.dispatchEvent(new Event('online'));
    await waitFor(() => expect(mock.history.post).toHaveLength(1));
    expect(JSON.parse(mock.history.post[0].data).diagnostics.online).toBe(false);
  });
  it('never retries a previous identity queue after logout or attaches raw event fields', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    detach = attachTechnicalMonitoring();
    emitTechnicalFailure({ source: 'FRONTEND', code: 'NETWORK_ERROR', route: '/v1/requests' });
    recordLocalLogout();
    recordVerifiedLogin();
    window.dispatchEvent(new Event('online'));
    expect(mock.history.post).toHaveLength(0);
  });
  it('reports only allowlisted event fields, even if a CustomEvent contains extra information', async () => {
    mock.onPost('/v1/technical/incidents/report').reply(201, { incidentId: 'incident-3' });
    detach = attachTechnicalMonitoring();
    window.dispatchEvent(
      new CustomEvent(TECHNICAL_FAILURE_EVENT, {
        detail: {
          source: 'FRONTEND',
          code: 'NETWORK_ERROR',
          route: '/v1/requests/private-id?email=private',
          operation: 'password=private',
          onboardingStep: 'private',
          application: 'private',
          message: 'private',
          stack: 'private',
          password: 'private',
          diagnostics: {
            method: 'private',
            script: 'private',
            page: '/home/private-id?email=private',
            errorType: 'private',
            durationMs: 600_001,
            line: -1,
            column: 0,
            headers: { authorization: 'private' },
            stack: 'private',
          },
        },
      }),
    );
    await waitFor(() => expect(mock.history.post).toHaveLength(1));
    const body = JSON.parse(mock.history.post[0].data);
    expect(body).toMatchObject({ route: '/v1/requests/:id', code: 'NETWORK_ERROR' });
    expect(body.operation).toBeUndefined();
    expect(body.onboardingStep).toBeUndefined();
    expect(body.application).toBe('SEEKER');
    expect(body.diagnostics).toEqual({ page: '/home/:id', online: true });
    expect(JSON.stringify(body)).not.toContain('private');
  });
  it('continues past a refused diagnostic without refreshing credentials or ending the session', async () => {
    const expired = vi.fn();
    window.addEventListener('auth:session-expired', expired);
    try {
      mock
        .onPost('/v1/technical/incidents/report')
        .replyOnce(401)
        .onPost('/v1/technical/incidents/report')
        .reply(202, {});
      detach = attachTechnicalMonitoring();
      for (const route of ['/v1/technical/accounts', '/v1/me/bookings'])
        captureTechnicalTransportFailure({ url: route, hasResponse: false, cancelled: false });
      await waitFor(() => expect(mock.history.post).toHaveLength(2));
      expect(mock.history.post.map((request) => JSON.parse(request.data).route)).toEqual([
        '/v1/technical/accounts',
        '/v1/me/bookings',
      ]);
      expect(expired).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('auth:session-expired', expired);
    }
  });

  it('captures only first-party resource failures and never sends file names, signed URLs or DOM text', async () => {
    mock.onPost('/v1/technical/incidents/report').reply(202, {});
    detach = attachTechnicalMonitoring();
    const image = document.createElement('img');
    document.body.append(image);
    try {
      for (const src of [
        'https://tiles.invalid/assets/tile.png',
        'blob:private',
        '/assets/private-file.png?sig=private',
      ]) {
        image.src = src;
        image.dispatchEvent(new Event('error'));
      }
      await waitFor(() => expect(mock.history.post).toHaveLength(1));
      expect(JSON.parse(mock.history.post[0].data)).toMatchObject({
        operation: 'asset_load',
        route: '/assets',
        diagnostics: { page: '/home' },
        application: 'SEEKER',
      });
      expect(mock.history.post[0].data).not.toMatch(/private|file|sig=|tiles/);
    } finally {
      image.remove();
    }
  });

  it('does not create a recursive incident when the reporting service fails', async () => {
    mock.onPost('/v1/technical/incidents/report').networkError();
    detach = attachTechnicalMonitoring();
    emitTechnicalFailure({ source: 'FRONTEND', code: 'NETWORK_ERROR', route: '/v1/requests' });
    await waitFor(() => expect(mock.history.post).toHaveLength(1));
    await Promise.resolve();
    expect(mock.history.post).toHaveLength(1);
  });
  it('sends a safe page template to the API for server failures with no duplicate report', async () => {
    mock.onPost('/v1/media/presigned-url').reply(503, { error: 'private' });
    detach = attachTechnicalMonitoring();
    window.history.replaceState(null, '', '/provider/onboarding/PORTFOLIO?signature=private');
    await expect(api.post('/v1/media/presigned-url')).rejects.toMatchObject({
      response: { status: 503 },
    });
    expect(mock.history.post).toHaveLength(1);
    expect(mock.history.post[0].headers).toMatchObject({
      'X-HSM-Application': 'PROVIDER',
      'X-HSM-Page': '/provider/onboarding/PORTFOLIO',
    });
  });
  it('preserves the original onboarding step and bounds transport duration', async () => {
    mock.onPost('/v1/technical/incidents/report').reply(202, {});
    detach = attachTechnicalMonitoring();
    captureTechnicalTransportFailure({
      url: '/v1/me/provider/portfolio',
      code: 'ETIMEDOUT',
      method: 'post',
      application: 'PROVIDER',
      page: '/provider/onboarding/PORTFOLIO',
      startedAt: performance.now() - 700_000,
      hasResponse: false,
      cancelled: false,
    });
    await waitFor(() => expect(mock.history.post).toHaveLength(1));
    expect(JSON.parse(mock.history.post[0].data)).toMatchObject({
      application: 'PROVIDER',
      onboardingStep: 'PORTFOLIO',
      code: 'REQUEST_TIMEOUT',
      diagnostics: {
        page: '/provider/onboarding/PORTFOLIO',
        method: 'POST',
        durationMs: 600_000,
        online: true,
      },
    });
  });
  it('keeps the request originating application when navigation changes before failure', async () => {
    let failTransport!: () => void;
    mock.onPatch('/v1/me/request-intakes/private-draft').reply(
      (config) =>
        new Promise((_, reject) => {
          failTransport = () => reject(Object.assign(new Error('Network Error'), { config }));
        }),
    );
    mock.onPost('/v1/technical/incidents/report').reply(201, { incidentId: 'incident-origin' });
    detach = attachTechnicalMonitoring();
    window.history.replaceState(null, '', '/home/private-draft?token=private#secret');
    const pending = api.patch('/v1/me/request-intakes/private-draft', {}).catch(() => undefined);
    await waitFor(() => expect(mock.history.patch).toHaveLength(1));
    expect(mock.history.patch[0].headers?.['X-HSM-Application']).toBe('SEEKER');
    expect(mock.history.patch[0].headers?.['X-HSM-Page']).toBe('/home/:id');
    window.history.replaceState(null, '', '/admin');
    failTransport();
    await pending;
    await waitFor(() => expect(mock.history.post).toHaveLength(1));
    const body = JSON.parse(mock.history.post[0].data);
    expect(body).toMatchObject({
      application: 'SEEKER',
      operation: 'request_intake_save',
      route: '/v1/me/request-intakes/:id',
      diagnostics: {
        method: 'PATCH',
        page: '/home/:id',
        durationMs: expect.any(Number),
        online: true,
      },
    });
    expect(JSON.stringify(body)).not.toMatch(/private|secret/u);
  });
  it('preserves distinct application failures while suppressing a repeated upload burst', async () => {
    mock.onPost('/v1/technical/incidents/report').reply(201, { incidentId: 'incident-upload' });
    detach = attachTechnicalMonitoring();
    for (const application of ['SEEKER', 'SEEKER', 'PROVIDER'] as const)
      emitTechnicalFailure({
        source: 'FRONTEND',
        application,
        code: 'UPLOAD_FAILED',
        route: '/v1/media/request-attachments/upload',
        operation: 'request_media_upload',
        statusCode: 503,
      });
    await waitFor(() => expect(mock.history.post).toHaveLength(2));
    expect(mock.history.post.map((call) => JSON.parse(call.data).application)).toEqual([
      'SEEKER',
      'PROVIDER',
    ]);
    expect(JSON.parse(mock.history.post[0].data).statusCode).toBe(503);
  });
});

describe('console-visible failure provenance', () => {
  function observe() {
    const registrations = vi.spyOn(window, 'addEventListener');
    mock.onPost('/v1/technical/incidents/report').reply(202, {});
    detach = attachTechnicalMonitoring();
    // Call these listeners directly so the test runner does not classify our
    // synthetic browser errors as unhandled errors in the test process.
    const handler = (name: string) =>
      registrations.mock.calls.find(([key]) => key === name)?.[1] as EventListener;
    return {
      runtime: handler('error'),
      rejection: (reason: unknown) =>
        handler('unhandledrejection')(Object.assign(new Event('unhandledrejection'), { reason })),
    };
  }

  it('keeps bounded error coordinates and class, deduplicating only the same location', async () => {
    const { runtime } = observe();
    window.history.replaceState(null, '', '/admin/users/private-id?token=private');
    for (const lineno of [8, 8, 9])
      runtime(
        new ErrorEvent('error', {
          message: 'private message',
          error: new TypeError('private exception'),
          filename: window.location.origin + '/assets/index-PRIVATE123.js?secret=private',
          lineno,
          colno: 21,
        }),
      );
    await waitFor(() => expect(mock.history.post).toHaveLength(2));
    const reports = mock.history.post.map((request) => JSON.parse(request.data));
    expect(reports[0]).toMatchObject({
      application: 'ADMIN',
      code: 'CLIENT_RUNTIME_ERROR',
      route: '/admin/users/:id',
      diagnostics: {
        page: '/admin/users/:id',
        errorType: 'TypeError',
        script: 'index.js',
        line: 8,
        column: 21,
        online: true,
      },
    });
    expect(reports[1].diagnostics.line).toBe(9);
    expect(JSON.stringify(reports)).not.toMatch(/private|secret|message|stack|https?:/iu);
  });

  it('reads only a vetted application frame from a rejected promise or render exception', async () => {
    const { rejection } = observe();
    const reason = new ReferenceError('private rejection');
    reason.stack =
      'ReferenceError: private\n    at fn (' +
      window.location.origin +
      '/src/app/pages/AuthPages.tsx?v=private:24:11)';
    rejection(reason);
    const renderFailure = new Error('private');
    renderFailure.name = 'private error class';
    renderFailure.stack = 'render@' + window.location.origin + '/assets/private.js:10000001:5';
    captureTechnicalRenderFailure(renderFailure);
    await waitFor(() => expect(mock.history.post).toHaveLength(2));
    const reports = mock.history.post.map((request) => JSON.parse(request.data));
    expect(reports[0]).toMatchObject({
      code: 'CLIENT_UNHANDLED_REJECTION',
      diagnostics: {
        page: '/home',
        errorType: 'ReferenceError',
        script: 'AuthPages.tsx',
        line: 24,
        column: 11,
      },
    });
    expect(reports[1].diagnostics).toEqual({
      page: '/home',
      errorType: 'Error',
      script: 'bundle.js',
      column: 5,
      online: true,
    });
    expect(JSON.stringify(reports)).not.toMatch(/private|message|stack|https?:/iu);
  });

  it('identifies a known production chunk without exposing its hash or parameters', async () => {
    const { runtime } = observe();
    runtime(
      new ErrorEvent('error', {
        filename: window.location.origin + '/assets/AdminPage-xza_42-r.js?key=private',
        lineno: 23,
        colno: 13,
      }),
    );
    await waitFor(() => expect(mock.history.post).toHaveLength(1));
    expect(JSON.parse(mock.history.post[0].data).diagnostics.script).toBe('AdminPage.js');
    expect(mock.history.post[0].data).not.toMatch(/xza|private/);
  });

  it('ignores extensions, external scripts, URL text, already-observed HTTP errors and detached renders', async () => {
    const { runtime, rejection } = observe();
    runtime(
      new ErrorEvent('error', { filename: 'https://other.invalid/assets/app.js', lineno: 1 }),
    );
    const frame = window.location.origin + '/assets/index.js:2:4';
    rejection(Object.assign(new Error(), { stack: 'failed requesting ' + frame }));
    rejection(
      Object.assign(new Error(), {
        stack: '    at chrome-extension://key/bad.js:1:2\n    at ' + frame,
      }),
    );
    rejection(Object.assign(new AxiosError(), { stack: '    at ' + frame }));
    detach?.();
    captureTechnicalRenderFailure(new TypeError('private'));
    await Promise.resolve();
    expect(mock.history.post).toHaveLength(0);
  });
});

describe('document lifecycle and authenticated report queues', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    detach?.();
    detach = undefined;
    vi.useRealTimers();
  });

  function transition(type: 'pagehide' | 'pageshow', persisted: boolean) {
    const event = new Event(type);
    Object.defineProperty(event, 'persisted', { value: persisted });
    window.dispatchEvent(event);
  }

  function pendingResponse() {
    let resolve!: () => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<void>((success, failure) => {
      resolve = success;
      reject = failure;
    });
    return { promise, resolve, reject };
  }

  function trustedInput(
    type: 'pointerdown' | 'keydown',
    registrations: Parameters<typeof window.addEventListener>[],
  ) {
    const listener = registrations.find(([name]) => name === type)?.[1];
    expect(listener, `registered ${type} listener`).toBeTypeOf('function');
    // The test DOM cannot create browser-trusted input. Invoke the captured listener to
    // exercise this boundary without weakening the production isTrusted check.
    (listener as EventListener).call(window, { type, isTrusted: true } as Event);
  }

  it.each([false, true])(
    'fences failures before pagehide without inferring the unload decision from defaultPrevented=%s',
    async (defaultPrevented) => {
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
      const departing = pendingResponse();
      const post = vi
        .spyOn(api, 'post')
        .mockReturnValueOnce(departing.promise)
        .mockResolvedValue(undefined);
      detach = attachTechnicalMonitoring();
      emitTechnicalFailure({ source: 'FRONTEND', code: 'NETWORK_ERROR', route: '/v1/requests' });
      const departingSignal = post.mock.calls[0][2]?.signal;

      const unload = new Event('beforeunload', { cancelable: true });
      if (defaultPrevented) unload.preventDefault();
      window.dispatchEvent(unload);
      expect(unload.defaultPrevented).toBe(defaultPrevented);
      expect(departingSignal?.aborted).toBe(true);
      // Real WebKit can reject GETs between beforeunload and pagehide, even
      // after a default-prevented dialog is accepted by the user.
      captureTechnicalTransportFailure({
        url: '/v1/me/bookings',
        hasResponse: false,
        cancelled: false,
        code: 'ERR_NETWORK',
      });
      window.dispatchEvent(new Event('online'));
      window.dispatchEvent(new Event('focus'));
      window.dispatchEvent(new Event('pointerdown'));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      transition('pageshow', false);
      departing.resolve();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(post).toHaveBeenCalledTimes(1);

      transition('pagehide', true);
      transition('pageshow', true);
      await vi.advanceTimersByTimeAsync(0);
      expect(post).toHaveBeenCalledTimes(2);
      expect(post.mock.calls[1][1]).toEqual(post.mock.calls[0][1]);
      expect(post.mock.calls[1][2]?.signal).not.toBe(departingSignal);
      expect(post.mock.calls[1][2]?.signal?.aborted).toBe(false);
    },
  );

  it.each(['pointerdown', 'keydown'] as const)(
    'resumes a canceled unload only after trusted continued %s, retaining queued metadata',
    async (input) => {
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
      const registered = vi.spyOn(window, 'addEventListener');
      const departing = pendingResponse();
      const post = vi
        .spyOn(api, 'post')
        .mockReturnValueOnce(departing.promise)
        .mockResolvedValue(undefined);
      detach = attachTechnicalMonitoring();
      emitTechnicalFailure({
        source: 'FRONTEND',
        code: 'REQUEST_TIMEOUT',
        route: '/provider/onboarding/PORTFOLIO',
        operation: 'api_request',
        onboardingStep: 'PORTFOLIO',
      });
      const firstReport = post.mock.calls[0][1];
      const departingSignal = post.mock.calls[0][2]?.signal;
      window.dispatchEvent(new Event('beforeunload'));
      expect(departingSignal?.aborted).toBe(true);

      window.dispatchEvent(new Event(input));
      await vi.advanceTimersByTimeAsync(30_000);
      expect(post).toHaveBeenCalledTimes(1);

      trustedInput(input, registered.mock.calls);
      await vi.advanceTimersByTimeAsync(16);
      expect(post).toHaveBeenCalledTimes(2);
      expect(post.mock.calls[1][1]).toEqual(firstReport);
      expect(post.mock.calls[1][2]?.signal).not.toBe(departingSignal);
      expect(post.mock.calls[1][2]?.signal?.aborted).toBe(false);

      emitTechnicalFailure({
        source: 'FRONTEND',
        code: 'NETWORK_ERROR',
        route: '/v1/me/bookings',
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(post).toHaveBeenCalledTimes(3);
      expect(post.mock.calls[2][1]).toMatchObject({ route: '/v1/me/bookings' });
      departing.resolve();
      await vi.advanceTimersByTimeAsync(30_000);
      expect(post).toHaveBeenCalledTimes(3);
    },
  );

  function pendingTrustedResume() {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    const registered = vi.spyOn(window, 'addEventListener');
    const frames = new Map<number, FrameRequestCallback>();
    let nextFrame = 0;
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      const id = ++nextFrame;
      frames.set(id, callback);
      return id;
    });
    const cancelFrame = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
      frames.delete(id);
    });
    const departing = pendingResponse();
    const post = vi
      .spyOn(api, 'post')
      .mockReturnValueOnce(departing.promise)
      .mockResolvedValue(undefined);
    detach = attachTechnicalMonitoring();
    emitTechnicalFailure({
      source: 'FRONTEND',
      code: 'NETWORK_ERROR',
      route: '/v1/me/bookings',
    });
    window.dispatchEvent(new Event('beforeunload'));
    trustedInput('pointerdown', registered.mock.calls);
    return { registered, frames, cancelFrame, departing, post };
  }

  function nextPendingFrame(frames: Map<number, FrameRequestCallback>) {
    const pending = [...frames.entries()];
    expect(pending).toHaveLength(1);
    return pending[0]!;
  }

  it('waits for a rendering opportunity before trusted input resumes a suspended queue', async () => {
    const { registered, frames, departing, post } = pendingTrustedResume();
    const [frameId, callback] = nextPendingFrame(frames);
    // A trusted event can reach the old, still-visible page while an accepted
    // navigation is waiting for its document response. It must not POST here.
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0][2]?.signal?.aborted).toBe(true);
    trustedInput('keydown', registered.mock.calls);
    expect(frames.size).toBe(1);
    expect(post).toHaveBeenCalledTimes(1);

    frames.delete(frameId);
    callback(16);
    await vi.advanceTimersByTimeAsync(0);
    expect(post).toHaveBeenCalledTimes(2);
    expect(post.mock.calls[1][1]).toEqual(post.mock.calls[0][1]);
    expect(post.mock.calls[1][2]?.signal).not.toBe(post.mock.calls[0][2]?.signal);
    expect(post.mock.calls[1][2]?.signal?.aborted).toBe(false);
    departing.resolve();
  });

  it.each(['beforeunload', 'pagehide', 'detach'] as const)(
    'cancels a queued trusted-input frame on %s and rejects its retained callback',
    async (boundary) => {
      const { frames, cancelFrame, departing, post } = pendingTrustedResume();
      const [frameId, callback] = nextPendingFrame(frames);
      if (boundary === 'beforeunload') window.dispatchEvent(new Event('beforeunload'));
      else if (boundary === 'pagehide') transition('pagehide', true);
      else {
        detach?.();
        detach = undefined;
      }
      expect(cancelFrame).toHaveBeenCalledWith(frameId);
      expect(frames.size).toBe(0);
      // Retain and invoke the old callback deliberately: cancellation alone
      // cannot authorize work if a frame callback was already queued to run.
      callback(16);
      window.dispatchEvent(new Event('online'));
      await vi.advanceTimersByTimeAsync(60_000);
      expect(post).toHaveBeenCalledTimes(1);
      departing.resolve();
      await vi.advanceTimersByTimeAsync(0);
      expect(post).toHaveBeenCalledTimes(1);
      if (boundary === 'detach') expect(vi.getTimerCount()).toBe(0);
    },
  );

  it('does not let a cancelled old frame consume or resume a newer pending frame', async () => {
    const { registered, frames, departing, post } = pendingTrustedResume();
    const [, oldCallback] = nextPendingFrame(frames);
    window.dispatchEvent(new Event('beforeunload'));
    trustedInput('pointerdown', registered.mock.calls);
    const [newFrameId, newCallback] = nextPendingFrame(frames);

    oldCallback(16);
    await vi.advanceTimersByTimeAsync(0);
    expect(post).toHaveBeenCalledTimes(1);
    expect(frames.has(newFrameId)).toBe(true);
    frames.delete(newFrameId);
    newCallback(32);
    await vi.advanceTimersByTimeAsync(0);
    expect(post).toHaveBeenCalledTimes(2);
    expect(post.mock.calls[1][1]).toEqual(post.mock.calls[0][1]);
    oldCallback(48);
    departing.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(post).toHaveBeenCalledTimes(2);
  });

  it('rejects a pending frame after identity replacement without disturbing the new observer', async () => {
    const { frames, departing, post } = pendingTrustedResume();
    const [, callback] = nextPendingFrame(frames);
    recordLocalLogout();
    recordVerifiedLogin();
    callback(16);
    emitTechnicalFailure({ source: 'FRONTEND', code: 'NETWORK_ERROR', route: '/v1/requests' });
    await vi.advanceTimersByTimeAsync(0);
    expect(post).toHaveBeenCalledTimes(1);

    detach?.();
    detach = attachTechnicalMonitoring();
    emitTechnicalFailure({
      source: 'FRONTEND',
      code: 'NETWORK_ERROR',
      route: '/v1/media/presigned-url',
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(post).toHaveBeenCalledTimes(2);
    expect(post.mock.calls[1][1]).toMatchObject({ route: '/v1/media/presigned-url' });
    callback(32);
    departing.resolve();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(post).toHaveBeenCalledTimes(2);
  });

  it('lets persisted pageshow resume immediately and invalidate a pending trusted-input frame', async () => {
    const { frames, cancelFrame, departing, post } = pendingTrustedResume();
    const [frameId, callback] = nextPendingFrame(frames);
    transition('pageshow', true);
    expect(cancelFrame).toHaveBeenCalledWith(frameId);
    expect(frames.size).toBe(0);
    // BFCache restoration is an authoritative lifecycle event, so it does not
    // wait for the weaker trusted-input heuristic's animation frame.
    expect(post).toHaveBeenCalledTimes(2);
    expect(post.mock.calls[1][1]).toEqual(post.mock.calls[0][1]);
    callback(16);
    departing.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(post).toHaveBeenCalledTimes(2);
  });

  it.each(['pointerdown', 'keydown'] as const)(
    'does not resume a hidden document on trusted %s until persisted pageshow',
    async (input) => {
      const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
      const registered = vi.spyOn(window, 'addEventListener');
      const post = vi.spyOn(api, 'post').mockResolvedValue(undefined);
      detach = attachTechnicalMonitoring();
      emitTechnicalFailure({ source: 'FRONTEND', code: 'NETWORK_ERROR', route: '/v1/requests' });
      window.dispatchEvent(new Event('beforeunload'));
      transition('pagehide', true);
      online.mockReturnValue(true);

      trustedInput(input, registered.mock.calls);
      window.dispatchEvent(new Event('online'));
      await vi.advanceTimersByTimeAsync(60_000);
      expect(post).not.toHaveBeenCalled();

      transition('pageshow', true);
      await vi.advanceTimersByTimeAsync(0);
      expect(post).toHaveBeenCalledTimes(1);
      expect(post.mock.calls[0][1]).toMatchObject({ route: '/v1/requests' });
    },
  );

  it('removes unload and trusted input listeners on detach without reviving the queue', async () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const registered = vi.spyOn(window, 'addEventListener');
    const removed = vi.spyOn(window, 'removeEventListener');
    const post = vi.spyOn(api, 'post').mockResolvedValue(undefined);
    detach = attachTechnicalMonitoring();
    emitTechnicalFailure({ source: 'FRONTEND', code: 'NETWORK_ERROR', route: '/v1/requests' });
    window.dispatchEvent(new Event('beforeunload'));
    detach();
    detach = undefined;

    for (const type of ['beforeunload', 'pagehide', 'pageshow', 'pointerdown', 'keydown']) {
      const registration = registered.mock.calls.find(([name]) => name === type);
      expect(registration).toBeDefined();
      expect(removed.mock.calls).toContainEqual(registration);
    }
    online.mockReturnValue(true);
    trustedInput('pointerdown', registered.mock.calls);
    trustedInput('keydown', registered.mock.calls);
    transition('pageshow', true);
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(post).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not send new teardown failures or retry queued reports until a persisted restore', async () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const post = vi.spyOn(api, 'post').mockResolvedValue(undefined);
    detach = attachTechnicalMonitoring();
    emitTechnicalFailure({ source: 'FRONTEND', code: 'NETWORK_ERROR', route: '/v1/requests' });

    transition('pagehide', true);
    online.mockReturnValue(true);
    // WebKit can classify an ordinary GET canceled by navigation as ERR_NETWORK.
    // Its rejection must not start a diagnostic POST in the departing document.
    captureTechnicalTransportFailure({
      url: '/v1/me/bookings',
      hasResponse: false,
      cancelled: false,
      code: 'ERR_NETWORK',
    });
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(post).not.toHaveBeenCalled();

    transition('pageshow', false);
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(post).not.toHaveBeenCalled();

    transition('pageshow', true);
    await vi.advanceTimersByTimeAsync(0);
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0][1]).toMatchObject({ route: '/v1/requests' });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it.each(['success', 'permanent rejection'] as const)(
    'aborts the departing request and ignores its late %s after a fresh restore request starts',
    async (outcome) => {
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
      const departing = pendingResponse();
      const restored = pendingResponse();
      // Deliberately hold the API promises independently of AbortSignal. A late
      // response must be harmless even if transport cancellation is not prompt.
      const post = vi
        .spyOn(api, 'post')
        .mockReturnValueOnce(departing.promise)
        .mockReturnValueOnce(restored.promise)
        .mockResolvedValue(undefined);
      detach = attachTechnicalMonitoring();
      emitTechnicalFailure({ source: 'FRONTEND', code: 'NETWORK_ERROR', route: '/v1/requests' });
      emitTechnicalFailure({
        source: 'FRONTEND',
        code: 'NETWORK_ERROR',
        route: '/v1/media/presigned-url',
      });
      expect(post).toHaveBeenCalledTimes(1);
      const departingSignal = post.mock.calls[0][2]?.signal;
      expect(departingSignal?.aborted).toBe(false);

      transition('pagehide', true);
      expect(departingSignal?.aborted).toBe(true);
      window.dispatchEvent(new Event('online'));
      await vi.advanceTimersByTimeAsync(30_000);
      expect(post).toHaveBeenCalledTimes(1);

      transition('pageshow', true);
      await vi.advanceTimersByTimeAsync(0);
      expect(post).toHaveBeenCalledTimes(2);
      const restoredSignal = post.mock.calls[1][2]?.signal;
      expect(restoredSignal).not.toBe(departingSignal);
      expect(restoredSignal?.aborted).toBe(false);
      // The retry retains its event key so an acknowledged pre-hide request can
      // be deduplicated by the server, rather than becoming another occurrence.
      expect(post.mock.calls[1][1]).toEqual(post.mock.calls[0][1]);

      if (outcome === 'success') departing.resolve();
      else {
        const config = { headers: new AxiosHeaders() };
        departing.reject(
          new AxiosError('Rejected', 'ERR_BAD_REQUEST', config, undefined, {
            data: {},
            status: 400,
            statusText: 'Bad Request',
            headers: {},
            config,
          }),
        );
      }
      await vi.advanceTimersByTimeAsync(0);
      transition('pageshow', true);
      window.dispatchEvent(new Event('online'));
      await vi.advanceTimersByTimeAsync(30_000);
      expect(post).toHaveBeenCalledTimes(2);
      expect(restoredSignal?.aborted).toBe(false);

      restored.resolve();
      await vi.advanceTimersByTimeAsync(0);
      expect(post).toHaveBeenCalledTimes(3);
      expect(post.mock.calls[2][1]).toMatchObject({ route: '/v1/media/presigned-url' });
      expect(post.mock.calls[2][2]?.signal).toBe(restoredSignal);
      window.dispatchEvent(new Event('online'));
      await vi.advanceTimersByTimeAsync(30_000);
      expect(post).toHaveBeenCalledTimes(3);
    },
  );

  it.each(['logout and new login', 'cross-tab identity revision'] as const)(
    'does not replay the hidden identity queue after %s',
    async (change) => {
      const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
      const post = vi.spyOn(api, 'post').mockResolvedValue(undefined);
      detach = attachTechnicalMonitoring();
      emitTechnicalFailure({ source: 'FRONTEND', code: 'NETWORK_ERROR', route: '/v1/requests' });
      transition('pagehide', true);

      if (change === 'logout and new login') {
        recordLocalLogout();
        recordVerifiedLogin();
      } else {
        // A frozen page may miss storage events. Restore must inspect the live
        // revision even without an epoch update in this document's module.
        window.localStorage.setItem(
          AUTH_BOUNDARY_KEY,
          JSON.stringify({ revision: crypto.randomUUID(), state: 'changed' }),
        );
      }
      online.mockReturnValue(true);
      transition('pageshow', true);
      window.dispatchEvent(new Event('online'));
      await vi.advanceTimersByTimeAsync(60_000);
      emitTechnicalFailure({
        source: 'FRONTEND',
        code: 'NETWORK_ERROR',
        route: '/v1/media/presigned-url',
      });
      expect(post).not.toHaveBeenCalled();

      detach();
      detach = attachTechnicalMonitoring();
      emitTechnicalFailure({
        source: 'FRONTEND',
        code: 'NETWORK_ERROR',
        route: '/v1/media/presigned-url',
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(post).toHaveBeenCalledTimes(1);
      expect(post.mock.calls[0][1]).toMatchObject({ route: '/v1/media/presigned-url' });
    },
  );

  it('does not revive a detached hidden observer on page restore', async () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const post = vi.spyOn(api, 'post').mockResolvedValue(undefined);
    detach = attachTechnicalMonitoring();
    emitTechnicalFailure({ source: 'FRONTEND', code: 'NETWORK_ERROR', route: '/v1/requests' });
    transition('pagehide', true);
    detach();
    detach = undefined;

    online.mockReturnValue(true);
    transition('pageshow', true);
    window.dispatchEvent(new Event('online'));
    emitTechnicalFailure({
      source: 'FRONTEND',
      code: 'NETWORK_ERROR',
      route: '/v1/media/presigned-url',
    });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(post).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});
