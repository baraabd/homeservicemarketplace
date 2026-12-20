import { type ArgumentsHost, Logger } from '@nestjs/common';
import express from 'express';
import request from 'supertest';
import type { AppConfigService } from '../../config/app-config.service';
import type { TechnicalIncidentsService } from '../../modules/technical-monitor/technical-incidents.service';
import { HttpTelemetryMiddleware } from '../telemetry/http-telemetry.middleware';
import type { TelemetryService } from '../telemetry/telemetry.service';
import { AllExceptionsFilter } from './all-exceptions.filter';
import { RequestIdMiddleware } from './request-id.middleware';

function fixture(status: number, failure?: Error) {
  const app = express();
  const captureBestEffort = jest.fn();
  const incidents = { captureBestEffort } as unknown as TechnicalIncidentsService;
  const recordHttp = jest.fn();
  const telemetry = new HttpTelemetryMiddleware(
    { recordHttp } as unknown as TelemetryService,
    incidents,
  );
  const filter = new AllExceptionsFilter({ isProduction: true } as AppConfigService, incidents);
  app.use(new RequestIdMiddleware().use);
  app.use(telemetry.use.bind(telemetry));
  app.use((req, res) => {
    if (!failure) return res.status(status).send('private-body');
    filter.catch(failure, {
      switchToHttp: () => ({ getRequest: () => req, getResponse: () => res }),
    } as ArgumentsHost);
  });
  return { app, captureBestEffort, recordHttp };
}

describe('HTTP incident capture across response paths', () => {
  afterEach(() => jest.restoreAllMocks());

  it.each([
    ['SEEKER', '/v1/me/requests/private-id', '/v1/me/requests/:id'],
    ['PROVIDER', '/v1/me/provider/portfolio/private-id', '/v1/me/provider/portfolio/:id'],
    ['ADMIN', '/v1/admin/users/private-id', '/v1/admin/users/:id'],
  ])(
    'reports a direct %s 503 once with sanitized context and release',
    async (application, url, route) => {
      const sha = 'a'.repeat(40);
      jest.replaceProperty(process, 'env', { ...process.env, HSM_SOURCE_SHA: sha });
      const { app, captureBestEffort, recordHttp } = fixture(503);
      const response = await request(app)
        .get(url + '?sig=' + 'private'.repeat(400))
        .set('X-HSM-Application', application)
        .set('X-HSM-Page', '/profile/private-id?email=private')
        .set('Authorization', 'Bearer private')
        .expect(503, 'private-body');
      expect(captureBestEffort).toHaveBeenCalledTimes(1);
      expect(recordHttp).toHaveBeenCalledTimes(1);
      expect(captureBestEffort.mock.calls[0][0]).toMatchObject({
        source: 'SERVER',
        application,
        code: 'DEPENDENCY_UNAVAILABLE',
        route,
        statusCode: 503,
        requestId: response.headers['x-request-id'],
        release: sha,
        diagnostics: { page: '/profile/:id', method: 'GET', durationMs: expect.any(Number) },
      });
      expect(JSON.stringify(captureBestEffort.mock.calls)).not.toContain('private');
    },
  );

  it('retains the exception diagnosis without a second write on finish or close', async () => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { app, captureBestEffort } = fixture(
      500,
      Object.assign(new Error('private'), { code: 'ETIMEDOUT' }),
    );
    const response = await request(app).post('/v1/me/settings').expect(500);
    expect(captureBestEffort).toHaveBeenCalledTimes(1);
    expect(captureBestEffort.mock.calls[0][0]).toMatchObject({
      diagnosticCode: 'UPSTREAM_TIMEOUT',
      requestId: response.body.error.requestId,
      code: 'INTERNAL_ERROR',
    });
  });

  it.each([
    [200, '/v1/me/requests'],
    [401, '/v1/auth/login'],
    [403, '/v1/admin/users'],
    [422, '/v1/me/provider/portfolio'],
    [429, '/v1/me/settings'],
    [503, '/health/ready'],
    [503, '/metrics'],
    [503, '/v1/technical/incidents/report?retry=1'],
    [500, '/v1/technical/incidents/startup/'],
  ] as const)(
    'ignores expected responses, probes and self-reports (%i %s)',
    async (status, url) => {
      const { app, captureBestEffort } = fixture(status);
      await request(app).get(url).expect(status);
      expect(captureBestEffort).not.toHaveBeenCalled();
    },
  );

  it('leaves the response and metrics intact if the reporter fails synchronously', async () => {
    const { app, captureBestEffort, recordHttp } = fixture(502);
    captureBestEffort.mockImplementation(() => {
      throw new Error('unavailable');
    });
    await request(app).get('/v1/me/requests').expect(502, 'private-body');
    expect(captureBestEffort).toHaveBeenCalledTimes(1);
    expect(recordHttp).toHaveBeenCalledTimes(1);
  });
});
