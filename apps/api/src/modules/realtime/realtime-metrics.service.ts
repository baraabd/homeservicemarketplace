import { Injectable, type NestMiddleware, Optional } from '@nestjs/common';
import {
  TECHNICAL_APPLICATION_HEADER,
  TECHNICAL_APPLICATIONS,
  type RealtimeMetrics,
  type TechnicalApplication,
} from '@homeservicemarketplace/contracts';
import type { NextFunction, Request, Response } from 'express';
import type { Server, Socket } from 'socket.io';
import {
  normalizeTechnicalApplication,
  resolveTechnicalApplication,
} from '../technical-monitor/technical-incident-policy';
import { MetricsService } from '../../infrastructure/telemetry/metrics.service';
import { realtimeTransport } from './realtime-socket.adapter';

const PRESSURE_LIMITS = ['socket', 'queue', 'bytes'] as const;
const SNAPSHOT_EVENT = 'hsm.realtime.metrics.v1';
const WINDOW_SECONDS = 300;
const SNAPSHOT_TIMEOUT_MS = 2_200;
const COUNTERS = ['disconnects', 'reconnectAttempts', 'httpRequests'] as const;
type Counter = (typeof COUNTERS)[number];
type Rows = RealtimeMetrics['applications'];

function emptyRows(): Rows {
  return Object.fromEntries(
    TECHNICAL_APPLICATIONS.map((application) => [
      application,
      { active: 0, disconnects: 0, reconnectAttempts: 0, httpRequests: 0 },
    ]),
  ) as Rows;
}

/** Never merge arbitrary labels or fields from the adapter. A missing or
 * malformed replica reply makes the entire result instance-local. */
function combine(local: Rows, peers: unknown[]): Rows | null {
  const result = emptyRows();
  for (const payload of [local, ...peers]) {
    if (!payload || typeof payload !== 'object') return null;
    const rows = payload as Partial<Rows>;
    for (const application of TECHNICAL_APPLICATIONS) {
      const row = rows[application];
      if (!row) return null;
      for (const key of ['active', ...COUNTERS] as const) {
        const value = row[key];
        if (!Number.isSafeInteger(value) || value < 0) return null;
        const total = result[application][key] + value;
        if (!Number.isSafeInteger(total)) return null;
        result[application][key] = total;
      }
    }
  }
  return result;
}

/** One bounded ring of second buckets per API process. No per-request Redis
 * writes, usernames, URLs, credentials or socket identifiers are recorded. */
@Injectable()
export class RealtimeMetricsService {
  private readonly connections = new WeakMap<Socket, TechnicalApplication>();
  private readonly active = emptyRows();
  private readonly buckets = new Array<{ second: number; rows: Rows } | undefined>(WINDOW_SECONDS);
  private server?: Server;
  private enabled = false;
  private pending?: Promise<RealtimeMetrics>;

  private readonly rechecks;
  private readonly deliveries;
  private readonly backpressure;

  constructor(@Optional() telemetry?: MetricsService) {
    this.rechecks = telemetry?.domainHistogram({
      domain: 'realtime',
      name: 'realtime_recheck_duration_seconds',
      help: 'Duration of a full local socket session and lease sweep',
      buckets: [0.005, 0.025, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 20, 30, 45],
    });
    this.deliveries = telemetry?.domainHistogram({
      domain: 'realtime',
      name: 'realtime_delivery_duration_seconds',
      help: 'Time from local enqueue to authorized socket emit, excluding network receipt',
      buckets: [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 20, 30],
    });
    this.backpressure = telemetry?.domainCounter({
      domain: 'realtime',
      name: 'realtime_backpressure_total',
      help: 'Socket delivery attempts refused by the first exceeded queue limit',
      labels: { limit: PRESSURE_LIMITS },
    });
    for (const limit of PRESSURE_LIMITS) this.backpressure?.inc({ limit }, 0);
  }

  rechecked(milliseconds: number): void {
    this.rechecks?.observe({}, milliseconds / 1000);
  }

  delivered(milliseconds: number): void {
    this.deliveries?.observe({}, milliseconds / 1000);
  }

  pressured(limit: (typeof PRESSURE_LIMITS)[number]): void {
    this.backpressure?.inc({ limit });
  }

  bind(server: Server, enabled: boolean): void {
    this.server = server;
    this.enabled = enabled;
    // serverSideEmit is an adapter-only channel. A browser cannot request a
    // snapshot via a socket event, even with an authenticated connection.
    server.on(SNAPSHOT_EVENT, (version: unknown, ack: (rows: Rows) => void) => {
      if (version === 1 && typeof ack === 'function') ack(this.localRows(Date.now()));
    });
  }

  private count(application: TechnicalApplication, key: Counter): void {
    const second = Math.floor(Date.now() / 1000);
    const index = second % WINDOW_SECONDS;
    let bucket = this.buckets[index];
    if (!bucket || bucket.second !== second) {
      bucket = { second, rows: emptyRows() };
      this.buckets[index] = bucket;
    }
    bucket.rows[application][key]++;
  }

  http(label: unknown, path: string): void {
    this.count(resolveTechnicalApplication(label, path), 'httpRequests');
  }

  handshake(client: Socket): void {
    // Count retries that actually reached the API, including refused retries.
    // Diagnostic hints have no effect on origin, session or room authorization.
    const auth = client.handshake.auth;
    if (auth?.reconnect === true)
      this.count(normalizeTechnicalApplication(auth.application), 'reconnectAttempts');
  }

  connected(client: Socket): void {
    if (!client.connected || this.connections.has(client)) return;
    const app = normalizeTechnicalApplication(client.handshake.auth?.application);
    this.connections.set(client, app);
    this.active[app].active++;
  }

  disconnected(client: Socket): void {
    const app = this.connections.get(client);
    if (!app) return;
    this.connections.delete(client);
    this.active[app].active--;
    this.count(app, 'disconnects');
  }

  private localRows(now: number): Rows {
    const second = Math.floor(now / 1000);
    const rows = emptyRows();
    for (const app of TECHNICAL_APPLICATIONS) rows[app].active = this.active[app].active;
    for (const bucket of this.buckets) {
      if (!bucket || bucket.second <= second - WINDOW_SECONDS || bucket.second > second) continue;
      for (const app of TECHNICAL_APPLICATIONS)
        for (const counter of COUNTERS) rows[app][counter] += bucket.rows[app][counter];
    }
    return rows;
  }

  snapshot(): Promise<RealtimeMetrics> {
    // One peer query at most, regardless of concurrent open monitoring panels.
    this.pending ??= this.collect().finally(() => {
      this.pending = undefined;
    });
    return this.pending;
  }

  private async collect(): Promise<RealtimeMetrics> {
    const now = Date.now();
    const transport = realtimeTransport(this.server);
    const local: RealtimeMetrics = {
      status: !this.enabled ? 'disabled' : transport?.isReady() ? 'ready' : 'unavailable',
      sampledAt: new Date(now).toISOString(),
      windowSeconds: WINDOW_SECONDS,
      scope: 'instance',
      instances: 1,
      applications: this.localRows(now),
    };
    if (!this.server || local.status !== 'ready' || !transport?.clustered) return local;
    let timer: NodeJS.Timeout | undefined;
    try {
      // The adapter starts its own timeout only after counting subscribers.
      const timeout = new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), SNAPSHOT_TIMEOUT_MS);
      });
      const peers = await Promise.race([
        this.server.serverSideEmitWithAck(SNAPSHOT_EVENT, 1),
        timeout,
      ]);
      if (!Array.isArray(peers) || !transport.isReady()) return local;
      const applications = combine(local.applications, peers);
      return applications
        ? { ...local, applications, scope: 'cluster', instances: 1 + peers.length }
        : local;
    } catch {
      return local;
    } finally {
      clearTimeout(timer);
    }
  }
}

@Injectable()
export class RealtimeMetricsMiddleware implements NestMiddleware {
  constructor(private readonly metrics: RealtimeMetricsService) {}

  use(req: Request, _res: Response, next: NextFunction): void {
    if (req.method !== 'OPTIONS' && req.originalUrl.startsWith('/v1/')) {
      this.metrics.http(
        req.header(TECHNICAL_APPLICATION_HEADER),
        req.originalUrl.split('?', 1)[0]!,
      );
    }
    next();
  }
}
