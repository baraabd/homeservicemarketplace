import type { RealtimeEvent } from '@homeservicemarketplace/contracts';
import type { RedisService } from '../../infrastructure/redis/redis.service';
import { changedDomains, RealtimeChangesService } from './realtime-changes.service';

const event = (type: RealtimeEvent['type'], payload: unknown): RealtimeEvent => ({
  type,
  payload,
  occurredAt: new Date().toISOString(),
  v: 1,
  userId: 'private-test-user',
});

describe('revision hints', () => {
  it('includes all dependent domains and never stores transient typing', () => {
    expect(changedDomains(event('resource.changed', { domain: 'jobs' }))).toEqual(['jobs', 'chat']);
    expect(changedDomains(event('resource.changed', { domain: 'capabilities' }))).toEqual([
      'capabilities',
      'jobs',
      'chat',
    ]);
    expect(changedDomains(event('notification.created', { resourceType: 'BOOKING' }))).toEqual([
      'notifications',
      'jobs',
      'chat',
    ]);
    expect(changedDomains(event('support.typing', {}))).toEqual([]);
    expect(changedDomains(event('resource.changed', { domain: 'foreign' }))).toEqual([]);
  });
  it('drops the baseline if Redis loses a write, never trusting a stale marker', async () => {
    const redis = {
      getClient: jest.fn(() => {
        throw new Error('unavailable');
      }),
    };
    const changes = new RealtimeChangesService(redis as unknown as RedisService);
    await changes.mark(event('message.created', { text: 'private' }));
    expect(await changes.snapshot('private-test-user')).toBeNull();
    expect(redis.getClient).toHaveBeenCalledTimes(1);
  });
});
