import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import {
  GUEST_FUNNEL_STEPS,
  type AdminGuestFunnel,
  type GuestFunnelStep,
} from '@homeservicemarketplace/contracts';
import { RedisService } from '../../../infrastructure/redis/redis.service';
import { AppError } from '../../../shared/errors/app-error';
import { addDays, resolveRange, todayMidnightUtc, toIsoDay } from './analytics-range';

// One small hash per UTC day. No per-visitor key, cookie, timestamp or data.
const RETENTION_DAYS = 90;
const key = (day: Date) => `analytics:guest:v1:${toIsoDay(day)}`;

@Injectable()
export class GuestFunnelService {
  constructor(private readonly redis: RedisService) {}

  async record(step: GuestFunnelStep): Promise<void> {
    const day = todayMidnightUtc();
    const bucket = key(day);
    const expires = addDays(day, RETENTION_DAYS).getTime() / 1000;
    const result = await this.redis
      .getClient()
      .multi()
      .hincrby(bucket, step, 1)
      .expireat(bucket, expires)
      .exec();
    if (!result || result.some(([error]) => error)) throw new ServiceUnavailableException();
  }

  async report(rawFrom?: string, rawTo?: string): Promise<AdminGuestFunnel> {
    const { from, to } = resolveRange(rawFrom, rawTo);
    const today = todayMidnightUtc();
    if (from < addDays(today, 1 - RETENTION_DAYS) || to > addDays(today, 1)) {
      throw new AppError('VALIDATION_ERROR', 'Guest counts cover the latest 90 UTC days.', 400);
    }
    const client = this.redis.getClient();
    const days: Promise<(string | null)[]>[] = [];
    // The global Redis client pipelines these bounded, fixed-field reads.
    for (let day = from; day < to; day = addDays(day, 1)) {
      days.push(client.hmget(key(day), ...GUEST_FUNNEL_STEPS));
    }
    const rows = await Promise.all(days);
    const counts = Object.fromEntries(
      GUEST_FUNNEL_STEPS.map((step, index) => [
        step,
        rows.reduce((sum, row) => sum + Number(row[index] ?? 0), 0),
      ]),
    ) as AdminGuestFunnel['counts'];
    return {
      range: { from: toIsoDay(from), to: toIsoDay(addDays(to, -1)) },
      counts,
    };
  }
}
