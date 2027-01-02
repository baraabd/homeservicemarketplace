import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { RedisService } from '../../infrastructure/redis/redis.service';
import { neighborhoodCsp } from './neighborhood.document';
import type { NeighborhoodDirectory, NeighborhoodDocument } from './neighborhood.contract';

const version = 'v1.1.0';

@Injectable()
export class NeighborhoodCacheService {
  constructor(private readonly redis: RedisService) {}

  // Re-evaluate the gate BEFORE consulting Redis. The complete public snapshot
  // (including coverage, request state and links) determines the cache key.
  async html(data: NeighborhoodDocument | NeighborhoodDirectory, render: () => string) {
    if (!this.redis.isReady()) return render();
    const fingerprint = createHash('sha256')
      .update(neighborhoodCsp)
      .update(JSON.stringify(data))
      .digest('hex');
    const key = 'neighborhood:html:' + version + ':' + fingerprint;
    try {
      const hit = await this.redis.getClient().get(key);
      if (hit) return hit;
    } catch {
      return render();
    }
    const result = render();
    try {
      await this.redis.getClient().set(key, result, 'EX', 300);
    } catch {
      // A cache write cannot turn a successfully rendered page into a 5xx.
    }
    return result;
  }
}
