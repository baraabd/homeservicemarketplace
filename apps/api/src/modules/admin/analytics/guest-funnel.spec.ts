import {
  type ExecutionContext,
  type INestApplication,
  ValidationPipe,
  VersioningType,
} from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { GUEST_FUNNEL_STEPS } from '@homeservicemarketplace/contracts';
import request from 'supertest';
import { PrismaService } from '../../../infrastructure/prisma/prisma.service';
import { RedisService } from '../../../infrastructure/redis/redis.service';
import { JwtAuthGuard } from '../../iam/authentication/guards/jwt-auth.guard';
import { AdminAnalyticsController } from './admin-analytics.controller';
import { AdminAnalyticsService } from './admin-analytics.service';
import { GuestFunnelController } from './guest-funnel.controller';
import { GuestFunnelService } from './guest-funnel.service';

describe('anonymous guest activity HTTP boundary', () => {
  const funnel = { record: jest.fn(), report: jest.fn() };
  const membership = jest.fn();
  const path = '/v1/guest-funnel';
  let app: INestApplication;

  beforeEach(async () => {
    jest.clearAllMocks();
    const moduleRef = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot([{ limit: 100, ttl: 60_000 }])],
      controllers: [GuestFunnelController, AdminAnalyticsController],
      providers: [
        { provide: APP_GUARD, useClass: ThrottlerGuard },
        { provide: PrismaService, useValue: { client: { userRole: { findFirst: membership } } } },
        { provide: AdminAnalyticsService, useValue: {} },
        { provide: GuestFunnelService, useValue: funnel },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate(context: ExecutionContext) {
          const req = context.switchToHttp().getRequest();
          if (!req.headers.authorization) return false;
          req.user = { id: 'manager', roles: [req.headers.authorization] };
          return true;
        },
      })
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    app.enableVersioning({ type: VersioningType.URI });
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }),
    );
    await app.init();
  });

  afterEach(async () => app.close());

  it('only accepts a fixed event, never a payload, identity, supplied day or custom key', async () => {
    const post = () => request(app.getHttpServer()).post(path);
    for (const body of [
      {},
      { step: 'anything' },
      { step: 'explore', user: 'id' },
      { step: 'service', day: '2020-01-01' },
    ]) {
      await post().send(body).expect(400);
    }
    expect(funnel.record).not.toHaveBeenCalled();
    for (const step of GUEST_FUNNEL_STEPS) await post().send({ step }).expect(204);
    expect(funnel.record.mock.calls).toEqual(GUEST_FUNNEL_STEPS.map((step) => [step]));
    await request(app.getHttpServer()).get(path).expect(404);
  });

  it('counts against a single IP budget even when rotating steps', async () => {
    const post = (step: string) => request(app.getHttpServer()).post(path).send({ step });
    for (let n = 0; n < 18; n++)
      await post(GUEST_FUNNEL_STEPS[n % GUEST_FUNNEL_STEPS.length]).expect(204);
    await post('published').expect(429);
    expect(funnel.record).toHaveBeenCalledTimes(18);
  });

  it('protects the report with authentication, role and live membership checks', async () => {
    const get = () => request(app.getHttpServer()).get('/v1/admin/analytics/guest-funnel');
    await get().expect(403);
    await get().set('Authorization', 'seeker').expect(403);
    membership.mockResolvedValue(null);
    await get().set('Authorization', 'admin').expect(403);
    expect(funnel.report).not.toHaveBeenCalled();
    membership.mockResolvedValue({ roleId: 'admin' });
    await get().set('Authorization', 'admin').query({ from: 'invalid' }).expect(400);
    await get().set('Authorization', 'admin').query({ from: '2026-03-01' }).expect(200);
    expect(funnel.report).toHaveBeenCalledWith('2026-03-01', undefined);
  });
});

describe('guest activity aggregation', () => {
  const redis = {
    multi: jest.fn().mockReturnThis(),
    hincrby: jest.fn().mockReturnThis(),
    expireat: jest.fn().mockReturnThis(),
    exec: jest.fn().mockResolvedValue([
      [null, 1],
      [null, 1],
    ]),
    hmget: jest.fn(),
  };
  const service = new GuestFunnelService({ getClient: () => redis } as unknown as RedisService);
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers().setSystemTime(new Date('2026-03-01T23:59:59Z'));
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('atomically increments and expires only the current UTC day', async () => {
    await service.record('verified');
    expect(redis.hincrby).toHaveBeenCalledWith('analytics:guest:v1:2026-03-01', 'verified', 1);
    expect(redis.expireat).toHaveBeenCalledWith(
      'analytics:guest:v1:2026-03-01',
      Date.parse('2026-05-30T00:00:00Z') / 1000,
    );
    expect(redis.exec).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(1000);
    await service.record('published');
    expect(redis.hincrby).toHaveBeenLastCalledWith('analytics:guest:v1:2026-03-02', 'published', 1);
  });

  it('sums only fixed counters across inclusive days and rejects unretained dates', async () => {
    redis.hmget
      .mockResolvedValueOnce(['7', '2', null, null, null, null])
      .mockResolvedValueOnce(['4', null, null, '1', '1', '1']);
    await expect(service.report('2026-02-28', '2026-03-01')).resolves.toEqual({
      range: { from: '2026-02-28', to: '2026-03-01' },
      counts: { explore: 11, service: 2, answered: 0, verification: 1, verified: 1, published: 1 },
    });
    await expect(service.report('2025-01-01', '2025-01-01')).rejects.toThrow();
    await expect(service.report('2026-02-31', '2026-03-01')).rejects.toThrow();
    await expect(service.report('2026-03-01', '2026-03-02')).rejects.toThrow();
    expect(redis.hmget).toHaveBeenCalledTimes(2);
  });
});
