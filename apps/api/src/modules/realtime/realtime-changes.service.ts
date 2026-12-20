import {
  Injectable,
  Optional,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import type {
  RealtimeDomain,
  RealtimeEvent,
  RealtimeRevisions,
} from '@homeservicemarketplace/contracts';
import { RedisService } from '../../infrastructure/redis/redis.service';

const CLUSTER_EPOCH = 'realtime:revisions:v1:epoch';
const TTL_SECONDS = 24 * 60 * 60;
const domains: RealtimeDomain[] = ['jobs', 'notifications', 'chat', 'capabilities'];

export function changedDomains(event: RealtimeEvent): RealtimeDomain[] {
  const hint = event.payload as { domain?: RealtimeDomain; resourceType?: string } | null;
  switch (event.type) {
    case 'resource.changed':
      if (hint?.domain === 'jobs') return ['jobs', 'chat'];
      if (hint?.domain === 'capabilities') return ['capabilities', 'jobs', 'chat'];
      return hint?.domain && domains.includes(hint.domain) ? [hint.domain] : [];
    case 'provider.status_changed':
      return ['capabilities', 'jobs', 'chat'];
    case 'message.created':
      return ['chat'];
    case 'notification.created':
      switch (hint?.resourceType) {
        case 'CONVERSATION':
          return ['notifications', 'chat'];
        case 'BID':
        case 'BOOKING':
        case 'REQUEST':
          return ['notifications', 'jobs', 'chat'];
        case 'REVIEW':
          return ['notifications', 'capabilities'];
        default:
          return ['notifications'];
      }
    case 'request.available':
      return ['jobs'];
    case 'booking.created':
    case 'booking.status_changed':
    case 'bid.created':
    case 'bid.accepted':
    case 'bid.status_changed':
      return ['jobs', 'chat'];
    default:
      return [];
  }
}

function key(userId: string) {
  return 'realtime:revisions:v1:' + createHash('sha256').update(userId).digest('hex');
}

/** Redis holds one expiring hash per account, not a replay log. A different
 * epoch means the previous baseline was evicted; the UI recovers conservatively. */
@Injectable()
export class RealtimeChangesService implements OnApplicationBootstrap, OnModuleDestroy {
  private client?: ReturnType<RedisService['getClient']>;
  private dirty = false;
  private generation = 0;
  private retry?: NodeJS.Timeout;
  private stopped = false;
  constructor(@Optional() private readonly redis?: RedisService) {}

  onApplicationBootstrap() {
    // Listen before this process can serve traffic, even on a read-only replica.
    if (!this.redis) return;
    try {
      this.observe(this.redis.getClient());
    } catch {
      void this.invalidateEpoch();
    }
  }

  onModuleDestroy() {
    this.stopped = true;
    clearTimeout(this.retry);
    this.client?.off('ready', this.reconnected);
  }

  private observe(client: ReturnType<RedisService['getClient']>) {
    if (client !== this.client) {
      this.client?.off('ready', this.reconnected);
      this.client = client;
      client.on('ready', this.reconnected);
    }
    return client;
  }

  private readonly reconnected = () => {
    void this.invalidateEpoch();
  };

  // A local failure flag cannot protect a reader on another replica. Drop the
  // shared generation after any failed write or reconnect. The next reader
  // recreates it atomically, making every previous baseline incomparable.
  private async invalidateEpoch() {
    if (this.stopped || !this.redis) return;
    const redis = this.redis;
    this.dirty = true;
    const generation = ++this.generation;
    try {
      const client = this.client;
      if (client?.status === 'ready') {
        await client.del(CLUSTER_EPOCH);
        if (generation === this.generation) this.dirty = false;
      }
    } catch {
      // Retry below without retaining event contents or user identifiers.
    }
    if (!this.dirty || this.stopped || this.retry) return;
    this.retry = setTimeout(() => {
      this.retry = undefined;
      if (!this.dirty || this.stopped) return;
      try {
        this.observe(redis.getClient());
      } catch {
        // The driver may still be starting.
      }
      void this.invalidateEpoch();
    }, 5_000);
    this.retry.unref();
  }

  async mark(event: RealtimeEvent): Promise<void> {
    if (!this.redis || !event.userId) return;
    const affected = changedDomains(event);
    if (!affected.length) return;
    const hash = key(event.userId);
    try {
      const client = this.observe(this.redis.getClient());
      if (client.status !== 'ready') return this.invalidateEpoch();
      const transaction = client.multi();
      transaction.hsetnx(hash, 'epoch', randomUUID());
      for (const field of affected) transaction.hset(hash, field, randomUUID());
      const result = await transaction.expire(hash, TTL_SECONDS).exec();
      if (!result || result.length !== affected.length + 2 || result.some(([error]) => error))
        await this.invalidateEpoch();
    } catch {
      // A missed marker must never be treated as proof that nothing changed.
      await this.invalidateEpoch();
    }
  }

  async snapshot(userId: string): Promise<RealtimeRevisions | null> {
    if (!this.redis || this.dirty) return null;
    const generation = this.generation;
    const hash = key(userId);
    try {
      const client = this.observe(this.redis.getClient());
      if (client.status !== 'ready') return null;
      const result = await client
        .multi()
        .hsetnx(hash, 'epoch', randomUUID())
        .expire(hash, TTL_SECONDS)
        .hmget(hash, 'epoch', ...domains)
        .set(CLUSTER_EPOCH, randomUUID(), 'NX')
        .get(CLUSTER_EPOCH)
        .exec();
      if (generation !== this.generation || !result || result.some(([error]) => error)) return null;
      const clusterEpoch = result[4]?.[1];
      if (typeof clusterEpoch !== 'string' || !/^[a-f0-9-]{36}$/.test(clusterEpoch)) return null;
      const fields = result[2]?.[1];
      if (
        !Array.isArray(fields) ||
        fields.length !== 5 ||
        !fields[0] ||
        !fields.every((v) => v === null || (typeof v === 'string' && /^[a-f0-9-]{36}$/.test(v)))
      )
        return null;
      const [epoch, jobs, notifications, chat, capabilities] = fields;
      return {
        epoch: createHash('sha256')
          .update(clusterEpoch + epoch)
          .digest('hex'),
        jobs: jobs ?? '',
        notifications: notifications ?? '',
        chat: chat ?? '',
        capabilities: capabilities ?? '',
      };
    } catch {
      return null;
    }
  }
}
