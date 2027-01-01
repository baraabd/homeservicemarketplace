import type { TestingModuleBuilder } from '@nestjs/testing';
import { AppConfigService } from '../../src/config/app-config.service';
import { RedisService } from '../../src/infrastructure/redis/redis.service';
import { RateLimitStore } from '../../src/infrastructure/throttle/rate-limit.store';

/**
 * A disposable app owns its loopback budget. Keep the real Redis operations,
 * block windows and limits for every request, without clearing other apps' keys.
 */
export function isolateRateLimits(builder: TestingModuleBuilder, prefix: string) {
  class IsolatedRateLimitStore extends RateLimitStore {
    override consume(params: Parameters<RateLimitStore['consume']>[0]) {
      return super.consume({ ...params, bucket: prefix + params.bucket });
    }
  }
  builder.overrideProvider(RateLimitStore).useFactory({
    inject: [RedisService, AppConfigService],
    factory: (redis: RedisService, config: AppConfigService) =>
      new IsolatedRateLimitStore(redis, config),
  });
}
