import { ValidationPipe, VersioningType, type INestApplication } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import request from 'supertest';
import { AppConfigService } from '../../config/app-config.service';
import { AllExceptionsFilter } from '../../infrastructure/http/all-exceptions.filter';
import { AppThrottlerGuard } from '../../infrastructure/throttle/app-throttler.guard';
import { RateLimitStore } from '../../infrastructure/throttle/rate-limit.store';
import { sanitizeFailure } from './technical-incident-policy';
import { TechnicalIncidentsService } from './technical-incidents.service';
import { ReportTechnicalIncidentDto } from './technical-monitor.dto';
import { TechnicalStartupController } from './technical-startup.controller';

describe('anonymous startup signals', () => {
  const consume = jest.fn().mockResolvedValue({ isBlocked: false });
  const captureBestEffort = jest.fn();
  const pipe = new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true });
  let app: INestApplication;
  const post = () => request(app.getHttpServer()).post('/v1/technical/incidents/startup');

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot([{ limit: 100, ttl: 60_000 }])],
      controllers: [TechnicalStartupController],
      providers: [
        { provide: APP_FILTER, useClass: AllExceptionsFilter },
        { provide: AppConfigService, useValue: { isProduction: true } },
        { provide: APP_GUARD, useClass: AppThrottlerGuard },
        { provide: RateLimitStore, useValue: { consume } },
        { provide: TechnicalIncidentsService, useValue: { captureBestEffort } },
      ],
    }).compile();
    app = module.createNestApplication();
    app.enableVersioning({ type: VersioningType.URI });
    app.useGlobalPipes(pipe);
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it.each([
    ['WEB_BOOT', '/startup', 'CLIENT_RUNTIME_ERROR', 'page_render'],
    ['GUEST_RUNTIME', '/startup/select', 'CLIENT_RUNTIME_ERROR', 'page_render'],
    ['AUTH_NETWORK', '/startup/auth', 'NETWORK_ERROR', 'api_request'],
  ])(
    'accepts only a fixed, anonymous %s classification and returns no incident details',
    async (signal, route, code, operation) => {
      const body = { signal, application: 'PROVIDER' };
      const response = await post()
        .set('Cookie', 'ignored=private')
        .set('X-Request-Id', 'private')
        .send(body)
        .expect(204);
      expect(response.text).toBe('');
      expect(consume).toHaveBeenCalledWith({
        bucket: 'technical:startup',
        identity: `${signal}:PROVIDER`,
        limit: 1,
        windowMs: 300_000,
      });
      expect(captureBestEffort).toHaveBeenCalledWith({
        source: 'FRONTEND',
        application: 'PROVIDER',
        route,
        code,
        operation,
      });
      expect(sanitizeFailure(captureBestEffort.mock.calls[0][0])).toMatchObject({
        route,
        priority: 'HIGH',
        onboardingStep: null,
        requestId: null,
      });
      consume.mockResolvedValueOnce({ isBlocked: true });
      await post().send(body).expect(204);
      expect(captureBestEffort).toHaveBeenCalledTimes(1);
      await expect(
        pipe.transform(
          { source: 'FRONTEND', route, code, onboardingStep: 'IDENTITY' },
          {
            type: 'body',
            metatype: ReportTechnicalIncidentDto,
          },
        ),
      ).rejects.toMatchObject({ status: 400 });
    },
  );

  it('rejects free text, forgery and malformed input before aggregation, counting invalid attempts in the IP budget', async () => {
    const valid = { signal: 'WEB_BOOT', application: 'SEEKER' };
    for (const extra of [
      { signal: 'constructor' },
      { application: 'private-email@example.invalid' },
      { actorUserId: 'private' },
      { diagnostics: { page: '/admin' } },
      { route: '/v1/me/provider', source: 'SERVER' },
      { signal: ['AUTH_NETWORK'] },
    ]) {
      await post()
        .send({ ...valid, ...extra })
        .expect(400);
    }
    await post().send(valid).expect(429);
    expect(consume).not.toHaveBeenCalled();
    expect(captureBestEffort).not.toHaveBeenCalled();
  });
});
