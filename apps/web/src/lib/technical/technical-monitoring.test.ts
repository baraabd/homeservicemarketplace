import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { waitFor } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { api } from '../api';
import { recordLocalLogout, recordVerifiedLogin } from '../auth-session-boundary';
import { attachTechnicalMonitoring, technicalOperation } from './technical-monitoring';
import {
  captureTechnicalTransportFailure,
  currentOnboardingStep,
  currentTechnicalApplication,
  emitTechnicalFailure,
  isApplicationScript,
  technicalRoute,
  TECHNICAL_FAILURE_EVENT,
} from './technical-events';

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
        },
      }),
    );
    await waitFor(() => expect(mock.history.post).toHaveLength(1));
    const body = JSON.parse(mock.history.post[0].data);
    expect(body).toMatchObject({ route: '/v1/requests/:id', code: 'NETWORK_ERROR' });
    expect(body.operation).toBeUndefined();
    expect(body.onboardingStep).toBeUndefined();
    expect(body.application).toBe('SEEKER');
    expect(JSON.stringify(body)).not.toContain('private');
  });
  it('does not create a recursive incident when the reporting service fails', async () => {
    mock.onPost('/v1/technical/incidents/report').networkError();
    detach = attachTechnicalMonitoring();
    emitTechnicalFailure({ source: 'FRONTEND', code: 'NETWORK_ERROR', route: '/v1/requests' });
    await waitFor(() => expect(mock.history.post).toHaveLength(1));
    await Promise.resolve();
    expect(mock.history.post).toHaveLength(1);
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
    const pending = api.patch('/v1/me/request-intakes/private-draft', {}).catch(() => undefined);
    await waitFor(() => expect(mock.history.patch).toHaveLength(1));
    expect(mock.history.patch[0].headers?.['X-HSM-Application']).toBe('SEEKER');
    window.history.replaceState(null, '', '/admin');
    failTransport();
    await pending;
    await waitFor(() => expect(mock.history.post).toHaveLength(1));
    const body = JSON.parse(mock.history.post[0].data);
    expect(body).toMatchObject({
      application: 'SEEKER',
      operation: 'request_intake_save',
      route: '/v1/me/request-intakes/:id',
    });
    expect(JSON.stringify(body)).not.toContain('private-draft');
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
