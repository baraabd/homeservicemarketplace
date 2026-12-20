import { TECHNICAL_APPLICATION_HEADER } from '@homeservicemarketplace/contracts';
import type { Socket } from 'socket.io';
import { RealtimeMetricsMiddleware, RealtimeMetricsService } from './realtime-metrics.service';
import { MetricsService } from '../../infrastructure/telemetry/metrics.service';
import { REALTIME_TRANSPORT } from './realtime-socket.adapter';

function fixture(enabled = true, ready = true, clustered = false) {
  const metrics = new RealtimeMetricsService();
  const server = {
    [REALTIME_TRANSPORT]: { isReady: () => ready, clustered },
    on: jest.fn(),
    serverSideEmitWithAck: jest.fn(),
  };
  metrics.bind(server as never, enabled);
  return { metrics, server };
}

function socket(application: string, reconnect: unknown = false) {
  return { connected: true, handshake: { auth: { application, reconnect } } } as unknown as Socket;
}

describe('technical realtime counters', () => {
  afterEach(() => jest.useRealTimers());

  it('exports elapsed seconds and only the bounded pressure reasons to the local registry', async () => {
    const telemetry = new MetricsService();
    const metrics = new RealtimeMetricsService(telemetry);
    metrics.rechecked(1500);
    metrics.delivered(125);
    metrics.pressured('bytes');
    const text = await telemetry.metrics();
    expect(text).toContain('realtime_recheck_duration_seconds_sum 1.5');
    expect(text).toContain('realtime_delivery_duration_seconds_sum 0.125');
    expect(text).toContain('realtime_backpressure_total{limit="bytes"} 1');
    expect(text).toContain('realtime_backpressure_total{limit="queue"} 0');
    expect(text).toContain('realtime_backpressure_total{limit="socket"} 0');
  });

  it('counts attempts, admitted connections, and disconnects independently with fixed retention', async () => {
    jest.useFakeTimers();
    const { metrics } = fixture();
    const accepted = socket('PROVIDER', true);
    const rejected = socket('PROVIDER', true);
    metrics.handshake(accepted);
    metrics.handshake(rejected);
    metrics.disconnected(rejected);
    metrics.connected(accepted);
    metrics.connected(accepted);
    metrics.http('PROVIDER', '/v1/me/bookings');
    const before = await metrics.snapshot();
    expect(before.status).toBe('ready');
    expect(before.scope).toBe('instance');
    expect(before.applications.PROVIDER).toEqual({
      active: 1,
      reconnectAttempts: 2,
      disconnects: 0,
      httpRequests: 1,
    });
    jest.advanceTimersByTime(before.windowSeconds * 1_000);
    const after = await metrics.snapshot();
    expect(after.applications.PROVIDER).toEqual({
      active: 1,
      reconnectAttempts: 0,
      disconnects: 0,
      httpRequests: 0,
    });
    metrics.disconnected(accepted);
    metrics.disconnected(accepted);
    expect((await metrics.snapshot()).applications.PROVIDER).toMatchObject({
      active: 0,
      disconnects: 1,
    });
    expect(before.applications.PROVIDER.active).toBe(1);
  });

  it('counts only API operations, including errors, using bounded diagnostic labels', async () => {
    const { metrics } = fixture(false);
    const middleware = new RealtimeMetricsMiddleware(metrics);
    const next = jest.fn();
    const send = (method: string, originalUrl: string, value: string) => {
      const header = (name: string) => (name === TECHNICAL_APPLICATION_HEADER ? value : undefined);
      middleware.use({ method, originalUrl, header } as never, {} as never, next);
    };
    send('POST', '/v1/auth/refresh', 'SEEKER');
    send('GET', '/v1/admin/dashboard', 'invalid');
    send('GET', '/v1/me/user-private?key=private', '__proto__');
    send('GET', '/v1/technical/realtime', 'TECHNICAL');
    send('OPTIONS', '/v1/me/profile', 'SEEKER');
    send('GET', '/socket.io/', 'SEEKER');
    metrics.handshake(socket('SEEKER', 'true'));
    metrics.connected(socket('__proto__'));
    const snapshot = await metrics.snapshot();
    expect(snapshot.status).toBe('disabled');
    expect(snapshot.applications.SEEKER).toMatchObject({ httpRequests: 1, reconnectAttempts: 0 });
    expect(snapshot.applications.ADMIN.httpRequests).toBe(1);
    expect(snapshot.applications.TECHNICAL.httpRequests).toBe(1);
    expect(snapshot.applications.UNKNOWN).toMatchObject({ active: 1, httpRequests: 1 });
    expect(JSON.stringify(snapshot)).not.toMatch(/private|invalid|__proto__/);
    expect(next).toHaveBeenCalledTimes(6);
  });

  it('combines replica counts on demand and coalesces overlapping reads', async () => {
    const { metrics, server } = fixture(true, true, true);
    const { metrics: peer, server: peerServer } = fixture(true, true, true);
    metrics.http('ADMIN', '/v1/auth/session');
    peer.http('ADMIN', '/v1/auth/session');
    peer.connected(socket('SEEKER'));
    const [event, listener] = peerServer.on.mock.calls[0];
    server.serverSideEmitWithAck.mockImplementation(
      (name, version) =>
        new Promise((resolve) => {
          expect(name).toBe(event);
          listener(version, (rows: unknown) => resolve([rows]));
        }),
    );
    expect(server.serverSideEmitWithAck).not.toHaveBeenCalled();
    const [one, two] = await Promise.all([metrics.snapshot(), metrics.snapshot()]);
    expect(server.serverSideEmitWithAck).toHaveBeenCalledTimes(1);
    expect(one).toEqual(two);
    expect(one).toMatchObject({ scope: 'cluster', instances: 2 });
    expect(one.applications.ADMIN.httpRequests).toBe(2);
    expect(one.applications.SEEKER.active).toBe(1);
  });

  it('labels local-only snapshots on unavailable transports, malformed responses, timeouts and Redis failure', async () => {
    jest.useFakeTimers();
    const offline = fixture(true, false, true);
    expect(await offline.metrics.snapshot()).toMatchObject({
      status: 'unavailable',
      scope: 'instance',
    });
    expect(offline.server.serverSideEmitWithAck).not.toHaveBeenCalled();
    const { metrics, server } = fixture(true, true, true);
    server.serverSideEmitWithAck
      .mockResolvedValueOnce([{ SEEKER: { active: -1 } }])
      .mockRejectedValueOnce(new Error('private'))
      .mockReturnValueOnce(new Promise(() => {}));
    for (let i = 0; i < 3; i++) {
      const result = metrics.snapshot();
      await jest.advanceTimersByTimeAsync(2_500);
      expect(await result).toMatchObject({ scope: 'instance', instances: 1 });
    }
  });
});
