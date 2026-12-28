import type { TechnicianLocation, TechnicianShare } from '@homeservicemarketplace/contracts';
import { RedisService } from '../../src/infrastructure/redis/redis.service';
import { disputeHttpApp, httpSession, type DisputeHttpApp } from '../support/dispute-http-app';

const enabled = process.env.RUN_DB_INTEGRATION === '1' && process.env.RUN_REDIS_INTEGRATION === '1';
const suite = enabled ? describe : describe.skip;
type Session = ReturnType<typeof httpSession>;

suite('Booking location with real HTTP, OTP sessions, PostgreSQL and Redis', () => {
  jest.setTimeout(240_000);
  const point = { lat: 36.2, lng: 37.1, accuracyMeters: 12 };
  let h: DisputeHttpApp;
  let provider: Session;
  let customer: Session;
  let stranger: Session;

  beforeAll(async () => {
    h = await disputeHttpApp();
    const { db, users } = h.fixture;
    await db.providerProfile.update({
      where: { userId: users.provider },
      data: { status: 'ACTIVE' },
    });
    provider = await httpSession(h).login(users.provider);
    customer = await httpSession(h).login(users.seeker);
    stranger = await httpSession(h).login(users.outsider);
  });

  afterAll(async () => h?.dispose());

  it('only accepts consent from the assigned provider and discloses a live pin solely to this customer', async () => {
    const { db, booking, users } = h.fixture;
    const id = await booking();
    const view = `/v1/me/bookings/${id}/location`;
    const path = `/v1/provider/bookings/${id}/location`;
    const post = <T = unknown>(suffix: string, body: unknown = {}) =>
      provider.request<T>(path + suffix, { method: 'POST', body });

    expect((await httpSession(h).request(view)).status).toBe(401);
    expect((await customer.request(path + '/start', { method: 'POST' })).status).toBe(403);
    expect((await provider.request(path + '/start', { method: 'POST', csrf: false })).status).toBe(
      403,
    );
    expect((await stranger.request(view)).status).toBe(404);

    const previous = await post<TechnicianShare>('/start');
    expect(previous.status).toBe(200);
    const current = (await post<TechnicianShare>('/start')).body;
    expect((await post('/stop', previous.body)).status).toBe(204);
    expect((await post('', { ...previous.body, ...point })).status).toBe(409);
    expect((await post('', { ...current, ...point, lat: -91 })).status).toBe(400);
    expect((await post('', { ...current, ...point })).status).toBe(204);
    const result = await customer.request<TechnicianLocation>(view);
    expect(result.status).toBe(200);
    expect(result.body).toEqual({
      point: { ...point, updatedAt: expect.any(String) },
      remainingMs: expect.any(Number),
    });
    expect((await stranger.request(view)).status).toBe(404);
    expect((await post('/stop', current)).status).toBe(204);
    expect((await post('', { ...current, ...point })).status).toBe(409);
    expect((await customer.request(view)).body).toEqual({ point: null, remainingMs: 0 });

    const lease = (await post<TechnicianShare>('/start')).body;
    expect((await post('', { ...lease, ...point })).status).toBe(204);
    const { providerId } = await db.booking.findUniqueOrThrow({ where: { id } });
    const key = `booking-location:${id}:${providerId}:${users.seeker}`;
    const redis = h.app.get(RedisService).getClient();
    const ttl = await redis.pttl(key);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(45_000);
    await redis.pexpire(key, 0);
    expect((await customer.request(view)).body).toEqual({ point: null, remainingMs: 0 });
    expect((await post('', { ...lease, ...point })).status).toBe(409);

    await db.jobExecution.create({ data: { bookingId: id, queued: true } });
    expect((await post('/start')).status).toBe(404);
    await db.jobExecution.update({ where: { bookingId: id }, data: { queued: false } });
    const fresh = (await post<TechnicianShare>('/start')).body;
    expect((await post('', { ...fresh, ...point })).status).toBe(204);
    await db.booking.update({ where: { id }, data: { status: 'IN_PROGRESS' } });
    expect((await customer.request(view)).status).toBe(404);
    expect((await post('', { ...fresh, ...point })).status).toBe(404);
    await redis.del(key);
  });
});
