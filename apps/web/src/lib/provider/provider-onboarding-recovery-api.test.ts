import { beforeEach, afterEach, describe, expect, it } from 'vitest';
import MockAdapter from 'axios-mock-adapter';
import { AxiosError } from 'axios';
import { api } from '../api';
import { PortfolioUploadError } from './provider-portfolio-api';
import {
  deferOnboardingFailure,
  onboardingTechnicalFailure,
} from './provider-onboarding-recovery-api';

const ROUTE = '/v1/me/provider/onboarding/steps/AVAILABILITY';
const error = (status: number, requestId: unknown = 'safe-correlation') =>
  Object.assign(new AxiosError('secret server response'), {
    response: { status, data: { error: { requestId, message: 'raw secret' } } },
  });

describe('onboarding failure classification', () => {
  it.each([400, 401, 403, 404, 409, 413, 415, 422, 429])(
    'never calls HTTP %s a technical deferral',
    (status) => {
      expect(onboardingTechnicalFailure(error(status), ROUTE)).toBeNull();
    },
  );
  it('retains a fixed route, status and safe correlation without messages or bodies', () => {
    expect(onboardingTechnicalFailure(error(503), ROUTE)).toEqual({
      code: 'DEPENDENCY_UNAVAILABLE',
      route: ROUTE,
      statusCode: 503,
      requestId: 'safe-correlation',
    });
    expect(onboardingTechnicalFailure(error(500, 'token=secret?'), ROUTE)).toEqual({
      code: 'INTERNAL_ERROR',
      route: ROUTE,
      statusCode: 500,
    });
    expect(onboardingTechnicalFailure(new Error('extension port disconnected'), ROUTE)).toBeNull();
    expect(onboardingTechnicalFailure(new AxiosError('aborted', 'ERR_CANCELED'), ROUTE)).toBeNull();
    expect(onboardingTechnicalFailure(new AxiosError('offline', 'ERR_NETWORK'), ROUTE)).toEqual({
      code: 'NETWORK_ERROR',
      route: ROUTE,
    });
  });
  it.each([502, 503, 504])(
    'correlates dependency failures with the same code as the server (%i)',
    (status) => {
      expect(onboardingTechnicalFailure(error(status), ROUTE)?.code).toBe('DEPENDENCY_UNAVAILABLE');
    },
  );
  it('recognizes a known dependency code even on a 500 and ignores other server text', () => {
    const response = error(500);
    Object.assign(response.response.data.error, { code: 'DEPENDENCY_UNAVAILABLE' });
    expect(onboardingTechnicalFailure(response, ROUTE)?.code).toBe('DEPENDENCY_UNAVAILABLE');
  });

  it('does not classify a signed upload validation rejection as an outage', () => {
    expect(
      onboardingTechnicalFailure(new PortfolioUploadError('UPLOAD_FAILED', 403), ROUTE),
    ).toBeNull();
    expect(
      onboardingTechnicalFailure(new PortfolioUploadError('UPLOAD_FAILED', 503), ROUTE),
    ).toMatchObject({ statusCode: 503 });
    expect(
      onboardingTechnicalFailure(new PortfolioUploadError('UPLOAD_TIMEOUT'), ROUTE),
    ).toMatchObject({ code: 'UPLOAD_NETWORK_ERROR' });
  });
});

describe('durable follow-up command', () => {
  let mock: MockAdapter;
  beforeEach(() => {
    mock = new MockAdapter(api);
  });
  afterEach(() => {
    mock.restore();
  });
  const input = {
    taskId: 'WORKING_HOURS' as const,
    version: 3,
    failure: { code: 'DEPENDENCY_UNAVAILABLE' as const, route: ROUTE, statusCode: 503 },
    pendingData: {
      availability: [{ dayOfWeek: 0, startMinute: 540, endMinute: 1020 }],
      timezone: 'Asia/Damascus',
    },
  };

  it('allows the explicit provider recovery command to refresh an expired session', async () => {
    document.cookie = 'hsm_csrf=synthetic-csrf; Path=/';
    const report = '/v1/technical/incidents/report';
    const refresh = '/v1/auth/refresh';
    const defer = '/v1/me/provider/onboarding/deferred-steps';
    try {
      mock.onPost(report).replyOnce(401).onPost(report).reply(202, { id: 'incident-1' });
      mock.onPost(refresh).reply(200, {});
      mock.onPost(defer).reply(200, { version: 4 });
      expect(await deferOnboardingFailure(input)).toMatchObject({ version: 4 });
      expect(mock.history.post.map((request) => request.url)).toEqual([
        report,
        refresh,
        report,
        defer,
      ]);
    } finally {
      document.cookie = 'hsm_csrf=; Path=/; Max-Age=0';
    }
  });

  it('puts retained private values only in the authenticated deferral command, never incident telemetry', async () => {
    mock.onPost('/v1/technical/incidents/report').reply(202, { id: 'incident-1' });
    mock.onPost('/v1/me/provider/onboarding/deferred-steps').reply(200, { version: 4 });
    expect(await deferOnboardingFailure(input)).toMatchObject({ version: 4 });
    expect(JSON.parse(mock.history.post[0].data)).not.toHaveProperty('pendingData');
    expect(JSON.parse(mock.history.post[1].data)).toEqual({
      taskId: input.taskId,
      version: 3,
      incidentId: 'incident-1',
      pendingData: input.pendingData,
    });
  });
  it('retries only the bounded server-proof race, then returns the durable response', async () => {
    mock.onPost('/v1/technical/incidents/report').reply(202, { id: 'incident-1' });
    mock
      .onPost('/v1/me/provider/onboarding/deferred-steps')
      .replyOnce(400, { error: { code: 'ONBOARDING_TECHNICAL_FAILURE_REQUIRED' } });
    mock.onPost('/v1/me/provider/onboarding/deferred-steps').reply(200, { version: 4 });
    await expect(deferOnboardingFailure(input)).resolves.toMatchObject({ version: 4 });
    expect(mock.history.post).toHaveLength(3);
  });
  it.each([401, 403, 409, 422, 503])(
    'retains failure and never retries or claims success for %s',
    async (status) => {
      mock.onPost('/v1/technical/incidents/report').reply(202, { id: 'incident-1' });
      mock
        .onPost('/v1/me/provider/onboarding/deferred-steps')
        .reply(status, { error: { code: 'FAILURE' } });
      await expect(deferOnboardingFailure(input)).rejects.toBeDefined();
      expect(mock.history.post).toHaveLength(2);
    },
  );
});
