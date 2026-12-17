import { Injectable, Optional } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import type {
  RealtimeDomain,
  RealtimeEvent,
  RealtimeRevisions,
} from '@homeservicemarketplace/contracts';
import { RedisService } from '../../infrastructure/redis/redis.service';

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
export class RealtimeChangesService {
  private unreliableUntil = 0;
  constructor(@Optional() private readonly redis?: RedisService) {}

  async mark(event: RealtimeEvent): Promise<void> {
    if (!this.redis || !event.userId) return;
    const affected = changedDomains(event);
    if (!affected.length) return;
    const hash = key(event.userId);
    try {
      const client = this.redis.getClient();
      const transaction = client.multi();
      transaction.hsetnx(hash, 'epoch', randomUUID());
      for (const field of affected) transaction.hset(hash, field, randomUUID());
      const result = await transaction.expire(hash, TTL_SECONDS).exec();
      if (!result || result.some(([error]) => error))
        this.unreliableUntil = Date.now() + TTL_SECONDS * 1000;
    } catch {
      // A missed marker must never be treated as proof that nothing changed.
      this.unreliableUntil = Date.now() + TTL_SECONDS * 1000;
    }
  }

  async snapshot(userId: string): Promise<RealtimeRevisions | null> {
    if (!this.redis || Date.now() < this.unreliableUntil) return null;
    const hash = key(userId);
    try {
      const result = await this.redis
        .getClient()
        .multi()
        .hsetnx(hash, 'epoch', randomUUID())
        .expire(hash, TTL_SECONDS)
        .hmget(hash, 'epoch', ...domains)
        .exec();
      if (!result || result.some(([error]) => error)) return null;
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
        epoch,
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
